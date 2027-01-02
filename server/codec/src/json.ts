/**
 * Strict JSON for untrusted input: what an app sends. Linear in the input, never recursing deeper than the depth limit,
 * and never throwing: every outcome is a value.
 *
 * Fatal (nothing in it can be trusted, not even its requestId): over the size limit (checked before anything else is
 * looked at), not UTF-8, not JSON, nested too deeply.
 *
 * Soft (the frame is JSON and its requestId may still be used to answer it, but it must be refused): a key repeated in
 * one object (two readers could see two different messages), a key `__proto__` (never a field of this protocol, and
 * dangerous to anything that copies objects), a lone surrogate in a string or key (can't be written as UTF-8, so
 * digests and copies would differ), a number that can't be held exactly (beyond ±2^53 as an integer, or infinite).
 * A soft problem's value is left out (repeated key: the first is kept; others: `null`), so nothing hostile survives.
 */
import { NESTED_MOST, MAX_NOTED_PROBLEMS } from "./limits.ts"

export type ParseFailure =
  | { kind: "too_large"; limit: number; size: number }
  | { kind: "not_utf8" }
  | { kind: "not_json"; offset: number }
  | { kind: "too_deep"; limit: number }

export type SoftProblemKind = "forbidden_key" | "lone_surrogate" | "number_out_of_range" | "repeated_key"
export interface SoftProblem {
  /** Where, as readers write paths (`$.a.b[2]`). Keys that aren't plain words are shown as `[?]`. */
  path: string
  kind: SoftProblemKind
}

export type ParseResult =
  | { ok: true; value: unknown; problems: SoftProblem[] }
  | { ok: false; failure: ParseFailure }

export interface ParseLimits {
  maxBytes: number
  levels?: number
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })

/** Byte length of a string as UTF-8, without building it. A lone surrogate counts as the 3 bytes of its replacement. */
export function utf8Length(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++ }
    else n += 3
  }
  return n
}

/** Parses untrusted JSON. Never throws. */
export function parseUntrusted(input: string | Uint8Array, limits: ParseLimits): ParseResult {
  const levels = limits.levels ?? NESTED_MOST
  let text: string
  if (typeof input === "string") {
    // Every UTF-16 unit is at least one byte, so a string longer than the limit is too large without measuring it.
    if (input.length > limits.maxBytes) return { ok: false, failure: { kind: "too_large", limit: limits.maxBytes, size: input.length } }
    const size = utf8Length(input)
    if (size > limits.maxBytes) return { ok: false, failure: { kind: "too_large", limit: limits.maxBytes, size } }
    text = input
  } else if (input instanceof Uint8Array) {
    if (input.byteLength > limits.maxBytes) return { ok: false, failure: { kind: "too_large", limit: limits.maxBytes, size: input.byteLength } }
    try {
      text = utf8.decode(input)
    } catch {
      return { ok: false, failure: { kind: "not_utf8" } }
    }
  } else {
    return { ok: false, failure: { kind: "not_json", offset: 0 } }
  }
  const p = new Parser(text, levels)
  try {
    p.ws()
    const value = p.value("$", 0)
    p.ws()
    if (p.i !== text.length) return { ok: false, failure: { kind: "not_json", offset: p.i } }
    return { ok: true, value, problems: p.problems }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, failure: e.failure }
    // Only a bug could get here; still not thrown past the reader.
    return { ok: false, failure: { kind: "not_json", offset: p.i } }
  }
}

class Fail {
  failure: ParseFailure
  constructor(failure: ParseFailure) {
    this.failure = failure
  }
}

const plainKey = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

class Parser {
  s: string
  i = 0
  levels: number
  problems: SoftProblem[] = []
  constructor(s: string, levels: number) {
    this.s = s
    this.levels = levels
  }

  bad(): never {
    throw new Fail({ kind: "not_json", offset: this.i })
  }

  note(path: string, kind: SoftProblemKind): void {
    if (this.problems.length < MAX_NOTED_PROBLEMS) this.problems.push({ path, kind })
  }

  ws(): void {
    const s = this.s
    while (this.i < s.length) {
      const c = s.charCodeAt(this.i)
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) this.i++
      else break
    }
  }

  value(path: string, depth: number): unknown {
    const s = this.s
    if (this.i >= s.length) this.bad()
    const c = s.charCodeAt(this.i)
    if (c === 0x7b /* { */) return this.object(path, depth + 1)
    if (c === 0x5b /* [ */) return this.array(path, depth + 1)
    if (c === 0x22 /* " */) {
      const str = this.string()
      if (!str.isWellFormed()) { this.note(path, "lone_surrogate"); return null }
      return str
    }
    if (c === 0x2d /* - */ || (c >= 0x30 && c <= 0x39)) return this.number(path)
    if (s.startsWith("true", this.i)) { this.i += 4; return true }
    if (s.startsWith("false", this.i)) { this.i += 5; return false }
    if (s.startsWith("null", this.i)) { this.i += 4; return null }
    return this.bad()
  }

  object(path: string, depth: number): Record<string, unknown> {
    if (depth > this.levels) throw new Fail({ kind: "too_deep", limit: this.levels })
    const s = this.s
    this.i++ // {
    const out: Record<string, unknown> = {}
    this.ws()
    if (s.charCodeAt(this.i) === 0x7d) { this.i++; return out }
    for (;;) {
      this.ws()
      if (s.charCodeAt(this.i) !== 0x22) this.bad()
      const key = this.string()
      const keyOk = key.isWellFormed()
      const at = keyOk && plainKey.test(key) ? `${path}.${key}` : `${path}[?]`
      this.ws()
      if (s.charCodeAt(this.i) !== 0x3a /* : */) this.bad()
      this.i++
      this.ws()
      const v = this.value(at, depth)
      if (!keyOk) this.note(at, "lone_surrogate")
      else if (key === "__proto__") this.note(at, "forbidden_key")
      else if (has(out, key)) this.note(at, "repeated_key")
      else out[key] = v
      this.ws()
      const c = s.charCodeAt(this.i)
      if (c === 0x2c /* , */) { this.i++; continue }
      if (c === 0x7d /* } */) { this.i++; return out }
      this.bad()
    }
  }

  array(path: string, depth: number): unknown[] {
    if (depth > this.levels) throw new Fail({ kind: "too_deep", limit: this.levels })
    const s = this.s
    this.i++ // [
    const out: unknown[] = []
    this.ws()
    if (s.charCodeAt(this.i) === 0x5d) { this.i++; return out }
    for (;;) {
      this.ws()
      out.push(this.value(`${path}[${out.length}]`, depth))
      this.ws()
      const c = s.charCodeAt(this.i)
      if (c === 0x2c) { this.i++; continue }
      if (c === 0x5d) { this.i++; return out }
      this.bad()
    }
  }

  /** A string, opening quote at `i`. Escapes per RFC 8259; raw control characters are not JSON. */
  string(): string {
    const s = this.s
    this.i++ // "
    let out = ""
    let from = this.i
    for (;;) {
      if (this.i >= s.length) this.bad()
      const c = s.charCodeAt(this.i)
      if (c === 0x22) {
        out += s.slice(from, this.i)
        this.i++
        return out
      }
      if (c < 0x20) this.bad()
      if (c !== 0x5c /* \ */) { this.i++; continue }
      out += s.slice(from, this.i)
      const e = s.charCodeAt(this.i + 1)
      switch (e) {
        case 0x22: out += '"'; break
        case 0x5c: out += "\\"; break
        case 0x2f: out += "/"; break
        case 0x62: out += "\b"; break
        case 0x66: out += "\f"; break
        case 0x6e: out += "\n"; break
        case 0x72: out += "\r"; break
        case 0x74: out += "\t"; break
        case 0x75: {
          const hex = s.slice(this.i + 2, this.i + 6)
          if (!/^[0-9A-Fa-f]{4}$/.test(hex)) this.bad()
          out += String.fromCharCode(parseInt(hex, 16))
          this.i += 4
          break
        }
        default: this.bad()
      }
      this.i += 2
      from = this.i
    }
  }

  number(path: string): number | null {
    const s = this.s
    const start = this.i
    let integral = true
    if (s.charCodeAt(this.i) === 0x2d) this.i++
    const digits = () => {
      const d0 = this.i
      while (this.i < s.length) {
        const c = s.charCodeAt(this.i)
        if (c >= 0x30 && c <= 0x39) this.i++
        else break
      }
      if (this.i === d0) this.bad()
    }
    if (s.charCodeAt(this.i) === 0x30) this.i++
    else digits()
    if (s.charCodeAt(this.i) === 0x2e /* . */) { integral = false; this.i++; digits() }
    const c = s.charCodeAt(this.i)
    if (c === 0x65 || c === 0x45) {
      integral = false
      this.i++
      const sign = s.charCodeAt(this.i)
      if (sign === 0x2b || sign === 0x2d) this.i++
      digits()
    }
    const n = Number(s.slice(start, this.i))
    if (!Number.isFinite(n) || (integral && !Number.isSafeInteger(n))) {
      this.note(path, "number_out_of_range")
      return null
    }
    return n
  }
}
