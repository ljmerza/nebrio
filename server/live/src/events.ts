/**
 * Writing a numbered event once for many connections, and the events that are no part of the picture.
 */
import { writeEvent, WriteError, writeWhole, type EventType, type ServerEvent, type AskSettlement } from "../../codec/src/index.ts"
import type { AskSettledEvent, ChatUpdateEvent, MessageReturnedEvent, SetupFilesChangedEvent, SideAnswerEvent } from "../../../contract/ts/frames.ts"

type NoSeq<E> = E extends unknown ? Omit<E, "seq"> : never

/**
 * News: things that happen rather than units that are, so no snapshot holds them. To every connection by `core.tell`, or to one
 * by a followed channel. `this_device` is never sent (PROTOCOL.md §3.3): a device that settled an ask is named
 * `other_device` with its name, like any other, and learns it from its own answer.
 */
export type NewsEvent =
  | (Omit<AskSettledEvent, "seq" | "settled"> & { settled: AskSettlement & { by: Exclude<AskSettlement["by"], "this_device"> } })
  | NoSeq<MessageReturnedEvent>
  | NoSeq<SideAnswerEvent>
  | NoSeq<SetupFilesChangedEvent>

/** What a followed channel may carry: a followed conversation's changes, and news meant for one connection. */
export type FollowedEvent = NoSeq<ChatUpdateEvent> | NewsEvent

export const NEWS_TYPES: readonly EventType[] = ["ask_settled", "message_returned", "setup_files_changed", "side_answer"]
export const FOLLOWED_TYPES: readonly EventType[] = [...NEWS_TYPES, "chat_update"]

/** An event before it has its number. */
export type EventOut = { type: string } & Record<string, unknown>
/** Writes an event with the number it gets on one connection. */
export type Numbered = (seq: number) => string

/**
 * Checks an event once and gives a writer of it for any `seq`. The contract's writer puts `type`, then `seq`, first, so the
 * checked text is used again with only the number changed. Throws `WriteError` for an event the contract wouldn't carry.
 */
export function numbered(event: EventOut): Numbered {
  const base = writeWhole({ ...event, seq: 1 } as unknown as ServerEvent, writeEvent)
  const type = JSON.stringify(event.type)
  const head = `{"type":${type},"seq":1,`
  if (!base.startsWith(head)) return (seq) => writeWhole({ ...event, seq } as unknown as ServerEvent, writeEvent)
  const rest = base.slice(head.length)
  return (seq) => `{"type":${type},"seq":${seq},${rest}`
}

/** Refuses what isn't news, and `this_device`. Checked while running too: not every caller is typed. */
export function checkNews(event: EventOut, allowed: readonly EventType[]): void {
  if (!(allowed as readonly string[]).includes(event.type)) throw new WriteError("$.type", "not an event this way may send (the picture's units go through the picture)")
  if (event.type === "ask_settled" && (event.settled as { by?: unknown } | undefined)?.by === "this_device") {
    throw new WriteError("$.settled.by", "this_device is never sent; name the device as other_device")
  }
}
