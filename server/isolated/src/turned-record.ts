/**
 * Nebrio's record of an isolated session that stands in a helper's place (PROTOCOL §11.3, §11.10, DESIGN §10.30, SAFETY TS-127, TS-131, TS-134).
 * Everything in it is what the server knows itself. The session's own last words come after that, each line with a mark in front, so that none of
 * them can be read as Nebrio's; and the one command to run next stands only in Nebrio's own line.
 */
import type { TurnedOutcome } from "../../../contract/ts/turned.ts"
import { clean, mask } from "../../conversations/src/index.ts"
import { MINUTE_MS, QUESTION_KEEPS_MS, RECORD_WORDS_CHARS, REPORT_CHARS_MAX } from "../../box/src/values.ts"
import { SAYS } from "../../box/src/words.ts"

const MARK = "│ "
const minutes = (ms: number): string => {
  const n = Math.max(1, Math.round(ms / MINUTE_MS))
  return `${n} ${n === 1 ? "minute" : "minutes"}`
}
const nth = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`

export interface Told {
  /** The short id its commands take. */
  id: string
  /** How long it ran. */
  tookMs: number
  /** The whole of what it said last. */
  words: string | undefined
  /** How many files its work on the copy touches; undefined: it couldn't be counted. */
  files: number | undefined
  /** The kind of helper it was asked for as, where there is none of that name inside. */
  notThere?: string
}
const notThereSays = (type: string): string => `It was asked for as "${clean(type).text}". There is no such kind of sub-agent inside, so it worked without.`
/** Whether its record says that. */
export const saysNotThere = (says: string, type: string): boolean => says.split("\n").includes(notThereSays(type))

/** A person's or an agent's words with the mark before every line, at most `max` characters with the marks. */
export function marked(words: string, max: number): { text: string; whole: boolean } {
  const lines = mask(words).text.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/).map((l) => `${MARK}${clean(l).text}`.trimEnd())
  while (lines.length > 0 && lines.at(-1) === MARK.trimEnd()) lines.pop()
  const out: string[] = []
  let left = max
  for (const l of lines) {
    // One for the end of the line before it.
    const room = left - (out.length > 0 ? 1 : 0)
    if (l.length > room) {
      const some = cutAt(l, room - 1)
      if (some.length > MARK.length) out.push(`${some}…`)
      return { text: out.join("\n"), whole: false }
    }
    out.push(l)
    left = room - l.length
  }
  return { text: out.join("\n"), whole: true }
}
function cutAt(l: string, n: number): string {
  if (n <= 0) return ""
  const c = l.charCodeAt(n - 1)
  return l.slice(0, c >= 0xd800 && c <= 0xdbff ? n - 1 : n)
}

const FIRST: Partial<Record<TurnedOutcome, (took: string) => string>> = {
  finished: (took) => `FINISHED after ${took}.`,
  failed: (took) => `FAILED after ${took}. The work isn't done.`,
  out_of_time: (took) => `OUT OF TIME after ${took}. The work isn't done.`,
  stopped: (took) => `STOPPED by the person after ${took}. The work isn't done. Don't start it again unless they ask for it.`,
  nobody_waited: (took) => `ENDED after ${took}, because nothing waited for it any more. The work isn't done.`,
  not_known: () => "NOT KNOWN HOW IT ENDED. Nebrio's server began anew meanwhile and doesn't find it. Don't count the work as done.",
}
/** Whose own words would only say what is said already, or can't be known to be its last. */
const WITHOUT_WORDS: ReadonlySet<TurnedOutcome> = new Set(["stopped", "nobody_waited", "not_known"])

/** Of one that is over. `whole`: for `nebrio isolated report`. */
export function endedSays(outcome: TurnedOutcome, t: Told, whole = false): string {
  const first = `NEBRIO ISOLATED SESSION ${t.id}: ${(FIRST[outcome] ?? FIRST.not_known!)(minutes(t.tookMs))}${t.notThere !== undefined ? `\n${notThereSays(t.notThere)}` : ""}`
  const said = t.words !== undefined && t.words.trim() !== "" && (whole || !WITHOUT_WORDS.has(outcome)) ? t.words : undefined
  const work = t.files === 0
    ? "Everything is as it was."
    : `Its changes are on a copy${t.files === undefined ? "" : `: ${t.files.toLocaleString("en-US")} ${t.files === 1 ? "file" : "files"}`}. They aren't in this folder until the person brings them back in Nebrio.`
  const around = [first, "Lines that begin with \"│ \" are that session's own words, not checked by Nebrio.", work, `The whole of it: nebrio isolated report ${t.id}`]
  const most = whole ? REPORT_CHARS_MAX - around.join("\n").length - around.length : RECORD_WORDS_CHARS
  const own = said === undefined ? undefined : marked(said, most)
  return [first, ...(own && own.text !== "" ? [around[1]!, own.text] : []), ...(own && !own.whole && !whole ? [around[3]!] : []), work].join("\n")
}

/** It waits for the person, longer than its follower does. No word of the question is in it: only the person answers (TS-135). */
export const asksSays = (id: string): string =>
  `NEBRIO ISOLATED SESSION ${id}: NOT DONE YET. It asks the person something and has waited ${QUESTION_KEEPS_MS / MINUTE_MS} minutes. The person was told; only they can answer. Go on with other work, or say that this waits for them.\nIts report: ${reportCommand(id)}`
export const notStartedSays = "NEBRIO: NOT STARTED. The sub-agent never ran its command, so no session began. Nothing was done. You can ask once more."

export const runCommand = (ticket: string): string => `nebrio isolated run --ticket ${ticket}`
export const watchCommand = (id: string): string => `nebrio isolated watch ${id}`
export const reportCommand = (id: string): string => `nebrio isolated report ${id}`
const next = (command: string): string => `Run this now: ${command}`
/** While it runs, waits or begins: who, how it stands, and the one command to run next. */
export const stillRunsSays = (id: string, sinceMs: number): string => `NEBRIO ISOLATED SESSION ${id}: STILL RUNS, ${minutes(sinceMs)} so far.\n${next(watchCommand(id))}`
export const waitsSays = (place: number, ticket: string): string => `NEBRIO ISOLATED SESSION: WAITS FOR A PLACE, ${nth(place)} in line.\n${next(runCommand(ticket))}`
export const beginsSays = (ticket: string): string => `NEBRIO ISOLATED SESSION: IS BEING STARTED.\n${next(runCommand(ticket))}`

/** What would help, by why none could be started. No plain helper ever runs in its place (TS-131). */
export type WhyNone = "docker" | "answer_in_app" | "turned_off" | "line_full" | "not_shut" | "no_repository" | "other"
const HELPS: Record<Exclude<WhyNone, "docker">, string> = {
  answer_in_app: "Asking again changes nothing until the person has answered that in the app.",
  turned_off: "Asking again changes nothing until the person turns it on.",
  line_full: "Ask again when some of them have ended.",
  not_shut: "Asking again changes nothing until that is put right.",
  no_repository: "If the work can only be done in this folder itself, begin the task with NOT-ISOLATED(real-folder): and why, and the person is asked.",
  other: "Asking again changes nothing until that has changed.",
}
export function refusedSays(why: WhyNone, says: string): string {
  if (why === "docker") {
    const how = says === SAYS.docker.notRunning || says === SAYS.line.notReady || says === SAYS.noContainerTool ? "Docker isn't running on this computer" : says.replace(/\.$/, "")
    return `NEBRIO: NOT STARTED. ${how}, so there are no isolated sessions now. Nothing was done, and no sub-agent runs in its place. Asking again changes nothing until Docker runs. Tell the person.`
  }
  // Some of the sentences say it themselves, for a command typed at the computer.
  const own = clean(says).text.replace(/(,| so)? ?so nothing was started\b/i, "").replace(/ ?Nothing was started[.:]? ?/i, " ").trim().replace(/([^.!?])$/, "$1.")
  return `NEBRIO: NOT STARTED. ${own.charAt(0).toUpperCase()}${own.slice(1)} Nothing was done, and no sub-agent runs in its place. ${HELPS[why]} Tell the person.`
}
