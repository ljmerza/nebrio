/**
 * How what isolated sessions say and do is printed for people (SAFETY NS-22). A session's own words stand after `│ `, with every character that
 * could move the cursor made visible, and are broken to the window's width here rather than by the terminal; the command's own lines begin
 * `nebrio: `. So neither can pass for the other.
 */
import type { ChoicesReport, LeftReport, RoomReport, SealedLine, SealedQueued, SealedStarted } from "../../../contract/ts/cli.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"
import { size } from "../../box/src/words.ts"
import type { PresetWhat, SealedFinish, SealedLess, SealedLimit, SealedLineState, SealedLook } from "../../codec/src/index.ts"
import { clean } from "../../conversations/src/index.ts"
import { ours } from "./safe-line.ts"

/** One line, its tabs as spaces; a carriage return shows as one. */
const visible = (line: string): string => clean(line.replaceAll("\t", "    ").replaceAll("\r", "␍")).text

/** The session's own text: each line, and each piece of one that is wider than the window, after `│ `. */
export function theirs(text: string, columns?: number): string {
  const room = columns !== undefined && columns >= 20 ? columns - 3 : Infinity
  const out: string[] = []
  for (const raw of text.split("\n")) {
    let line = ""
    let width = 0
    for (const ch of visible(raw)) {
      // Counted wide rather than narrow: a line broken early is only short, one broken by the terminal could pass for ours.
      const w = ch.codePointAt(0)! >= 0x1100 ? 2 : 1
      if (width + w > room) {
        out.push(`│ ${line}`)
        line = ""
        width = 0
      }
      line += ch
      width += w
    }
    out.push(`│ ${line}`)
  }
  return `${out.join("\n")}\n`
}

export function clockTime(at: number): string {
  const d = new Date(at)
  const two = (n: number): string => String(n).padStart(2, "0")
  return `${two(d.getHours())}:${two(d.getMinutes())}`
}

export const HOW: Record<string, string> = {
  computer_full: "this computer's disk was nearly full; everything it made is there",
  done: "it is done", failed: "it failed", finished: "it had said its last word, and ended by itself",
  gave_way: "it was done, and made room for another; a message brings it back", memory_used_up: "it had no more memory",
  room_used_up: "it had no more room on the disk; everything it made is there", server_lost: "it was lost while the server was away",
  stopped: "it was stopped", timed_out: "its minutes ran out",
}
const WHY: Record<string, string> = {
  server_stopped: "the server stopped in between", time: "it took too long", too_many_files: "there were too many files",
  unreadable: "some of it couldn't be read",
}

export function lookWords(look: SealedLook): string {
  switch (look.kind) {
    case "nothing_found":
      return "nothing was found in what it left"
    case "found":
      return `${look.findings.length === 1 ? "one thing was" : `${look.findings.length} things were`} found in what it left`
    case "incomplete":
      return `not everything it left could be looked at (${WHY[look.why] ?? "it couldn't be finished"})${look.findings.length > 0 ? `; ${look.findings.length} found so far` : ""}`
    default:
      return "what it left wasn't looked at in full"
  }
}

/** A few names, and how many more. */
const some = (names: readonly string[], most = 6): string => (names.length <= most ? names.join(", ") : `${names.slice(0, most).join(", ")} and ${names.length - most} more`)

/** That one has the internet, where nothing was taken away: what it reaches less is `lessWords`' to say. */
export const reachWords = (less: SealedLess | undefined): string[] => (!less || less.network === "internet_only" ? ["with the internet"] : [])
/** What one reaches less than an ordinary one, as the server says it holds. Empty: nothing was taken away. */
export function lessWords(less: SealedLess | undefined, mayReach?: readonly string[]): string[] {
  if (!less) return []
  const out: string[] = []
  if (less.network === "maker_only") out.push("no internet: it reaches nothing but the model")
  else if (less.network === "places") out.push(mayReach ? `it reaches only ${some(mayReach)}` : "it reaches only the places chosen")
  else if (less.network !== "internet_only") out.push("it reaches less than usual")
  if (less.clean === "own_left_out") out.push("clean: without the owner's own instructions and tools")
  else if (less.clean === "project_left_out_too") out.push("clean: without the owner's own instructions and tools, and without the project's instructions")
  else if (less.clean !== "no") out.push("started clean")
  if (less.tools) out.push(less.tools.length === 0 ? "none of the connected tools" : `of the connected tools only ${some(less.tools)}`)
  return out
}
function finishWords(said: NonNullable<SealedStarted["finish"]>): string {
  const f = said as SealedFinish | { kind: "unknown" }
  return f.kind === "never" ? "it doesn't end by itself when it is done" : f.kind === "after" ? `it ends by itself ${f.minutes} ${f.minutes === 1 ? "minute" : "minutes"} after its last word` : ""
}
/** Where the sign-in of one is (TS-88). A place this command doesn't know yet is never passed over: the person is to count on the worse. */
export function signInWords(place: unknown, less?: { network: unknown }): string | undefined {
  if (place === undefined) return undefined
  if (place === "box") {
    const away = less?.network === "maker_only" ? "it can't send it away: the door stops that" : less?.network === "places" ? "it can send it nowhere but to the places it may reach" : "with the whole internet it could also send it away"
    return `the isolated sessions' own sign-in is inside: what runs there can read it and use it, and ${away}.`
  }
  if (place === "key_outside") return "its key stays outside: nothing in it can read it."
  return "what runs inside may be able to use the sign-in it works with, and read it."
}
/** What else is to be known of one that was started; what it reaches less is in the first line itself (DESIGN 10.13). */
export function alsoSaid(s: SealedStarted): string[] {
  return [
    ...(s.image === "small" ? ["it has the small image: without the tools projects are built with."] : []),
    ...(s.disk && sizeWords(s.disk) ? [`it may write ${sizeWords(s.disk)}.`] : []),
    ...(s.makerUnread ? ["Nebrio holds it to its maker's addresses but can't read what it says there."] : []),
    ...(s.finish && finishWords(s.finish) ? [`${finishWords(s.finish)}, unless more is asked of it.`] : []),
    ...(signInWords(s.signIn) ? [signInWords(s.signIn, s.less)!] : []),
  ]
}

const sizeWords = (s: RoomSize | { kind: "unknown" } | object): string => {
  const r = s as RoomSize
  return r.kind === "up_to" ? `${r.gb} GB at most` : r.kind === "no_limit" ? "as much as there is room for" : ""
}
/** Why one waits in the line. */
export function queuedWhy(q: SealedQueued): string {
  if (q.for === "memory") return "too little memory is free for one more now"
  if (q.for === "room") return "too little of the disk is free for one more now"
  return `every place is taken (${q.running} run${q.running === 1 ? "s" : ""}${q.limit !== undefined ? `, ${q.limit} may` : ""})`
}
/** `nebrio sealed room`: the two sizes, what is free, and whether one more could start. */
export function roomWords(r: RoomReport): string[] {
  const { disk, memory, says } = r.now
  return [
    `each isolated session may write ${sizeWords(r.disk) || "a size this command doesn't know"}, and have ${(r.memory as RoomSize).kind === "no_limit" ? "as much memory as there is" : sizeWords(r.memory) ? `${sizeWords(r.memory)} of memory` : "a size of memory this command doesn't know"}.`,
    `disk: ${size(disk.freeBytes)} free, ${size(disk.keptFreeBytes)} of it kept for the computer${disk.takenBytes === undefined ? "" : `; they take ${size(disk.takenBytes)}`}.`,
    `memory: ${size(memory.freeBytes)} of ${size(memory.totalBytes)} free${memory.ownMachine ? " in Docker's own machine" : ""}; they take ${size(memory.takenBytes)}.`,
    r.internet ? "they may reach the internet." : "they have no internet.",
    says,
  ]
}
/** `nebrio sealed left`: names are the sessions' own words. */
export function leftWords(r: LeftReport): string {
  const left = r.left.filter((l) => l.dealtAt === undefined)
  if (left.length === 0) return ours("nothing is left to be dealt with.")
  return left.map((l) => `${theirs(`${l.id}  ${l.folder}/${l.rel}`)}${ours(l.says)}`).join("")
}

/** So many places are shown: every one it tried, as the contract sends twenty at the most (PROTOCOL §9, `sealed.tried`), and as many of those it reached. */
const PLACES_SHOWN = 20
const placeLines = <P>(places: readonly P[], says: (p: P) => string, columns?: number): string =>
  places.slice(0, PLACES_SHOWN).map((p) => theirs(says(p), columns)).join("") + (places.length > PLACES_SHOWN ? ours(`and ${places.length - PLACES_SHOWN} more.`) : "")

/** What it tried to reach and what it did reach. The names are the session's own words. */
function reachedWords(l: Extract<SealedLine, { kind: "ended" }>, columns?: number): string {
  let out = ""
  if (l.tried && l.tried.times > 0) out += `${ours(`it tried ${l.tried.times === 1 ? "once" : `${l.tried.times} times`} to reach what it can't:`)}${placeLines(l.tried.places, (p) => `${p.name.text}${p.times > 1 ? ` (${p.times} times)` : ""}`, columns)}`
  const odd = l.reached?.places.filter((p) => p.unusual.length > 0 || p.refused > 0) ?? []
  if (l.reached && (odd.length > 0 || !l.reached.complete)) {
    out += ours(`it spoke with ${l.reached.placesTotal === 1 ? "one place" : `${l.reached.placesTotal} places`}${l.reached.complete ? "" : ", as far as it was counted"}${odd.length > 0 ? "; to look at:" : "."}`)
    out += placeLines(odd, (p) => `${p.name.text}: ${p.times} let through, ${p.refused} refused, ${bytes(p.sentBytes)} sent`, columns)
  }
  return out
}
/** What goes over a network is counted in thousands, unlike a disk's and a memory's `size`, and here a little matters: a key is a hundred bytes. */
const bytes = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} bytes`)

/** One line of a followed session, for people. */
export function sealedWords(l: SealedLine, id: string, columns?: number): string {
  switch (l.kind) {
    case "step":
      return theirs(l.text, columns)
    case "waiting":
      return ours({ agent: "it works.", answer: "it waits for an answer.", limit: "it waits for the account's limit to lift.", container: "it waits for its container.", place: "it waits in the line for a place.", memory: "it waits for memory, and starts by itself.", room: "it waits for room on the disk, and starts by itself.", internet: "it needs the internet, and isolated sessions have none now. It waits until you turn that on.", own_question: "it waits: the agent's own program asks something." }[l.for as string] ?? "it waits.")
    case "question": {
      const choices = l.choices.map((c, i) => `  ${i + 1}. ${c}`).join("\n")
      const own = l.secret === true ? "- (the secret on standard input)" : `"<your words>"`
      const how = l.choices.length === 0 ? own : `<number${l.multiple ? "…" : ""}>${l.freeWords ? `, or ${own}` : ""}`
      return `${ours("it asks:")}${theirs(l.text + (choices ? `\n${choices}` : ""), columns)}${ours(`answer with: nebrio sealed answer ${id} ${how}`)}`
    }
    case "said":
      return `${ours("its turn is done; it said:")}${theirs(l.text, columns)}${l.finishesAt !== undefined ? ours(`it ends by itself at ${clockTime(l.finishesAt)}, unless more is asked of it: nebrio sealed tell ${id} "<words>"`) : ""}`
    case "ended": {
      const look = l.look as SealedLook
      const found = "findings" in look ? look.findings : []
      return `${ours(`ended: ${HOW[l.how as string] ?? "it ended"}; ${lookWords(look)}.`)}${found.map((f) => theirs(findingWords(f), columns)).join("")}${reachedWords(l, columns)}`
    }
  }
}

function findingWords(f: { path?: string; says?: unknown }): string {
  const says = typeof f.says === "string" ? f.says : typeof (f.says as { text?: unknown } | undefined)?.text === "string" ? (f.says as { text: string }).text : ""
  return `${f.path ?? ""}${says ? `: ${says}` : ""}`
}

/** What a preset gives, in a few words. */
export function presetWords(w: PresetWhat): string {
  const less = lessWords(w.less)
  return [
    ...(w.network === "internet_only" ? ["the whole internet"] : w.network === "home_network" ? ["the internet and the home network"] : less.length > 0 ? less : ["less than usual"]),
    ...(w.onCopy ? ["on a copy"] : []), ...(w.readFolders.length > 0 ? [`reads ${some(w.readFolders, 3)}`] : []), ...(w.minutes !== undefined ? [`at most ${w.minutes} minutes`] : []),
    ...(w.finish && finishWords(w.finish) ? [finishWords(w.finish)] : []), ...(w.browser ? ["with a browser"] : []), ...(w.image === "small" ? ["in the small image"] : []),
  ].join("; ")
}

export function choicesWords(r: ChoicesReport): string {
  const out = [
    ours(`one may have ${r.mostMinutes} minutes at most.`),
    ...(r.noInternetOnly ? [ours("only without internet.")] : []),
    ...(r.mostDisk && sizeWords(r.mostDisk) ? [ours(`one may write ${sizeWords(r.mostDisk)}.`)] : []),
    ours(r.presets.length === 0 ? "there is no preset to use here." : "presets (--preset <name>):"),
    ...r.presets.map((p) => theirs(`${p.name}: ${presetWords(p.what)}`)),
    ours(r.lists.length === 0 ? "there is no list of places to use here." : "lists of places (--reach <list>, or --site <name> for one of them):"),
    ...r.lists.map((l) => theirs(`${l.name}: ${l.places.join(", ")}`)),
  ]
  return out.join("")
}

/** The line for people: how many run, then who waits, then what couldn't start. */
export function lineWords(l: SealedLineState): string[] {
  const out = [`${l.running === 0 ? "no isolated session a command started runs" : l.running === 1 ? "one isolated session a command started runs" : `${l.running} isolated sessions a command started run`}${l.waiting.length === 0 ? ", and none waits" : ""}.`]
  for (const w of l.waiting) {
    const s = w.state as { kind: string; says?: string; for?: string }
    const how = s.kind === "could_not_start" ? `couldn't start: ${s.says ?? ""}` : s.kind === "starting" ? "is being started" : `${({ memory: "waits for memory, ", room: "waits for room on the disk, ", internet: "waits for the internet, " } as Record<string, string>)[s.for ?? ""] ?? ""}since ${clockTime(w.joinedAt)}`
    out.push(`${w.place !== undefined ? `${w.place}. ` : ""}${w.waitId}  "${w.name.text}${w.name.cut ? "…" : ""}"  ${w.folder}${w.onCopy ? " (on a copy)" : ""}  ${how}`)
  }
  return out
}

/** How many may run at once. */
export const timeWords = (l: SealedLimit): string =>
  l.kind === "up_to" ? `${l.count} isolated ${l.count === 1 ? "session" : "sessions"} started by a command may run at once` : "as many isolated sessions as are asked for may run at once"
