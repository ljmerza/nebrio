/**
 * Text with half a character in it: what a byte of a file's name that is no UTF-8 is kept as inside the server, and what cutting a text in the wrong place
 * leaves. The writer refuses it, as no reader could take it. Who shows such a name makes its bytes visible; where one was forgotten, the message
 * goes out with U+FFFD in its place, since one letter is no reason to keep a whole session, an answer or a notice from the phone.
 */
import { HALF, WriteError } from "./write.ts"

/** The same data with no half character in it, never longer than it was. */
export function wholeText<T>(v: T): T {
  if (typeof v === "string") return v.toWellFormed() as T
  if (Array.isArray(v)) return v.map(wholeText) as T
  if (typeof v !== "object" || v === null || Object.getPrototypeOf(v) !== Object.prototype) return v
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k.toWellFormed(), wholeText(x)])) as T
}

/** Writes it, and once more without half characters where they alone kept it back. `mended` hears where the first one stood. */
export function writeWhole<T>(value: T, write: (v: T) => string, mended?: (e: WriteError) => void): string {
  try {
    return write(value)
  } catch (e) {
    if (!(e instanceof WriteError) || e.reason !== HALF) throw e
    const text = write(wholeText(value))
    mended?.(e)
    return text
  }
}
