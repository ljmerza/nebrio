/**
 * What the server's own commands print when asked for JSON (`--json`), so that scripts and agents can read them and
 * tests can check them. Each is one JSON object per line. PROTOCOL.md §10 lists the commands, what
 * they do and their exit codes; 64 and 70 hold for all of them. None of this travels to a device.
 */
import { obj, str, int, bool, open, arr, lit, union, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, type At, type SessionId } from "./common.ts"
import { readSealedLook, type SealedLook } from "./sealed.ts"
import { readSealedFinish, readSealedLess, readSealedReached, readSealedTried, sealedImages, sealedSignInPlaces, type SealedImageWord, type SealedSignInPlace, type SealedFinish, type SealedLess, type SealedReached, type SealedTried } from "./reach.ts"
import { readPresetWhat, type PresetWhat } from "./isolated.ts"
import { readIsolatedRoom, readRoomSize, type IsolatedRoom, type RoomSize } from "./room.ts"
import { readAccountsOfAgent, type AccountsOfAgent } from "./agent-accounts.ts"
import { readRunsOn, type RunsOn } from "./runs-on.ts"

// ---------------------------------------------------------------------------------------------------------------------
// `nebrio doctor --json`: one report. Changes nothing.

/** What was looked at. Open: a newer server looks at more. */
export type DoctorCheckId =
  | "accounts" | "addresses" | "agents" | "certificate" | "clock" | "disk" | "docker" | "hooks"
  | "key_permissions" | "newest_version" | "older_program" | "ports" | "processes"
  | "service" | "shell_line" | "speech" | "state_folder"

export interface DoctorCheck {
  id: DoctorCheckId | Unlisted
  /** `not_checked`: it couldn't be looked at (said in `says`), which is never "fine". */
  state: "fine" | "not_checked" | "warning" | "wrong" | Unlisted
  /** What is so, in a line. */
  says: string
  /** Why it matters, in a line. Absent when fine. */
  why?: string
  /** The one command that mends it. Absent when fine or when nothing on this computer can. */
  fix?: string
}
export const readDoctorCheck: Reader<DoctorCheck> = obj(
  {
    id: open(["accounts", "addresses", "agents", "certificate", "clock", "disk", "docker", "hooks", "key_permissions", "newest_version", "older_program", "ports", "processes", "service", "shell_line", "speech", "state_folder"] as const),
    state: open(["fine", "not_checked", "warning", "wrong"] as const),
    says: str({ max: 500 }),
  },
  { why: str({ max: 500 }), fix: str({ max: 500 }) },
) as Reader<DoctorCheck>

export interface DoctorReport {
  version: string
  at: At
  /** Whether the server was running when it looked (doctor works without it). */
  serverRunning: boolean
  checks: DoctorCheck[]
  /** The exit code it ends with: 2 something is wrong; else 1 for a warning, whatever couldn't be checked beside it; else 3 when something couldn't be checked; else 0. */
  exitCode: number
}
export const readDoctorReport: Reader<DoctorReport> = obj({
  version: str({ max: 40 }),
  at: readAt,
  serverRunning: bool(),
  checks: arr(readDoctorCheck, { max: 100 }),
  exitCode: int({ min: 0, max: 3 }),
}) as Reader<DoctorReport>

// ---------------------------------------------------------------------------------------------------------------------
// `nebrio sealed follow <id> --json`: one line per thing that happened in a sealed session started by command.
// Without `--json`, the same lines are printed for people: the agent's lines start with "│ " and carry nothing but
// printable text (control and escape characters made visible), the command's own lines start with "nebrio: ", so
// an agent's text can never pass for the command's words.

export type SealedLine =
  /** A step of the agent, in one clean line (masked, cleaned, cut to 300 characters). */
  | { kind: "step"; at: At; text: string }
  /** What it waits for now. */
  | { kind: "waiting"; at: At; for: "agent" | "answer" | "container" | "internet" | "limit" | "memory" | "own_question" | "place" | "room" | Unlisted }
  /** A question, choices numbered from 1 for `nebrio sealed answer <id> <n>`. `secret`: its words are given on standard input (`-`), where no list of commands has them. */
  | { kind: "question"; at: At; askId: string; text: string; choices: string[]; multiple: boolean; freeWords: boolean; secret?: boolean }
  /** Its turn is done: the whole of what it said last (cleaned, not cut). */
  | { kind: "said"; at: At; text: string; /** It ends then by itself unless it is told more. */ finishesAt?: At }
  /** How it ended and what the look found. `exitCode` is the code `follow` ends with. */
  | { kind: "ended"; at: At; how: "done" | "failed" | "server_lost" | "stopped" | "timed_out" | /** The disk had too little room left, whatever this one may write. */ "computer_full" | /** Done, and nothing more was asked. */ "finished" | /** Done, and it made room for another. */ "gave_way" | "memory_used_up" | /** It had written as much as it may. */ "room_used_up" | Unlisted; look: SealedLook | Unrecognised<string>; exitCode: number; /** Without internet: what it tried to reach and couldn't. */ tried?: SealedTried; /** What it talked to, the unusual first. */ reached?: SealedReached }
export const readSealedLine: Reader<SealedLine | Unrecognised<string>> = union("kind", {
  step: obj({ kind: lit("step"), at: readAt, text: str({ max: 300 }) }),
  waiting: obj({ kind: lit("waiting"), at: readAt, for: open(["agent", "answer", "container", "internet", "limit", "memory", "own_question", "place", "room"] as const) }),
  question: obj({ kind: lit("question"), at: readAt, askId: str({ max: 64 }), text: str({ max: 4000 }), choices: arr(str({ max: 500 }), { max: 20 }), multiple: bool(), freeWords: bool() }, { secret: bool() }),
  said: obj({ kind: lit("said"), at: readAt, text: str({ max: 100_000 }) }, { finishesAt: readAt }),
  ended: obj({ kind: lit("ended"), at: readAt, how: open(["computer_full", "done", "failed", "finished", "gave_way", "memory_used_up", "room_used_up", "server_lost", "stopped", "timed_out"] as const), look: readSealedLook, exitCode: int({ min: 0, max: 255 }) }, { tried: readSealedTried, reached: readSealedReached }),
} as never)

/** `nebrio sealed start … --json` prints this once, then returns. */
export interface SealedStarted {
  sessionId: SessionId
  /** The server ends it then, whatever happens. */
  endsAt: At
  /** What it reaches less than an ordinary one, as it was checked. Absent: nothing was taken away, whatever was asked. */
  less?: SealedLess
  /** When it ends by itself once it is done. */
  finish?: SealedFinish | Unrecognised<string>
  /** Every place it may reach, for one held to a list. */
  mayReach?: string[]
  /** As `SealedRunMore.signIn`: whether what runs inside can use the sign-in. */
  signIn?: SealedSignInPlace | Unlisted
  /** As `SealedRunMore.image`. */
  image?: SealedImageWord | Unlisted
  /** How much it may write. */
  disk?: RoomSize | Unrecognised<string>
  /** As `SealedRunMore.makerUnread`. */
  makerUnread?: boolean
}
export const readSealedStarted: Reader<SealedStarted> = obj({ sessionId: str({ max: 128 }), endsAt: readAt }, { less: readSealedLess, finish: readSealedFinish, mayReach: arr(str({ max: 260 }), { max: 500 }), signIn: open(sealedSignInPlaces), image: open(sealedImages), disk: readRoomSize, makerUnread: bool() }) as Reader<SealedStarted>

// ---------------------------------------------------------------------------------------------------------------------
// `nebrio` commands of the third part.

/** `nebrio sealed … --wait --json` when every place is taken: printed once, then the lines as ever once it begins. */
export interface SealedQueued {
  waitId: string
  place: number
  /** How many hold a place now, and how many may. Absent `limit`: no limit (then why it waits is being started). */
  running: number
  limit?: number
  /** What it will reach less than an ordinary one. Absent: nothing was taken away, whatever was asked. */
  less?: SealedLess
  /** What it waits for. Absent: a place. */
  for?: "memory" | "place" | "room" | Unlisted
}
export const readSealedQueued: Reader<SealedQueued> = obj({ waitId: str({ min: 1, max: 64 }), place: int({ min: 1 }), running: int({ min: 0 }) }, { limit: int({ min: 1 }), less: readSealedLess, for: open(["memory", "place", "room"] as const) }) as Reader<SealedQueued>

/** Any command that refuses, with `--json`: why, and what the person or agent can do. */
export interface RefusedLine {
  /**
   * `places_taken`: every place is taken (`--wait` joins the line); `try_again`: another start was being made at that very moment;
   * `internet_off`: one with the internet was asked for, and it is off for isolated sessions here, or the person has said that none an agent starts has it;
   * `no_memory`: the computer's isn't enough for one more now, and `--no-wait` was said; `no_room`: too little is free on the disk; `not_shut`: as in PROTOCOL.md §5;
   * `not_yours_to_choose`: an agent asked for a place on none of the person's lists, for more than a preset or the person
   * gives, or for what only the person may set; `answer_in_app`: the agent has a question of its own for isolated sessions, or of
   * this folder, and only a person answers it, in the app; `not_your_ticket`: the ticket was made for another's call, or used by
   * another; `ticket_lapsed`: it wasn't used in time: the agent asks for its helper again.
   * `no_session`: `nebrio work` was called by nothing that runs below a session; `too_many`: that session has as much announced work as it may have.
   */
  cause: "answer_in_app" | "from_an_agent" | "in_use" | "internet_off" | "line_full" | "needs_yes" | "no_memory" | "no_room" | "no_session" | "not_found" | "not_shut" | "not_your_ticket" | "not_yours_to_choose" | "places_taken" | "server_not_running" | "ticket_lapsed" | "too_many" | "try_again" | "turned_off" | "usage" | "other" | Unlisted
  says: string
  exitCode: number
}
export const readRefusedLine: Reader<RefusedLine> = obj({
  cause: open(["answer_in_app", "from_an_agent", "in_use", "internet_off", "line_full", "needs_yes", "no_memory", "no_room", "no_session", "not_found", "not_shut", "not_your_ticket", "not_yours_to_choose", "places_taken", "server_not_running", "ticket_lapsed", "too_many", "try_again", "turned_off", "usage", "other"] as const),
  says: str({ max: 500 }),
  exitCode: int({ min: 1, max: 255 }),
}) as Reader<RefusedLine>

/** `nebrio sealed choices --json`: what whoever asks may choose from here, in this folder. An agent is shown only what agents may use. */
export interface ChoicesReport {
  /** The most minutes one may have in all. */
  mostMinutes: number
  /** Only without internet: it is off for isolated sessions here, or the person has said so for all that agents start. */
  noInternetOnly: boolean
  presets: { name: string; what: PresetWhat }[]
  lists: { name: string; places: string[] }[]
  /** The most one may write: an agent may ask for less. */
  mostDisk?: RoomSize | Unrecognised<string>
}
export const readChoicesReport: Reader<ChoicesReport> = obj({
  mostMinutes: int({ min: 1, max: 240 }),
  noInternetOnly: bool(),
  presets: arr(obj({ name: str({ max: 36 }), what: readPresetWhat }), { max: 50 }),
  lists: arr(obj({ name: str({ max: 36 }), places: arr(str({ max: 260 }), { max: 100 }) }), { max: 30 }),
}, { mostDisk: readRoomSize }) as Reader<ChoicesReport>

/** `nebrio sealed room --json`: what is set for isolated sessions here, and how the computer stands. */
export interface RoomReport {
  /** They may reach the internet. */
  internet: boolean
  disk: RoomSize | Unrecognised<string>
  memory: RoomSize | Unrecognised<string>
  now: IsolatedRoom
}
export const readRoomReport: Reader<RoomReport> = obj({ internet: bool(), disk: readRoomSize, memory: readRoomSize, now: readIsolatedRoom }) as Reader<RoomReport>

/** `nebrio sealed left --json`: what the look at the end couldn't move, read or put right, until a person has dealt with it. */
export interface LeftReport {
  left: { id: string; sessionId: SessionId; folder: string; /** Within the folder; bytes that aren't text are shown by their number. */ rel: string; says: string; at: At; dealtAt?: At }[]
}
export const readLeftReport: Reader<LeftReport> = obj({
  left: arr(obj({ id: str({ min: 1, max: 64 }), sessionId: str({ max: 128 }), folder: str({ max: 4096 }), rel: str({ max: 4096 }), says: str({ max: 500 }), at: readAt }, { dealtAt: readAt }), { max: 500 }),
}) as Reader<LeftReport>

/** `nebrio accounts --json`: what a device sees, no more. */
export interface AccountsReport {
  at: At
  accounts: AccountsOfAgent[]
  /** What Claude Code runs on (§11.21). Absent where it isn't installed. */
  runsOn?: RunsOn
}
export const readAccountsReport: Reader<AccountsReport> = obj({ at: readAt, accounts: arr(readAccountsOfAgent, { max: 8 }) }, { runsOn: readRunsOn }) as Reader<AccountsReport>

/** `nebrio setup --look --json` on a computer with the older program: what is there, what will be done, what isn't read. Changes nothing. */
export interface OlderFound {
  found: boolean
  version?: string
  running?: boolean
  /** Ports it holds. The new program doesn't take them over (DESIGN.md §10.11). */
  ports: number[]
  /** What will be taken out, exactly: the file and what in it. */
  takesOut: { kind: "container" | "hook" | "service" | "shell_line" | Unlisted; path: string; says: string }[]
  /** Its data, which stays where it is. */
  dataFolder?: string
  /** Not read by this program, with what to write down beforehand. */
  notRead: { what: "accounts" | "pairings" | "schedules" | "settings" | Unlisted; count?: number; writeDown: string }[]
  /** Sessions open in its terminals now: they are left behind, only after a yes. */
  openSessions: { name: string; folder: string; agent: string }[]
  /** The sessions couldn't be listed: said, never taken as none, and the yes is asked for all the same. */
  openSessionsUnknown: boolean
}
export const readOlderFound: Reader<OlderFound> = obj(
  {
    found: bool(),
    ports: arr(int({ min: 1, max: 65535 }), { max: 16 }),
    takesOut: arr(obj({ kind: open(["command", "container", "hook", "service", "shell_line"] as const), path: str({ max: 4096 }), says: str({ max: 300 }) }), { max: 100 }),
    notRead: arr(obj({ what: open(["accounts", "pairings", "schedules", "settings"] as const), writeDown: str({ max: 500 }) }, { count: int({ min: 0 }) }), { max: 20 }),
    openSessions: arr(obj({ name: str({ max: 200 }), folder: str({ max: 4096 }), agent: str({ max: 40 }) }), { max: 200 }),
    openSessionsUnknown: bool(),
  },
  { version: str({ max: 40 }), running: bool(), dataFolder: str({ max: 4096 }) },
) as Reader<OlderFound>

// ---------------------------------------------------------------------------------------------------------------------
// Installing, and what a release is made of (DESIGN.md §11).

/** `install-host.sh --look --json`: what it found and what it would do. Nothing has been changed. */
export interface InstallFound {
  at: At
  system: "linux" | "mac" | Unlisted
  processor: "arm64" | "x86_64" | Unlisted
  /** The version that would be installed. */
  version: string
  /** What it would do. `stop`: it can't be installed here, and `says` why. */
  would: "install" | "nothing" | "replace_older" | "stop" | "update" | Unlisted
  says: string
  /** Nebrio already here. Absent: not. */
  installed?: { version: string; running: boolean }
  /** The older program is here; `cli.setup.older` says all of it. */
  older: boolean
  /**
   * What isn't here and how it comes: with Nebrio, or by a command. One that needs administrator rights stands under `needsAdmin` too: the
   * installer asks and then runs it as shown; where it can't (no `sudo`), it stops and shows it. `compiler` is what node-pty's build
   * needs, Python with it. `service_manager`: `command` starts the server by hand, `nebrio setup`.
   */
  missing: { what: "compiler" | "node" | "service_manager" | Unlisted; comes: "by_command" | "with_nebrio" | Unlisted; command?: string }[]
  /** What needs administrator rights, and why. Empty: nothing does. */
  needsAdmin: { command: string; why: string }[]
  /** What goes where. */
  puts: { path: string; what: string }[]
}
export const readInstallFound: Reader<InstallFound> = obj(
  {
    at: readAt,
    system: open(["linux", "mac"] as const),
    processor: open(["arm64", "x86_64"] as const),
    version: str({ max: 40 }),
    would: open(["install", "nothing", "replace_older", "stop", "update"] as const),
    says: str({ max: 500 }),
    older: bool(),
    missing: arr(obj({ what: open(["compiler", "node", "service_manager"] as const), comes: open(["by_command", "with_nebrio"] as const) }, { command: str({ max: 500 }) }), { max: 10 }),
    needsAdmin: arr(obj({ command: str({ max: 500 }), why: str({ max: 300 }) }), { max: 10 }),
    puts: arr(obj({ path: str({ max: 4096 }), what: str({ max: 200 }) }), { max: 30 }),
  },
  { installed: obj({ version: str({ max: 40 }), running: bool() }) },
) as Reader<InstallFound>

/** What a file of a release is. An unknown one is passed over: nobody installs what they don't know. */
export type ReleaseFileKind = "desktop_app" | "installer" | "notices" | "phone_app" | "server" | "server_package"
const releaseFileKinds = ["desktop_app", "installer", "notices", "phone_app", "server", "server_package"] as const

/** `nebrio-release.json`. The server takes a file only if its name, size and SHA-256 stand here. */
export interface ReleaseManifest {
  version: string
  /** major × 1,000,000 + minor × 1,000 + patch: 1000000 for 1.0.0. */
  versionCode: number
  publishedAt: At
  files: { name: string; kind: ReleaseFileKind | Unlisted; system?: "linux" | "mac" | "windows" | Unlisted; processor?: "arm64" | "x86_64" | Unlisted; size: number; sha256: string }[]
  /** Optional files that aren't there this time, and why. */
  leftOut: { name: string; why: string }[]
  /** Files whose publisher the system can't check, so that the page for each says so. */
  unsigned: string[]
}
export const readReleaseManifest: Reader<ReleaseManifest> = obj({
  version: str({ max: 40 }),
  versionCode: int({ min: 1 }),
  publishedAt: readAt,
  files: arr(
    obj(
      { name: str({ min: 1, max: 200 }), kind: open(releaseFileKinds), size: int({ min: 1 }), sha256: str({ min: 64, max: 64 }) },
      { system: open(["linux", "mac", "windows"] as const), processor: open(["arm64", "x86_64"] as const) },
    ),
    { max: 60 },
  ),
  leftOut: arr(obj({ name: str({ min: 1, max: 200 }), why: str({ max: 300 }) }), { max: 60 }),
  unsigned: arr(str({ min: 1, max: 200 }), { max: 60 }),
}) as Reader<ReleaseManifest>

export type { At }
