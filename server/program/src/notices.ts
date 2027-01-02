/**
 * What the owner is told, from every piece, in one place: each piece's typed notice turned into its own words (the
 * pieces' `…Words` functions), kept in memory for `nebrio notices`, written to the server's log by kind only, and
 * handed to whoever watches (the foreground server prints them). And the server's log for every piece's problems:
 * events and fixed words only, never content (CS-58: other strings are written as `len=N`).
 */
import { harmless, type LogValue, type Logger } from "../../upkeep/src/upkeep/logs.ts"
import { NOTICE_CHARS, LOG_WAITING } from "./numbers.ts"

export type NoticeFrom = "accounts" | "files" | "sealed" | "server" | "storage" | "upkeep" | "way_in"

export interface NoticeLine {
  at: number
  from: NoticeFrom
  kind: string
  words: string
}

export interface Notices {
  add(from: NoticeFrom, kind: string, words: string): void
  list(): NoticeLine[]
  clear(): number
  /** Called for each notice as it comes (the foreground server prints them). */
  onNotice(fn: (n: NoticeLine) => void): () => void
}

/** As many as `nebrio status` could print without anybody losing the first: some four screens; the server's log has the rest. */
const KEEP = 200

export function createNotices(o: { now(): number; log(): Logger | null }): Notices {
  const lines: NoticeLine[] = []
  const watchers = new Set<(n: NoticeLine) => void>()
  return {
    add(from, kind, words) {
      const n: NoticeLine = { at: o.now(), from, kind: /^[a-z][a-z0-9_]{0,47}$/.test(kind) ? kind : "notice", words: oneLine(words) }
      lines.push(n)
      if (lines.length > KEEP) lines.splice(0, lines.length - KEEP)
      o.log()?.line("owner_notice", { from: harmless(from), kind: harmless(n.kind) })
      for (const w of watchers) {
        try {
          w(n)
        } catch {
          /* a watcher's trouble */
        }
      }
    },
    list: () => lines.map((l) => ({ ...l })),
    clear() {
      const n = lines.length
      lines.length = 0
      return n
    },
    onNotice(fn) {
      watchers.add(fn)
      return () => watchers.delete(fn)
    },
  }
}

function oneLine(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").slice(0, NOTICE_CHARS)
}

/**
 * A word that is safe in the log as it is: a kind, a cause, an id, a version (lower case, no spaces, no slashes, short).
 * Anything with capitals or longer is written as its length only, so a key that slipped into a report never shows.
 */
const WORD = /^[a-z0-9][a-z0-9_.:-]{0,39}$/

/**
 * A logger that waits for the real one (the upkeep piece's, made later in the start) and writes what came before once it
 * is there.
 */
export class LateLog implements Logger {
  #real: Logger | null = null
  #waiting: { event: string; fields?: Record<string, LogValue> }[] = []
  set(real: Logger): void {
    this.#real = real
    for (const w of this.#waiting.splice(0)) real.line(w.event, w.fields)
  }
  get real(): Logger | null {
    return this.#real
  }
  line(event: string, fields?: Record<string, LogValue>): void {
    if (this.#real) this.#real.line(event, fields)
    else if (this.#waiting.length < LOG_WAITING) this.#waiting.push({ event, ...(fields ? { fields } : {}) })
  }
}

/**
 * A piece's report (a typed object of fixed words) as one log line: `event` is `<piece>.<kind>`; word-like strings
 * are written as they are, any other string only as its length, numbers and yes/no as they are, anything else left out.
 */
export function reportLine(log: Logger, piece: string, p: unknown): void {
  try {
    if (typeof p !== "object" || p === null) {
      log.line(`${piece}.report`)
      return
    }
    const o = p as Record<string, unknown>
    const kind = typeof o.kind === "string" && /^[a-z][a-z0-9_]{0,30}$/.test(o.kind) ? o.kind : typeof o.event === "string" && /^[a-z][a-z0-9_]{0,30}$/.test(o.event) ? o.event : "report"
    const fields: Record<string, LogValue> = {}
    for (const [k, v] of Object.entries(o)) {
      if (k === "kind" || (k === "event" && kind === o.event)) continue
      if (typeof v === "number" || typeof v === "boolean") fields[k] = v
      else if (typeof v === "string") fields[k] = WORD.test(v) ? harmless(v) : v
    }
    log.line(`${piece}.${kind}`, fields)
  } catch {
    /* the log's trouble */
  }
}
