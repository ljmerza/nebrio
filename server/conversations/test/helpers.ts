/**
 * Test helpers: temporary folders (removed after), fake time, files written in steps, and a
 * short form of entries for comparing.
 */
import { createHash, randomInt } from "node:crypto"
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import type { ChatEntry } from "../../codec/src/index.ts"
import { writeEvent } from "../../codec/src/index.ts"
import { handover, type Handover, type HandoverOptions } from "../src/handover.ts"
import { ConversationReader } from "../src/reader.ts"
import { searchConversations, type HitRow, type SearchCandidate, type SearchOptions } from "../src/search.ts"
import type { ConversationAt } from "../src/said.ts"
import { PLACE as SCRATCH } from "../../../test/place.ts"

/** The tree's folder for what comes and goes. */

let made = 0
/** A fresh folder; removed by `cleanup`. */
export async function tempDir(name: string): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = path.join(SCRATCH, `${process.pid}-${++made}-${name}`)
  await fsp.mkdir(dir, { recursive: true })
  return { dir, cleanup: () => fsp.rm(dir, { recursive: true, force: true }) }
}

export function jsonl(lines: unknown[]): string {
  return lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n"
}

/** The machine's own time, for what a watch on a real folder has to notice. */
export const realTime = {
  now: (): number => Date.now(),
  after: (ms: number, fn: () => void): (() => void) => {
    const t = setTimeout(fn, ms)
    return () => clearTimeout(t)
  },
}

/** What `f` gives once it gives something; what is waited for is there in milliseconds, so five seconds are a failure even on a busy machine. */
export async function soon<T>(f: () => T | undefined, what = "an answer", ms = 30_000): Promise<T> {
  for (const from = Date.now(); ; await sleep(3)) {
    const got = f()
    if (got !== undefined) return got
    if (Date.now() - from > ms) throw new Error(`waited too long for: ${what}`)
  }
}
export const until = (f: () => boolean, what: string, ms?: number): Promise<true> => soon(() => f() || undefined, what, ms)

/** Fake clock and timer: time moves only when told. */
export class FakeTime {
  t = 1_800_000_000_000
  #timers: { at: number; fn: () => void; id: number }[] = []
  #id = 0
  now = (): number => this.t
  after = (ms: number, fn: () => void): (() => void) => {
    const id = ++this.#id
    this.#timers.push({ at: this.t + Math.max(0, ms), fn, id })
    return () => {
      this.#timers = this.#timers.filter((x) => x.id !== id)
    }
  }
  get pending(): number {
    return this.#timers.length
  }
  /** Moves time on, running timers that fall due, in order. */
  advance(ms: number): void {
    const end = this.t + ms
    for (;;) {
      this.#timers.sort((a, b) => a.at - b.at || a.id - b.id)
      const next = this.#timers[0]
      if (!next || next.at > end) break
      this.#timers.shift()
      this.t = Math.max(this.t, next.at)
      next.fn()
    }
    this.t = end
  }
}

/** Reads a whole file at once into entries. */
export async function readWhole(at: ConversationAt, o: { helper?: boolean } = {}): Promise<ConversationReader> {
  const r = new ConversationReader(at, { keepEntries: true, helper: o.helper, tail: { pollMs: 0 } })
  await r.readOnce()
  return r
}

/** Writes `bytes` into `file` in pieces of `step` bytes, reading after each one; returns the reader. */
export async function readGrowing(at: ConversationAt, bytes: Buffer, step: number | ((i: number) => number), o: { helper?: boolean } = {}): Promise<ConversationReader> {
  fs.writeFileSync(at.path, "")
  const r = new ConversationReader(at, { keepEntries: true, helper: o.helper, tail: { pollMs: 0 } })
  await r.readOnce()
  let off = 0
  let i = 0
  while (off < bytes.length) {
    const n = Math.max(1, typeof step === "number" ? step : step(i++))
    fs.appendFileSync(at.path, bytes.subarray(off, off + n))
    off += n
    await r.readOnce()
  }
  return r
}

/** Entries without anything that may differ between equal readings. */
export function plain(entries: ChatEntry[]): unknown[] {
  return JSON.parse(JSON.stringify(entries))
}

/** A one-line form of an entry, for readable expectations. */
export function brief(e: ChatEntry): string {
  switch (e.kind) {
    case "person":
      return `${e.id} person[${e.from}] ${e.text}${e.attachments.length ? ` +${e.attachments.map((a) => ("name" in a ? a.name : "?")).join(",")}` : ""}`
    case "command":
      return `${e.id} command ${e.name}${e.args ? ` ${e.args}` : ""}${e.output ? ` => ${e.output.text}` : ""}`
    case "shell":
      return `${e.id} shell ${e.line}${e.output ? ` => ${e.output.text}` : ""}`
    case "reply":
      return `${e.id} reply${e.writing ? "(writing)" : ""} ${e.markdown}`
    case "thinking":
      return `${e.id} thinking${e.seconds !== undefined ? ` ${e.seconds}s` : ""}`
    case "tool":
      return `${e.id} tool ${e.tool}/${e.work} ${e.state} "${e.summary.text}"${e.failure ? ` !${e.failure.text}` : ""}${e.exitCode !== undefined ? ` exit=${e.exitCode}` : ""}${e.output ? ` out=${JSON.stringify(e.output.text)}` : ""}${e.change ? ` change=${e.change.path}+${e.change.added}-${e.change.removed}` : ""}${e.read ? ` read=${e.read.lines}` : ""}${e.helperId ? ` helper=${e.helperId}` : ""}`
    case "chart":
      return `${e.id} chart ${e.fallback}`
    case "ask":
      return `${e.id} ask/${e.askKind} "${e.short.text}"${e.settled ? ` ${e.settled.outcome} by ${e.settled.by}` : " open"}`
    case "helper":
      return `${e.id} helper ${e.helperId} ${e.state} "${e.purpose.text}"${e.report ? ` report="${e.report.text}"` : ""}`
    case "workflow":
      return `${e.id} workflow ${e.runId} ${e.name} ${e.stage} ${e.running}/${e.done}/${e.failed}`
    case "turn_end":
      return `${e.id} turn_end${e.seconds !== undefined ? ` ${e.seconds}s` : ""}`
    case "event":
      return `${e.id} event ${e.what}${e.by ? ` by ${e.by}` : ""}${e.says ? ` "${e.says}"` : ""}`
  }
  return `${(e as { id: string }).id} ?`
}

/**
 * Chance that can be had again: the n-th number is the hash of the seed and n (SHA-256, FIPS 180-4; its first six bytes, as much as
 * a number holds whole). The seed is printed; SEED=<n> repeats a run that failed.
 */
export function seeded(name: string): { seed: number; rand: () => number } {
  const seed = process.env.SEED ? Number(process.env.SEED) : randomInt(1_000_000)
  console.log(`${name}: seed ${seed} (repeat with SEED=${seed})`)
  let drawn = 0
  return { seed, rand: () => createHash("sha256").update(`${name}/${seed}/${drawn++}`).digest().readUIntBE(0, 6) / 2 ** 48 }
}

/** Every entry must pass the codec's writer, which refuses unknown fields and words and broken limits. */
export function assertReadable(entries: unknown[]): void {
  for (let i = 0; i < entries.length; i += 500) {
    const upserts = entries.slice(i, i + 500)
    writeEvent({ type: "chat_update", seq: 1, conversation: { sessionId: "s" }, epoch: "e", revision: 1, upserts, removed: [], appends: [] } as never)
  }
}

/** A search over conversations whose names are given with them. */
export function search(candidates: (SearchCandidate & HitRow)[], query: string, o: SearchOptions): ReturnType<typeof searchConversations> {
  return searchConversations(candidates, query, (c) => c as SearchCandidate & HitRow, o)
}

/** The hand-over of a conversation that has one. */
export async function handed(at: ConversationAt, o: HandoverOptions = {}): Promise<Handover> {
  const h = await handover(at, o)
  if (h === null || h === "no_message") throw new Error(`no hand-over: ${h}`)
  return h
}
