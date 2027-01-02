/**
 * Later: messages sent again and again, and new sessions started later. One list per server, sent whole
 * (`snapshot.schedules`, `schedules_changed`), in the order things will go. The app's side is `nebrio.model.schedules`.
 *
 * A one-off message for later is still `message.send` with `later` (it sits in the session's queue); the schedules page
 * shows those beside these.
 *
 * Times are wall-clock times in the server's time zone (`ServerFacts.timeZone`), and work through the changes of summer
 * time as PROTOCOL.md §10.2 says. One repeats once a day at most.
 */
import { obj, str, int, bool, open, arr, lit, union, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readAgent, type At, type AgentKind, type SessionId, type DeviceId, type MessageId } from "./common.ts"
import { readAttachmentRef, type AttachmentRef } from "./sessions.ts"
import { cautionWords, type Caution } from "./accounts.ts"
import { readSealedLess, lessSaidOnce, sealedStartMore, type SealedLess, type SealedStartMore } from "./reach.ts"

/** "HH:MM", 24-hour, in the server's time zone. */
const time = str({ min: 5, max: 5 })

/** When it goes. */
export type ScheduleWhen =
  /** Once, at a moment (within a year). */
  | { kind: "at"; at: At }
  /** Once, when the agent's limit lifts (a start only; a message uses `message.send` `later`). */
  | { kind: "limit_lifts"; agent: AgentKind | Unlisted }
  | { kind: "daily"; time: string }
  /** Monday to Friday. */
  | { kind: "weekdays"; time: string }
  /** Chosen days, 1 = Monday … 7 = Sunday. */
  | { kind: "days"; days: number[]; time: string }
export const readScheduleWhen: Reader<ScheduleWhen | Unrecognised<string>> = union("kind", {
  at: obj({ kind: lit("at"), at: readAt }),
  limit_lifts: obj({ kind: lit("limit_lifts"), agent: readAgent }),
  daily: obj({ kind: lit("daily"), time }),
  weekdays: obj({ kind: lit("weekdays"), time }),
  days: obj({ kind: lit("days"), days: arr(int({ min: 1, max: 7 }), { max: 7 }), time }),
} as never)

/** What goes. */
export type ScheduleWhat =
  /** A message to one session, each time with the same words and files. */
  | { kind: "message"; sessionId: SessionId; text: string; attachments: (AttachmentRef | Unrecognised<string>)[] }
  /** A new session, with all a start has. `sealed` as in `session.start`. */
  | {
      kind: "start"
      folder: string
      agent: AgentKind | Unlisted
      caution: Caution | Unlisted
      providerId?: string
      /** The entry it runs on (`runs_on`), never beside `providerId`; `isolated` as in `session.start`. */
      runsOn?: string
      model?: string
      effort?: string
      firstMessage: { text: string; attachments: (AttachmentRef | Unrecognised<string>)[] }
      sealed?: { network: "home_network" | "internet_only" | "less" | Unlisted; readFolders: string[]; writeFolders?: string[]; onCopy?: boolean; less?: SealedLess } & SealedStartMore
    }
export const readScheduleWhat: Reader<ScheduleWhat | Unrecognised<string>> = union("kind", {
  message: obj({ kind: lit("message"), sessionId: str({ max: 128 }), text: str({ min: 1, max: 100_000 }), attachments: arr(readAttachmentRef, { max: 12 }) }),
  start: obj(
    {
      kind: lit("start"),
      folder: str({ max: 4096 }),
      agent: readAgent,
      caution: open(cautionWords),
      firstMessage: obj({ text: str({ min: 1, max: 100_000 }), attachments: arr(readAttachmentRef, { max: 12 }) }),
    },
    {
      providerId: str({ max: 64 }),
      runsOn: str({ min: 1, max: 64 }),
      model: str({ max: 200 }),
      effort: str({ max: 20 }),
      sealed: lessSaidOnce(obj({ network: open(["home_network", "internet_only", "less"] as const), readFolders: arr(str(), { max: 8 }) }, { writeFolders: arr(str(), { max: 4 }), onCopy: bool(), less: readSealedLess, ...sealedStartMore })),
    },
  ),
} as never)

/** What one time of a schedule did. */
export interface ScheduleRun {
  at: At
  result:
    | "failed" | "sent" | "started"
    /** The computer was off at the time and it is too long ago (more than 2 hours): skipped, and said. */
    | "skipped_missed"
    /** The last one hadn't gone yet: this one wasn't doubled. */
    | "skipped_previous_waiting"
    /** Missed while the computer was off, still recent enough: sent once when it was back. */
    | "sent_late"
    | Unlisted
  /** The server's sentence, for `failed` and the skips. */
  says?: string
  /** The session it went to or started. */
  sessionId?: SessionId
  messageId?: MessageId
}
export const readScheduleRun: Reader<ScheduleRun> = obj(
  { at: readAt, result: open(["failed", "sent", "sent_late", "skipped_missed", "skipped_previous_waiting", "started"] as const) },
  { says: str({ max: 500 }), sessionId: str({ max: 128 }), messageId: str({ max: 64 }) },
) as Reader<ScheduleRun>

/** Where a schedule stands. */
export type ScheduleState =
  /** Waiting for its next time (`Schedule.nextAt`), or, for `limit_lifts`, for the limit. */
  | { kind: "waiting" }
  /** Its time came; it waits until it can go. */
  | { kind: "due"; since: At; waitingFor: "agent_not_ready" | "ask_open" | "limit" | "session_busy" | "words_in_terminal" | /** An isolated start, and the computer's memory isn't enough for one more now. */ "memory" | Unlisted }
  /** Stopped, and why; `schedule.pause` with `paused: false` starts it again. `internet_off`: it needs the internet, which isolated sessions don't have here; it is set again by the server once they may. */
  | { kind: "stopped"; why: "failures" | "files_gone" | "internet_off" | "setter_removed" | Unlisted; at: At; says: string }
  /** Over for good, and why. Listed for 14 days, then dropped. */
  | { kind: "ended"; why: "done" | "folder_gone" | "session_gone" | Unlisted; at: At; says: string }
export const readScheduleState: Reader<ScheduleState | Unrecognised<string>> = union("kind", {
  waiting: obj({ kind: lit("waiting") }),
  due: obj({ kind: lit("due"), since: readAt, waitingFor: open(["agent_not_ready", "ask_open", "limit", "memory", "session_busy", "words_in_terminal"] as const) }),
  stopped: obj({ kind: lit("stopped"), why: open(["failures", "files_gone", "internet_off", "setter_removed"] as const), at: readAt, says: str({ max: 500 }) }),
  ended: obj({ kind: lit("ended"), why: open(["done", "folder_gone", "session_gone"] as const), at: readAt, says: str({ max: 500 }) }),
} as never)

export interface Schedule {
  /** Made by the app when the person first sets it, so a repeated `schedule.put` makes one schedule. */
  id: string
  /** Changes with every change; an edit names the revision it was based on. */
  revision: string
  what: ScheduleWhat | Unrecognised<string>
  when: ScheduleWhen | Unrecognised<string>
  paused: boolean
  /** Its next time. Absent when it waits for a condition, is due, stopped or ended. */
  nextAt?: At
  state: ScheduleState | Unrecognised<string>
  last?: ScheduleRun
  /** Failures one after another; it stops (`stopped` `failures`) at the third. */
  failuresInRow: number
  /** The device that set it (or last started it again): if that device is removed, it stops. */
  setBy: { deviceId: DeviceId; deviceName: string }
  setAt: At
}
export const readSchedule: Reader<Schedule> = obj(
  {
    id: str({ max: 64 }),
    revision: str({ max: 64 }),
    what: readScheduleWhat,
    when: readScheduleWhen,
    paused: bool(),
    state: readScheduleState,
    failuresInRow: int({ min: 0 }),
    setBy: obj({ deviceId: str({ max: 64 }), deviceName: str({ max: 72 }) }),
    setAt: readAt,
  },
  { nextAt: readAt, last: readScheduleRun },
) as Reader<Schedule>

/** At most this many schedules on a server, ended ones not counted. */
export const MAX_SCHEDULES = 30

export type { At }
