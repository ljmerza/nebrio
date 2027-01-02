/**
 * A made-up agent for the tests: never a real one. It runs in a real pseudo-terminal under a real berth and draws screens laid out as
 * they were recorded, in Claude Code's look or Codex's: the box, working, and the menus (permission, questions with steps and ticks,
 * model, effort, trust; Codex's approval, question and model picker). It takes keys as the real ones do.
 *
 * A test drives it over a Unix socket named in FAKE_CONTROL: one JSON object per line each way. It can be told to be slow, to change its mind (a
 * different menu at the next key), to work, to die, to flood, to set a title, to ask the terminal a question, to lose keys or the end of a paste,
 * to draw without synchronised output or in two halves, or to show given rows. It reports every key it gets and what came of it.
 *
 * `{ do: "version", v }`: "2.1.347" draws that version's model picker, effort page and "Switch model?"; "2.1.353" also its trust question, where a
 * no ends the program and leaves the question on the screen with two lines under it. Without one it draws as 2.1.346.
 * `{ do: "look", look: "ordinary" }`: the rule over what a command opens is `─` and not `▔`, and the effort stands at the mode's row.
 * `{ do: "keys", data }` takes keys as if typed, for keys the typist never sends.
 * `{ do: "show", rows, next }` shows these rows; the next key puts `next` there, or the screen as it was.
 *
 *   node test/fake-agent.ts claude|codex
 */
import net from "node:net"

const look: "claude" | "codex" = process.argv[2] === "codex" ? "codex" : "claude"
const ESC = "\x1b"
const NBSP = " "

// ---------------------------------------------------------------------------------------------------------------------
// State

interface Option { label: string; description?: string }
interface Step { title: string; question: string; options: Option[]; multiple?: boolean }
type MenuSpec =
  | { kind: "permission"; title?: string; what?: string }
  | { kind: "question"; steps: Step[] }
  | { kind: "model" }
  | { kind: "effort" }
  | { kind: "trust"; repository?: boolean; path?: string }
  | { kind: "approval" }
  /** "Switch model?" (recorded): no footer up to 2.1.346, `enter to confirm · esc to cancel` from 2.1.347; Enter or 1 is yes. */
  | { kind: "switch"; to?: string }

interface Menu {
  spec: MenuSpec
  cursor: number
  step: number
  checked: boolean[][]
  typed: string[]
  answers: (string | string[])[]
  effort: number
  review: boolean
}

const S = {
  box: "",
  working: false,
  workStarted: 0,
  workWord: "Pondering",
  mode: "manual",
  history: [] as string[],
  menu: null as Menu | null,
  nextMenu: null as MenuSpec | null,
  slowMs: 0,
  /** Keys it takes and does nothing on, and how many characters it loses at a paste's end. */
  ignores: [] as string[],
  loses: 0,
  modes: ["manual", "acceptEdits", "plan", "auto"],
  sync: true,
  halfMs: 0,
  shown: null as string[] | null,
  /** What a key puts in the place of `shown`. */
  shownNext: null as string[] | null,
  chord: "",
  pastes: 0,
  paste: true,
  ctrlCAt: 0,
  model: 0,
  queued: [] as string[],
  refused: false,
  title: "",
  /** The version it draws as. */
  version: "2.1.346" as "2.1.346" | "2.1.347" | "2.1.353",
  /** The effort in force (an index into EFFORTS), and Ultracode. */
  effort: 1,
  ultracode: false,
  /** Which of the two looks of one version (recorded). */
  looks: "older" as "older" | "ordinary",
}

// ---------------------------------------------------------------------------------------------------------------------
// The control socket

let ctl: net.Socket | null = null
function report(o: object): void {
  ctl?.write(JSON.stringify(o) + "\n")
}

if (process.env.FAKE_CONTROL) {
  ctl = net.createConnection(process.env.FAKE_CONTROL)
  ctl.on("error", () => {})
  let buf = ""
  ctl.on("data", (d) => {
    buf += d.toString("utf8")
    let i: number
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      if (line.trim()) command(JSON.parse(line))
    }
  })
  ctl.on("connect", () => report({ ready: true, cols: cols(), rows: rows(), pid: process.pid, env: { TERM: process.env.TERM, letters: process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG, TMUX: process.env.TMUX ?? null, CLAUDECODE: process.env.CLAUDECODE ?? null } }))
}

function command(c: Record<string, any>): void {
  switch (c.do) {
    case "menu":
      openMenu(c.menu)
      break
    case "close":
      S.menu = null
      break
    case "nextMenu":
      S.nextMenu = c.menu
      return
    case "menuLater":
      // A dialog that opens by itself a moment from now, whatever is happening (a hook, a limit, a tool's ask).
      setTimeout(() => {
        openMenu(c.menu)
        report({ opened: c.menu.kind })
        draw()
      }, c.ms)
      return
    case "work":
      S.working = !!c.on
      S.workStarted = Date.now()
      if (c.word) S.workWord = c.word
      break
    case "words":
      S.box = String(c.text)
      break
    case "history":
      S.history = c.lines
      break
    case "ignore":
      S.ignores = c.keys
      return
    case "lose":
      S.loses = c.chars
      return
    case "mode":
      S.mode = c.mode
      break
    case "modes":
      S.modes = c.modes
      return
    case "slow":
      S.slowMs = c.ms
      return
    case "sync":
      S.sync = !!c.on
      return
    case "half":
      S.halfMs = c.ms
      return
    case "paste":
      S.paste = !!c.on
      process.stdout.write(`${ESC}[?2004${S.paste ? "h" : "l"}`)
      return
    case "show":
      S.shown = c.rows
      S.shownNext = c.next ?? null
      break
    case "unshow":
      S.shown = null
      break
    case "die":
      if (c.signal) process.kill(process.pid, c.signal)
      else process.exit(c.code ?? 0)
      return
    case "flood": {
      const chunk = "x".repeat(1000) + "\r\n"
      let n = Math.ceil(c.bytes / chunk.length)
      const t0 = Date.now()
      const go = (): void => {
        while (n > 0) {
          n--
          if (!process.stdout.write(chunk)) {
            process.stdout.once("drain", go)
            return
          }
        }
        report({ flooded: true, ms: Date.now() - t0 })
        draw()
      }
      go()
      return
    }
    case "title":
      S.title = c.text
      process.stdout.write(`${ESC}]0;${c.text}\x07`)
      return
    case "query":
      process.stdout.write(`${ESC}[c`)
      return
    case "raw":
      process.stdout.write(c.data)
      return
    case "version":
      S.version = c.v === "2.1.347" || c.v === "2.1.353" ? c.v : "2.1.346"
      break
    case "keys":
      take(String(c.data))
      return
    case "look":
      S.looks = c.look === "ordinary" ? "ordinary" : "older"
      break
  }
  draw()
}

function openMenu(spec: MenuSpec): void {
  const steps = spec.kind === "question" ? spec.steps : []
  S.menu = {
    spec, cursor: 0, step: 0, checked: steps.map((s) => s.options.map(() => false)),
    typed: steps.map(() => ""), answers: steps.map(() => ""), effort: S.effort, review: false,
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Keys

process.stdin.setRawMode?.(true)
process.stdin.resume()
let pending = ""
process.stdin.on("data", (d: Buffer) => {
  const s = d.toString("utf8")
  report({ keys: s })
  if (S.slowMs) setTimeout(() => take(s), S.slowMs)
  else take(s)
})

let inPaste: string | null = null
/** Folded pastes and the text each stands for. */
const folds = new Map<string, string>()
function take(s: string): void {
  pending += s
  while (pending.length > 0) {
    if (inPaste !== null) {
      const end = pending.indexOf(`${ESC}[201~`)
      if (end < 0) {
        inPaste += pending
        pending = ""
        return
      }
      inPaste += pending.slice(0, end)
      pending = pending.slice(end + 6)
      pasted(inPaste)
      inPaste = null
      continue
    }
    if (pending.startsWith(`${ESC}[200~`)) {
      inPaste = ""
      pending = pending.slice(6)
      continue
    }
    const m = /^\x1b\[[0-9;?]*[A-Za-z~]/.exec(pending)
    if (m) {
      pending = pending.slice(m[0].length)
      key(m[0])
      continue
    }
    if (pending === ESC) {
      // A lone Esc: wait a moment for the rest of a sequence.
      setTimeout(() => {
        if (pending === ESC) {
          pending = ""
          key(ESC)
        }
      }, 30)
      return
    }
    const ch = String.fromCodePoint(pending.codePointAt(0)!)
    pending = pending.slice(ch.length)
    key(ch)
  }
}

function pasted(text: string): void {
  report({ pasted: text })
  if (S.loses) text = text.slice(0, -S.loses)
  if (S.nextMenu) return swapMenu()
  if (S.menu) {
    // Pasted words reaching a menu: only a free-words row takes them.
    const m = S.menu
    if (m.spec.kind === "question" && m.cursor === freeRow(m)) m.typed[m.step] += text.replace(/\n/g, " ")
    draw()
    return
  }
  const lines = text.split("\n").length
  if (look === "claude" && (lines > 10 || text.length > 800)) {
    S.pastes++
    const fold = `[Pasted text #${S.pastes} +${lines - 1} lines]`
    folds.set(fold, text)
    S.box += fold
  } else S.box += text
  draw()
}

function swapMenu(): void {
  openMenu(S.nextMenu!)
  S.nextMenu = null
  report({ swapped: true })
  draw()
}

function key(k: string): void {
  if (S.nextMenu) return swapMenu()
  if (S.shown) {
    // Ctrl+X only begins a key of two.
    if (k === "\x18") return void (S.chord = k)
    report({ shownKey: S.chord + k })
    S.chord = ""
    S.shown = S.shownNext
    S.shownNext = null
    return draw()
  }
  if (S.ignores.includes(k)) return
  if (S.menu) return menuKey(k)
  switch (k) {
    case "\r": {
      if (!S.box) break
      // What goes is the whole text, not the fold (recorded).
      let whole = S.box
      for (const [fold, text] of folds) whole = whole.split(fold).join(text)
      if (S.working) {
        S.queued.push(S.box)
        report({ queued: whole })
      } else {
        report({ sent: whole })
        S.history.push(`❯ ${S.box.split("\n")[0]}`)
      }
      S.box = ""
      break
    }
    case "\x15": {
      const i = S.box.lastIndexOf("\n")
      S.box = i >= 0 ? S.box.slice(0, i) : ""
      break
    }
    case "\x7f":
      S.box = [...S.box].slice(0, -1).join("")
      break
    case "\x03":
      if (S.working) {
        S.working = false
        report({ interrupted: "ctrl-c" })
      } else if (S.box) S.box = ""
      else {
        if (Date.now() - S.ctrlCAt < 1_000) {
          report({ exiting: true })
          process.exit(0)
        }
        S.ctrlCAt = Date.now()
      }
      break
    case ESC:
      if (S.working) {
        S.working = false
        report({ interrupted: "esc" })
      }
      break
    case `${ESC}[Z`: {
      S.mode = S.modes[(S.modes.indexOf(S.mode) + 1) % S.modes.length]!
      report({ mode: S.mode })
      break
    }
    default:
      if (k.startsWith(ESC)) break
      if (k < " " && k !== "\n") break
      S.box += k
  }
  draw()
}

function freeRow(m: Menu): number {
  if (m.spec.kind !== "question") return -1
  const st = m.spec.steps[m.step]!
  return st.options.length
}

function menuKey(k: string): void {
  const m = S.menu!
  const spec = m.spec
  const optionCount = menuOptions(m).length
  const stops = spec.kind === "question" && !m.review ? optionCount + 1 + (spec.steps[m.step]!.multiple ? 1 : 0) : optionCount
  const onFree = spec.kind === "question" && !m.review && m.cursor === freeRow(m)
  if (k === ESC) {
    if (spec.kind === "trust" && newTrust()) return refuseTrust()
    S.menu = null
    report({ cancelled: spec.kind })
    return draw()
  }
  const v347 = S.version !== "2.1.346" && look === "claude"
  if (v347 && (spec.kind === "model" || spec.kind === "effort")) {
    // 2.1.347: ← and → move the effort (on the slider and on the picker's effort row); ↑/↓ move only the picker's rows.
    if (k === `${ESC}[C` || k === `${ESC}[D`) m.effort = Math.max(0, Math.min(4, m.effort + (k === `${ESC}[C` ? 1 : -1)))
    else if ((k === `${ESC}[A` || k === `${ESC}[B`) && spec.kind === "model") m.cursor = Math.max(0, Math.min(optionCount - 1, m.cursor + (k === `${ESC}[B` ? 1 : -1)))
    else if (k === "\t" && spec.kind === "effort") {
      S.ultracode = !S.ultracode
      report({ ultracode: S.ultracode })
    } else if (k === "s") return enter(m, true)
    else if (k === "\r") return enter(m)
    return draw()
  }
  if (k === `${ESC}[A`) m.cursor = Math.max(0, m.cursor - 1)
  else if (k === `${ESC}[B`) m.cursor = Math.min(stops - 1, m.cursor + 1)
  else if ((k === `${ESC}[C` || k === `${ESC}[D`) && spec.kind === "effort") m.effort = Math.max(0, Math.min(4, m.effort + (k === `${ESC}[C` ? 1 : -1)))
  else if ((k === `${ESC}[C` || k === `${ESC}[D`) && spec.kind === "question" && !onFree && spec.steps.length > 1) {
    const to = m.review ? (k === `${ESC}[D` ? spec.steps.length - 1 : -1) : m.step + (k === `${ESC}[C` ? 1 : -1)
    if (to === spec.steps.length) {
      m.review = true
      m.cursor = 0
    } else if (to >= 0 && to < spec.steps.length) {
      m.review = false
      m.step = to
      m.cursor = 0
    }
  } else if (k === " " && spec.kind === "question" && !m.review) {
    const st = spec.steps[m.step]!
    if (onFree) m.typed[m.step] += " "
    else if (st.multiple && m.cursor < st.options.length) m.checked[m.step]![m.cursor] = !m.checked[m.step]![m.cursor]
  } else if (k === "\r") return enter(m)
  else if (/^[1-9]$/.test(k) && (spec.kind === "permission" || spec.kind === "approval" || spec.kind === "switch") && Number(k) <= optionCount) {
    m.cursor = Number(k) - 1
    return enter(m)
  } else if (onFree && !k.startsWith(ESC) && k >= " ") m.typed[m.step] += k
  else if (onFree && k === "\x7f") m.typed[m.step] = [...m.typed[m.step]!].slice(0, -1).join("")
  draw()
}

function enter(m: Menu, sessionOnly = false): void {
  const spec = m.spec
  if (spec.kind === "question") {
    if (m.review) {
      if (m.cursor === 0) {
        report({ answered: m.answers })
        S.menu = null
      } else {
        report({ cancelled: "question" })
        S.menu = null
      }
      return draw()
    }
    const st = spec.steps[m.step]!
    const free = st.options.length
    if (st.multiple) {
      if (m.cursor < free) m.checked[m.step]![m.cursor] = !m.checked[m.step]![m.cursor]
      else if (m.cursor === free + 1) {
        m.answers[m.step] = st.options.filter((_, i) => m.checked[m.step]![i]).map((o) => o.label)
        return nextStep(m)
      }
      return draw()
    }
    m.answers[m.step] = m.cursor === free ? m.typed[m.step]! : st.options[m.cursor]!.label
    return nextStep(m)
  }
  const opts = menuOptions(m)
  const index = spec.kind === "effort" ? m.effort : m.cursor
  report({ picked: { menu: spec.kind, index, label: spec.kind === "effort" ? EFFORTS[index] : opts[index]?.label, ...(sessionOnly ? { sessionOnly } : {}) } })
  if (spec.kind === "trust" && newTrust() && m.cursor === 0) return refuseTrust()
  if (spec.kind === "model") S.model = m.cursor
  if (spec.kind === "model" || spec.kind === "effort") S.effort = m.effort
  S.menu = null
  draw()
}

const newTrust = (): boolean => S.version === "2.1.353" && look === "claude"

/** From 2.1.353 a no leaves the question where it is, says so under it, and the program ends. */
function refuseTrust(): void {
  S.refused = true
  draw()
  report({ refused: true })
  setTimeout(() => process.exit(1), 50)
}

function nextStep(m: Menu): void {
  const spec = m.spec as { kind: "question"; steps: Step[] }
  if (spec.steps.length === 1) {
    report({ answered: m.answers })
    S.menu = null
  } else if (m.step + 1 < spec.steps.length) {
    m.step++
    m.cursor = 0
  } else {
    m.review = true
    m.cursor = 0
  }
  draw()
}

// ---------------------------------------------------------------------------------------------------------------------
// Drawing

const cols = (): number => process.stdout.columns || 80
const rows = (): number => process.stdout.rows || 24
const dim = (s: string): string => `${ESC}[2m${s}${ESC}[22m`
const bold = (s: string): string => `${ESC}[1m${s}${ESC}[22m`
const inverse = (s: string): string => `${ESC}[7m${s}${ESC}[27m`
const grey = (s: string): string => `${ESC}[48;5;238m${s}${ESC}[49m`
const EFFORTS = ["low", "medium", "high", "xhigh", "max"]
const MODELS: Option[] = [
  { label: "Default (recommended)", description: "Use the default model" },
  { label: "Opus", description: "For complex work and everyday tasks" },
  { label: "Fable", description: "For your toughest challenges" },
  { label: "Sonnet", description: "Most efficient for simpler tasks" },
  { label: "Haiku", description: "Fastest for quick answers" },
]

function menuOptions(m: Menu): Option[] {
  const spec = m.spec
  switch (spec.kind) {
    case "permission":
      return [{ label: "Yes" }, { label: "Yes, and don't ask again for this command" }, { label: "No" }]
    case "switch":
      return [{ label: `Yes, switch to ${spec.to ?? "Haiku 5.5"}` }, { label: "No, go back" }]
    case "approval":
      return [{ label: "Yes, proceed (y)" }, { label: "Yes, and don't ask again for these commands (p)" }, { label: "No, and tell Codex what to do differently (esc)" }]
    case "trust":
      return look === "codex" ? [{ label: "Trust and continue" }, { label: "Quit" }] : [{ label: "No, exit" }, { label: `Yes, I trust this ${newTrust() && spec.repository ? "repository" : "folder"}` }]
    case "model":
      return MODELS
    case "effort":
      return EFFORTS.map((label) => ({ label }))
    case "question":
      return m.review ? [{ label: "Submit answers" }, { label: "Cancel" }] : spec.steps[m.step]!.options
  }
}

/** Text cut into rows of `cols` display columns (wide characters count two). */
function wrap(text: string, cols: number): string[] {
  const out: string[] = []
  for (const para of text.split("\n")) {
    let row = ""
    let w = 0
    for (const ch of para) {
      const cw = width(ch)
      if (w + cw > cols) {
        out.push(row)
        row = ""
        w = 0
      }
      row += ch
      w += cw
    }
    out.push(row)
  }
  return out
}

/** Text cut at spaces into rows of `cols` display columns, as Claude Code wraps a menu's labels; a word longer than a row is cut. */
function wrapWords(text: string, cols: number): string[] {
  const out: string[] = []
  let row = ""
  for (const word of text.split(" ")) {
    if (row && width(row) + 1 + width(word) > cols) {
      out.push(row)
      row = ""
    }
    if (!row && width(word) > cols) {
      const parts = wrap(word, cols)
      out.push(...parts.slice(0, -1))
      row = parts.at(-1)!
      continue
    }
    row += (row ? " " : "") + word
  }
  out.push(row)
  return out
}

/** Rows of an option list: the cursor mark, a number, the label wrapped under its own column, the description under it. */
function listRows(opts: Option[], cursor: number, indent: number, numbered: boolean, mark: string, extra: (i: number) => string = () => ""): string[] {
  const out: string[] = []
  opts.forEach((o, i) => {
    const num = numbered ? `${i + 1}. ` : ""
    const lead = " ".repeat(indent) + (i === cursor ? mark : " ") + " "
    const labelCol = lead.length + num.length
    const label = extra(i) + o.label
    const parts = wrapWords(label, Math.max(10, cols() - labelCol))
    out.push(lead + dim(num) + parts[0])
    for (const p of parts.slice(1)) out.push(" ".repeat(labelCol) + p)
    if (o.description) for (const p of wrapWords(o.description, Math.max(10, cols() - labelCol))) out.push(" ".repeat(labelCol) + dim(p))
  })
  return out
}

/** Claude Code 2.1.347's models: the name, then what the row says: short, the rest, the price. */
const MODELS_347 = [
  { label: "Default (recommended)", short: "Use the default model (currently Opus 5.5)", long: "", price: "$4/$20 per Mtok" },
  { label: "Opus", short: "Opus 5.5", long: "For complex work and everyday tasks", price: "$4/$20 per Mtok" },
  { label: "Fable", short: "Fable 5.2", long: "For your toughest challenges", price: "$8/$40 per Mtok" },
  { label: "Sonnet", short: "Sonnet 5.5", long: "Most efficient for simpler tasks", price: "$2/$10 per Mtok" },
  { label: "Haiku", short: "Haiku 5.5", long: "Fastest for quick answers", price: "$0.10/$0.50 per Mtok" },
]

/** Words wrapped to the window, two columns in. */
const para = (text: string, c: number): string[] => wrapWords(text, c - 2).map((r) => "  " + r)

/** The three screens 2.1.347 draws differently. */
function claude347Menu(m: Menu): string[] | null {
  const c = cols()
  const heavy = "▔".repeat(c)
  const spec = m.spec
  const narrow = c < 80
  switch (spec.kind) {
    case "model": {
      const labelW = Math.min(21, c - 28)
      const descCol = 7 + labelW + 4
      const rows: string[] = []
      MODELS_347.forEach((o, i) => {
        const desc = narrow ? o.short : [o.short, o.long, o.price].filter((x) => x).join(" · ")
        const ls = wrapWords(o.label, labelW)
        const ds = wrapWords(desc, c - descCol)
        for (let k = 0; k < Math.max(ls.length, ds.length); k++) {
          const lead = k > 0 ? "       " : `  ${i === m.cursor ? "❯" : " "} ${dim(`${i + 1}.`)} `
          const mark = k === 0 && i === S.model ? "✔" : " "
          rows.push((lead + (ls[k] ?? "").padEnd(labelW) + " " + mark + "  " + (ds[k] ?? "")).trimEnd())
        }
      })
      const focused = MODELS_347[m.cursor]!
      const detail = narrow ? ["", ...para([focused.long, focused.price].filter((x) => x).join(" · "), c)] : []
      const level = EFFORTS[m.effort]!
      return [
        heavy, "  " + bold("Select model"), ...para("Your pick is the default for new sessions. For other models, use --model.", c), "",
        ...rows, ...detail, "",
        `  ◐ ${level[0]!.toUpperCase()}${level.slice(1)} effort${level === "medium" ? " (default)" : ""} ←/→ to adjust`, "",
        ...para((narrow ? "" : "↑/↓ to navigate · ") + "s to use this session only · enter to save · esc to cancel", c).map(dim),
      ]
    }
    case "effort": {
      const words = "low     medium     high     xhigh      max"
      const centres = EFFORTS.map((w) => words.search(new RegExp(`(?<![a-z])${w}(?![a-z])`)) + Math.floor(w.length / 2))
      const bar = "─".repeat(42).split("")
      bar[centres[m.effort]!] = "▲"
      const ultra = `Ultracode  ${S.ultracode ? "on" : "off"}`
      const footer = para("←/→ to adjust · s to use this session only · enter to save · esc to cancel", c).map(dim)
      if (c >= 70) {
        const pad = " ".repeat(19)
        return [heavy, "  " + bold("Effort"), "", pad + "Faster                             Smarter", pad + bar.join("") + "      " + ultra, pad + words + "      tab to toggle", "", "", ...footer]
      }
      return [heavy, "  " + bold("Effort"), "", "  Faster                             Smarter", "  " + bar.join(""), "  " + words, "", "",
        " ".repeat(16) + ultra, " ".repeat(16) + dim("tab to toggle"), "", ...footer]
    }
    case "switch": {
      const to = spec.to ?? "Haiku 5.5"
      return [heavy, "  " + bold("Switch model?"), ...para("Your next response will be slower and use more tokens", c), "",
        ...para(`This conversation is cached for the current model. Switching to ${to} means the full history gets re-read.`, c), "",
        ...listRows(menuOptions(m), m.cursor, 2, true, "❯"), "", dim("  enter to confirm · esc to cancel")]
    }
    default:
      return null
  }
}

function claudeMenu(m: Menu): string[] {
  const c = cols()
  if (S.version !== "2.1.346") {
    const drawn = claude347Menu(m)
    if (drawn) return drawn
  }
  const rule = "─".repeat(c)
  const heavy = "▔".repeat(c)
  const spec = m.spec
  switch (spec.kind) {
    case "permission":
      return [
        rule, ` ${spec.title ?? "Bash command"}`, ` ${spec.what ?? "Remove the old notes"}`, "", "╌".repeat(c), " rm notes.txt", "╌".repeat(c), "",
        " Do you want to proceed?", ...listRows(menuOptions(m), m.cursor, 1, true, "❯"), "", dim(" tab to amend · esc to cancel"),
      ]
    case "trust":
      if (newTrust()) {
        const text = (t: string): string[] => wrapWords(t, c - 1).map((r) => " " + r)
        return [
          rule, " " + bold(`Trust this ${spec.repository ? "repository" : "folder"}?`), ...text(spec.path ?? process.cwd()),
          ...text("Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions"),
          ...listRows(menuOptions(m), m.cursor, 1, false, "❯"), ...text("enter to confirm · esc to cancel").map(dim),
          ...(S.refused ? ["", "Claude Code didn't start because this folder isn't trusted.", "Run claude again and choose Yes, or run it in another folder."] : []),
        ]
      }
      return [
        rule, " Accessing workspace:", "", " /w/orchard", "", " Quick safety check: Is this a project you created or one you trust?", "",
        " Security guide", "", ...listRows(menuOptions(m), m.cursor, 1, false, "❯"), "", dim(" enter to confirm · esc to cancel"),
      ]
    case "model":
      return [
        heavy, "  Select model", "  Your pick is the default for new sessions.", "",
        ...listRows(MODELS.map((o, i) => ({ label: o.label + (i === S.model ? " ✔" : ""), description: o.description! })), m.cursor, 2, true, "❯"),
        "", dim("  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel"),
      ]
    case "effort": {
      const words = "low     medium     high     xhigh      max"
      const centres = EFFORTS.map((w) => words.indexOf(w) + Math.floor(w.length / 2))
      const bar = "─".repeat(42).split("")
      bar[centres[m.effort]!] = "▲"
      return [heavy, "  Effort", "", "     Faster                             Smarter", "     " + bar.join(""), "     " + words, "", "", dim("  ←/→ to adjust · s to use this session only · enter to save · esc to cancel")]
    }
    case "question": {
      const steps = spec.steps
      const tabs = steps.length > 1
        ? "  " + bold("Ask") + "  " + [...steps.map((s) => s.title), "Submit"].map((t, i) => ((m.review ? i === steps.length : i === m.step) ? inverse(` ${t} `) : ` ${t} `)).join(" ")
        : `  ${bold("Ask")} · ${steps[0]!.title}`
      if (m.review) {
        return [rule, tabs, "", "  Review your answers", "", ...steps.map((s, i) => `  ${s.title}: ${[m.answers[i]].flat().join(", ")}`), "", "  Ready to submit your answers?", "",
          ...listRows(menuOptions(m), m.cursor, 2, true, "❯"), "", dim("  ↑/↓ to navigate · enter to select · esc to cancel")]
      }
      const st = steps[m.step]!
      const free = st.options.length
      const optsShown: Option[] = [...st.options, { label: m.typed[m.step] || "Type something else" }]
      const box = (i: number): string => (st.multiple ? `[${m.checked[m.step]![i] ? "✔" : " "}] ` : "")
      const out = [rule, tabs, "", `  ${st.question}`, ...listRows(optsShown, m.cursor <= free ? m.cursor : -1, 2, true, "❯", box)]
      if (st.multiple) out.push(`  ${m.cursor === free + 1 ? "❯" : " "}    ${m.step + 1 < steps.length ? "Next" : "Submit"}`)
      out.push("", dim(`  ↑/↓ to navigate · ${steps.length > 1 ? "←/→ to switch · " : ""}enter to select · esc to cancel`))
      return out
    }
    case "switch":
      return [heavy, "   Switch model?", "   Your next response will be slower and use more tokens", "",
        "   This conversation is cached for the current model. Switching means the full history gets re-read.", "",
        ...listRows(menuOptions(m), m.cursor, 3, true, "❯")]
    case "approval":
      return [rule, " (a Codex menu in Claude's look)"]
  }
}

function codexMenu(m: Menu): string[] {
  const spec = m.spec
  switch (spec.kind) {
    case "approval":
      return ["", "  Would you like to run the following command?", "", "  Reason: Do you want to remove the old notes?", "", "  $ rm notes.txt", "", "",
        ...listRows(menuOptions(m), m.cursor, 0, true, "›"), "", dim("  Press enter to confirm or esc to cancel")]
    case "question": {
      const st = spec.steps[m.step]!
      const w = Math.max(...st.options.map((o) => o.label.length)) + 2
      return ["", `  Question ${m.step + 1}/${spec.steps.length} (${spec.steps.length - m.step} unanswered)`, `  ${st.question}`, "",
        ...st.options.map((o, i) => `  ${i === m.cursor ? "›" : " "} ${i + 1}. ${o.label.padEnd(w)}${o.description ?? ""}`), "",
        dim("  tab to add notes | enter to submit answer | esc to interrupt")]
    }
    case "model":
      return ["", "  Select Model and Effort", "", ...MODELS.map((o, i) => `${i === m.cursor ? "›" : " "} ${i + 1}. ${(o.label + (i === S.model ? " (current)" : "")).padEnd(36)}${o.description}`), "", dim("  enter select · esc back")]
    case "trust":
      return ["> You are in /w/orchard", "", "  Trust this folder?", "", ...menuOptions(m).map((o, i) => `${i === m.cursor ? "›" : " "} ${i + 1}. ${o.label}`), "", dim(" Enter to confirm · Esc to cancel")]
    default:
      return ["  (a Claude menu in Codex's look)"]
  }
}

function claudeScreen(): { rows: string[]; cursor: [number, number] } {
  const c = cols()
  const rule = "─".repeat(c)
  const top = [bold(" ✻ Claude Code") + dim(" (a stand-in for tests)"), "", ...S.history.flatMap((h) => ["", h])]
  if (S.menu) {
    const heavy = "▔".repeat(c)
    // The ordinary look draws the light rule over what a command opens; the rest of the dialog is the same.
    const menu = claudeMenu(S.menu).map((r) => (S.looks === "ordinary" && r === heavy ? rule : r))
    return { rows: [...top, "", ...menu], cursor: [-1, 0] }
  }
  const bottom: string[] = []
  if (S.working) {
    const secs = Math.floor((Date.now() - S.workStarted) / 1000)
    bottom.push(`✻ ${S.workWord}… (${secs}s · ↓ 12 tokens)`, "")
    for (const q of S.queued) bottom.push(dim(`  ⎿  ${q}`))
  }
  bottom.push(rule)
  const prefix = S.box.startsWith("!") ? "!" : "❯"
  const words = S.box.startsWith("!") ? S.box.slice(1).replace(/^ /, "") : S.box
  const boxRows = words ? wrap(words, c - 2) : [""]
  boxRows.forEach((r, i) => bottom.push((i === 0 ? prefix + NBSP : "  ") + r))
  if (!words) bottom[bottom.length - 1] = prefix + NBSP + dim('Try "list the pear trees by age"')
  const boxEnd = bottom.length - 1
  bottom.push(rule)
  const footerForMode: Record<string, string> = { manual: "⏸ manual mode on", acceptEdits: "⏵⏵ accept edits on", plan: "⏸ plan mode on", auto: "⏵⏵ auto mode on", bypassPermissions: "⏵⏵ bypass permissions on" }
  const footer = `  ${footerForMode[S.mode]}${S.working ? " · esc to interrupt" : " · ? for shortcuts"}`
  if (S.looks === "ordinary") {
    // The effort at the right end of the mode's row, or right-aligned on a row of its own under it when they don't both fit.
    const effort = `◐ ${EFFORTS[S.effort]} · /effort`
    if (width(footer) + 1 + width(effort) <= c) bottom.push(footer + " ".repeat(c - width(footer) - width(effort)) + effort)
    else bottom.push(footer, " ".repeat(Math.max(0, c - width(effort))) + effort)
  } else bottom.push(footer)
  const lastWidth = words ? width(boxRows[boxRows.length - 1]!) : 0
  return { rows: [...top, "", ...bottom], cursor: [boxEnd - bottom.length, 2 + lastWidth] }
}

function codexScreen(): { rows: string[]; cursor: [number, number] } {
  const top = [`  >_ OpenAI Codex ${dim("(a stand-in for tests)")}`, "", ...S.history.flatMap((h) => ["", grey(h)])]
  if (S.menu) return { rows: [...top, ...codexMenu(S.menu)], cursor: [-1, 0] }
  const bottom: string[] = []
  if (S.working) bottom.push(`• ${bold("Working")} (${Math.floor((Date.now() - S.workStarted) / 1000)}s • esc to interrupt)`, "")
  const prefix = S.box.startsWith("!") ? "!" : "›"
  const words = S.box.startsWith("!") ? S.box.slice(1).replace(/^ /, "") : S.box
  const boxRows = words ? wrap(words, cols() - 2) : [""]
  boxRows.forEach((r, i) => bottom.push((i === 0 ? bold(prefix) + " " : "  ") + r))
  if (!words) bottom[bottom.length - 1] = bold(prefix) + " " + dim("Ask Codex to do anything")
  const boxEnd = bottom.length - 1
  bottom.push("", `  GPT-5.5 default · /w/orchard`, S.working ? dim("  tab to queue message") : dim(`  ? for shortcuts${S.mode === "plan" ? "          Plan mode (shift+tab to cycle)" : ""}`))
  const lastWidth = words ? width(boxRows[boxRows.length - 1]!) : 0
  return { rows: [...top, "", ...bottom], cursor: [boxEnd - bottom.length, 2 + lastWidth] }
}

/** The columns a text takes: East Asian wide characters and pictures two each (Unicode Standard Annex #11). */
function width(s: string): number {
  let w = 0
  for (const ch of s.replace(/\x1b\[[0-9;]*m/g, "")) w += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{1f300}-\u{1faff}]/u.test(ch) ? 2 : 1
  return w
}

let drawTimer: NodeJS.Timeout | undefined
function draw(): void {
  const r = rows()
  const scr = S.shown ? { rows: S.shown, cursor: [-1, 0] as [number, number] } : look === "codex" ? codexScreen() : claudeScreen()
  // The screen's bottom rows, as a full-screen program draws them.
  const all = scr.rows.slice(-r)
  while (all.length < r) all.unshift("")
  const cursorRow = scr.cursor[0] < 0 ? r + scr.cursor[0] : scr.cursor[0]
  const paint = (from: number, to: number): string => {
    let s = ""
    for (let i = from; i < to; i++) s += `${ESC}[${i + 1};1H${ESC}[2K${all[i]}`
    return s
  }
  const cursor = S.menu ? `${ESC}[?25l` : `${ESC}[?25h${ESC}[${cursorRow + 1};${scr.cursor[1] + 1}H`
  const open = S.sync ? `${ESC}[?2026h` : ""
  const close = S.sync ? `${ESC}[?2026l` : ""
  if (S.halfMs > 0) {
    const half = Math.floor(r / 2)
    process.stdout.write(open + paint(0, half))
    setTimeout(() => process.stdout.write(paint(half, r) + cursor + close), S.halfMs)
    return
  }
  process.stdout.write(open + paint(0, r) + cursor + close)
}

// A working spinner redraws each second, like the real ones.
setInterval(() => {
  if (S.working && !S.menu) draw()
}, 1000).unref()

process.stdout.on("resize", () => {
  report({ size: { cols: cols(), rows: rows() } })
  clearTimeout(drawTimer)
  drawTimer = setTimeout(draw, 10)
})
process.on("SIGHUP", () => process.exit(129))

process.stdout.write(`${ESC}[?1049h${ESC}[?2004h${ESC}[>1u`)
// FAKE_SILENT: draws nothing until told (an agent still starting).
if (!process.env.FAKE_SILENT) draw()
