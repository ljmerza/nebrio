/**
 * What the writer holds every outgoing value to beyond the contract's types: the parts of SAFETY.md's rows that are kept
 * where things leave the server. Each runs on what the contract's reader returned in `write` mode (so only
 * the contract's own fields are there) and throws `WriteError` with the place, never the value.
 *
 * - NS-5: a guarded text (`ShortText`: commit lines, tool descriptions and instructions, questions, cards…) holds no
 *   hidden, direction-changing or control character: the guard that made it must have made them visible.
 * - NS-4: a closed file in a changes view carries no counts; a closed or gone place carries nothing but its folder.
 * - VS-2, §11.17: an ask that isn't there whole offers nothing that allows.
 * - NS-20: a look that `found` something names at least one finding (an empty `found` would read as nothing found
 *   without everything having been looked at; that is `nothing_found` or `incomplete`).
 * - NS-24: an MCP server's headers and environment values, and a plugin option marked secret, leave only covered
 *   (`⟦hidden:N⟧` or `⟦hidden⟧`), never in clear.
 * - NS-25: a tool-server sign-in's `catchPrefix` is the agent's own loopback listener (`http://localhost:<port>/…`,
 *   `127.0.0.1` or `[::1]`), so an app catches no other address.
 * - NS-22 and NS-20 for the command line's records (`cli.*`): an agent's step and choices are one clean line, its
 *   words carry no control character, and `ended` has the exit code of what was found and how it ended (0 only when all is well);
 *   doctor's exit code is what its checks say (something not checked is never 0).
 * - TS-1: the limit is one of the slider's stops.
 * - TS-2, TS-3: the line holds each entry once, in order, at most twenty waiting; those that couldn't start come last.
 * - TS-7, TS-11: in a copy's work marked files come first, the project's own list is always marked, and a list that
 *   couldn't be read marks every file.
 * - TS-10: a real folder with changes in the same files is never said to be fit to lay work on; `folder_changed` says how
 *   the folder stands; a yes is asked for with the request's own kind (`guardConfirmation`).
 * - TS-13: only an isolated session's question answers itself, and with a choice it has.
 * - TS-15, TS-17: whose an account is leaves half covered, and only when the agent said it; the list agrees with itself on the
 *   main one, the usual one and the one in use, and has each id and name once.
 * - TS-53: beside an isolated session, or one with a provider, no account is named.
 * - TS-23: a recogniser's words are clean text (`guardSpeech`).
 * - TS-25, TS-27: what was blocked is shown clean, under the digest of exactly that; leaving it is always a choice.
 * - PROTOCOL §11.12: a `less` takes something away, wherever it is said (that it goes with `network` is the contract's reader's).
 * - TS-47: one that waited and couldn't start isn't said to have asked for another reach than it did (`internet_off`).
 * - TS-48: without internet, a prompt to allow what was blocked offers only to leave it.
 * - TS-49: what a session tried to reach is one clean line, no link, most tried first, and only of one without internet.
 * - TS-59, TS-62: a list as the program brings it isn't for agents and opens no site of anybody; no preset for agents has the home
 *   network; where only starts without internet are allowed the command offers nothing else.
 * - TS-60: what one may reach is said by names, and only of one held to places. TS-67: one that ended has no end before it, and
 *   no more time to be given.
 * - TS-70: what a session reached is one clean name each, no link and no address within a site, the unusual first, the most sent
 *   first in both parts; the totals
 *   count at least what is listed, and a refusal says why.
 * - TS-72, TS-73, TS-75, TS-77: a push's place, branch and pull request are at the place itself; no closed file would leave.
 * - TS-81: old copies are listed once each, the largest first, and none that runs has ended.
 * - TS-87: what an account shares follows or was copied as its part does, and what was left out is named, not shown.
 * - TS-88: the yes to sign in for the isolated sessions always has its warning (`guardConfirmation`).
 * - TS-97: the page of a sign-in is only https at a host that shows what it is; one sign-in at a time for each agent.
 * - TS-99, TS-100, TS-102: the list of running calls agrees with itself (each once, longest first, all counted), its names are one clean
 *   line, and one the turn waits for can't be asked to stop. That a call's words have no place is the contract's reader's.
 * - TS-143, TS-144: what a session waits for agrees with its state, and the list of it with itself: each once, in order, an end and a
 *   reason for not counting exactly where they belong.
 * - §11.1: an isolated session that ended has no `stop`.
 * - TS-103, TS-104, TS-114: the agent's own questions leave under the digest of exactly what is shown, answered by a device's person
 *   or not at all, and with a choice that is there.
 * - TS-105: `needs_trust` always has the question, with nothing hidden in it, under the digest of its folder and words; no other
 *   refusal has one.
 * - TS-113: each image is said once. NS-4 for a commit's files, TS-87 for what an account's setup follows.
 * - TS-34: names and last words are guarded texts (NS-5's check); a total is never less than what is listed.
 * - TS-126: an ask to work outside offers a yes for this once and a no, and only the no while it isn't there whole; what the
 *   agent says for itself in it hides nothing.
 * - §11.3: what the agent's own workflows do is said only while "always" is on; the record of an isolated session in place of a
 *   helper never calls work done that isn't (`guardCli`).
 * - TS-154, TS-158, TS-159, TS-162, §11.20: what waits for the internet has no place; a session's room agrees with itself; one that gave way is
 *   at rest; nothing is said to fit below what the computer keeps free.
 * - §11.17: a snapshot has a feature's part and setting exactly when it announces it (`guardSnapshot`).
 * - §11.9: a terminal's screen has no earlier lines beside the other screen (`guardScreen`).
 * - §11.7: a model known only by its family has no price. TS-16, TS-33 for the command's records (`guardCli`).
 */
import { createHash } from "node:crypto"
import { awaitedKinds } from "../../../contract/ts/awaited.ts"
import { SEALED_PLACES, SEALED_WAITING_MAX, ACCOUNTS_MAX } from "./limits.ts"
import { FEATURE_SETTING, SNAPSHOT_PARTS, STANDS_ON } from "./features.ts"
import type { CliName } from "./messages.ts"
import { hasHiddenCharacters, isAccountName, isHalfCovered, isOneLine, isPlaceName, isPushBranch, isSignInPage } from "./names.ts"
import { mayAskFor, REQUEST_CONFIRMATION } from "./requests.ts"

/** Thrown by the writer: where (a reader path) and what was wrong, in fixed words. Never the value. */
export class WriteError extends Error {
  /** Where, as a reader path: `$.session.asks[0].digest`. */
  path: string
  /** What was wrong, in fixed words. Never the value. */
  reason: string
  constructor(path: string, reason: string) {
    super(`${path}: ${reason}`)
    this.name = "WriteError"
    this.path = path
    this.reason = reason
  }
}

/** Line breaks: a line that must stay one line. */
const LINE_BREAK = /[\n\r\u2028\u2029]/

/**
 * What the press on a menu of kind `allow_blocked` is bound to: SHA-256 (hex) over `what`, "\n" and `blockedBy`. It is
 * worked out when the prompt is read and once more with the keys about to be pressed; if the two differ, none is.
 */
export function blockedDigest(what: string, blockedBy: string): string {
  return createHash("sha256").update(`${what}\n${blockedBy}`).digest("hex")
}

/**
 * What an answer to the agent's own question is bound to (`OwnQuestionAsked.digest`, SAFETY.md TS-104): SHA-256 (hex)
 * over `question`, "\n", `words`, and then for every choice "\n", id, tab, label. Other words are another question.
 */
export function ownQuestionDigest(asked: { question: string; words: string; choices?: readonly { id: string; label: string }[] }): string {
  const choices = (asked.choices ?? []).map((c) => `\n${c.id}\t${c.label}`).join("")
  return createHash("sha256").update(`${asked.question}\n${asked.words}${choices}`).digest("hex")
}

/** What an answer to the agent's trust question is bound to (`TrustQuestion.digest`, TS-105): SHA-256 (hex) over `folder`, "\n", `words`. */
export function trustDigest(folder: string, words: string): string {
  return createHash("sha256").update(`${folder}\n${words}`).digest("hex")
}

/** A secret's cover as `setup.read` shows it (setup.ts header; PROTOCOL.md §10.4). */
const COVER = /^⟦hidden(?::[0-9]{1,6})?⟧$/
const isCover = (v: unknown): boolean => typeof v === "string" && COVER.test(v)

/** The agent's own sign-in listener on this computer: loopback, a port, a path. */
const LOOPBACK_PREFIX = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):[0-9]{1,5}\/[\x21-\x7E]*$/

/** From this share of its size on a session's room is near its end. */
const ROOM_NEAR = 0.75

const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const keyPath = (path: string, k: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? `${path}.${k}` : `${path}[?]`)

const SHORT_TEXT_KEYS = ["cleaned", "covered", "cut", "text"]
function isShortText(o: Record<string, unknown>): boolean {
  const keys = Object.keys(o).sort()
  return keys.length === 4 && keys.every((k, i) => k === SHORT_TEXT_KEYS[i]) && typeof o.text === "string"
}

/** Holds a value about to be sent (any frame or body) to the rules above. */
export function guardOutgoing(value: unknown, path = "$"): void {
  walk(value, path)
}

function walk(v: unknown, path: string): void {
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) walk(v[i], `${path}[${i}]`)
    return
  }
  if (!isObject(v)) return
  checkObject(v, path)
  for (const k of Object.keys(v)) walk(v[k], keyPath(path, k))
}

function checkObject(o: Record<string, unknown>, path: string): void {
  // NS-5
  if (isShortText(o) && hasHiddenCharacters(o.text as string)) {
    throw new WriteError(`${path}.text`, "guarded text with a hidden, direction-changing or control character not made visible (SAFETY.md NS-5)")
  }
  // NS-4: a place of a changes view
  if (typeof o.folder === "string" && typeof o.access === "string" && o.access !== "open") {
    for (const k of Object.keys(o)) {
      if (k !== "folder" && k !== "access") throw new WriteError(keyPath(path, k), "a closed or gone place says nothing but that (SAFETY.md NS-4)")
    }
  }
  // NS-4: a file in a changes view
  if (o.closed === true && has(o, "how") && (has(o, "certain") || has(o, "binary"))) {
    for (const k of ["added", "removed"]) {
      if (has(o, k)) throw new WriteError(`${path}.${k}`, "a closed file is listed without counts (SAFETY.md NS-4)")
    }
  }
  // NS-20
  if (o.kind === "found" && Array.isArray(o.findings) && o.findings.length === 0) {
    throw new WriteError(`${path}.findings`, "a look that found something names it; else it is nothing_found or incomplete (SAFETY.md NS-20)")
  }
  // NS-24: an MCP server as setup.read shows it
  if (typeof o.definedAt === "string" && has(o, "definition") && isObject(o.definition)) {
    const def = o.definition
    for (const k of ["env", "headers", "http_headers"]) {
      if (!has(def, k)) continue
      const at = keyPath(`${path}.definition`, k)
      const values = def[k]
      if (isObject(values)) {
        for (const name of Object.keys(values)) {
          if (!isCover(values[name])) throw new WriteError(keyPath(at, name), "a secret value in clear: only its cover may be sent (SAFETY.md NS-24)")
        }
      } else if (Array.isArray(values)) {
        values.forEach((item, i) => {
          if (isObject(item) && has(item, "value") && !isCover(item.value)) throw new WriteError(`${at}[${i}].value`, "a secret value in clear: only its cover may be sent (SAFETY.md NS-24)")
          if (typeof item === "string" && item.includes("=") && !isCover(item.slice(item.indexOf("=") + 1))) throw new WriteError(`${at}[${i}]`, "a secret value in clear: only its cover may be sent (SAFETY.md NS-24)")
        })
      }
    }
  }
  // NS-24: a plugin's option marked secret
  if (typeof o.key === "string" && o.sensitive === true && has(o, "value") && !isCover(o.value)) {
    throw new WriteError(`${path}.value`, "a secret option's value in clear: only its cover may be sent (SAFETY.md NS-24)")
  }
  // NS-25
  if (o.kind === "open_page" && has(o, "catchPrefix") && !(typeof o.catchPrefix === "string" && LOOPBACK_PREFIX.test(o.catchPrefix))) {
    throw new WriteError(`${path}.catchPrefix`, "not the agent's own loopback listener (SAFETY.md NS-25)")
  }
  if (o.kind === "tool" && has(o, "ruleOffers") && o.whole === false && Array.isArray(o.answers)) {
    if (o.answers.some((a) => a !== "refuse")) throw new WriteError(`${path}.answers`, "refuse alone: what isn't there whole can't be allowed (PROTOCOL.md §11.17, SAFETY.md VS-2)")
  }
  if (o.kind === "outside" && has(o, "task") && Array.isArray(o.answers)) {
    checkOutside(o.answers, o.whole === true, `${path}.answers`)
    cleanText(o.task, `${path}.task`)
    cleanLine(o.reason, `${path}.reason`)
    cleanLine(o.helperType, `${path}.helperType`)
  }
  checkSessions(o, path)
}

/** An agent's wish to work outside an isolated session: a yes for this once, or a no; nothing to allow of what isn't there whole. */
function checkOutside(answers: unknown[], whole: boolean, path: string): void {
  const may = whole ? ["allow_once", "refuse"] : ["refuse"]
  if (answers.length !== may.length || !may.every((a) => answers.includes(a))) {
    throw new WriteError(path, "allow once and refuse, or refuse alone where the task isn't there whole (PROTOCOL.md §6.4, SAFETY.md TS-126)")
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Sessions, their work, accounts and what is kept. Each shape is known by several of its fields, so that a setting or an MCP server's definition passed
// through from an agent's own files isn't taken for one.

type Obj = Record<string, unknown>
const objects = (v: unknown): Obj[] | undefined => (Array.isArray(v) && v.every(isObject) ? (v as Obj[]) : undefined)

function checkSessions(o: Obj, path: string): void {
  if (has(o, "allowedFolders")) checkSettings(o, path)
  const waiting = objects(o.waiting)
  if (waiting && typeof o.running === "number" && waiting.every((w) => has(w, "waitId"))) checkLine(waiting, `${path}.waiting`)
  const agents = objects(o.accounts)
  if (agents && agents.every((a) => has(a, "canAdd") && Array.isArray(a.accounts))) checkAgents(agents, `${path}.accounts`)
  if (isObject(o.account) && has(o, "asks") && has(o, "provider") && has(o, "shortId")) checkSessionAccount(o, o.account, `${path}.account`)
  const files = objects(o.files)
  if (files && isObject(o.protectedList) && isObject(o.real)) checkWork(o, files, path)
  if (Array.isArray(o.rows) && typeof o.total === "number" && has(o, "sessionId") && o.total < o.rows.length) {
    throw new WriteError(`${path}.total`, "less than the rows listed")
  }
  if (typeof o.cause === "string" && has(o, "retry") && has(o, "says") && (o.cause === "folder_changed") !== has(o, "realFolder")) {
    throw new WriteError(`${path}.realFolder`, "with folder_changed always, and with nothing else (SAFETY.md TS-10)")
  }
  if (isObject(o.menu) && has(o.menu, "answersItself") && !has(o, "sealed")) {
    throw new WriteError(`${path}.menu.answersItself`, "only an isolated session's question answers itself (SAFETY.md TS-13)")
  }
  if (isObject(o.answersItself) && Array.isArray(o.options) && (o.answersItself.index as number) >= o.options.length) {
    throw new WriteError(`${path}.answersItself.index`, "a choice the question doesn't have (SAFETY.md TS-13)")
  }
  if (o.kind === "allow_blocked" && has(o, "showingId")) checkBlocked(o, path)
  if (isReach(o.less) && o.less.network !== "maker_only" && o.less.network !== "places" && o.less.clean === "no" && !has(o.less, "tools")) {
    throw new WriteError(`${path}.less`, "takes nothing away: an ordinary one is said without it (PROTOCOL §11.12)")
  }
  if (isObject(o.sealed) && noInternet(o.sealed) && isObject(o.menu) && o.menu.kind === "allow_blocked" && (o.menu.choices as unknown[]).some((c) => c !== "leave")) {
    throw new WriteError(`${path}.menu.choices`, "only leave for a session without internet (SAFETY.md TS-48)")
  }
  if (isObject(o.tried) && typeof o.tried.times === "number" && objects(o.tried.places)) checkTried(o, o.tried, `${path}.tried`)
  if (isObject(o.model) && has(o, "free") && has(o, "hasNewer")) {
    if (o.contextFrom === "family" && has(o, "price")) throw new WriteError(`${path}.price`, "no price is known for a model known only by its family (PROTOCOL.md §11.7)")
    if (has(o, "priceAbove") && !has(o, "price")) throw new WriteError(`${path}.priceAbove`, "a second price without a first (PROTOCOL.md §11.7)")
  }
  checkIsolated(o, path)
  checkRoom(o, path)
  checkRunning(o, path)
}

// ---------------------------------------------------------------------------------------------------------------------
// Running calls, the agent's own questions, two images (PROTOCOL.md §11.14 to §11.17).

function checkRunning(o: Obj, path: string): void {
  const calls = objects(o.calls)
  if (calls && has(o, "total") && has(o, "readAt")) checkCalls(calls, o.total as number, path)
  const things = objects(o.things)
  if (things && has(o, "total") && has(o, "cantSee")) checkThings(things, o.total as number, path)
  if (isObject(o.awaited) && isObject(o.state) && has(o, "shortId")) checkAwaited(o.awaited, o.state, has(o, "turn"), path)
  if (isObject(o.sealed) && has(o.sealed, "overBecause") && has(o, "stop") && has(o, "shortId")) throw new WriteError(`${path}.stop`, "of an isolated session that has ended: why stands in state.failure (PROTOCOL.md §11.1)")
  for (const k of ["answers", "isolatedAnswers"]) {
    const agents = objects(o[k])
    if (agents && agents.every((a) => has(a, "questions") && has(a, "foldersTotal"))) checkOwnAnswers(agents, `${path}.${k}`)
  }
  if (typeof o.cause === "string" && has(o, "retry") && has(o, "says")) checkTrust(o, path)
  if (isObject(o.container) && isObject(o.signIn) && has(o, "canStart")) checkSealedStatus(o, o.signIn, path)
  const commits = objects(o.commits)
  if (o.access === "open" && commits) checkCommits(o, commits, path)
  if (o.kind === "tool" && has(o, "summary") && has(o, "work") && has(o, "path") && !["edit", "read", "write"].includes(o.work as string)) {
    throw new WriteError(`${path}.path`, "the file of a step that read, edited or wrote one, and of no other (contract/ts/chat.ts)")
  }
  if (has(o, "everyday") && has(o, "toolServers") && has(o, "undo")) checkWhoseSetup(o, path)
}

function checkCalls(calls: Obj[], total: number, path: string): void {
  const seen = new Set<unknown>()
  let before = -Infinity
  calls.forEach((c, i) => {
    const at = `${path}.calls[${i}]`
    if (seen.has(c.callId)) throw new WriteError(`${at}.callId`, "the same call twice (SAFETY.md TS-100)")
    seen.add(c.callId)
    for (const k of ["server", "tool"]) {
      const name = (c[k] as Obj).text as string
      if (hasHiddenCharacters(name) || LINE_BREAK.test(name) || name.includes("\t")) throw new WriteError(`${at}.${k}.text`, "an MCP server's own words are one clean line (SAFETY.md TS-102)")
    }
    if ((c.startedAt as number) < before) throw new WriteError(at, "longest first (PROTOCOL.md §11.14)")
    before = c.startedAt as number
    if (c.where !== "turn") return
    if (c.canStop === true) throw new WriteError(`${at}.canStop`, "one the turn waits for ends with the turn (PROTOCOL.md §11.14)")
    if (has(c, "stopAskedAt")) throw new WriteError(`${at}.stopAskedAt`, "of one the turn waits for: only one in the background can be asked to stop (PROTOCOL.md §11.14)")
  })
  if (total < calls.length) throw new WriteError(`${path}.total`, "less than the calls listed")
}

/** What it is at work for when only these count; anything else, or several together, is `set_going` (PROTOCOL.md §11.18). */
const AT_WORK_FOR: Record<string, readonly unknown[]> = { helpers: ["helper", "workflow"], isolated: ["isolated"], watching: ["watch"] }

/**
 * What a session waits for, beside its state. With nothing counted it may still be at work: for ten seconds after the last one ended the
 * agent may take it up.
 */
function checkAwaited(awaited: Obj, state: Obj, turn: boolean, path: string): void {
  for (const list of ["counted", "alsoRuns"]) {
    const kinds = (awaited[list] as Obj[]).map((c) => c.kind)
    kinds.forEach((k, i) => {
      if (i > 0 && KINDS_IN_ORDER.indexOf(k) <= KINDS_IN_ORDER.indexOf(kinds[i - 1])) throw new WriteError(`${path}.awaited.${list}[${i}].kind`, "each kind once, in the order they are named in (PROTOCOL.md §11.18)")
    })
  }
  if ((awaited.endedBadly as number) > (awaited.ended as number)) throw new WriteError(`${path}.awaited.endedBadly`, "more than ended at all (PROTOCOL.md §11.18)")
  if (turn && state.kind === "under_way" && state.because !== "main") throw new WriteError(`${path}.turn`, "of a session whose own turn is over (PROTOCOL.md §11.18)")
  const kinds = (awaited.counted as Obj[]).map((c) => c.kind)
  if (kinds.length === 0) return
  if (state.kind === "at_rest") throw new WriteError(`${path}.state`, "at rest while something it waits for runs (SAFETY.md TS-143)")
  if (state.kind !== "under_way" || state.because === "main") return
  const because = Object.keys(AT_WORK_FOR).find((b) => kinds.every((k) => AT_WORK_FOR[b].includes(k))) ?? "set_going"
  if (state.because !== because) throw new WriteError(`${path}.state`, "at work for another reason than what counts beside it (PROTOCOL.md §11.18)")
}
const KINDS_IN_ORDER: readonly unknown[] = awaitedKinds

/** The states of what hasn't ended. */
const NOT_ENDED: readonly unknown[] = ["running", "asks_you", "in_line"]
/** These have an end of their own and always count: nobody says otherwise of them. */
const ALWAYS_COUNTS: readonly unknown[] = ["helper", "workflow", "isolated"]

/** The list of what a session waits for (`session.awaited`). */
function checkThings(things: Obj[], total: number, path: string): void {
  const ids = new Set(things.map((t) => t.thingId))
  let ended = false
  let started = -Infinity
  let endedAt = Infinity
  things.forEach((t, i) => {
    const at = `${path}.things[${i}]`
    const open = NOT_ENDED.includes(t.state)
    if (things.slice(0, i).some((b) => b.thingId === t.thingId)) throw new WriteError(`${at}.thingId`, "the same thing twice")
    if (open === has(t, "endedAt")) throw new WriteError(`${at}.endedAt`, "there exactly when it has ended (SAFETY.md TS-144)")
    if (!open && t.counts === true) throw new WriteError(`${at}.counts`, "of one that has ended: nobody waits for it any more")
    if ((open && t.counts === false) !== has(t, "whyNot")) throw new WriteError(`${at}.whyNot`, "there exactly when it hasn't ended and doesn't count (PROTOCOL.md §11.18)")
    if (t.canSay === true && ALWAYS_COUNTS.includes(t.kind)) throw new WriteError(`${at}.canSay`, "a helper, a workflow and an isolated session always count (PROTOCOL.md §11.18)")
    if ((t.kind === "agent_program") !== has(t, "program")) throw new WriteError(`${at}.program`, "of every agent program, and of nothing else")
    if (has(t, "alike") && (t.kind === "agent_program" || (open && t.canSay === false))) throw new WriteError(`${at}.alike`, "of an agent program, or where nothing can be said of it (DESIGN.md §10.31)")
    if (isObject(t.progress) && (t.progress.done as number) > (t.progress.of as number)) throw new WriteError(`${at}.progress.done`, "more than there is to do")
    if (has(t, "under") && total === things.length && !ids.has(t.under)) throw new WriteError(`${at}.under`, "under one that isn't there")
    if (open) {
      // Of one whose beginning isn't known nothing says where it belongs among these.
      if (ended || (has(t, "startedAt") && (t.startedAt as number) < started)) throw new WriteError(at, "what hasn't ended first, the longest first (PROTOCOL.md §11.18)")
      if (has(t, "startedAt")) started = t.startedAt as number
      return
    }
    ended = true
    if ((t.endedAt as number) > endedAt) throw new WriteError(at, "of what has ended the latest first (PROTOCOL.md §11.18)")
    endedAt = t.endedAt as number
  })
  if (total < things.length) throw new WriteError(`${path}.total`, "less than the things listed")
}

/** Every agent's own questions, as the event and the snapshot have them. */
function checkOwnAnswers(agents: Obj[], path: string): void {
  agents.forEach((a, i) => {
    const at = `${path}[${i}]`
    if (agents.slice(0, i).some((b) => b.agent === a.agent)) throw new WriteError(`${at}.agent`, "the same agent twice")
    const questions = a.questions as Obj[]
    questions.forEach((q, j) => {
      if (questions.slice(0, j).some((b) => b.question === q.question)) throw new WriteError(`${at}.questions[${j}].question`, "the same question twice")
      checkOwnQuestion(q, `${at}.questions[${j}]`)
    })
    const folders = a.folders as Obj[]
    folders.forEach((f, j) => {
      const here = `${at}.folders[${j}]`
      if (folders.slice(0, j).some((b) => b.folder === f.folder)) throw new WriteError(`${here}.folder`, "the same folder twice")
      if (j > 0 && (f.at as number) > (folders[j - 1].at as number)) throw new WriteError(here, "the last answered first")
      answeredByAPerson(f, here)
    })
    if ((a.foldersTotal as number) < folders.length) throw new WriteError(`${at}.foldersTotal`, "less than the folders listed")
  })
}

/** `isolated_answers.give` and `trust` from a paired device are the only ways in: who else is named never answered. */
function answeredByAPerson(o: Obj, path: string): void {
  if ((o.by as Obj).kind !== "device") throw new WriteError(`${path}.by`, "only a person at a device answers, never a command, a schedule or an agent (SAFETY.md TS-103, TS-114)")
}

function checkOwnQuestion(q: Obj, path: string): void {
  if (hasHiddenCharacters(q.words as string)) throw new WriteError(`${path}.words`, "a hidden, direction-changing or control character not made visible (SAFETY.md TS-104)")
  const choices = q.choices as { id: string; label: string }[] | undefined
  if (choices?.length === 0) throw new WriteError(`${path}.choices`, "nothing to choose: left out where a yes is all")
  choices?.forEach((c, i) => {
    const at = `${path}.choices[${i}]`
    // A tab or a line break would let two different lists of choices have one digest.
    for (const k of ["id", "label"] as const) if (!isOneLine(c[k])) throw new WriteError(`${at}.${k}`, "one clean line, or two choices could be read in it (SAFETY.md TS-104)")
    if (choices.slice(0, i).some((b) => b.id === c.id)) throw new WriteError(`${at}.id`, "the same choice twice")
  })
  if (q.digest !== ownQuestionDigest(q as never)) throw new WriteError(`${path}.digest`, "not the digest of what is shown (SAFETY.md TS-104)")
  if (!isObject(q.answered)) return
  answeredByAPerson(q.answered, `${path}.answered`)
  const chosen = q.answered.choice
  if (choices ? !choices.some((c) => c.id === chosen) : chosen !== undefined) {
    throw new WriteError(`${path}.answered.choice`, "one of the choices where there are any, and none where a yes is all (SAFETY.md TS-103)")
  }
}

/** A refusal's trust question: a yes is for exactly this folder and these words. */
function checkTrust(refusal: Obj, path: string): void {
  if ((refusal.cause === "needs_trust") !== has(refusal, "trust")) throw new WriteError(`${path}.trust`, "with needs_trust always, and with nothing else (SAFETY.md TS-105)")
  if (!isObject(refusal.trust)) return
  const { folder, words, digest } = refusal.trust as { folder: string; words: string; digest: string }
  if (hasHiddenCharacters(words)) throw new WriteError(`${path}.trust.words`, "a hidden, direction-changing or control character not made visible (PROTOCOL.md §11.17)")
  if (digest !== trustDigest(folder, words)) throw new WriteError(`${path}.trust.digest`, "not the digest of the folder and the words shown (PROTOCOL.md §11.17)")
}

function checkSealedStatus(status: Obj, signIn: Obj, path: string): void {
  if (signIn.state === "not_known" && has(signIn, "endsAt")) throw new WriteError(`${path}.signIn.endsAt`, "said of one that couldn't be asked: never kept from before (SAFETY.md TS-17)")
  const images = objects(status.images) ?? []
  images.forEach((x, i) => {
    if (images.slice(0, i).some((b) => b.image === x.image)) throw new WriteError(`${path}.images[${i}].image`, "the same image twice (SAFETY.md TS-113)")
  })
}

/** The files a commit names, so that each can be opened: a closed one never is, not even by its name (`CommitItem.paths`). */
function checkCommits(place: Obj, commits: Obj[], path: string): void {
  const closed = new Set<unknown>()
  for (const k of ["whoChanged", "uncommitted"]) for (const f of objects(place[k]) ?? []) if (f.closed === true) closed.add(f.path)
  commits.forEach((c, i) => {
    if (!Array.isArray(c.paths)) return
    const at = `${path}.commits[${i}].paths`
    if (c.paths.length > (c.files as number)) throw new WriteError(at, "more than the files it changed")
    c.paths.forEach((p, j) => {
      if (closed.has(p)) throw new WriteError(`${at}[${j}]`, "a closed file isn't named (SAFETY.md NS-4)")
    })
  })
}

/** A setup page: which account's it is, what of it comes from the usual folder, and which everyday choice means off. */
function checkWhoseSetup(view: Obj, path: string): void {
  if (has(view, "accountName") && !isAccountName(view.accountName as string)) throw new WriteError(`${path}.accountName`, "a name is one line with nothing hidden in it")
  ;(view.everyday as Obj[]).forEach((c, i) => {
    if (has(c, "off") && !(c.choices as unknown[]).includes(c.off)) throw new WriteError(`${path}.everyday[${i}].off`, "none of its choices")
  })
  ;((view.follows as string[] | undefined) ?? []).forEach((part, i, all) => {
    if (SHARED_HOW[part] !== "follows" || all.indexOf(part) !== i) throw new WriteError(`${path}.follows[${i}]`, "each once, and only a part that follows: what was copied is this folder's own (SAFETY.md TS-87)")
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Isolated sessions that are easier to live with (PROTOCOL.md §11.13).

function checkIsolated(o: Obj, path: string): void {
  if (Array.isArray(o.mayReach)) {
    // Empty of one without the internet, as the contract's samples have it: it says no name, so it says nothing wrong.
    if (!isReach(o.less) || (o.less.network !== "places" && o.mayReach.length > 0)) throw new WriteError(`${path}.mayReach`, "only of one held to places")
    checkPlaceNames(o.mayReach, `${path}.mayReach`)
  }
  if (has(o, "setAside") && has(o, "network")) checkEnd(o, path)
  if (isObject(o.reached) && has(o.reached, "placesTotal")) checkReached(o.reached, `${path}.reached`)
  const presets = objects(o.presets)
  const lists = objects(o.lists)
  if (presets && lists && has(o, "agentsMostMinutes")) checkChoices(presets, lists, path)
  if (o.kind === "can" && typeof o.host === "string" && has(o, "mark")) checkWhere(o, path)
  if (isObject(o.place) && Array.isArray(o.marked) && Array.isArray(o.closed)) checkProposal(o, o.place, path)
  if (typeof o.host === "string" && typeof o.branch === "string" && has(o, "commit") && has(o, "at")) checkPushed(o, path)
  const copies = objects(o.copies)
  if (copies && has(o, "copiesTotal") && has(o, "packages")) checkKept(o, copies, path)
}

/** The sizes and how the computer stands (PROTOCOL.md §11.20): what was counted agrees with itself, and nothing uncounted is called little. */
function checkRoom(o: Obj, path: string): void {
  if (isObject(o.container) && typeof o.container.state === "string") {
    if ((o.container.state === "not_answering") !== has(o.container, "since")) throw new WriteError(`${path}.container.since`, "of a container program that doesn't answer, and always of one (PROTOCOL.md §11.20)")
  }
  if (isObject(o.sealed) && o.sealed.overBecause === "gave_way" && isObject(o.state) && o.state.kind !== "at_rest") {
    throw new WriteError(`${path}.state`, "one that gave way stands among those at rest (SAFETY.md TS-162)")
  }
  const most = objects(o.most)
  if (most && typeof o.near === "boolean" && isObject(o.disk)) {
    most.forEach((m, i) => {
      cleanLine((m.where as Obj | undefined)?.text, `${path}.most[${i}].where.text`)
      if (i > 0 && (m.bytes as number) > (most[i - 1].bytes as number)) throw new WriteError(`${path}.most[${i}]`, "the largest first (PROTOCOL.md §11.20)")
    })
    if (has(o, "usedBytes") !== has(o, "countedAt")) throw new WriteError(`${path}.countedAt`, "what was counted has its time, and nothing else has (SAFETY.md TS-158)")
    const share = o.disk.kind === "up_to" && has(o, "usedBytes") ? (o.usedBytes as number) / ((o.disk.gb as number) * 1024 ** 3) : 0
    if (share >= ROOM_NEAR !== o.near) throw new WriteError(`${path}.near`, "said from 75 % on, and never before (PROTOCOL.md §11.20)")
  }
  if (has(o, "roomForOne") && isObject(o.disk) && o.roomForOne === true && (o.disk.freeBytes as number) < (o.disk.keptFreeBytes as number)) {
    throw new WriteError(`${path}.roomForOne`, "nothing starts below what the computer keeps free (SAFETY.md TS-159)")
  }
}

function checkPlaceNames(names: unknown[], path: string): void {
  names.forEach((n, i) => {
    if (!isPlaceName(n as string, { many: true })) throw new WriteError(`${path}[${i}]`, "not the name of a place (SAFETY.md TS-60)")
  })
}

/** How a session ends (`SealedRunMore`): what is still to come only of one that hasn't ended. */
function checkEnd(sealed: Obj, path: string): void {
  const never = isObject(sealed.finish) && sealed.finish.kind === "never"
  if (has(sealed, "finishesAt") && (has(sealed, "overBecause") || never)) throw new WriteError(`${path}.finishesAt`, "of one that has ended, or never ends by itself (SAFETY.md TS-67)")
  if (has(sealed, "moreMinutes") && (has(sealed, "overBecause") || !has(sealed, "endsAt"))) throw new WriteError(`${path}.moreMinutes`, "of one that has ended, or has no end by time (PROTOCOL.md §11.13)")
  if (has(sealed, "minutesLeft") && (has(sealed, "overBecause") || has(sealed, "endsAt"))) throw new WriteError(`${path}.minutesLeft`, "of one whose time stands still: it has no moment to end at, and hasn't ended (PROTOCOL.md §11.1)")
  if (sealed.overBecause === "finished" && never) throw new WriteError(`${path}.overBecause`, "one that never ends by itself didn't (SAFETY.md TS-67)")
}

function checkReached(reached: Obj, path: string): void {
  const places = reached.places as Obj[]
  let refused = 0
  let sent = 0
  let usual = false
  let before = Infinity
  places.forEach((p, i) => {
    const at = `${path}.places[${i}]`
    const name = (p.name as Obj).text as string
    if (hasHiddenCharacters(name) || LINE_BREAK.test(name)) throw new WriteError(`${at}.name.text`, "a session's own words are one clean line (SAFETY.md TS-70)")
    if (name.includes("://") || (p.kind !== "package" && /[/?#]/.test(name))) throw new WriteError(`${at}.name.text`, "a name, never a link or an address within a site (SAFETY.md TS-70)")
    if (((p.refused as number) > 0) !== has(p, "why")) throw new WriteError(`${at}.why`, "there exactly when something was refused")
    const unusual = p.unusual as unknown[]
    if ((p.kind === "address") !== unusual.includes("by_address")) throw new WriteError(`${at}.unusual`, "by_address for what was asked for by number, and for nothing else (SAFETY.md TS-60)")
    if (unusual.length > 0) {
      if (usual) throw new WriteError(at, "the unusual first (SAFETY.md TS-70)")
    } else if (!usual) {
      usual = true
      before = Infinity
    }
    const bytes = p.sentBytes as number
    if (bytes > before) throw new WriteError(at, "among the unusual, and among the rest, the most sent first (SAFETY.md TS-70)")
    before = bytes
    refused += p.refused as number
    sent += bytes
  })
  if ((reached.placesTotal as number) < places.length) throw new WriteError(`${path}.placesTotal`, "less than the places listed")
  if ((reached.refusedTimes as number) < refused) throw new WriteError(`${path}.refusedTimes`, "less than what is listed")
  if ((reached.sentBytes as number) < sent) throw new WriteError(`${path}.sentBytes`, "less than what is listed")
}

/** What the person keeps. That a site is one of anybody is the server's list to know; here only that what it says agrees. */
function checkChoices(presets: Obj[], lists: Obj[], path: string): void {
  for (const [key, id, all] of [["presets", "presetId", presets], ["lists", "listId", lists]] as const) {
    const seen = new Set<unknown>()
    all.forEach((x, i) => {
      if (seen.has(x[id])) throw new WriteError(`${path}.${key}[${i}].${id}`, "the same as another's: a change to it would be to both")
      seen.add(x[id])
    })
  }
  presets.forEach((p, i) => {
    const what = p.what as Obj
    if (p.agentsMay === true && (what.network === "home_network" || (isReach(what.less) && what.less.network === "home_network"))) {
      throw new WriteError(`${path}.presets[${i}].agentsMay`, "never for agents with the home network (SAFETY.md TS-62)")
    }
  })
  lists.forEach((l, i) => {
    if (has(l, "setBy")) return
    const at = `${path}.lists[${i}]`
    if (l.agentsMay === true) throw new WriteError(`${at}.agentsMay`, "a list as the program brings it isn't for agents until the person says so (SAFETY.md TS-59)")
    ;(l.places as Obj[]).forEach((p, j) => {
      if (p.how === "open" && (p.warns as unknown[]).includes("anybody_can_put")) throw new WriteError(`${at}.places[${j}].how`, "a site where anybody can put things is on no ready list as open (SAFETY.md TS-59)")
    })
  })
}

/** A host as it stands in an address, a port or none; never a user, a password or an option of a program. */
const HOST = /^(?:\[[0-9a-fA-F:.]{2,45}\]|[A-Za-z0-9](?:[A-Za-z0-9._-]{0,252}))(?::[0-9]{1,5})?$/

/** Where work would be pushed, or was: shown whole, so there is nothing in it that isn't seen (TS-72). */
function checkWhere(o: Obj, path: string): void {
  if (!HOST.test(o.host as string)) throw new WriteError(`${path}.host`, "not a host by itself: nothing hidden, no user, no password (SAFETY.md TS-72)")
  if (typeof o.path === "string" && (hasHiddenCharacters(o.path) || LINE_BREAK.test(o.path) || /[?#\\]/.test(o.path))) {
    throw new WriteError(`${path}.path`, "not a path by itself, or something hidden in it (SAFETY.md TS-72)")
  }
}

function checkProposal(o: Obj, place: Obj, path: string): void {
  if (place.kind === "can" && (!isPushBranch(o.branch as string) || o.branch === place.base)) {
    throw new WriteError(`${path}.branch`, "not a new branch's name that can be pushed (SAFETY.md TS-73)")
  }
  const marked = new Set(o.marked as unknown[])
  ;(o.closed as unknown[]).forEach((f, i) => {
    if (marked.has(f)) throw new WriteError(`${path}.closed[${i}]`, "a closed file never leaves, so it isn't among those that would (SAFETY.md TS-75)")
  })
  if ((o.files as number) < marked.size) throw new WriteError(`${path}.files`, "less than the files marked among them")
}

function checkPushed(o: Obj, path: string): void {
  checkWhere(o, path)
  if (!isPushBranch(o.branch as string)) throw new WriteError(`${path}.branch`, "not a branch's name that can be pushed (SAFETY.md TS-73)")
  if (isObject(o.pull) && has(o, "pullFailed")) throw new WriteError(`${path}.pullFailed`, "beside a pull request that is there")
  if (isObject(o.pull) && !isAt(o.pull.url as string, o.host as string, typeof o.path === "string" ? o.path : undefined)) {
    throw new WriteError(`${path}.pull.url`, "not at the place it was pushed to (PROTOCOL.md §11.13, SAFETY.md TS-77)")
  }
}

/** Whether `url` is a page of the project at `path` on `host`. The port of an ssh address isn't the pages'. */
function isAt(url: string, host: string, path: string | undefined): boolean {
  const m = /^https:\/\/([^/?#@\\\s]+)(\/[^?#\\\s]*)$/.exec(url)
  if (!m || hasHiddenCharacters(url) || !URL.canParse(url) || new URL(url).pathname !== m[2]) return false
  const where = m[1].toLowerCase()
  const whole = host.toLowerCase()
  if (where !== whole && where !== whole.replace(/:[0-9]+$/, "")) return false
  if (path === undefined) return true
  const project = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "").toLowerCase()
  return m[2].toLowerCase().startsWith(`/${project}/`)
}

function checkKept(o: Obj, copies: Obj[], path: string): void {
  const seen = new Set<unknown>()
  let before = Infinity
  let bytes = 0
  copies.forEach((c, i) => {
    const at = `${path}.copies[${i}]`
    if (seen.has(c.sessionId)) throw new WriteError(`${at}.sessionId`, "the same copy twice")
    seen.add(c.sessionId)
    if ((c.bytes as number) > before) throw new WriteError(at, "largest first")
    before = c.bytes as number
    bytes += before
    if ((c.work as Obj).kind === "running" && has(c, "endedAt")) throw new WriteError(`${at}.endedAt`, "of one that still runs")
  })
  if ((o.copiesTotal as number) < copies.length) throw new WriteError(`${path}.copiesTotal`, "less than the copies listed")
  if ((o.copiesBytes as number) < bytes) throw new WriteError(`${path}.copiesBytes`, "less than the copies listed take up")
}

const isReach = (v: unknown): v is Obj => isObject(v) && has(v, "network") && has(v, "clean")
/** Whether `o` (a session's `sealed`, an entry of the line) has `less` with no internet. */
const noInternet = (o: Obj): boolean => isReach(o.less) && o.less.network === "maker_only"

/** What a session tried to reach and couldn't; `o` is what it is said of (a session's `sealed`, or the command's last line). */
function checkTried(o: Obj, tried: Obj, path: string): void {
  if (has(o, "network") && !noInternet(o)) throw new WriteError(path, "only of a session without internet")
  let named = 0
  let before = Infinity
  ;(tried.places as Obj[]).forEach((p, i) => {
    const at = `${path}.places[${i}]`
    const name = (p.name as Obj).text as string
    if (hasHiddenCharacters(name) || LINE_BREAK.test(name)) throw new WriteError(`${at}.name.text`, "a session's own words are one clean line (SAFETY.md TS-49)")
    if (name.includes("://")) throw new WriteError(`${at}.name.text`, "a name, never a link (SAFETY.md TS-49)")
    const times = p.times as number
    if (times > before) throw new WriteError(at, "most tried first")
    before = times
    named += times
  })
  if ((tried.times as number) < named) throw new WriteError(`${path}.times`, "less than the tries named: it counts every one")
}

function checkSettings(o: Obj, path: string): void {
  const limit = o.sealedLimit
  if (isObject(limit) && limit.kind === "up_to" && !(SEALED_PLACES as readonly unknown[]).includes(limit.count)) {
    throw new WriteError(`${path}.sealedLimit.count`, "not one of the numbers a server takes (SAFETY.md TS-1)")
  }
  if (has(o, "isolatedWorkflows") && o.isolatedNote !== "always") {
    throw new WriteError(`${path}.isolatedWorkflows`, "only while \"always\" is on (PROTOCOL.md §11.3)")
  }
}

function checkLine(waiting: Obj[], path: string): void {
  const kindOfState = (w: Obj) => (isObject(w.state) ? w.state.kind : undefined)
  if (waiting.filter((w) => kindOfState(w) === "waiting").length > SEALED_WAITING_MAX) throw new WriteError(path, "more than may wait (SAFETY.md TS-3)")
  const seen = new Set<unknown>()
  let place = 0
  let failed = false
  waiting.forEach((w, i) => {
    if (seen.has(w.waitId)) throw new WriteError(`${path}[${i}].waitId`, "the same entry twice (SAFETY.md TS-2)")
    seen.add(w.waitId)
    if (kindOfState(w) === "could_not_start") {
      failed = true
      if (has(w, "place")) throw new WriteError(`${path}[${i}].place`, "one that couldn't start has no place")
      const why = (w.state as Obj).why
      // `not_shut` fits any reach: an agent the door can't serve isn't started isolated at all (§11.13, TS-53).
      if (why === "internet_off" && noInternet(w)) {
        throw new WriteError(`${path}[${i}].state.why`, "doesn't fit the reach it asked for beside it (SAFETY.md TS-47)")
      }
      return
    }
    if (failed) throw new WriteError(`${path}[${i}]`, "those that couldn't start come last")
    if ((w.state as Obj | undefined)?.for === "internet") {
      if (has(w, "place")) throw new WriteError(`${path}[${i}].place`, "what waits for the internet holds nobody up, and has no place (SAFETY.md TS-154)")
      return
    }
    if (w.place !== ++place) throw new WriteError(`${path}[${i}].place`, "places count from 1 in the order they will begin (SAFETY.md TS-3)")
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Accounts (PROTOCOL.md §11.5). An account is a folder of the agent's own; no field of these has room for a sign-in, and
// one that is left on an object is refused by the contract's reader.

/** Every agent's accounts, as the event, the snapshot and the command have them. */
function checkAgents(agents: Obj[], path: string): void {
  agents.forEach((a, i) => {
    if (agents.slice(0, i).some((b) => b.agent === a.agent)) throw new WriteError(`${path}[${i}].agent`, "the same agent twice")
    checkAccounts(a, `${path}[${i}]`)
  })
}

function checkAccounts(agent: Obj, path: string): void {
  const accounts = agent.accounts as Obj[]
  const at = `${path}.accounts`
  if (accounts.length > ACCOUNTS_MAX) throw new WriteError(at, "more than an agent may have (PROTOCOL.md §9)")
  if (accounts.length === 0 && (agent.canAdd as Obj).why !== "not_installed") throw new WriteError(at, "never empty while the agent is installed: the usual folder is always there")
  let oneGoing = false
  const signingIn = (o: Obj, where: string) => {
    if (!isObject(o.signingIn)) return
    const step = o.signingIn.step as Obj
    if (has(step, "page") && !isSignInPage(step.page as string)) throw new WriteError(`${where}.signingIn.step.page`, "not a page that may be offered to open: https, at a host that shows what it is (SAFETY.md TS-97)")
    if (step.kind === "done" || step.kind === "failed") return
    if (oneGoing) throw new WriteError(`${where}.signingIn`, "one sign-in at a time for each agent (PROTOCOL.md §9)")
    oneGoing = true
  }
  for (const [field, reason] of [["inUse", "exactly one is in use"], ["usual", "exactly one is the usual folder"], ["main", "exactly one is the main one"]] as const) {
    const second = accounts.map((a) => a[field]).indexOf(true, accounts.findIndex((a) => a[field] === true) + 1)
    if (accounts.length === 0) break
    if (!accounts.some((a) => a[field] === true)) throw new WriteError(at, `${reason} (SAFETY.md TS-17)`)
    if (second > 0) throw new WriteError(`${at}[${second}].${field}`, `${reason} (SAFETY.md TS-17)`)
  }
  if (accounts.length > 0 && accounts[0].main !== true) throw new WriteError(`${at}[0].main`, "the main one comes first")
  accounts.forEach((a, i) => {
    const here = `${at}[${i}]`
    for (const field of ["accountId", "name"]) {
      if (accounts.slice(0, i).some((b) => b[field] === a[field])) throw new WriteError(`${here}.${field}`, "the same as another's (SAFETY.md TS-17)")
    }
    if (!isAccountName(a.name as string)) throw new WriteError(`${here}.name`, "a name is one line with nothing hidden in it")
    checkAnswered(a, here)
    checkShares(a.shares as Obj[], a.usual === true, `${here}.shares`)
    signingIn(a, here)
  })
  if (isObject(agent.isolated)) {
    checkAnswered(agent.isolated, `${path}.isolated`)
    signingIn(agent.isolated, `${path}.isolated`)
  }
}

/** What the agent answered when asked. Nothing is said of one that didn't answer, or where nobody has signed in yet. */
function checkAnswered(o: Obj, path: string): void {
  if (has(o, "whose") && !isHalfCovered(o.whose as string)) throw new WriteError(`${path}.whose`, "an address not half covered (SAFETY.md TS-15)")
  if (o.state !== "not_known" && o.state !== "not_made") return
  for (const k of ["endsAt", "plan", "whose"]) {
    if (has(o, k)) throw new WriteError(`${path}.${k}`, "said of one that didn't say so: never guessed or kept from before (SAFETY.md TS-17)")
  }
}

/** Who writes what is shared (DESIGN.md §10.5): the usual folder what follows, each folder its own what was copied. */
const SHARED_HOW: Record<string, string> = { instructions: "follows", skills: "follows", tool_servers: "copied_once", settings: "copied_once" }
/** A value, not a name: something set to something, or shaped like a key or a sign-in. */
const LIKE_A_VALUE = /=|\bsk-[a-z0-9]+-|\bBearer |\beyJ[A-Za-z0-9_-]{6}/

function checkShares(shares: Obj[], usual: boolean, path: string): void {
  if (usual && shares.length > 0) throw new WriteError(path, "the usual folder shares nothing: it is where the rest comes from")
  shares.forEach((s, i) => {
    const at = `${path}[${i}]`
    if (shares.slice(0, i).some((b) => b.part === s.part)) throw new WriteError(`${at}.part`, "the same part twice")
    if (s.how !== SHARED_HOW[s.part as string]) throw new WriteError(`${at}.how`, "not how this part is shared: no file has two writers (SAFETY.md TS-87)")
    ;((s.leftOut as string[] | undefined) ?? []).forEach((name, j) => {
      if (!isOneLine(name) || LIKE_A_VALUE.test(name)) throw new WriteError(`${at}.leftOut[${j}]`, "the name of what was left out, on one line, never its value (SAFETY.md TS-87)")
    })
  })
}

/** The account beside a session (`AccountOfSession`). */
function checkSessionAccount(session: Obj, account: Obj, path: string): void {
  if (isObject(session.sealed)) throw new WriteError(path, "none of the accounts is used in an isolated session (SAFETY.md TS-53)")
  if (isObject(session.provider) && session.provider.id !== "subscription") throw new WriteError(path, "of one that runs with a provider (PROTOCOL.md §11.5)")
  if (!isAccountName(account.name as string)) throw new WriteError(`${path}.name`, "a name is one line with nothing hidden in it")
}

/** The project's list of what must not be changed: it always protects itself (SAFETY.md TS-7). */
const PROJECT_LIST = ".nebrio/protected"

function checkWork(o: Obj, files: Obj[], path: string): void {
  const unreadable = (o.protectedList as Obj).kind === "unreadable"
  let plain = false
  files.forEach((f, i) => {
    const at = `${path}.files[${i}]`
    const marks = objects(f.marks) ?? []
    if ((f.path === PROJECT_LIST || f.from === PROJECT_LIST) && !marks.some((m) => m.kind === "protected")) {
      throw new WriteError(`${at}.marks`, "the project's own list is always protected (SAFETY.md TS-7)")
    }
    if (unreadable && marks.length === 0) throw new WriteError(`${at}.marks`, "a list that couldn't be read marks every file (SAFETY.md TS-7)")
    if (marks.length === 0) plain = true
    else if (plain) throw new WriteError(at, "marked files come first (SAFETY.md TS-11)")
  })
  if ((o.filesTotal as number) < files.length) throw new WriteError(`${path}.filesTotal`, "less than the files listed")
  if ((o.commitsTotal as number) < (o.commits as unknown[]).length) throw new WriteError(`${path}.commitsTotal`, "less than the commits listed")
  const real = o.real as Obj
  const same = real.sameFilesTotal as number
  if (same < (real.sameFiles as unknown[]).length) throw new WriteError(`${path}.real.sameFilesTotal`, "less than the files listed")
  const commits = typeof real.commitsSince === "number" ? real.commitsSince : 0
  if ((same > 0 && (real.state === "as_it_was" || real.state === "moved_on")) || (commits > 0 && real.state === "as_it_was")) {
    throw new WriteError(`${path}.real.state`, "says the folder is fitter to take the work than what is beside it does (SAFETY.md TS-10)")
  }
}

function checkBlocked(o: Obj, path: string): void {
  const what = o.what as string
  if (hasHiddenCharacters(what)) throw new WriteError(`${path}.what`, "a hidden, direction-changing or control character not made visible (SAFETY.md TS-27)")
  if (o.digest !== blockedDigest(what, o.blockedBy as string)) throw new WriteError(`${path}.digest`, "not the digest of what is shown (SAFETY.md TS-25)")
  const choices = o.choices as unknown[]
  if (!choices.includes("leave") || new Set(choices).size !== choices.length) throw new WriteError(`${path}.choices`, "each once, and leave always among them")
}

/**
 * The yes a request asks for is its own: those with a kind of theirs (`REQUEST_CONFIRMATION`) ask with that and always say
 * what for; no other request asks with one of those kinds (`mayAskFor`). What only the request itself can tell is
 * for whoever makes the yes (`requestMayAskFor`).
 */
export function guardConfirmation(to: string, refused: unknown): void {
  if (!isObject(refused)) return
  const own = has(REQUEST_CONFIRMATION, to) || to === "isolated_choices.change" || to === "accounts.signin"
  const confirmation = refused.confirmation
  if (own && refused.cause === "needs_confirmation" && !isObject(confirmation)) {
    throw new WriteError("$.refused.confirmation", "needs_confirmation without what is to be confirmed")
  }
  if (!isObject(confirmation)) return
  if (!mayAskFor(to, confirmation.kind as string)) {
    throw new WriteError("$.refused.confirmation.kind", "not the yes this request asks for (PROTOCOL.md §11)")
  }
  if (confirmation.kind === "isolated_signin" && !(typeof confirmation.warning === "string" && confirmation.warning.trim() !== "")) {
    throw new WriteError("$.refused.confirmation.warning", "always says that what runs inside can use this sign-in (SAFETY.md TS-88)")
  }
}

/** A snapshot says of a feature all or nothing: its part, its setting and its word go together (PROTOCOL.md §11.17). */
export function guardSnapshot(snapshot: Obj): void {
  const announced = new Set((snapshot.server as Obj).features as string[])
  const settings = snapshot.settings as Obj
  const together = (feature: string, holder: Obj, key: string, path: string) => {
    if (announced.has(feature) !== has(holder, key)) throw new WriteError(`${path}.${key}`, "there exactly when its feature is announced (PROTOCOL.md §11.17)")
  }
  for (const [feature, parts] of Object.entries(SNAPSHOT_PARTS)) for (const part of parts) together(feature, snapshot, part, "$")
  for (const [feature, setting] of Object.entries(FEATURE_SETTING)) {
    // What workflows do is said only while "always" is on (§11.3; `checkSettings` holds the other half).
    if (setting !== "isolatedWorkflows" || settings.isolatedNote === "always") together(feature, settings, setting, "$.settings")
  }
  for (const [feature, below] of Object.entries(STANDS_ON)) {
    if (announced.has(feature) && !announced.has(below)) throw new WriteError("$.server.features", "a feature without the one it stands on (PROTOCOL.md §11.17)")
  }
  // With the switch off nothing that waits is said to begin with more than none (TS-153).
  if (settings.isolatedInternet === false && isObject(snapshot.sealedLine)) {
    for (const [i, w] of (objects(snapshot.sealedLine.waiting) ?? []).entries()) {
      if (isObject(w.state) && w.state.kind === "waiting" && w.state.for !== "internet" && isObject(w.less) && w.less.network !== "maker_only") {
        throw new WriteError(`$.sealedLine.waiting[${i}].less`, "would begin with the internet, and there is none (SAFETY.md TS-153)")
      }
    }
  }
  if (has(snapshot, "isolatedAnswers") && !announced.has("sealed")) throw new WriteError("$.isolatedAnswers", "of isolated sessions, which aren't announced (PROTOCOL.md §11.17)")
}

/** The other screen has nothing to scroll back to (PROTOCOL.md §11.9). The lines themselves are the terminal's own. */
export function guardScreen(screen: Obj): void {
  if (isObject(screen.modes) && screen.modes.otherScreen === true && Array.isArray(screen.before) && screen.before.length > 0) {
    throw new WriteError("$.before", "earlier lines beside the other screen, which has none (PROTOCOL.md §11.9)")
  }
}

/** What the server says on the speech channel: whatever a recogniser answered, only clean text leaves (TS-23). */
export function guardSpeech(frame: Obj): void {
  for (const k of ["guess", "heard", "says", "text"]) {
    if (typeof frame[k] === "string" && hasHiddenCharacters(frame[k])) {
      throw new WriteError(`$.${k}`, "words with a hidden, direction-changing or control character (SAFETY.md TS-23)")
    }
  }
}

function cleanLine(text: unknown, path: string): void {
  if (typeof text === "string" && (hasHiddenCharacters(text) || LINE_BREAK.test(text))) {
    throw new WriteError(path, "an agent's line must be one clean line: no control, hidden or line-breaking character (SAFETY.md NS-22)")
  }
}
function cleanText(text: unknown, path: string): void {
  if (typeof text === "string" && (hasHiddenCharacters(text) || /[\u2028\u2029]/.test(text))) {
    throw new WriteError(path, "an agent's words carry no control or hidden character (SAFETY.md NS-22)")
  }
}

/** The exit codes PROTOCOL.md §10.7, §11.10 and §11.18 give a refusal, by cause. The others may end with any but 0. */
const REFUSED_EXIT: Record<string, number> = { answer_in_app: 69, from_an_agent: 77, internet_off: 69, line_full: 75, needs_yes: 64, no_memory: 75, no_room: 75, no_session: 77, not_shut: 71, not_your_ticket: 77, not_yours_to_choose: 69, places_taken: 75, server_not_running: 70, ticket_lapsed: 75, too_many: 75, try_again: 75, turned_off: 69, usage: 64 }

/**
 * The code a followed session ends with (PROTOCOL.md §11.17): first that the look isn't finished, then what was found, then how it
 * ended. `undefined`: the contract gives none (a server that went meanwhile), only that it isn't 0.
 */
function endedExit(how: string, look: string): number | undefined {
  if (look === "incomplete" || look === "looking") return 3
  if (look === "found") return 2
  return ({ timed_out: 4, stopped: 5, failed: 1, computer_full: 1, room_used_up: 1, memory_used_up: 1, done: 0, finished: 0, gave_way: 0 } as Record<string, number>)[how]
}

/** The one command a go-between may run next: its own ticket, or the session it follows (check of PROTOCOL.md §11.10). */
const NEXT_COMMAND = /^nebrio isolated (?:run --ticket [a-z2-9]{10}|watch \w+)$/
/** While it runs, the record is only this much: it is read by an agent that has nothing to do yet. */
const RUNNING_LINES_MAX = 3
const RUNNING_LINE_MAX_CHARS = 200
/** Ended, and not by itself: the record must say that the work isn't done. */
const NOT_DONE: readonly unknown[] = ["failed", "nobody_waited", "out_of_time", "stopped"]

/** What an asking agent gets back instead of its helper's words (PROTOCOL.md §11.3, §11.10). */
function checkRecord(record: Obj): void {
  const says = record.says as string
  cleanText(says, "$.says")
  if (record.over === (record.outcome === "still_runs")) throw new WriteError("$.over", "false for still_runs, and for nothing else (PROTOCOL.md §11.10)")
  if (record.over === has(record, "next")) throw new WriteError("$.next", "there exactly while it isn't over (PROTOCOL.md §11.10)")
  if (!says.startsWith("NEBRIO")) throw new WriteError("$.says", "begins with Nebrio's own line (PROTOCOL.md §11.10)")
  if (record.outcome !== "finished" && /\bFINISHED\b/.test(says.split("\n").filter((l) => !l.startsWith("│ ")).join("\n"))) {
    throw new WriteError("$.says", "says finished of one that isn't (PROTOCOL.md §11.3)")
  }
  if (NOT_DONE.includes(record.outcome) && !says.includes("isn't done")) throw new WriteError("$.says", "doesn't say that the work isn't done (PROTOCOL.md §11.3)")
  if (!has(record, "next")) return
  if (!NEXT_COMMAND.test(record.next as string)) throw new WriteError("$.next", "no command a go-between may run (PROTOCOL.md §11.10)")
  const lines = says.split("\n")
  if (!lines[lines.length - 1].endsWith(record.next as string)) throw new WriteError("$.says", "its last line is the command to run now (PROTOCOL.md §11.10)")
  if (lines.length > RUNNING_LINES_MAX || lines.some((l) => l.length > RUNNING_LINE_MAX_CHARS)) throw new WriteError("$.says", "more than a few short lines while it runs (PROTOCOL.md §11.3)")
}

/** What the installer found: printed in a terminal and written into its log, a line each. */
function checkInstall(record: Obj): void {
  cleanLine(record.says, "$.says")
  for (const [list, keys] of [["missing", ["command"]], ["needsAdmin", ["command", "why"]], ["puts", ["path", "what"]]] as const) {
    ;(record[list] as Obj[]).forEach((x, i) => {
      for (const k of keys) cleanLine(x[k], `$.${list}[${i}].${k}`)
    })
  }
}

/** The command line's records (PROTOCOL.md §10.7, §11.10). */
export function guardCli(name: CliName, record: Record<string, unknown>): void {
  if (name === "cli.sealed.line") {
    switch (record.kind) {
      case "step":
        cleanLine(record.text, "$.text")
        break
      case "said":
        cleanText(record.text, "$.text")
        break
      case "question":
        cleanText(record.text, "$.text")
        ;(record.choices as unknown[]).forEach((c, i) => cleanLine(c, `$.choices[${i}]`))
        break
      case "ended": {
        const code = endedExit(record.how as string, (record.look as { kind: string }).kind)
        if (code === undefined ? record.exitCode === 0 : record.exitCode !== code) {
          throw new WriteError("$.exitCode", "not what the look and the end say: 3 not finished, 2 found, 4 time up, 5 stopped, 1 failed, 0 only when all is well (PROTOCOL.md §11.17, SAFETY.md NS-20)")
        }
        break
      }
    }
  }
  if (name === "cli.doctor") {
    const checks = record.checks as { id: string; state: string; says: string; why?: string; fix?: string }[]
    checks.forEach((c, i) => {
      cleanLine(c.says, `$.checks[${i}].says`)
      cleanLine(c.why, `$.checks[${i}].why`)
      cleanLine(c.fix, `$.checks[${i}].fix`)
    })
    const states = new Set(checks.map((c) => c.state))
    const expected = states.has("wrong") ? 2 : states.has("warning") ? 1 : states.has("not_checked") ? 3 : 0
    if (record.exitCode !== expected) throw new WriteError("$.exitCode", "not what its checks say: 2 wrong, else 1 warning, else 3 not checked, else 0 (PROTOCOL.md §11.17)")
  }
  if (name === "cli.isolated.record") checkRecord(record)
  if (name === "cli.install.found") checkInstall(record)
  if (name === "cli.refused") {
    cleanLine(record.says, "$.says")
    const code = has(REFUSED_EXIT, record.cause as string) ? REFUSED_EXIT[record.cause as string] : undefined
    if (code !== undefined && record.exitCode !== code) throw new WriteError("$.exitCode", "not the one PROTOCOL.md §11.10 and §11.18 give this cause")
  }
  if (name === "cli.sealed.queued" && (record.place as number) > SEALED_WAITING_MAX) throw new WriteError("$.place", "beyond the line's end (SAFETY.md TS-3)")
  if (name === "cli.sealed.choices") {
    const presets = record.presets as Obj[]
    const lists = record.lists as Obj[]
    presets.forEach((p, i) => cleanLine(p.name, `$.presets[${i}].name`))
    lists.forEach((l, i) => {
      cleanLine(l.name, `$.lists[${i}].name`)
      checkPlaceNames(l.places as unknown[], `$.lists[${i}].places`)
    })
    if (record.noInternetOnly === true) {
      if (lists.length > 0) throw new WriteError("$.lists", "no list may be used where only starts without internet are allowed (SAFETY.md TS-62)")
      presets.forEach((p, i) => {
        if (!noInternet(p.what as Obj)) throw new WriteError(`$.presets[${i}].what`, "not without internet, where only such starts are allowed (SAFETY.md TS-62)")
      })
    }
  }
  // Folders' and files' names are the session's own words, on a terminal here.
  if (name === "cli.sealed.left") (record.left as Obj[]).forEach((l, i) => ["folder", "rel", "says"].forEach((k) => cleanLine(l[k], `$.left[${i}].${k}`)))
  if (name === "cli.sealed.room") cleanLine((record.now as Obj).says, "$.now.says")
  if (name === "cli.accounts") {
    ;(record.accounts as Obj[]).forEach((agent, i) => {
      const at = `$.accounts[${i}]`
      cleanLine((agent.canAdd as Obj).says, `${at}.canAdd.says`)
      const answered = (agent.accounts as Obj[]).map((a, j): [Obj, string] => [a, `${at}.accounts[${j}]`])
      if (isObject(agent.isolated)) answered.push([agent.isolated, `${at}.isolated`])
      for (const [a, where] of answered) {
        cleanLine(a.plan, `${where}.plan`)
        cleanLine(a.says, `${where}.says`)
        if (isObject(a.signingIn)) cleanLine((a.signingIn.step as Obj).says, `${where}.signingIn.step.says`)
      }
    })
  }
  if (name === "cli.setup.older") {
    const list = (k: string) => record[k] as Obj[]
    list("takesOut").forEach((t, i) => cleanLine(t.says, `$.takesOut[${i}].says`))
    list("notRead").forEach((t, i) => cleanLine(t.writeDown, `$.notRead[${i}].writeDown`))
    list("openSessions").forEach((t, i) => cleanLine(t.name, `$.openSessions[${i}].name`))
    for (const k of ["takesOut", "openSessions"]) {
      if (record.found === false && list(k).length > 0) throw new WriteError(`$.${k}`, "of an older program that wasn't found (SAFETY.md TS-33)")
    }
  }
}
