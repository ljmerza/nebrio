/**
 * What the tests share: folders of their own (removed after), a clock that only the test moves, the storage and the live core, and
 * a made-up app connected to that over a socket's stand-in. Nothing here runs an agent or looks for one.
 */
import { randomBytes } from "node:crypto"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { openServerStorage, realDisk, type ServerStorage, type OwnerNotice } from "../../storage/src/index.ts"
import { answersOnDisk, createLiveCore, type LiveCore, type LiveSocket, type LiveEnd } from "../../live/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { Clock, Timer } from "../src/ports.ts"
import { PLACE as SCRATCH } from "../../../test/place.ts"

export const WORK = join(dirname(fileURLToPath(import.meta.url)), "..")
export { SCRATCH }

/** A fresh folder. */
export function tempDir(t: { after(fn: () => void): void }, name = "t"): string {
  mkdirSync(SCRATCH, { recursive: true })
  const d = mkdtempSync(join(SCRATCH, `${name}-`))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  return d
}

/** Time the test moves. Timers fire in order when the clock passes them. */
export class FakeTime implements Clock, Timer {
  #now: number
  #timers: { at: number; fn: () => void; id: number }[] = []
  #id = 0
  constructor(start = Date.UTC(2026, 11, 15, 10, 0, 0)) {
    this.#now = start
  }
  now(): number {
    return this.#now
  }
  after(ms: number, fn: () => void): () => void {
    const id = ++this.#id
    this.#timers.push({ at: this.#now + Math.max(0, ms), fn, id })
    return () => {
      this.#timers = this.#timers.filter((t) => t.id !== id)
    }
  }
  /** Moves the clock, firing each timer due on the way (and giving promises a turn after each). */
  async advance(ms: number): Promise<void> {
    const end = this.#now + ms
    for (;;) {
      this.#timers.sort((a, b) => a.at - b.at || a.id - b.id)
      const next = this.#timers[0]
      if (!next || next.at > end) break
      this.#timers.shift()
      this.#now = Math.max(this.#now, next.at)
      next.fn()
      await settle()
    }
    this.#now = end
    await settle()
  }
  pending(): number {
    return this.#timers.length
  }
}

/** Lets queued promise work and I/O callbacks run. */
export async function settle(rounds = 5): Promise<void> {
  for (let k = 0; k < rounds; k++) await new Promise((r) => setImmediate(r))
}

export async function until(cond: () => boolean | Promise<boolean>, ms = 30_000, what = "condition"): Promise<void> {
  const end = Date.now() + ms
  while (!(await cond())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 15))
  }
}

export async function storageAt(root: string, clock: Clock, notices: OwnerNotice[] = []): Promise<ServerStorage> {
  const opened = await openServerStorage({
    root,
    disk: realDisk,
    clock,
    notify: (n) => notices.push(n),
    settings: { projectsFolder: join(root, "..", "projects"), phoneWayIn: true },
  })
  if (!opened.ok) throw new Error(`state folder refused: ${opened.check.says}`)
  return opened.storage
}

/** The picture a test server starts with: the snapshot sample's units. */
export function initialPicture() {
  const s = loadSample("snapshot").value as Record<string, any>
  return {
    server: s.server,
    settings: s.settings,
    devices: (s.devices as Record<string, unknown>[]).map(({ thisDevice: _t, ...d }) => d) as any,
    appOffer: null,
    serverUpdate: s.serverUpdate,
    serverLog: s.serverLog,
  }
}

export function liveCore(storage: ServerStorage, time: Clock & Timer): LiveCore {
  // The core brings its own copy of the storage's types; at run time it is the same.
  const memory = answersOnDisk(storage.remembered as never)
  return createLiveCore({ clock: time, timer: time, newId: () => randomBytes(16).toString("base64url"), memory, notices: () => storage.notices(), initial: initialPicture() })
}

/** A made-up app on one live connection: keeps every frame, sends requests and waits for their answers. */
export class FakeApp implements LiveSocket {
  readonly connectionId: string
  readonly deviceId: string
  frames: any[] = []
  closedWith: number | null = null
  readonly #core: LiveCore
  #end!: LiveEnd
  #n = 0
  constructor(core: LiveCore, deviceId = "dev-91c4e2") {
    this.deviceId = deviceId
    this.connectionId = `c-${Math.random().toString(36).slice(2, 8)}`
    this.#core = core
    this.#open()
  }
  #open(): void {
    this.closedWith = null
    this.#end = this.#core.openLive(this)
    this.#end.frame(JSON.stringify(loadSample("hello").value))
  }
  send(text: string): void {
    this.frames.push(JSON.parse(text))
  }
  unsentBytes(): number {
    return 0
  }
  close(code: number): void {
    if (this.closedWith === null) {
      this.closedWith = code
      this.#end.closed(code)
    }
  }
  events(type: string): any[] {
    return this.frames.filter((f) => f.type === type)
  }
  /** Sends a request; resolves with its answer frame. */
  async ask(type: string, fields: Record<string, unknown> = {}, opts: { requestId?: string; confirmed?: string[] } = {}): Promise<any> {
    const requestId = opts.requestId ?? `r-${++this.#n}-${this.connectionId}`
    const frame: Record<string, unknown> = { type, requestId, ...fields }
    if (opts.confirmed) frame.confirmed = opts.confirmed
    // The clock may have gone on for days since its last word: it comes again, as an app does.
    if (this.closedWith !== null) this.#open()
    this.#end.frame(JSON.stringify(frame))
    await until(() => this.frames.some((f) => f.type === "answer" && f.requestId === requestId), 15000, `answer to ${type}`)
    return this.frames.find((f) => f.type === "answer" && f.requestId === requestId)
  }
  /** Asks, and when the answer is a question, says yes to exactly that. */
  async askConfirmed(type: string, fields: Record<string, unknown> = {}): Promise<{ first: any; second: any }> {
    const first = await this.ask(type, fields)
    if (first.refused?.cause !== "needs_confirmation") return { first, second: first }
    const second = await this.ask(type, fields, { confirmed: [first.refused.confirmation.id] })
    return { first, second }
  }
}

/** The contract's sample of a message, as it is on the wire. */
export const sample = (name: string): any => loadSample(name).value

/** Every file below a folder whose content or name has one of the words in it. */
export function holding(dir: string, words: readonly string[]): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).flatMap((e) => {
    const path = join(e.parentPath, e.name)
    const text = e.isFile() ? readFileSync(path, "latin1") : ""
    return words.filter((w) => text.includes(w) || e.name.includes(w)).map((w) => `${path}: ${w}`)
  })
}
