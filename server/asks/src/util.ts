/**
 * Small shared helpers: digests, canonical JSON, ids, short texts, and what this part's logs may hold.
 */
import { createHash, randomBytes } from "node:crypto"
import type { ShortText } from "../../codec/src/index.ts"
import { shortText } from "../../conversations/src/index.ts"

export function sha256(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex")
}

/** JSON with object keys sorted at every depth: the same value always gives the same text (for digests). */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null"
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x === undefined ? null : x)).join(",")}]`
  const o = v as Record<string, unknown>
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`
}

/** A fresh id with a readable prefix: `ask-3f9c0a1b2c4d`. */
export function newId(prefix: string, bytes = 6): string {
  return `${prefix}-${randomBytes(bytes).toString("hex")}`
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz234567"
/** A key of `chars` random letters and digits of 32 kinds: 5 bits each. */
export function newKey(chars: number): string {
  return Array.from(randomBytes(chars), (b) => LETTERS[b & 31]).join("")
}

/** Text for a card, a notification or a list: masked by the one masker, cleaned, cut (VS-17). */
export const short = (text: string, max: number): ShortText => shortText(text, max)

/** Text as one line with single spaces: a dialog breaks its rows where the window ends, and the words are the same all the same. */
export function onOneLine(text: string): string {
  return text.split(/\s+/).filter((word) => word !== "").join(" ")
}

/**
 * One line for the owner's log. Typed fields only (DESIGN §6.6): kinds, outcomes, durations and fixed words; never a
 * command, prompt, question, reply, menu word or path.
 */
export interface LogLine {
  event: string
  kind?: string
  outcome?: string
  by?: string
  ms?: number
  why?: string
  count?: number
}
export type Log = (line: LogLine) => void

/** Timer shape shared with the live core. */
export interface Timer {
  after(ms: number, fn: () => void): () => void
}
export interface Clock {
  now(): number
}

export const systemClock: Clock = { now: () => Date.now() }
export const systemTimer: Timer = {
  after(ms, fn) {
    const t = setTimeout(fn, ms)
    t.unref?.()
    return () => clearTimeout(t)
  },
}

/** An error's class name, never its message (which may hold anything). */
export function errorName(e: unknown): string {
  if (e instanceof Error) return /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(e.name) ? e.name : "Error"
  return typeof e
}
