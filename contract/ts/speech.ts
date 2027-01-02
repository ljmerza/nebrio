/**
 * Speaking instead of typing, when the server listens: whether it can, fetching its own recogniser, and
 * the channel sound goes over. Sound and words live in memory only, on both sides. The app's side is `nebrio.model.speech`.
 */
import { obj, str, int, bool, open, arr, lit, union, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, type At } from "./common.ts"

export type SpeechState =
  /** `found`: a recogniser already on the computer answers in the open protocol; `own`: the server's own is in place. */
  | { kind: "ready"; by: "found" | "own" | Unlisted }
  /** None yet; the server's own could be fetched. */
  | { kind: "can_fetch"; bytes: number }
  | { kind: "fetching"; got: number; bytes: number; step: "checking" | "downloading" | "unpacking" | Unlisted }
  | {
      kind: "failed"
      /** `wrong_file`: what came wasn't exactly the file it should be; it was deleted, not used. */
      why: "did_not_start" | "disk_full" | "download_failed" | "wrong_file" | "other" | Unlisted
      says: string
      at: At
      /** What fetching it again would take. */
      bytes: number
    }
  /** This computer can't have one, and why: said before anything is fetched. */
  | { kind: "cannot"; why: "too_little_disk" | "too_little_memory" | "wrong_kind" | Unlisted; says: string }

export interface SpeechStatus {
  state: SpeechState | Unrecognised<string>
  /** Languages it knows (BCP 47, e.g. "en"). Empty: the recogniser doesn't say. */
  languages: string[]
  /** The server's own recogniser on disk now, in bytes, whether or not it is the one used: it can be taken away. Absent: none. */
  ownBytes?: number
  /**
   * Who made the server's own recogniser and under which licence, a line each: shown whole where it is offered and where
   * it is taken away. Absent: it isn't offered and isn't here.
   */
  credit?: string
  checkedAt: At
}
export const readSpeechStatus: Reader<SpeechStatus> = obj(
  {
    state: union("kind", {
      ready: obj({ kind: lit("ready"), by: open(["found", "own"] as const) }),
      can_fetch: obj({ kind: lit("can_fetch"), bytes: int({ min: 1 }) }),
      fetching: obj({ kind: lit("fetching"), got: int({ min: 0 }), bytes: int({ min: 1 }), step: open(["checking", "downloading", "unpacking"] as const) }),
      failed: obj({ kind: lit("failed"), why: open(["did_not_start", "disk_full", "download_failed", "wrong_file", "other"] as const), says: str({ max: 500 }), at: readAt, bytes: int({ min: 1 }) }),
      cannot: obj({ kind: lit("cannot"), why: open(["too_little_disk", "too_little_memory", "wrong_kind"] as const), says: str({ max: 500 }) }),
    } as never),
    languages: arr(str({ max: 35 }), { max: 200 }),
    checkedAt: readAt,
  },
  { ownBytes: int({ min: 0 }), credit: str({ max: 500 }) },
) as Reader<SpeechStatus>

// ---------------------------------------------------------------------------------------------------------------------
// The channel: wss://…/v1/take?pass=<pass>. One take per channel; sound goes as binary messages (PROTOCOL.md §11.6).

/** Sound is 16-bit little-endian, one channel, at this many samples a second. */
export const SPEECH_RATE = 16_000
/** A binary message holds at most one second. */
export const SPEECH_MAX_CHUNK_BYTES = SPEECH_RATE * 2
/** A take is at most fifteen minutes. */
export const SPEECH_MAX_SECONDS = 900
const words = str({ max: 40_000 })
const take = str({ min: 1, max: 64 })

export const speechFrames: Record<string, Reader<unknown>> = {
  /** App: the first frame. Sound may follow at once, before `speech.ready`. */
  "speech.start": obj({ type: lit("speech.start"), takeId: take, rate: lit(16_000) }, { language: str({ max: 35 }) }),
  /** App: no more sound. `keep: false`: the person dropped it, nothing more is wanted. */
  "speech.stop": obj({ type: lit("speech.stop"), takeId: take, keep: bool() }),
  /** Server: it listens. Within three seconds of `speech.start`, or the app hands over to the phone's own listener. */
  "speech.ready": obj({ type: lit("speech.ready"), takeId: take }),
  /**
   * Server: the words so far, whole. `heard`: read with care, and only the finished text may put it otherwise. `guess`: a quick reading of what was
   * said since; the next frame brings a better one in its place. `n` counts up from 1.
   */
  "speech.words": obj({ type: lit("speech.words"), takeId: take, n: int({ min: 1 }), heard: words, guess: words }),
  /** Server: the finished text, listened to in long stretches. It replaces everything shown. */
  "speech.done": obj({ type: lit("speech.done"), takeId: take, text: words }),
  /** Server: it can't go on. What is in the box stays there. */
  "speech.failed": obj({
    type: lit("speech.failed"),
    takeId: take,
    why: open(["cannot_listen", "listener_stopped", "too_fast", "too_long", "too_many", "too_slow"] as const),
    says: str({ max: 300 }),
  }),
}

export type { At }
