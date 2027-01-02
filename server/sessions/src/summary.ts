/**
 * The summary and the activity of one session, whole, from what the watcher knows. Every free text passes the guards
 * here (VS-17): names, last words, questions, what it is doing, helpers' purposes, to-do items, commands, menus.
 */
import { basename } from "node:path"
import type {
  SessionSummary, SessionActivity, HelperActivity, ShortText, TerminalMenu, Caution, SessionMove, QueuedMessage,
  RepoFacts, StartedBy, SealedLook, LeftWork, SealedCopy, SealedFinish,
} from "../../codec/src/index.ts"
import { blockedDigest, hasHiddenCharacters, writeEvent } from "../../codec/src/index.ts"
import { readInPlaceOf, type InPlaceOf } from "../../../contract/ts/turned.ts"
import { SEALED_MOST_MINUTES, sealedImages } from "../../../contract/ts/reach.ts"
import { readSealedRoom } from "../../../contract/ts/room.ts"
import type { AgentKind, Said, SaidHelper } from "./ports.ts"
import type { Parts } from "./sessions.ts"
import type { Decided } from "./decide.ts"
import { guard, guardPlain, shownName } from "./guard.ts"
import {
  ANSWERED_ALONE_MOST, ASKS_MOST, BLOCKED_WHAT_MOST, CANT_TELL_LISTED_FOR, FINDINGS_MOST, HELD_OFF_MOST, HELPER_SILENT_FOR, HELPERS_SHOWN, LEFT_OUT_MOST, LENGTHS, MODEL_ID_MOST, MENU_CHOICES_MOST, MENU_STEPS_MOST, QUEUE_MOST, REFUSED_MOST, ROOM_MOST,
  SET_ASIDE_MOST, WORKFLOWS_SHOWN, WRITE_FOLDERS_MOST,
} from "./limits.ts"
import { fits, finishOf, isObj, mayReachOf, reachedOf, reachOf, triedOf } from "./reach.ts"
import { howToStop, NAMELESS } from "./says.ts"

export type Place = "background_job" | "outside_terminal" | "own_terminal" | "server"

/** Everything a summary is made from. */
export interface SummaryInput {
  id: string
  agent: AgentKind
  said?: Said
  parts: Partial<Parts>
  decided: Decided
  place: Place
  folder?: string
  /** Names from elsewhere: Claude Code's process file or job (`name`, `nameSource`), the job's first prompt. */
  otherName?: { text: string; source: "agent" | "first_message" | "given" }
  /** What a command started it with: before its first message, which begins with the server's own words. */
  task?: string
  shortId: string
  folderAccess: "ask_first" | "closed" | "open"
  /** Whether the main process (or anything carrying the session) is alive: decides "running" vs "can't tell". */
  alive: boolean | undefined
  stirredAt: number
  /** Since when it stands still for the person. */
  waitsSince?: number
  /** It stands on the list only for what it started. */
  over?: boolean
  turn?: { startedAt: number; waitedSeconds: number; waitingSince?: number }
  workingWord?: string
  jobId?: string
  agentBehind: boolean
  pullRequests?: SessionSummary["pullRequests"]
  cameFrom?: { sessionId: string; how: SessionMove["how"] }
  continuedAs?: SessionMove
  /** The name asked for and not taken yet. */
  pendingName?: string
  now: number
  /** When the main process was last known to be alive (for helpers and commands). */
  lastAliveAt?: number
  // ---- Each absent when not known.
  startedBy?: StartedBy
  startedAt?: number
  agentSeconds?: number
  repo?: RepoFacts
  /** The account whose folder it runs with. `removed`: it is off the list of accounts. */
  account?: { accountId: string; name: string; removed?: boolean }
  /** The configuration folder to name when somebody stops it by hand: an added account's. */
  configDir?: string
  /** How many calls to MCP servers run now. Absent: not known. */
  callsOut?: SessionSummary["callsOut"]
  /** What it waits for, by kind. Absent: not known. */
  awaited?: SessionSummary["awaited"]
  /** The isolated part, guarded already. Not given: made from `parts.sealed`. */
  sealed?: Parts["sealed"]
}

/**
 * Claude Code's and Codex's own words for how freely they act, in the contract's words. Codex says two things, the approval
 * policy and the sandbox; anything not known is said as the most careful thing it may be taken for: `ask`.
 */
export function cautionOf(agent: AgentKind, mode: string | undefined): Caution {
  if (mode === undefined) return "ask"
  const m = mode.toLowerCase()
  if (agent === "claude_code") {
    switch (m) {
      case "default":
      case "manual":
        return "ask"
      case "plan":
        return "plan_first"
      case "acceptedits":
        return "accept_edits"
      case "auto":
        return "own_judgement"
      case "dontask":
        return "refuse_unasked"
      case "bypasspermissions":
        return "skip_asking"
      default:
        return "ask"
    }
  }
  const never = /\bnever\b/.test(m)
  if (/danger-full-access|dangerfullaccess|full[-_ ]access|yolo/.test(m) && (never || /yolo/.test(m))) return "skip_asking"
  if (never) return "refuse_unasked"
  if (/workspace-write|workspacewrite/.test(m) && /on-request|onrequest/.test(m)) return "accept_edits"
  return "ask"
}

/** A model's id as a person reads it, e.g. `claude-opus-5-5` → `Opus 5.5`. */
export function modelLabel(id: string): string {
  const m = /^claude-(fable|haiku|opus|sonnet)-(\d+)(?:-(\d+))?/i.exec(id)
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}${m[3] !== undefined && m[3].length <= 2 ? `.${m[3]}` : ""}`
  return id.slice(0, LENGTHS.model)
}

const DEFAULT_PROVIDER = {
  claude_code: { id: "subscription", name: "Claude subscription" },
  codex: { id: "subscription", name: "ChatGPT subscription" },
} as const

/**
 * The name and where it came from (V-1): one the person gave, wherever it is written down, stands above a title the agent made; then the first
 * real message, a bare command.
 */
export function nameOf(i: Pick<SummaryInput, "otherName" | "said" | "task">): { text: ShortText; source: "agent" | "command" | "first_message" | "given" } {
  const says = <N extends { text: string }>(n: N | undefined): N | undefined => (n && n.text.trim() !== "" ? n : undefined)
  const [title, other] = [says(i.said?.title), says(i.otherName)]
  const name = title?.source !== "given" && other?.source === "given" ? other : title
  if (name) return { text: guard(name.text, LENGTHS.name), source: name.source as "agent" | "given" }
  if (i.task !== undefined) return { text: guard(i.task, LENGTHS.name), source: "first_message" }
  if (i.said?.firstMessage && i.said.firstMessage.trim() !== "") return { text: guard(i.said.firstMessage, LENGTHS.name), source: "first_message" }
  if (other) return { text: guard(other.text, LENGTHS.name), source: other.source }
  if (i.said?.openedWith && i.said.openedWith.trim() !== "") return { text: guard(i.said.openedWith, LENGTHS.name), source: "command" }
  return { text: guard(NAMELESS.session, LENGTHS.name), source: "agent" }
}

export function guardShort(s: ShortText, max: number): ShortText {
  const g = guard(s.text, max)
  return { text: g.text, cut: g.cut || s.cut, covered: g.covered || s.covered, cleaned: g.cleaned || s.cleaned }
}

const BLOCKED_CHOICES = ["once", "this_session", "always", "leave"]

/**
 * What was blocked goes on whole, under the digest a press will name (TS-25): nothing in it may be altered here. One
 * that isn't right (hidden characters, another digest, a choice nobody knows, no way to leave it) can't be offered: the
 * person is told to open the terminal.
 */
function blockedMenu(m: Extract<TerminalMenu, { kind: "allow_blocked" }>, noInternet: boolean): TerminalMenu {
  const right =
    m.what.length <= BLOCKED_WHAT_MOST && !hasHiddenCharacters(m.what) && m.digest === blockedDigest(m.what, m.blockedBy as string) &&
    ["own_judgement", "network_rule"].includes(m.blockedBy as string) &&
    m.choices.includes("leave") && new Set(m.choices).size === m.choices.length && m.choices.every((c) => BLOCKED_CHOICES.includes(c as string))
  if (!right) return { kind: "unreadable", showingId: m.showingId }
  return { kind: "allow_blocked", showingId: m.showingId, what: m.what, cleaned: m.cleaned, blockedBy: m.blockedBy, choices: noInternet ? ["leave"] : [...m.choices], digest: m.digest }
}

/**
 * A menu read from a screen, with every text guarded again. `noInternet`: of an isolated session that has none, where a blocked prompt can only be
 * left (TS-48).
 */
export function guardMenu(menu: TerminalMenu, noInternet = false): TerminalMenu {
  if (menu.kind === "allow_blocked") return blockedMenu(menu, noInternet)
  if (menu.kind !== "choices") return { kind: menu.kind, showingId: menu.showingId }
  const out: TerminalMenu = {
    kind: "choices",
    showingId: menu.showingId,
    question: guardShort(menu.question, LENGTHS.question),
    options: menu.options.slice(0, MENU_CHOICES_MOST).map((o) => {
      const opt: { label: ShortText; description?: ShortText; current: boolean; checked?: boolean } = { label: guardShort(o.label, LENGTHS.choice), current: o.current }
      if (o.description) opt.description = guardShort(o.description, LENGTHS.lastWords)
      if (o.checked !== undefined) opt.checked = o.checked
      return opt
    }),
    multiple: menu.multiple,
    more: menu.more || menu.options.length > MENU_CHOICES_MOST,
  }
  if (menu.steps) out.steps = { index: menu.steps.index, titles: menu.steps.titles.slice(0, MENU_STEPS_MOST).map((t) => guardPlain(t, LENGTHS.name)) }
  return out
}

export function controlOf(place: Place): "runs" | "types" | "watches" {
  return place === "own_terminal" ? "types" : place === "server" ? "runs" : "watches"
}

/**
 * How many commands were left running, and of how many nobody can tell because the program that owned them has gone (V-29): those only for
 * a day. What each is, the conversations' piece says.
 */
function commandCounts(i: Pick<SummaryInput, "alive" | "lastAliveAt" | "now" | "said">): SessionSummary["backgroundCommands"] {
  const left = (i.said?.backgroundCommands ?? []).filter((c) => !c.ended)
  if (i.alive !== false) return { running: left.length, cantTell: 0 }
  return { running: 0, cantTell: left.filter((c) => i.now - (i.lastAliveAt ?? c.startedAt ?? i.now) <= CANT_TELL_LISTED_FOR).length }
}

export function buildSummary(i: SummaryInput): SessionSummary {
  const said = i.said
  const p = i.parts
  const folder = i.folder ?? said?.folder ?? ""
  const sealed = i.sealed ?? (p.sealed && sealedOf(p.sealed))
  const s: SessionSummary = {
    id: i.id,
    agent: i.agent,
    name: nameOf(i),
    project: { folder, name: folder === "" ? "" : guardPlain(basename(folder) || folder, LENGTHS.project), folderAccess: i.folderAccess },
    shortId: i.shortId,
    place: i.place,
    control: controlOf(i.place),
    // An isolated one is started to ask nothing and can't be told otherwise (DESIGN §10.13); its own conversation doesn't always say so.
    caution: p.caution ?? (sealed ? "skip_asking" : cautionOf(i.agent, said?.mode)),
    provider: p.provider ? { id: p.provider.id, name: shownName(p.provider.name, LENGTHS.provider) } : { ...DEFAULT_PROVIDER[i.agent] },
    state: stateOf(i.decided),
    asks: p.asks ? p.asks.slice(0, ASKS_MOST) : [],
    queue: p.queue ? p.queue.slice(0, QUEUE_MOST).map(queuedOf) : [],
    refusedCalls: Math.max(0, Math.min(REFUSED_MOST, Math.floor(p.refusedCalls ?? 0))),
    backgroundCommands: commandCounts(i),
    stirredAt: Math.max(0, Math.round(i.stirredAt)),
    ...(i.waitsSince !== undefined && i.decided.kind === "asks_you" ? { waitsSince: i.waitsSince } : {}),
    ...(i.over ? { over: true } : {}),
    canStop: i.place === "own_terminal" || i.place === "server",
    agentBehind: i.agentBehind,
  }
  if (i.pendingName !== undefined) s.pendingName = shownName(i.pendingName, LENGTHS.name)
  if (said?.model && said.model.length <= MODEL_ID_MOST) s.model = { id: said.model, label: modelLabel(said.model) }
  if (said?.effort) s.effort = said.effort.slice(0, LENGTHS.effort)
  if (sealed) s.sealed = asSeen(sealed, i)
  if (i.decided.kind === "asks_you" && i.decided.by === "menu" && i.decided.menu !== undefined) {
    const menu = i.decided.menu === "unreadable" ? undefined : guardMenu(i.decided.menu, sealed?.less?.network === "maker_only")
    // Whatever the terminals call it: the same as long as it stands (PROTOCOL §11.17).
    s.menu = menu === undefined || menu.kind === "unreadable" ? { kind: "unreadable", showingId: `unreadable-${i.shortId}` } : menu
  }
  if (i.pullRequests) s.pullRequests = i.pullRequests
  // Its own turn is over: at rest, or at work only for what it waits for. A question asked in words ends the turn like any other last words.
  const answered = i.decided.kind === "at_rest" || (i.decided.kind === "under_way" && i.decided.because !== "main") || (i.decided.kind === "asks_you" && i.decided.by === "question_in_words")
  // Also beside a question that is open after the turn: it is what has to be answered first (`something_first`, `answer`). An isolated session that
  // has ended has none: why stands in the state (PROTOCOL §11.1).
  if (p.stop && s.sealed?.overBecause === undefined && (answered || (i.decided.kind === "asks_you" && !i.decided.turnOpen))) s.stop = p.stop
  if (answered && said?.lastWords && said.lastWords.text.trim() !== "") s.lastWords = guard(said.lastWords.text, LENGTHS.lastWords)
  if (said?.lastReadableAt !== undefined) s.lastReadableAt = Math.max(0, Math.round(said.lastReadableAt))
  if (i.turn) {
    s.turn = { startedAt: Math.max(0, Math.round(i.turn.startedAt)), waitedSeconds: Math.max(0, Math.floor(i.turn.waitedSeconds)) }
    if (i.turn.waitingSince !== undefined) s.turn.waitingSince = Math.max(0, Math.round(i.turn.waitingSince))
  }
  if (i.workingWord !== undefined && i.decided.kind === "under_way") s.workingWord = guardPlain(i.workingWord, LENGTHS.workingWord)
  if (p.canEditQueued !== undefined) s.canEditQueued = p.canEditQueued
  // One that stood in a helper's place has ended with its answer: there is no turn of its own any more, and no terminal to go to.
  const overInPlace = sealed?.inPlaceOf !== undefined && sealed.overBecause !== undefined
  if (overInPlace) s.canStop = false
  // A job of an added account is only known in that account's folder.
  else if (!s.canStop) s.howToStop = howToStop({ job: i.place === "background_job", jobId: i.jobId, folder: i.configDir })
  if (i.continuedAs) s.continuedAs = i.continuedAs
  if (i.cameFrom) s.cameFrom = i.cameFrom
  if (p.goOnSwitch !== undefined) s.goOnSwitch = p.goOnSwitch
  if (i.startedBy) s.startedBy = i.startedBy
  if (i.startedAt !== undefined && Number.isFinite(i.startedAt) && i.startedAt >= 0) s.startedAt = Math.round(i.startedAt)
  if (i.agentSeconds !== undefined) s.agentSeconds = i.agentSeconds
  if (i.repo) s.repo = i.repo
  if (modelFromOk(p.modelFrom)) s.modelFrom = p.modelFrom
  if (i.callsOut) s.callsOut = i.callsOut
  if (i.awaited) s.awaited = i.awaited
  // Shut in, or on another provider: neither has an account to show.
  if (i.account && !sealed && s.provider.id === "subscription") {
    const account = accountForPhone(i.account)
    if (account) s.account = account
  }
  return s
}

/** An account as a card shows it; undefined for one that can't be shown. */
function accountForPhone(a: { accountId: string; name: string; removed?: boolean }): SessionSummary["account"] {
  const name = shownName(a.name, LENGTHS.account)
  return name.trim() !== "" && /^[A-Za-z0-9_-]{1,64}$/.test(a.accountId) ? { accountId: a.accountId, name, ...(a.removed === true ? { removed: true as const } : {}) } : undefined
}

/** Whether a queued message's schedule can be named; an id that can't be right isn't worth the whole card. */
export function scheduleIdOk(q: QueuedMessage): boolean {
  return q.scheduleId === undefined || (typeof q.scheduleId === "string" && q.scheduleId.length > 0 && q.scheduleId.length <= LENGTHS.ownId)
}

/** Whether it says which provider: without that, saying nothing would be saying "the agent's own". */
export function providerOk(v: unknown): boolean {
  const p = v as { id?: unknown; name?: unknown } | null | undefined
  return typeof p?.id === "string" && p.id !== "" && typeof p.name === "string"
}

/** Whether the word for where the model comes from is one the contract has. */
export function modelFromOk(v: unknown): v is "by_hand" | "standard" {
  return v === "standard" || v === "by_hand"
}

function queuedOf(q: QueuedMessage): QueuedMessage {
  if (scheduleIdOk(q)) return q
  const { scheduleId: _bad, ...rest } = q
  return rest
}

const LEFT_KINDS = ["in_folder", "kept", "not_kept", "nothing_left"]
const LOOK_WHY = ["server_stopped", "time", "too_many_files", "unreadable"]

/**
 * The isolated part as it was handed in, its paths and words with nothing hidden in them (NS-5), and its look
 * never better than it was (NS-20): `found` without a finding, or stopped for a reason nobody knows, is `incomplete`; a
 * look of an unknown kind is left out, which says "not known".
 *
 * The same for the copy's folder and branches, what became of its work (an unknown
 * kind is left out: not looked at yet, never "nothing left"), and the questions answered alone, whose words are the agent
 * program's (TS-14): the newest ten.
 *
 * The same for what it asked in whose place it stands, what it reaches, reached and how it ends (`reach.ts`). Whatever still can't be sent costs only its own field;
 * `bad` is told which, by name.
 */
export function sealedOf(p: Sealed, bad: (field: string) => void = () => {}): Sealed {
  const reach = reachOf(p.network, p.less)
  if (!reach.whole) bad("less")
  const { less: _l, tried, reached, finish, finishesAt, moreMinutes, browser, preset, mayReach, overBecause, image, inPlaceOf, room, makerUnread, heldOff, ...rest } = p as Sealed & { image?: unknown }
  const out: Sealed = { ...rest, network: reach.network, setAside: (Array.isArray(p.setAside) ? p.setAside : []).filter(setAsideOk).slice(0, SET_ASIDE_MOST).map((f) => ({ ...f, id: shownName(f.id, LENGTHS.commandId), path: shownName(f.path, LENGTHS.path), why: shownName(f.why, LENGTHS.findingSays) })) }
  if (Array.isArray(p.writeFolders)) out.writeFolders = p.writeFolders.slice(0, WRITE_FOLDERS_MOST).map((f) => (typeof f === "string" ? shownName(f, LENGTHS.path) : f))
  if (isObj(p.copy)) out.copy = copyOf(p.copy, bad)
  if (Array.isArray(p.answeredAlone)) {
    out.answeredAlone = p.answeredAlone.slice(-ANSWERED_ALONE_MOST).filter((a) => isObj(a) && isText(a.question) && isText(a.choice)).map((a) => ({ ...a, question: guardShort(a.question, LENGTHS.question), choice: guardShort(a.choice, LENGTHS.choice) }))
  }
  if (p.leftWork) {
    const left = p.leftWork as LeftWork
    if (!LEFT_KINDS.includes(left.kind)) delete out.leftWork
    else if (left.kind === "not_kept") out.leftWork = { ...left, says: shownName(String(left.says), LENGTHS.leftSays) }
    else if (left.kind === "kept" && left.leftOut !== undefined) {
      const { leftOut, ...kept } = left
      out.leftWork = Array.isArray(leftOut) ? { ...kept, leftOut: leftOut.filter((f) => typeof f === "string").slice(0, LEFT_OUT_MOST).map((f) => shownName(f, LENGTHS.path)) } : kept
    }
  }
  delete out.look
  const l = p.look as SealedLook | undefined
  switch (l?.kind) {
    case "looking":
    case "nothing_found":
      out.look = l
      break
    case "found":
    case "incomplete": {
      const findings = (Array.isArray(l.findings) ? l.findings : []).filter((f) => isObj(f) && typeof f.path === "string" && typeof f.says === "string").slice(0, FINDINGS_MOST).map((f) => ({ ...f, path: shownName(f.path, LENGTHS.path), says: shownName(f.says, LENGTHS.findingSays), ...(typeof f.fileId === "string" ? { fileId: shownName(f.fileId, LENGTHS.commandId) } : {}) }))
      if (l.kind === "found" && findings.length > 0) out.look = { kind: "found", findings, at: l.at }
      else out.look = { kind: "incomplete", why: l.kind === "incomplete" && LOOK_WHY.includes(l.why as string) ? l.why : "unreadable", findings, at: l.at }
      break
    }
  }
  // What it reaches and reached.
  const put = <K extends keyof Sealed>(k: K, given: unknown, v: Sealed[K] | undefined) => {
    if (v !== undefined) out[k] = v
    else if (given !== undefined) bad(k)
  }
  put("less", undefined, reach.less)
  if (reach.less?.network === "maker_only") put("tried", tried, triedOf(tried))
  if (reach.less?.network === "places") put("mayReach", mayReach, mayReachOf(mayReach))
  put("reached", reached, reachedOf(reached))
  // How it ends. What is still to come is only said of one that hasn't ended (TS-67); that it ended counts more than what was chosen.
  put("finish", finish, finishOf(finish))
  put("image", image, (sealedImages as readonly unknown[]).includes(image) ? (image as Sealed["image"]) : undefined)
  put("browser", browser, typeof browser === "boolean" ? browser : undefined)
  put("preset", preset, typeof preset === "string" && preset.trim() !== "" ? shownName(preset, LENGTHS.preset) : undefined)
  put("overBecause", overBecause, ENDED_BY.includes(overBecause as string) ? overBecause : undefined)
  put("room", room, roomOf(room))
  // Said only where it is so, and only of one that reaches nobody else (PROTOCOL §11.19).
  if (makerUnread === true && reach.less?.network === "maker_only") out.makerUnread = true
  const held = Array.isArray(heldOff) ? heldOff.filter((n) => typeof n === "string" && n.trim() !== "").slice(0, HELD_OFF_MOST).map((n) => shownName(n, LENGTHS.heldOff)) : []
  if (held.length > 0) out.heldOff = held
  put("inPlaceOf", inPlaceOf, inPlaceOfOf(inPlaceOf, out.overBecause !== undefined))
  const never = (out.finish as SealedFinish | undefined)?.kind === "never"
  if (out.overBecause === "finished" && never) delete out.finish
  if (out.overBecause === undefined) {
    if (!never) put("finishesAt", finishesAt, isWhole(finishesAt) ? finishesAt : undefined)
    if (isWhole(out.endsAt)) put("moreMinutes", moreMinutes, isWhole(moreMinutes) && moreMinutes <= SEALED_MOST_MINUTES ? moreMinutes : undefined)
  }
  return taken(out, bad)
}

type Sealed = Parts["sealed"]
const ENDED_BY = ["broke", "computer_full", "finished", "gave_way", "memory_used_up", "nobody_waited", "room_used_up", "stopped", "time_up"]

/** What it may take and has taken: the folders are named by the session itself (TS-27). */
function roomOf(v: unknown): Sealed["room"] | undefined {
  if (!isObj(v) || !Array.isArray(v.most)) return undefined
  const most = v.most.filter((m) => isObj(m) && isText(m.where)).slice(0, ROOM_MOST).map((m) => ({ ...m, where: guardShort(m.where, LENGTHS.where) }))
  const stops = isObj(v.memoryStops) && isText(v.memoryStops.program) ? { memoryStops: { ...v.memoryStops, program: guardShort(v.memoryStops.program, LENGTHS.program) } } : {}
  const { memoryStops: _m, ...rest } = v
  const said = { ...rest, most, ...stops }
  return fits(readSealedRoom, said) ? (said as Sealed["room"]) : undefined
}

/** In whose place it stands: the asking agent's words for it are a session's words (TS-27). Whom it still runs for is only said until it ended. */
function inPlaceOfOf(v: unknown, ended: boolean): InPlaceOf | undefined {
  if (!isObj(v) || !isText(v.askedAs)) return undefined
  const out: Record<string, unknown> = { askedAs: guardShort(v.askedAs, LENGTHS.purpose) }
  if (typeof v.helperType === "string" && v.helperType.trim() !== "") out.helperType = shownName(v.helperType, LENGTHS.helperType)
  if (typeof v.askedBy === "string" && v.askedBy !== "" && shownName(v.askedBy, LENGTHS.id) === v.askedBy) out.askedBy = v.askedBy
  for (const [k, value] of [["waits", ended ? undefined : v.waits], ["given", v.given]] as const) {
    if (value !== undefined && fits(readInPlaceOf, { ...out, [k]: value })) out[k] = value
  }
  return fits(readInPlaceOf, out)
}

const isWhole = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0
const isText = (v: unknown): v is ShortText => isObj(v) && typeof v.text === "string"
const setAsideOk = (f: unknown) => isObj(f) && typeof f.id === "string" && typeof f.path === "string" && typeof f.why === "string" && isWhole(f.at)

function copyOf(c: SealedCopy, bad: (field: string) => void): SealedCopy {
  const branch = (b: unknown) => (typeof b === "string" ? shownName(b, LENGTHS.branch) : (b as undefined))
  const out: SealedCopy = { ...c, real: typeof c.real === "string" ? shownName(c.real, LENGTHS.path) : c.real }
  if (c.beganOnBranch !== undefined) out.beganOnBranch = branch(c.beganOnBranch)
  if (isObj(c.brought)) {
    out.brought = { ...c.brought }
    if (c.brought.branch !== undefined) out.brought.branch = branch(c.brought.branch)
  }
  if (c.pushed !== undefined) {
    // Shown as it is or not at all: a place or a branch made clean would be another one (TS-72, TS-73). A page elsewhere costs only itself.
    const right = (pushed: unknown) => refusedAt({ network: "internet_only", setAside: [], copy: { real: "/", beganAtCommit: "0".repeat(40), pushed } as SealedCopy }) === undefined
    delete out.pushed
    if (right(c.pushed)) out.pushed = c.pushed
    else {
      bad("copy.pushed")
      const { pull: _p, ...branchOnly } = isObj(c.pushed) ? c.pushed : ({} as Partial<NonNullable<SealedCopy["pushed"]>>)
      if (right(branchOnly)) out.pushed = branchOnly as SealedCopy["pushed"]
    }
  }
  return out
}

/** A card with nothing on it but the isolated part, for asking the codec whether it takes that. */
const BARE: SessionSummary = {
  id: "s", agent: "claude_code", name: { text: { text: "s", cut: false, covered: false, cleaned: false }, source: "agent" }, project: { folder: "", name: "", folderAccess: "closed" },
  shortId: "s", place: "server", control: "runs", caution: "ask", provider: { id: "subscription", name: "s" }, state: { kind: "at_rest", outcome: "done" }, asks: [], queue: [],
  refusedCalls: 0, backgroundCommands: { running: 0, cantTell: 0 }, stirredAt: 0, canStop: true, agentBehind: false,
}

/** Which field of it the codec's writer wouldn't send, or undefined when it takes it all. */
function refusedAt(sealed: Sealed): string | undefined {
  try {
    writeEvent({ type: "session_changed", seq: 1, session: { ...BARE, sealed } })
    return undefined
  } catch (e) {
    return /^\$\.session\.sealed\.([A-Za-z]+)/.exec((e as { path?: string }).path ?? "")?.[1] ?? "sealed"
  }
}

/** Of its two lists of files only the entries go that can't be sent, and then the look isn't whole (NS-20). False: that isn't it, or nothing is gained by it. */
function oneByOne(out: Sealed, field: string): boolean {
  const passes = (some: Partial<Sealed>): boolean => refusedAt({ network: "home_network", setAside: [], ...some } as Sealed) === undefined
  const look: Record<string, unknown> = isObj(out.look) ? { ...out.look } : {}
  const at = isWhole(look.at) ? look.at : undefined
  const short = (findings: unknown[]): SealedLook => ({ kind: "incomplete", why: "unreadable", findings, at }) as SealedLook
  const found = Array.isArray(look.findings) ? (look.findings as unknown[]) : []
  if (field === "look" && at !== undefined) {
    const kept = found.filter((f) => passes({ look: short([f]) }))
    if (kept.length === found.length) return false
    out.look = short(kept)
    return true
  }
  if (field !== "setAside") return false
  const kept = out.setAside.filter((f) => passes({ setAside: [f] }))
  if (kept.length === out.setAside.length) return false
  out.setAside = kept
  if (at !== undefined && ["found", "nothing_found"].includes(String(look.kind))) out.look = short(found)
  return true
}

/** Drops what the codec would refuse, one field after another, since the card is worth more than any one of them. */
function taken(sealed: Sealed, bad: (field: string) => void): Sealed {
  const out = Object.fromEntries(Object.entries(sealed).filter(([, v]) => v !== undefined)) as Sealed & Record<string, unknown>
  for (let field = refusedAt(out); field !== undefined; field = refusedAt(out)) {
    bad(field)
    if (oneByOne(out, field)) continue
    if (field === "network" || field === "setAside" || !(field in out)) return { network: reachOf(out.network, out.less).network === "less" ? "home_network" : out.network, setAside: [] }
    delete out[field]
    if (field === "less") out.network = "home_network"
  }
  return out
}

/**
 * One isolated part from its three sources: the record on disk, what the parts that run it hand in, which stands before the
 * record field by field, and what changes while it runs. Its reach goes as one thing: a piece that knows nothing of `less` doesn't take
 * away what the record says of it, since that was written before the start and never changes.
 */
export function joinSealed(record: Sealed | undefined, part: Sealed | undefined, run: Parts["sealedRun"] | undefined): Sealed | undefined {
  if (!record && !part) return undefined
  const said = <T extends object>(o: T | undefined): Partial<T> => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>
  const out = { ...said(record), ...said(part) } as Sealed
  if (record && part) {
    if (part.less === undefined && record.network === "less") out.network = record.network
    if (record.copy && part.copy) out.copy = { ...said(record.copy), ...said(part.copy) } as SealedCopy
  }
  for (const k of ["finishesAt", "inPlaceOf", "makerUnread", "moreMinutes", "reached", "room", "tried"] as const) if (run?.[k] !== undefined) Object.assign(out, { [k]: run[k] })
  return out
}

/** What the session is seen to do stands before what was said of its end: at work it doesn't end soon, and hasn't ended (TS-67). */
function asSeen(sealed: Sealed, i: SummaryInput): Sealed {
  const out = { ...sealed }
  if (i.decided.kind !== "at_rest" && out.overBecause === undefined) delete out.finishesAt
  if (i.decided.kind === "under_way" && i.decided.because === "main" && i.alive !== false) delete out.overBecause
  // One that gave way rests like any other until it is picked up again, and what does anything didn't give way (SAFETY TS-162).
  if (out.overBecause === "gave_way" && i.decided.kind !== "at_rest") delete out.overBecause
  return out
}

export function stateOf(d: Decided): SessionSummary["state"] {
  switch (d.kind) {
    case "asks_you":
      return d.by === "question_in_words" && d.question !== undefined
        ? { kind: "asks_you", by: "question_in_words", question: guard(d.question, LENGTHS.question) }
        : { kind: "asks_you", by: d.by }
    case "under_way":
      return { kind: "under_way", because: d.because }
    case "at_rest":
      return d.failure !== undefined && d.outcome === "failed"
        ? { kind: "at_rest", outcome: "failed", failure: guard(d.failure, LENGTHS.failure) }
        : { kind: "at_rest", outcome: d.outcome }
  }
}

/** What the agents' news said of a session's helpers. */
export interface HelperNews {
  /** When each was last heard of. */
  heard: ReadonlyMap<string, number>
  /** Those said to have stopped, nobody knows how. */
  ended?: ReadonlyMap<string, number>
  /** What each did last, as its steps came. */
  did?: ReadonlyMap<string, { text: string; at: number }>
}

/** A helper as the board needs it: also what it did last once it has ended, and when it ended. */
export interface HelperSeen {
  shown: HelperActivity
  last?: ShortText
  lastAt?: number
  endedAt?: number
}

/** When a helper was last heard of: by its file, by the news, and by a call to an MCP server it waits for. */
export function helperHeardAt(h: SaidHelper, stirredAt: number, news: Pick<HelperNews, "heard">): number {
  return Math.max(h.signOfLifeAt ?? h.startedAt ?? stirredAt, news.heard.get(h.helperId) ?? -Infinity)
}

/**
 * All of a session's helpers. One whose program is gone is given up once it was silent for `HELPER_SILENT_FOR`: nobody knows then how it
 * ended. It is taken back when it speaks. While its program lives, or nobody can tell, a silent one is still taken to run.
 */
export function helpersOf(i: Pick<SummaryInput, "alive" | "stirredAt" | "now" | "said"> & { id?: string }, news: HelperNews): HelperSeen[] {
  const out: HelperSeen[] = []
  const said = i.said?.helpers ?? []
  const parents = new Map(said.map((h) => [h.helperId, h.parent]))
  for (const h of said) {
    let state: HelperActivity["state"]
    switch (h.state) {
      case "running": {
        const given = i.alive === false && i.now - helperHeardAt(h, i.stirredAt, news) >= HELPER_SILENT_FOR
        // One that waits for work of its own stops too, and goes on: its own last line says so.
        state = given || (news.ended?.has(h.helperId) && !h.waits) ? "ended_unknown" : "running"
        break
      }
      default:
        state = h.state
    }
    const a: HelperActivity = {
      helperId: h.helperId,
      purpose: guard(h.purpose.trim() === "" ? NAMELESS.helper : h.purpose, LENGTHS.purpose),
      state,
    }
    if (h.startedAt !== undefined) a.startedAt = Math.max(0, Math.round(h.startedAt))
    const did = news.did?.get(h.helperId)
    const last = did ? guard(did.text, LENGTHS.doing) : undefined
    if (last && state === "running") a.doing = last
    if (h.tokens !== undefined && h.tokens >= 0) a.tokens = Math.floor(h.tokens)
    if (h.parent !== undefined && h.parent !== i.id && !goesRound(h.helperId, parents)) a.parent = h.parent
    const seen: HelperSeen = { shown: a }
    if (last) {
      seen.last = last
      seen.lastAt = Math.round(did!.at)
    }
    if (state !== "running" && h.endedAt !== undefined && h.endedAt >= (a.startedAt ?? 0)) seen.endedAt = Math.round(h.endedAt)
    out.push(seen)
  }
  return out
}

/** Whether a helper would be found under itself, going up from parent to parent. */
function goesRound(id: string, parents: ReadonlyMap<string, string | undefined>): boolean {
  const seen = new Set<string>()
  for (let at = parents.get(id); at !== undefined && !seen.has(at); at = parents.get(at)) {
    if (at === id) return true
    seen.add(at)
  }
  return false
}

/** The helpers of an activity: all, or when there are too many those still running before those that ended, in their order. */
export function helpersShown(helpers: readonly HelperSeen[]): HelperActivity[] {
  const all = helpers.map((h) => h.shown)
  if (all.length <= HELPERS_SHOWN) return all
  const running = all.filter((h) => h.state === "running").slice(0, HELPERS_SHOWN)
  const kept = new Set([...running, ...all.filter((h) => h.state !== "running").slice(0, HELPERS_SHOWN - running.length)])
  return all.filter((h) => kept.has(h))
}

export function buildActivity(i: SummaryInput, helpers: HelperActivity[], news: { doing?: string; at?: number } | undefined): SessionActivity {
  const said = i.said
  const a: SessionActivity = {
    helpers,
    workflows: (said?.workflows ?? []).slice(0, WORKFLOWS_SHOWN).map((w) => ({
      runId: w.runId.slice(0, LENGTHS.id),
      name: guardPlain(w.name.trim() === "" ? NAMELESS.workflow : w.name, LENGTHS.workflow),
      stage: guardPlain(w.stage, LENGTHS.stage),
      running: Math.max(0, Math.floor(w.running)),
      done: Math.max(0, Math.floor(w.done)),
      failed: Math.max(0, Math.floor(w.failed)),
    })),
  }
  const mainOpen = said?.open.filter((o) => o.helperId === undefined) ?? []
  // Calls of one reply run one after the other: of those not answered yet Claude Code is at the first. Only
  // readers run together, and then the first is as good as any.
  const lastOpen = i.agent === "claude_code" ? mainOpen[0] : mainOpen[mainOpen.length - 1]
  const newsNewer = news?.doing !== undefined && (lastOpen?.startedAt === undefined || (news.at ?? 0) >= lastOpen.startedAt)
  if (newsNewer && news?.doing) {
    a.doing = guard(news.doing, LENGTHS.doing)
    if (news.at !== undefined) a.stepStartedAt = Math.round(news.at)
  } else if (lastOpen) {
    a.doing = guard(lastOpen.summary || lastOpen.tool, LENGTHS.doing)
    if (lastOpen.startedAt !== undefined) a.stepStartedAt = Math.round(lastOpen.startedAt)
  }
  if (said?.todo) {
    const { now, next, later } = said.todo
    a.todo = { ...(now !== undefined ? { now: guard(now, LENGTHS.todo) } : {}), next: next.map((t) => guard(t, LENGTHS.todo)), later }
  }
  if (said?.tokensWritten !== undefined && said.tokensWritten >= 0) a.tokensWritten = Math.floor(said.tokensWritten)
  return a
}

