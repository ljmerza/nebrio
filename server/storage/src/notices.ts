/**
 * What the storage code tells of the server's files, in fixed words (STORAGE §1): the owner on the server's own screen and in its
 * log (`noticeWords`), and every device, in the same sentence, by `server_changed.notices` (`serverNotice`, `DeviceNotices`;
 * PROTOCOL §3.3). What `nebrio doctor` says of the state folder is in `state-check.ts`. A notice says how many of something were
 * lost, at the computer also which file it was, and never holds anything else read from a file.
 */
import type { Clock } from "./clock.ts"
import type { At } from "../../../contract/ts/common.ts"
import type { ServerNotice } from "../../../contract/ts/connection.ts"
import { AGENTS_MINUTES_NARROW } from "./limits.ts"

/** The files under a seal (`sealed-store.ts`). */
export type SealedFileName = "agent-folders/index.json" | "isolated-answers.json" | "isolated-choices.json" | "settings.json"

/** The lists whose loss is told with its number. */
export type CountedFile = "schedules.json" | "sealed-line.json"

/** How a file was lost. `stays`: it couldn't be set aside, or not even be looked at, so it is left as it is and not written. */
export type LostHow = { why: "damaged" | "newer"; stays?: true }

export type OwnerNotice =
  /** A file stands aside now; the server goes on as STORAGE says for that file. `changed`: its seal is wrong. `reset`: the owner's own doing. */
  | { kind: "set_aside"; file: string; storedAs: string; why: "changed" | "damaged" | "newer" | "reset" }
  /** A file can't be used and couldn't be put aside (e.g. read-only folder): it is left as it is and not written. */
  | { kind: "left_in_place"; file: string; why: "damaged" | "newer" | "unreadable" }
  /** `devices.json` was damaged or missing and the previous generation is used. */
  | { kind: "devices_from_prev"; why: "damaged" | "missing" | "stale" | "unreadable" }
  /** `devices.json` can't be used and there is no good `.prev`: every credentialed request is refused 503. */
  | { kind: "devices_broken"; why: "damaged" | "newer" | "unreadable" }
  /** The settings were lost: defaults are used with the way in off until the owner turns it on. */
  | ({ kind: "settings_reset" } & LostHow)
  /** The providers file was lost: providers are shown as none and their sessions stopped. */
  | ({ kind: "providers_lost" } & LostHow)
  /** The kept messages file was lost: the apps still hold every kept message. */
  | ({ kind: "kept_messages_lost" } & LostHow)
  /** A sealed file isn't as the server wrote it, and the narrow choices hold (SAFETY NS-10). `changed`: damaged or wrongly sealed. `removed`: it was there once. */
  | { kind: "sealed_reset"; file: SealedFileName; why: "changed" | "newer" | "removed" | "unreadable" }
  /** A list was lost and is empty now. `lost` is missing where it couldn't be counted. */
  | ({ kind: "list_lost"; file: CountedFile; lost?: number } & LostHow)
  /** The first start of a version with the switch for the internet of isolated sessions (PROTOCOL §11.19): they have none until it is turned on. */
  | { kind: "isolated_internet_new" }
  /** A file or folder of ours had wider rights than it should; they were put right. The owner's alone. */
  | { kind: "permissions_tightened"; file: string; from: number; to: number }

function octal(n: number): string {
  return "0" + (n & 0o777).toString(8)
}

/** What a file is to the person. Those that end in "/" stand for all below; the first that fits counts. */
const NAMES: readonly (readonly [file: string, name: string, many?: true])[] = [
  ["devices.json", "The list of paired devices"],
  ["settings.json", "The server's settings", true],
  ["isolated-choices.json", "The choices for isolated sessions", true],
  ["isolated-answers.json", "Your answers for isolated sessions", true],
  ["agent-folders/index.json", "The list of accounts"],
  ["remembered.json", "The list of answers already given"],
  ["kept-messages.json", "The list of kept messages"],
  ["redirects.json", "The list of where conversations went"],
  ["sessions-state.json", "The list of open and completed sessions"],
  ["refused-calls.json", "The list of refused calls"],
  ["waiting.json", "The list of what needs input"],
  ["continuations.json", "The list of stopped sessions that are to go on"],
  ["accounts.json", "The list of troubles with accounts"],
  ["providers.json", "The list of providers"],
  ["session-use.json", "The list of what sessions used"],
  ["self-update.json", "The note on the server's own updates"],
  ["upkeep.json", "The list of the agents' updates"],
  ["app/offer.json", "The note on the app on offer"],
  ["setup-history/", "The history of setup changes"],
  ["schedules.json", "The list of schedules"],
  ["sealed-line.json", "The line of isolated sessions"],
  ["turned-calls.json", "The list of sub-agents that became isolated sessions"],
  ["awaited.json", "The list of what sessions wait for"],
  ["activity/", "A year of the activity report"],
  ["attachments/", "The note on a file you sent"],
  ["app-logs/", "The list of logs from an app"],
  ["berths.json", "The list of terminals"],
  ["installed.json", "The list of what setup put where"],
  ["release-notes/", "The list of release notes"],
  ["changes/", "The list of files a session changed"],
  ["sent-messages.json", "The list of messages the apps sent"],
  ["session-providers.json", "The list of sessions with a provider"],
  ["setup-notes.json", "The list of what setup left behind"],
  ["older-program.json", "The list of what the older Nebrio left"],
  ["sealed/.commands.json", "The list of sessions started by command"],
  ["sealed/image.json", "The note on an image for isolated sessions"],
  ["sealed/image.small.json", "The note on an image for isolated sessions"],
  ["sealed/image.browser.json", "The note on an image for isolated sessions"],
  ["sealed/", "The record of an isolated session"],
  ["copies/looked.json", "The note on the last look at the copies"],
  ["copies/", "The note on an isolated session's copy"],
  ["outgoing/", "The note on a push"],
  ["packages/index.json", "The list of kept packages"],
  ["speech/own.json", "The note on the server's own recogniser"],
  ["identity/settings.key", "The key that guards the server's settings"],
  ["identity/server.key", "The server's key"],
  ["identity/server-id", "The server's id"],
]

function named(file: string): { name: string; was: string; it: string; them: string; are: string } {
  const plain = file.replace(/\.prev$/, "")
  const [, name, many] = NAMES.find(([f]) => (f.endsWith("/") ? plain.startsWith(f) : plain === f)) ?? ["", "A file of the server's"]
  return many ? { name, was: "were", it: "They", them: "them", are: "They stay as they are" } : { name, was: "was", it: "It", them: "it", are: "It stays as it is" }
}

/** What happened to a file that was lost, without what follows from it. */
function lostSays(file: string, { why, stays }: LostHow): string {
  const { name, was, it, them, are } = named(file)
  const kept = `${are}, and nothing in ${them} can be changed until that is mended.`
  if (why === "newer") return `${name} ${was} written by a newer Nebrio. ${stays ? kept : `${it} ${was} set aside as ${it.toLowerCase()} ${was === "was" ? "is" : "are"}, and this version begins ${was === "was" ? "a new one" : "anew"}.`}`
  return stays ? `${name} couldn't be read. ${kept}` : `${name} couldn't be read and ${was} set aside.`
}

/** What holds after a sealed file was reset, in the person's words. */
const holdsNow: Record<SealedFileName, string> = {
  "settings.json":
    "Isolated sessions are off, and so is starting them by command, until you turn them on again. One may run at a time, new sessions aren't told of them, no agent is updated by itself, and sessions don't move to the newest model. No isolated session has internet until you turn that on again.",
  "isolated-choices.json": `Your own lists and presets are gone, agents may use none of the others and start isolated sessions for ${AGENTS_MINUTES_NARROW} minutes at most, and no copy is deleted automatically, until you choose again on a paired device.`,
  "isolated-answers.json": "None of your answers for isolated sessions counts any more: the app asks again before the next one starts.",
  "agent-folders/index.json": "The default account of each agent is in use. Accounts you added are still there, under new names.",
}

const nothingOf: Record<CountedFile, string> = {
  "schedules.json": "Nothing in it runs.",
  "sealed-line.json": "Nothing in it is started.",
}

/** The sentence for a notice, whole: what it was, and what is off or gone because of it. The same at the computer and on every device. */
export function noticeSays(n: OwnerNotice): string {
  switch (n.kind) {
    case "set_aside": {
      const { name, was } = named(n.file)
      if (n.why === "reset") return `${name} ${was} set aside, because pairing was reset.`
      if (n.why === "changed") return `${name} ${was} changed outside Nebrio and set aside.`
      return n.why === "newer" ? lostSays(n.file, { why: "newer" }) : `${lostSays(n.file, { why: "damaged" })} Nebrio begins ${was === "was" ? "a new one" : "anew"}.`
    }
    case "left_in_place":
      return lostSays(n.file, { why: n.why === "newer" ? "newer" : "damaged", stays: true })
    case "devices_from_prev": {
      const how = { damaged: "couldn't be read", unreadable: "couldn't be read", missing: "was missing", stale: "was older than its previous copy" }[n.why]
      return `The list of paired devices ${how}. The previous copy is used; devices whose certificate was renewed since will renew it again.`
    }
    case "devices_broken":
      return `The list of paired devices ${n.why === "newer" ? "was written by a newer Nebrio" : "can't be read"}, and there is no good previous copy. Paired devices are refused until you repair it or reset pairing on the server's computer.`
    case "settings_reset":
      return `The server's settings ${n.why === "newer" ? "were written by a newer Nebrio" : "couldn't be read"}. Defaults are used, and the way in for phones is off until you turn it on.`
    case "providers_lost":
      return `${lostSays("providers.json", n)} Providers are shown as none and sessions using them are stopped. Nothing was guessed.`
    case "kept_messages_lost":
      return `${lostSays("kept-messages.json", n)} The devices that sent those messages still hold them.`
    case "sealed_reset": {
      const { name, was, it, them } = named(n.file)
      const how = {
        changed: `${was} changed outside Nebrio.`,
        removed: `${was} changed outside Nebrio: ${it.toLowerCase()} ${was} taken away.`,
        newer: `${was} written by a newer Nebrio.`,
        unreadable: `can't be read, and nothing in ${them} can be changed until that is mended.`,
      }[n.why]
      return `${name} ${how} ${holdsNow[n.file]}`
    }
    case "list_lost": {
      const lost = n.lost === undefined ? "How many were lost can't be told." : `${n.lost} ${n.lost === 1 ? "was" : "were"} lost.`
      return `${lostSays(n.file, n)} ${nothingOf[n.file]} ${lost}`
    }
    case "isolated_internet_new":
      return "Isolated sessions have no internet now. It is a switch of its own since this version, and off until you turn it on: in the app under Settings, or here with `nebrio sealed internet on`."
    case "permissions_tightened":
      return `${n.file} was ${octal(n.from)}; it is now ${octal(n.to)}.`
  }
}

/** The file a notice is about. */
function fileOf(n: OwnerNotice): string {
  switch (n.kind) {
    case "devices_from_prev":
    case "devices_broken":
      return "devices.json"
    case "settings_reset":
    case "isolated_internet_new":
      return "settings.json"
    case "providers_lost":
      return "providers.json"
    case "kept_messages_lost":
      return "kept-messages.json"
    default:
      return n.file
  }
}

/** The same for the owner at the computer: with the file's place, and where the old one is. */
export function noticeWords(n: OwnerNotice): string {
  if (n.kind === "permissions_tightened" || n.kind === "isolated_internet_new") return noticeSays(n)
  return `${noticeSays(n)} (${fileOf(n)}${n.kind === "set_aside" ? `, kept as ${n.storedAs}` : ""})`
}

/** The same as every device gets it. `null`: it is the owner's at the computer alone. */
export function serverNotice(n: OwnerNotice, at: At): ServerNotice | null {
  if (n.kind === "permissions_tightened" || (n.kind === "set_aside" && n.why === "reset")) return null
  if (n.kind === "isolated_internet_new") return { kind: "internet_off", says: noticeSays(n), at }
  const changed = n.why === "changed" || (n.kind === "sealed_reset" && n.why === "removed")
  return { kind: changed ? "changed_outside" : n.why === "newer" ? "newer_version" : "set_aside", says: noticeSays(n), at }
}

/**
 * What the devices are told while this server runs, in memory only. That a file was set aside or left in place isn't told beside
 * another notice of the same file, which says that too and what follows from it. One that comes again takes the place of the first.
 */
export class DeviceNotices {
  readonly #clock: Clock
  #all: { of: OwnerNotice["kind"]; file: string; notice: ServerNotice }[] = []

  constructor(clock: Clock) {
    this.#clock = clock
  }

  add(n: OwnerNotice): void {
    const notice = serverNotice(n, this.#clock.now())
    if (!notice) return
    const file = fileOf(n)
    const bare = (kind: OwnerNotice["kind"]): boolean => kind === "set_aside" || kind === "left_in_place"
    if (bare(n.kind) && this.#all.some((x) => x.file === file && !bare(x.of))) return
    this.#all = this.#all.filter((x) => x.file !== file || (x.of !== n.kind && !bare(x.of)))
    this.#all.push({ of: n.kind, file, notice: Object.freeze(notice) })
  }

  /** What such a notice told of holds no more: who hasn't heard of it needn't. */
  over(kind: OwnerNotice["kind"]): void {
    this.#all = this.#all.filter((x) => x.of !== kind)
  }

  list(): readonly ServerNotice[] {
    return this.#all.map((x) => x.notice)
  }
}

export type Notify = (n: OwnerNotice) => void
