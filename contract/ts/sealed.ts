/**
 * Sealed sessions: what the server needs to run them and its state, the look at what a sealed
 * session left when it ended, and who started a session. The app's side is `nebrio.model.sealed`.
 *
 * A sealed session (people call it "isolated") runs in a container that can change one folder, read a few others and,
 * each with its own yes, write a few more; inside it nothing asks for permission to use a tool, "never" rules hold, and
 * questions and plans are still the person's.
 */
import { obj, str, int, bool, open, arr, lit, union, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, type At, type SessionId, type DeviceId } from "./common.ts"
import { sealedImages, type SealedImageWord } from "./reach.ts"

// ---------------------------------------------------------------------------------------------------------------------
// What sealed sessions need on this server, and its state.

export interface SealedStatus {
  /** The container tool (Docker). `no_permission`: the owner's user can't use it. `not_answering`: it runs and says nothing, since `since`; what runs in it goes on. */
  container: { state: "missing" | "no_permission" | "not_answering" | "not_running" | "ready" | "too_old" | Unlisted; version?: string; since?: At; says: string }
  /**
   * The sign-in sealed sessions use (never the person's own sign-in files): the one the agent made for itself for the
   * isolated sessions. The server holds no part of it and says here only what the agent answers.
   */
  signIn: { state: "ends_soon" | "expired" | "missing" | "ready" | /** The agent couldn't be asked. Never shown as missing. */ "not_known" | Unlisted; endsAt?: At }
  /** Both images (PROTOCOL.md §11.16). */
  images: SealedImage[]
  /** All of the above allow a start now. */
  canStart: boolean
  checkedAt: At
}
export interface SealedImage {
  image: SealedImageWord | Unlisted
  state: "building" | "failed" | "missing" | "outdated" | "ready" | Unlisted
  builtAt?: At
  /** On the disk. */
  bytes?: number
  progress?: { step: number; of: number; says: string }
  says?: string
  /** What is in it for building, by name, for the choice. */
  tools?: string[]
}
const imageStates = ["building", "failed", "missing", "outdated", "ready"] as const
const readProgress = obj({ step: int({ min: 0 }), of: int({ min: 1 }), says: str({ max: 200 }) })
export const readSealedImage: Reader<SealedImage> = obj(
  { image: open(sealedImages), state: open(imageStates) },
  { builtAt: readAt, bytes: int({ min: 0 }), progress: readProgress, says: str({ max: 500 }), tools: arr(str({ min: 1, max: 40 }), { max: 60 }) },
) as Reader<SealedImage>
export const readSealedStatus: Reader<SealedStatus> = obj({
  container: obj({ state: open(["missing", "no_permission", "not_answering", "not_running", "ready", "too_old"] as const), says: str({ max: 500 }) }, { version: str({ max: 40 }), since: readAt }),
  signIn: obj({ state: open(["ends_soon", "expired", "missing", "not_known", "ready"] as const) }, { endsAt: readAt }),
  images: arr(readSealedImage, { max: 10 }),
  canStart: bool(),
  checkedAt: readAt,
}) as Reader<SealedStatus>

// ---------------------------------------------------------------------------------------------------------------------
// The look at what a sealed session left. Nothing found and couldn't finish are never confused.

export interface Finding {
  /**
   * `set_aside`: moved out of the folder until a person puts it back (`fileId`); `link_out`: a link leading out of the
   * folder; `more_rights`: a file that makes a program run with more rights (set-user bits, capabilities); `runs_by_itself`:
   * something the computer or a tool runs without being told to (LISTS 11, first table: hooks, direnv, build files, a folder's
   * container; and services and crontabs); `agents_read`: what agents obey (LISTS 11, second table: instructions, settings).
   */
  kind: "agents_read" | "link_out" | "more_rights" | "runs_by_itself" | "set_aside" | Unlisted
  path: string
  /** Fixed words from the server, never text from the file. */
  says: string
  /**
   * The id `sealed.put_back` takes. For `set_aside`: to put it back. For any other kind: Nebrio couldn't move, read or put right what lies there, and it
   * stands here until the person says that they have dealt with it ("Dealt with", never "Put back").
   */
  fileId?: string
}
export const readFinding: Reader<Finding> = obj(
  { kind: open(["agents_read", "link_out", "more_rights", "runs_by_itself", "set_aside"] as const), path: str({ max: 4096 }), says: str({ max: 300 }) },
  { fileId: str({ max: 64 }) },
) as Reader<Finding>

export type SealedLook =
  /** The session ended; the look is under way. */
  | { kind: "looking"; since: At }
  | { kind: "found"; findings: Finding[]; at: At }
  /** Looked at everything; nothing found. */
  | { kind: "nothing_found"; at: At }
  /** The look couldn't be finished: what was found so far, and why it stopped. Never shown as nothing found. */
  | { kind: "incomplete"; why: "server_stopped" | "time" | "too_many_files" | "unreadable" | Unlisted; findings: Finding[]; at: At }
export const readSealedLook: Reader<SealedLook | Unrecognised<string>> = union("kind", {
  looking: obj({ kind: lit("looking"), since: readAt }),
  found: obj({ kind: lit("found"), findings: arr(readFinding, { max: 500 }), at: readAt }),
  nothing_found: obj({ kind: lit("nothing_found"), at: readAt }),
  incomplete: obj({ kind: lit("incomplete"), why: open(["server_stopped", "time", "too_many_files", "unreadable"] as const), findings: arr(readFinding, { max: 500 }), at: readAt }),
} as never)

// ---------------------------------------------------------------------------------------------------------------------
// Who started a session. Absent from a session: the server doesn't know.

export type StartedBy =
  /** From a paired device. */
  | { kind: "device"; deviceId: DeviceId; deviceName: string }
  /** Typed at the computer by a person, in the owner's own shell. */
  | { kind: "computer" }
  /**
   * By a command typed in another session's shell: the agent of that session, or a person in its terminal. `sessionId`
   * follows that session when it goes on under a new id (clear, going back).
   */
  | { kind: "session"; sessionId: SessionId }
  /** By a later start the person set (`schedule.put`). */
  | { kind: "schedule"; scheduleId: string }
export const readStartedBy: Reader<StartedBy | Unrecognised<string>> = union("kind", {
  device: obj({ kind: lit("device"), deviceId: str({ max: 64 }), deviceName: str({ max: 72 }) }),
  computer: obj({ kind: lit("computer") }),
  session: obj({ kind: lit("session"), sessionId: str({ max: 128 }) }),
  schedule: obj({ kind: lit("schedule"), scheduleId: str({ max: 64 }) }),
} as never)

/** What a sealed session may reach, beyond what every sealed session has (one folder it changes). */
export interface SealedReach {
  /** Folders it may write besides its own, each agreed to with its own yes. At most 4. */
  writeFolders?: string[]
  /** For a session started by a command: the server ends it at this moment whatever happens. */
  endsAt?: At
  /** The look at what it left, once it ended. */
  look?: SealedLook | Unrecognised<string>
}

export type { At }
