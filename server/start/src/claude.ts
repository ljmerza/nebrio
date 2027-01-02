/**
 * Claude Code as this part drives it in a held terminal: its command line, its process files, how it comes up, and its own commands typed into its
 * box (`/clear`, `/rewind`, `/model`, `/effort`, `/btw`, `/mcp`). Each looks at the screen or the files afterwards to say what happened.
 * All of it as recorded.
 */
import fs from "node:fs"
import path from "node:path"
import { Driver, KEY, rowsAfterCommand, sleep, type Reading, type Tracker } from "./drive.ts"
import { FIRST_DRAWN, LOOK_EVERY, QUESTION_COMPARED, ROW_SHOWS } from "./values.ts"
import type { SessionToolServer } from "../../codec/src/index.ts"

// ---------------------------------------------------------------------------------------------------------------------
// The command line

export interface ClaudeLine {
  /** A new conversation under this id (`--session-id`). */
  sessionId?: string
  /** Pick up this conversation (`--resume`). */
  resume?: string
  /** Go on from the conversation's file named in `resume` as a new one, under this id (`--fork-session --session-id`). */
  fork?: string
  mode: string
  model?: string
  effort?: string
  /** A file holding the settings for `--settings`. */
  settingsFile?: string
  /** The type of helper it works as (`--agent`). */
  helperType?: string
  /** The JSON for `--agents`: types of helpers that only this start has. */
  agents?: string
  /** What holds of its conversation from the first turn on, and after a clear too (`--append-system-prompt`). */
  told?: string
  /** Tools it isn't to have (`--disallowedTools`). */
  without?: readonly string[]
  /** Whose settings it reads (`--setting-sources`); absent: everybody's. */
  settingSources?: string
}

export function claudeArgs(l: ClaudeLine): string[] {
  const a: string[] = []
  if (l.resume) a.push("--resume", l.resume, ...(l.fork ? ["--fork-session", "--session-id", l.fork] : []))
  else if (l.sessionId) a.push("--session-id", l.sessionId)
  a.push("--permission-mode", l.mode)
  if (l.settingsFile) a.push("--settings", l.settingsFile)
  if (l.model) a.push("--model", l.model)
  if (l.effort) a.push("--effort", l.effort)
  if (l.helperType) a.push("--agent", l.helperType)
  if (l.agents) a.push("--agents", l.agents)
  if (l.settingSources) a.push("--setting-sources", l.settingSources)
  if (l.told) a.push("--append-system-prompt", l.told)
  if (l.without?.length) a.push("--disallowedTools", ...l.without)
  return a
}

/** `<config>/sessions/<pid>.json`: the session a Claude Code process runs now, or undefined. */
export function processFileSession(configDir: string | undefined, pid: number | undefined): string | undefined {
  if (!configDir || !pid) return undefined
  try {
    const o = JSON.parse(fs.readFileSync(path.join(configDir, "sessions", `${pid}.json`), "utf8")) as { pid?: unknown; sessionId?: unknown }
    if (o.pid !== pid || typeof o.sessionId !== "string") return undefined
    return o.sessionId.toLowerCase()
  } catch {
    return undefined
  }
}

/**
 * The same over the folders of all accounts, for a process whose folder isn't known. A file an earlier process of that number left behind may lie in
 * another folder: the newest counts.
 */
export function processFileIn(configDirs: readonly (string | undefined)[], pid: number | undefined): string | undefined {
  if (configDirs.length <= 1) return processFileSession(configDirs[0], pid)
  let best: { id: string; at: number } | undefined
  for (const dir of configDirs) {
    const id = processFileSession(dir, pid)
    if (!id) continue
    let at = 0
    try {
      at = fs.statSync(path.join(dir!, "sessions", `${pid}.json`)).mtimeMs
    } catch {
      /* gone meanwhile */
    }
    if (!best || at > best.at) best = { id, at }
  }
  return best?.id
}

// ---------------------------------------------------------------------------------------------------------------------
// Starting

export type Started =
  | { kind: "ready"; sessionId: string }
  /** It asks something before its first answer (MCP servers the project brings, a notice): the session is there. */
  | { kind: "asks"; which: string }
  /** `words` as the contract has them: without the choices, whatever is hidden made visible. `whole`: the repository its trust would reach over. */
  | { kind: "trust"; showingId: string; words: string; yes: number; whole?: string }
  | { kind: "sign_in" }
  | { kind: "died" }
  | { kind: "slow" }

/**
 * Watches a starting Claude Code until it is ready, asks something, dies, or `ms` pass. `nobody`: nobody is there to answer, so any menu is told as
 * what it is and never as a session.
 */
export async function watchStart(d: Driver, terminalId: string, o: { configDir?: string; expect?: string; named?: string; ms: number; nobody?: boolean }): Promise<Started> {
  const until = Date.now() + o.ms
  for (;;) {
    const tr = d.terminals.tracker(terminalId)
    if (!tr || tr.ended || tr.client.closed) return { kind: "died" }
    const fromFile = processFileSession(o.configDir, tr.client.info.pid)
    if (fromFile && (!o.expect || fromFile === o.expect)) return { kind: "ready", sessionId: fromFile }
    const r = await tr.lookNow()
    const showing = tr.showing
    if (r.says.kind === "menu" && r.menu) {
      const m = r.menu
      if (m.which === "sign_in") return { kind: "sign_in" }
      if (m.which === "trust") {
        const asked = showing?.menu.identity === m.identity ? showing.menu.trust : undefined
        if (asked && m.readable) {
          return { kind: "trust", showingId: showing!.id, words: asked.words, yes: asked.yes, ...(asked.place?.what === "repository" ? { whole: asked.place.path } : {}) }
        }
      } else if (o.nobody) return { kind: "asks", which: m.which }
      else if (o.expect && Date.now() - tr.client.info.startedAt > FIRST_DRAWN) return { kind: "asks", which: m.which }
      // Half drawn, the question about trust could be taken for another: only what stands still is.
      else if (o.named && (await d.settled(terminalId))?.menu?.identity === m.identity) return { kind: "asks", which: m.which }
    } else if (r.says.kind === "box" && o.expect && !fromFile) {
      // The box is up under the id it was given: no other can come.
      if (await stillBox(d, terminalId)) return { kind: "ready", sessionId: o.expect }
    }
    if (Date.now() >= until) return { kind: "slow" }
    await tr.outputOrTimeout(LOOK_EVERY)
  }
}

async function stillBox(d: Driver, terminalId: string): Promise<boolean> {
  const r = await d.settled(terminalId)
  return r?.says.kind === "box"
}

// ---------------------------------------------------------------------------------------------------------------------
// Commands typed into the box

export type CommandOutcome =
  | { ok: true }
  /** Nothing was typed: why, in a word. */
  | { ok: false; why: "busy" | "gone" | "menu" | "not_this_session" | "unreadable" | "words" }
  /** Something went in and what came of it couldn't be seen. */
  | { ok: false; why: "not_known" }

/**
 * Types a command into the empty box and sends it with Enter: the typist puts the words in (looking first, never over
 * somebody's words); Enter goes only when the box holds exactly them.
 */
export async function typeCommand(d: Driver, terminalId: string, command: string): Promise<CommandOutcome> {
  const r = await d.settled(terminalId)
  // No reading: the terminal is over, or its screen is still moving.
  if (!r) return { ok: false, why: d.tracker(terminalId) ? "busy" : "gone" }
  if (r.says.kind === "menu") return { ok: false, why: "menu" }
  if (r.says.kind !== "box") return { ok: false, why: "unreadable" }
  if (r.says.words !== undefined) return { ok: false, why: "words" }
  if (!d.mayType(terminalId)) return { ok: false, why: "not_this_session" }
  const typed = await d.typist.type(terminalId, { text: command })
  if (typed.outcome === "not_done") {
    switch (typed.why) {
      case "gone": return { ok: false, why: "gone" }
      case "terminal_has_words": return { ok: false, why: "words" }
      case "busy": return { ok: false, why: d.mayType(terminalId) ? "busy" : "not_this_session" }
      case "not_controllable": return { ok: false, why: "unreadable" }
      default: return { ok: false, why: "menu" }
    }
  }
  if (typed.outcome === "not_known") return { ok: false, why: "not_known" }
  // Right before Enter: still the box, holding just our command.
  const now = await d.look(terminalId)
  if (!now || now.says.kind !== "box" || (now.says.words ?? "").trim() !== command.trim()) return { ok: false, why: "not_known" }
  const sent = await d.keys(terminalId, [KEY.enter])
  if (sent !== "done") return { ok: false, why: sent === "gone" ? "gone" : "not_known" }
  return { ok: true }
}

/** Waits for a line after our command's echo that one of `res` matches; gives the index of the one that did. */
export async function waitForAnswer(d: Driver, terminalId: string, command: string, res: RegExp[], ms: number): Promise<{ i: number; line: string } | null> {
  return d.waitFor(terminalId, ms, (_r, rows) => {
    const after = rowsAfterCommand(rows, command)
    if (!after) return null
    for (const line of after) {
      const t = line.replace(/^[\s⎿]+/, "")
      for (let i = 0; i < res.length; i++) if (res[i]!.test(t)) return { i, line: t }
    }
    return null
  })
}

/** Empties the box line by line (Ctrl+U, safe at any time), looking after; true when it is empty. */
export async function emptyBox(d: Driver, terminalId: string): Promise<boolean> {
  // One round takes out all that was seen. Whoever types meanwhile gets three more, and after that it is their box.
  for (let round = 0; round < 4; round++) {
    const r = await d.look(terminalId)
    if (!r || r.says.kind !== "box") return false
    if (r.says.words === undefined) return true
    const lines = Math.max(1, (r.says.words.match(/\n/g)?.length ?? 0) + 1)
    if ((await d.keys(terminalId, Array(lines).fill(KEY.ctrlU))) !== "done") return false
    await sleep(LOOK_EVERY * 2)
  }
  const r = await d.look(terminalId)
  return r?.says.kind === "box" && r.says.words === undefined
}

// ---------------------------------------------------------------------------------------------------------------------
// Models and effort (recorded)
//
// Both change for this session only, never the person's standard for new ones (PROTOCOL §6.5). So: `/model` alone, the arrows to the row, `s`;
// `/effort` alone, left and right to the level, `s`. Never `/model <name>` or `/effort <level>`, which Claude Code keeps as the standard, and never
// Enter, which does the same. `s` goes only while the tracker's believed reading and a fresh look both show the cursor on the chosen row and the
// footer offering it for this session. The answer counts only once it says "for this session only".

const MODEL_WORDS: [RegExp, string][] = [
  [/^(?:default|)$/i, "Default"],
  [/fable/i, "Fable"],
  [/haiku/i, "Haiku"],
  [/opus/i, "Opus"],
  [/sonnet/i, "Sonnet"],
]

/** The picker's label for a model (an alias or an id); null when the picker has no such row. */
export function pickerLabel(model: string | null): string | null {
  const m = model ?? ""
  for (const [re, label] of MODEL_WORDS) if (re.test(m)) return label
  return null
}

/**
 * Whether a row stands for another version than the one that is named: the picker has one row for each family, and says beside it which version that
 * is ("Sonnet 5.5 · ..."). A name without a version, and a row that says none, fit.
 */
function otherVersion(row: string, model: string | null): boolean {
  const wanted = /(fable|haiku|opus|sonnet)-(\d+)(?:-(\d{1,2}))?(?!\d)/i.exec(model ?? "")
  const there = wanted && new RegExp(`\\b${wanted[1]} (\\d+(?:\\.\\d+)?)`, "i").exec(row)?.[1]
  return !!there && there.replace(/\.0$/, "") !== [wanted[2], ...(wanted[3] && wanted[3] !== "0" ? [wanted[3]] : [])].join(".")
}

export const EFFORTS: readonly string[] = ["low", "medium", "high", "xhigh", "max"]
/** What Claude Code goes by where nobody chose (PROTOCOL §11.17): `null` in a request means this. */
export const USUAL_EFFORT = "medium"

type Menu = NonNullable<Reading["menu"]>

export type PickOutcome =
  | { kind: "set" }
  /** Claude Code asks whether to read the whole conversation again: its words, and the command it follows. */
  | { kind: "reread"; showingId: string; words: string; command: "/effort" | "/model" }
  | { kind: "no_such" }
  /** `saved_default`: Claude Code said that it kept the choice as the standard for new sessions, which was never meant: reported. */
  | { kind: "failed"; why: string }

/** The row of the picker for a label. */
function rowOf(m: Menu, label: string): number {
  return m.options.findIndex((o) => o.label === label || o.label.startsWith(label + " "))
}

function isSwitch(m: Menu): boolean {
  return m.options.length === 2 && /^Yes, switch to /.test(m.options[0]!.label)
}

/** Whether the rows of a menu offer `s` for this session only (the picker's reading says it; the slider's footer). */
function offersSessionOnly(d: Driver, terminalId: string, m: Menu): boolean {
  if (m.which === "model") return m.picker?.sessionOnly === true
  return d.rows(terminalId).slice(m.top, m.bottom + 1).some((l) => /\bs to use this session only\b/.test(l))
}

/** Waits until the tracker believes what the screen shows now (the same menu, the same cursor), and gives it. */
async function believed(d: Driver, terminalId: string, ms: number, fits: (m: Menu) => boolean): Promise<{ showingId: string; menu: Menu } | null> {
  const tr = d.tracker(terminalId)
  if (!tr) return null
  return d.waitFor(terminalId, ms, (now) => {
    const s = tr.showing
    if (!s || !now.menu || s.menu.identity !== now.menu.identity || s.menu.cursor !== now.menu.cursor || !s.menu.readable || !fits(s.menu)) return null
    return { showingId: s.id, menu: s.menu }
  })
}

/** Types `command` and waits for its page (`which`) to be believed. */
async function openPage(d: Driver, terminalId: string, command: "/effort" | "/model", ms: number): Promise<{ showingId: string; menu: Menu } | { failed: PickOutcome }> {
  const typed = await typeCommand(d, terminalId, command)
  if (!typed.ok) return { failed: { kind: "failed", why: typed.why } }
  const which = command === "/model" ? "model" : "effort"
  const page = await believed(d, terminalId, ms, (m) => m.which === which && !isSwitch(m) && (which === "model" ? m.picker !== undefined : m.keys === "slider"))
  return page ?? { failed: { kind: "failed", why: "not_known" } }
}

/** Leaves a page this part opened with Esc, only while that very page shows; waits for the box. */
async function leave(d: Driver, terminalId: string, showingId: string): Promise<void> {
  const k = await d.keyIf(terminalId, KEY.esc, (tr) => tr.showing?.id === showingId)
  if (k === "done") await d.waitFor(terminalId, ROW_SHOWS, (r) => (r.says.kind === "box" ? true : null))
}

/** Whether the page is still the one opened, believed and seen now with the cursor on `index`, offering `s` for this session only. */
function onRow(d: Driver, terminalId: string, tr: Tracker, now: Reading, showingId: string, index: number, label: string): boolean {
  const s = tr.showing
  if (!s || s.id !== showingId || !s.menu.readable || !now.menu) return false
  if (s.menu.identity !== now.menu.identity || s.menu.cursor !== index || now.menu.cursor !== index) return false
  if (s.menu.options[index]?.label !== now.menu.options[index]?.label || rowOf(s.menu, label) !== index) return false
  return offersSessionOnly(d, terminalId, s.menu) && offersSessionOnly(d, terminalId, now.menu)
}

/** Moves the cursor of the page opened to `index` (↑/↓ in the picker, ←/→ on the slider); true once believed there. */
async function moveTo(d: Driver, terminalId: string, showingId: string, index: number): Promise<boolean> {
  // One round goes the whole way, and the next sees that it is there. A page drawn late gives a cursor still on its way, and the round is made again.
  for (let round = 0; round < 8; round++) {
    const page = await believed(d, terminalId, ROW_SHOWS, () => true)
    if (!page || page.showingId !== showingId) return false
    const m = page.menu
    if (m.cursor === index) return true
    if (typeof m.cursor !== "number") return false
    const delta = index - m.cursor
    const key = m.keys === "slider" ? (delta > 0 ? KEY.right : KEY.left) : delta > 0 ? KEY.down : KEY.up
    for (let i = 0; i < Math.abs(delta); i++) {
      const k = await d.keyIf(terminalId, key, (tr) => tr.showing?.id === showingId)
      if (k !== "done") return false
    }
    await sleep(LOOK_EVERY)
  }
  return false
}

/** Opens `/model`, moves to the row and presses `s` (this session only: never Enter, which saves the default). */
export async function chooseInModels(d: Driver, terminalId: string, label: string, model: string | null, ms: number): Promise<PickOutcome> {
  const page = await openPage(d, terminalId, "/model", ms)
  if ("failed" in page) return page.failed
  const { showingId, menu } = page
  if (!offersSessionOnly(d, terminalId, menu)) {
    await leave(d, terminalId, showingId)
    return { kind: "failed", why: "not_known" }
  }
  const index = rowOf(menu, label)
  if (index < 0 || otherVersion(menu.options[index]!.description ?? "", model)) {
    await leave(d, terminalId, showingId)
    return { kind: "no_such" }
  }
  if (!(await moveTo(d, terminalId, showingId, index))) {
    await leave(d, terminalId, showingId)
    return { kind: "failed", why: "not_known" }
  }
  const s = await d.keyIf(terminalId, "s", (tr, now) => onRow(d, terminalId, tr, now, showingId, index, label))
  if (s !== "done") {
    if (s === "changed") await leave(d, terminalId, showingId)
    return { kind: "failed", why: "not_known" }
  }
  const named = label === "Default" ? ".+" : `${label}\\b.*`
  return afterPick(d, terminalId, "/model", new RegExp(`^Set model to ${named} for this session only\\b`), ms)
}

/** Opens `/effort`, moves the slider to the level and presses `s` (never Enter, which saves the default). */
export async function pickEffort(d: Driver, terminalId: string, effort: string, ms: number): Promise<PickOutcome> {
  if (!EFFORTS.includes(effort)) return { kind: "no_such" }
  const page = await openPage(d, terminalId, "/effort", ms)
  if ("failed" in page) return page.failed
  const { showingId, menu } = page
  const index = rowOf(menu, effort)
  if (index < 0 || !offersSessionOnly(d, terminalId, menu)) {
    await leave(d, terminalId, showingId)
    return index < 0 ? { kind: "no_such" } : { kind: "failed", why: "not_known" }
  }
  if (!(await moveTo(d, terminalId, showingId, index))) {
    await leave(d, terminalId, showingId)
    return { kind: "failed", why: "not_known" }
  }
  const s = await d.keyIf(terminalId, "s", (tr, now) => onRow(d, terminalId, tr, now, showingId, index, effort))
  if (s !== "done") {
    if (s === "changed") await leave(d, terminalId, showingId)
    return { kind: "failed", why: "not_known" }
  }
  return afterPick(d, terminalId, "/effort", new RegExp(`^Set effort level to ${effort}\\b.*\\bthis session only\\b`), ms)
}

/** After `s`: "Switch model?" / "Change effort level?" (either form), or the answer after our command's echo. */
async function afterPick(d: Driver, terminalId: string, command: "/effort" | "/model", set: RegExp, ms: number): Promise<PickOutcome> {
  const tr = d.terminals.tracker(terminalId)
  const got = await d.waitFor(terminalId, ms, (r, rows): PickOutcome | null => {
    if (r.says.kind === "menu" && r.menu && (r.menu.which === "model" || r.menu.which === "effort") && isSwitch(r.menu)) {
      const showing = tr?.showing
      if (showing && showing.menu.identity === r.menu.identity) return { kind: "reread", showingId: showing.id, words: wordsOfSwitch(rows, r), command }
      return null
    }
    const after = rowsAfterCommand(rows, command)
    if (!after || r.says.kind !== "box") return null
    for (const l of after) {
      const t = l.replace(/^[\s⎿]+/, "")
      if (set.test(t)) return { kind: "set" }
      if (/saved as your default/i.test(t)) return { kind: "failed", why: "saved_default" }
    }
    return null
  })
  return got ?? { kind: "failed", why: "not_known" }
}

/** The switch question's words, whole, as the screen shows them (title and explanation). */
function wordsOfSwitch(rows: string[], r: Reading): string {
  const m = r.menu!
  const paras: string[][] = [[]]
  for (let i = m.top + 1; i < m.options[0]!.row && i < rows.length; i++) {
    const t = rows[i]!.trim()
    if (t) paras[paras.length - 1]!.push(t)
    else if (paras[paras.length - 1]!.length) paras.push([])
  }
  const lines = paras.filter((p) => p.length).map((p) => p.join(" "))
  if (lines.length === 0) return "Switch model?"
  // The title stands alone; the rest as the screen gives it, paragraph by paragraph.
  const [title, ...rest] = lines
  const firstSplit = title!.match(/^(Switch model\?|Change effort level\?)\s*(.*)$/)
  const head = firstSplit ? [firstSplit[1]!, ...(firstSplit[2] ? [firstSplit[2]] : [])] : [title!]
  return [head.join("\n"), ...rest].join("\n\n")
}

/**
 * Answers Claude Code's switch question: yes (read again) only on the person's yes, or no (go back). Looked at after,
 * below our command's echo: yes counts only as "… for this session only", no as "Kept …".
 */
export async function answerSwitch(d: Driver, terminalId: string, showingId: string, yes: boolean, command: "/effort" | "/model", ms: number): Promise<"gone" | "kept" | "not_known" | "set"> {
  const tr = d.terminals.tracker(terminalId)
  if (!tr) return "gone"
  const showing = tr.showing
  if (!showing || showing.id !== showingId) return "gone"
  const pressed = await d.typist.press(terminalId, showingId, { kind: "pick", index: yes ? 0 : 1 })
  if (pressed.outcome === "not_done") return pressed.why === "gone" ? "gone" : "not_known"
  const got = await d.waitFor(terminalId, ms, (r, rows) => {
    if (r.says.kind !== "box") return null
    const after = rowsAfterCommand(rows, command)
    if (!after) return null
    for (const l of after) {
      const t = l.replace(/^[\s⎿]+/, "")
      if (yes && /^Set (?:model to|effort level to)\b/.test(t)) return /\bthis session only\b/.test(t) ? ("set" as const) : ("not_known" as const)
      if (!yes && /^Kept (?:model as|effort level as)\b/.test(t)) return "kept" as const
    }
    return null
  })
  return got ?? "not_known"
}

// ---------------------------------------------------------------------------------------------------------------------
// Side question (recorded)

export type SidePanel = { state: "answering" } | { state: "answered"; text: string; maybeCut: boolean } | { state: "gone" }

/** Reads the `/btw` panel for this question: answering, its answer, or gone. */
export function readSidePanel(rows: string[], question: string): SidePanel {
  const short = question.trim().slice(0, QUESTION_COMPARED).trimEnd()
  let qRow = -1
  for (let i = rows.length - 1; i >= 0; i--) {
    if (/^\s{0,4}\/btw /.test(rows[i]!) && rows[i]!.replace(/^\s*\/btw\s+/, "").startsWith(short)) {
      qRow = i
      break
    }
  }
  const footerRow = rows.findIndex((l, i) => i > qRow && /to close\b/i.test(l) && /\bEsc\b/i.test(l))
  if (qRow < 0 || footerRow < 0) return { state: "gone" }
  const body = rows.slice(qRow + 1, footerRow).filter((l) => l.trim() !== "" && !/^\s*\/btw /.test(l))
  if (body.length === 0 || body.some((l) => /Answering…|retrying in \d+s/.test(l))) return { state: "answering" }
  const text = body.map((l) => l.replace(/^ {4}/, "").replace(/^ {6}/, "")).join("\n").trim()
  // An answer that reaches the footer may go on below: the panel is the window's rows less 11, and at least 5 (recorded).
  const maybeCut = footerRow - qRow - 1 >= Math.max(5, rows.length - 11)
  return { state: "answered", text, maybeCut }
}

// ---------------------------------------------------------------------------------------------------------------------
// MCP servers (recorded)

const HEADINGS: [RegExp, SessionToolServer["from"]][] = [
  [/^Local MCPs?\b/i, "local"],
  [/^(?:Enterprise|Managed)\b/i, "managed"],
  [/^(?:Built-in|Plugin)\b/i, "plugin"],
  [/^Project MCPs?\b/i, "project"],
  [/^User MCPs?\b/i, "user"],
]

/** The servers of a `/mcp` list as the screen shows them, with the heading each is under. */
export function readServerList(rows: string[]): SessionToolServer[] | null {
  const out: SessionToolServer[] = []
  let from: SessionToolServer["from"] | undefined
  let seenTitle = false
  for (const raw of rows) {
    const t = raw.trim()
    if (/^(?:Manage MCP servers|MCP servers)$/.test(t)) {
      seenTitle = true
      out.length = 0
      from = undefined
      continue
    }
    if (!seenTitle) continue
    const h = HEADINGS.find(([re]) => re.test(t))
    if (h) {
      from = h[1]
      continue
    }
    const m = /^(?:❯\s+)?([✔✘⚠◯…])\s+(\S+)(?:\s{2,}(.*))?$/.exec(t)
    if (!m) continue
    const mark = m[1]!
    const rest = (m[3] ?? "").trim()
    const tools = Number(/(\d+)\s+tools?/.exec(rest)?.[1] ?? 0)
    const state: SessionToolServer["state"] =
      mark === "✔" ? "connected" : mark === "✘" ? "failed" : mark === "⚠" ? (/sign|auth/i.test(rest) ? "needs_sign_in" : "failed") : mark === "◯" ? "off" : "pending"
    out.push({ name: m[2]!, state, tools, from: from ?? "user" })
  }
  return seenTitle ? out : null
}
