/**
 * The writers. A message is written by the reader that reads it, in `write` mode (`read.ts`), which refuses what the contract
 * doesn't have: a field, a word or a variant that isn't listed, a text or list over its limit, a missing field. So a side can't
 * send what the other side's reader couldn't take, and there is one description of each message, not two.
 *
 * Fields are written in the order in which the contract lists them, so the same thing always gives the same text: that is what
 * the digests of a request (PROTOCOL.md §4) and the samples are compared by. A field whose value is `undefined` is left out:
 * absent is "not known"; `null` is written, "none".
 */
import { newContext, ReadError, type Reader } from "./read.ts"
import { registry, requestList } from "./frames.ts"
import type { Answer, Refusal } from "./common.ts"

/** Which of a request's two shapes. Everything else has one. */
export type Side = "request" | "answer"

function readerOf(name: string, side?: Side): Reader<unknown> {
  const entry = Object.prototype.hasOwnProperty.call(registry, name) ? registry[name] : undefined
  if (!entry) throw new ReadError(name, "no such message", "unknown_kind")
  const read = entry.kind === "request" ? (side === "answer" ? entry.answer : entry.request) : entry.read
  if (!read) throw new ReadError(name, "no such side", "unknown_kind")
  return read
}

/** `value` without fields that are `undefined`, all the way down. */
function withoutUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUndefined)
  if (typeof value !== "object" || value === null) return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined) Object.defineProperty(out, k, { value: withoutUndefined(v), enumerable: true, writable: true, configurable: true })
  }
  return out
}

/** The text of a message, or a `ReadError` that says where it doesn't fit. Nothing that doesn't fit is ever sent. */
export function writeMessage(name: string, value: unknown, side?: Side): string {
  return JSON.stringify(readerOf(name, side)(withoutUndefined(value), name, newContext("write")))
}

/** Reads a message's text: `request` for the server reading an app, `tolerant` for everyone reading a server. */
export function readMessage(name: string, text: string, side?: Side, mode: "tolerant" | "request" = "tolerant"): unknown {
  return readerOf(name, side)(JSON.parse(text), name, newContext(mode))
}

/** An answer that something was done. */
export function writeOk(to: string, requestId: string, seq: number, repeat: boolean, ok: unknown): string {
  return writeMessage(to, { type: "answer", requestId, to, seq, repeat, ok } satisfies Answer<unknown>, "answer")
}

/** An answer that something was refused. */
export function writeRefused(to: string, requestId: string, seq: number, repeat: boolean, refused: Refusal): string {
  return writeMessage(to, { type: "answer", requestId, to, seq, repeat, refused } satisfies Answer<unknown>, "answer")
}

/** Every request's name, in the contract's order. */
export const requestNames: string[] = requestList.map(([name]) => name)
