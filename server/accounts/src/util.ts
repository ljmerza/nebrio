/** Small shared things: ids, the text guards (the conversations' reader's), one reading for everybody who asks at once. */
import { randomBytes, createHash } from "node:crypto"
import { mask, clean, cut } from "../../conversations/src/guard.ts"

/** What a `says` holds: an agent's or a service's own sentence, as far as a card opens. */
const SAYS_LONGEST = 500

export function newId(prefix: string, bytes = 6): string {
  return `${prefix}-${randomBytes(bytes).toString("hex")}`
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex")
}

/** An agent's own words on their way to a person: masked first (keys, tokens, e-mail addresses), cleaned, then cut. */
export function says(text: string, max = SAYS_LONGEST): string {
  const m = mask(text)
  const c = clean(m.text, true)
  return cut(c.text.trim(), max).text
}

/** Masked only (the whole text, kept for a `says` later). */
export function masked(text: string): string {
  return mask(text).text
}

/** The fields of something a program or a service said; none when it isn't an object. */
export const fieldsOf = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
export const textIn = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined)
export const numberIn = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined)

/** One run of `fn` for everyone who asks while it runs. */
export class Shared<T> {
  #running?: Promise<T>
  run(fn: () => Promise<T>): Promise<T> {
    if (!this.#running) {
      this.#running = fn().finally(() => {
        this.#running = undefined
      })
    }
    return this.#running
  }
  get busy(): boolean {
    return this.#running !== undefined
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
