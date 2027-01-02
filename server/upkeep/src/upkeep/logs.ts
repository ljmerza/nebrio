/**
 * The server's own logs (STORAGE §2.6, DESIGN §6.6; SAFETY CS-55, CS-57, CS-58):
 * - `log/nebrio-host.log`, always on; with 10 MB it is put aside as `.1`, the ones before it move on to `.4`, and the oldest goes: five files (`SERVER_LOG`).
 * - `log/debug.log`, only while it is switched on (`server_log.switch`). It ends by itself after a day, over a restart too (`settings.json`
 *   `debugLogEndsAt`), and grows no larger than the other. Its contents never go to a device.
 *
 * Both take typed fields only. A plain string is written as its length (`len=N`); only text wrapped `harmless()` is written, and even that is masked by
 * what it looks like and cut to one short line. A secret's place is written as its kind (`secret()`). So no log holds a word anybody said, a command, a
 * file name or a key.
 */
import type { ServerLogState } from "../../../codec/src/index.ts"
import type { StateFolder, SettingsStore } from "../../../storage/src/index.ts"
import { DEBUG_LOG_FILE, SERVER_LOG_FILE } from "../names.ts"
import { DEBUG_LOG_FOR_MS, DEBUG_SIZE_EVERY_MS, SERVER_LOG } from "../numbers.ts"
import type { Clock, Timer } from "../ports.ts"
import { mask } from "../text/shown.ts"

const HARMLESS = Symbol("harmless")
const SECRET = Symbol("secret")

export interface Harmless {
  readonly [HARMLESS]: string
}
export interface Secret {
  readonly [SECRET]: "code" | "key" | "path" | "secret" | "token" | "url"
}

/** Text known to be safe to write (a fixed word, a version, a cause). Still masked and cut. */
export function harmless(text: string): Harmless {
  return { [HARMLESS]: text }
}

/** A secret's place: only its kind is written. */
export function secret(kind: Secret[typeof SECRET]): Secret {
  return { [SECRET]: kind }
}

export type LogValue = number | boolean | null | undefined | string | Harmless | Secret

function field(v: LogValue): string {
  if (v === null || v === undefined) return "-"
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "nan"
  if (typeof v === "boolean") return v ? "yes" : "no"
  if (typeof v === "string") return `len=${v.length}`
  if (HARMLESS in v) {
    const t = mask(v[HARMLESS]).text.replace(/[\u0000-\u001f\u007f-\u009f\s"]+/g, "_")
    return t.length > 120 ? t.slice(0, 120) + "…" : t || "_"
  }
  return `<${v[SECRET]}>`
}

/** One line of a log: time, event, fields. */
export function formatLine(at: number, event: string, fields: Record<string, LogValue> = {}): string {
  const ev = /^[a-z][a-z0-9_.]{0,47}$/.test(event) ? event : "event"
  const parts = [new Date(at).toISOString(), ev]
  for (const [k, v] of Object.entries(fields)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(k)) continue
    parts.push(`${k}=${field(v)}`)
  }
  return parts.join(" ") + "\n"
}

/** A log file in the state folder, written one line at a time in order, and put aside when it is full. */
class LogFile {
  readonly #folder: StateFolder
  /** The one written to first, then the ones put aside, newest first. */
  readonly #files: readonly string[]
  readonly #bytes: number
  #chain: Promise<void> = Promise.resolve()
  #size = -1

  constructor(folder: StateFolder, rel: string, limits: LogLimits) {
    this.#folder = folder
    this.#files = [rel, ...Array.from({ length: limits.files - 1 }, (_, i) => `${rel}.${i + 1}`)]
    this.#bytes = limits.bytes
  }

  /** Resolves when every line written so far is on disk. */
  flushed(): Promise<void> {
    return this.#chain
  }
  write(line: string): void {
    this.#chain = this.#chain.then(() => this.#write(line)).catch(() => {})
  }

  async #write(line: string): Promise<void> {
    const rel = this.#files[0]!
    const bytes = Buffer.byteLength(line)
    if (this.#size < 0) this.#size = await this.#sizeOf(rel)
    if (this.#size > 0 && this.#size + bytes > this.#bytes) {
      for (let i = this.#files.length - 1; i > 0; i--) {
        if ((await this.#folder.info(this.#files[i - 1]!))?.kind === "file") await this.#folder.move(this.#files[i - 1]!, this.#files[i]!)
      }
      this.#size = 0
    }
    await this.#folder.appendFile(rel, line, { mode: 0o600 })
    this.#size += bytes
  }

  async #sizeOf(rel: string): Promise<number> {
    const i = await this.#folder.info(rel)
    return i?.kind === "file" ? i.size : 0
  }
  async size(): Promise<number> {
    await this.#chain
    let total = 0
    for (const rel of this.#files) total += await this.#sizeOf(rel)
    return total
  }
  async remove(): Promise<void> {
    await this.#chain
    for (const rel of this.#files) await this.#folder.remove(rel).catch(() => false)
    this.#size = 0
  }
}

export interface LogLimits {
  bytes: number
  files: number
}

/** What other parts get: one call per event, typed fields only. */
export interface Logger {
  line(event: string, fields?: Record<string, LogValue>): void
}

export interface ServerLogsOptions {
  folder: StateFolder
  settings: SettingsStore
  clock: Clock
  timer: Timer
  /** Told whenever the debug log's state changes (on, off by itself, its size about once a minute while on). */
  changed?: (state: ServerLogState) => void
  limits?: LogLimits
}

/** The server's own log and its debug log. */
export class ServerLogs {
  readonly #o: ServerLogsOptions
  readonly #own: LogFile
  readonly #debug: LogFile
  #cancelEnd: (() => void) | null = null
  #cancelSize: (() => void) | null = null
  #lastSize = 0
  /** The server's own log. */
  readonly own: Logger
  /** The debug log: written only while it is on. */
  readonly debug: Logger

  constructor(o: ServerLogsOptions) {
    this.#o = o
    this.#own = new LogFile(o.folder, SERVER_LOG_FILE, o.limits ?? SERVER_LOG)
    this.#debug = new LogFile(o.folder, DEBUG_LOG_FILE, o.limits ?? SERVER_LOG)
    this.own = { line: (event, fields) => this.#own.write(formatLine(o.clock.now(), event, fields)) }
    this.debug = {
      line: (event, fields) => {
        if (this.isOn()) this.#debug.write(formatLine(o.clock.now(), event, fields))
      },
    }
  }

  /** Resolves when every line logged so far is on disk. */
  async flushed(): Promise<void> {
    await Promise.all([this.#own.flushed(), this.#debug.flushed()])
  }

  isOn(): boolean {
    const end = this.#o.settings.get().debugLogEndsAt
    return end !== undefined && end > this.#o.clock.now()
  }

  /** At start: a debug log whose end passed while the server was down is switched off now. */
  async start(): Promise<void> {
    const end = this.#o.settings.get().debugLogEndsAt
    if (end !== undefined && end <= this.#o.clock.now()) await this.#switchOff()
    else if (end !== undefined) this.#arm(end)
  }

  stop(): void {
    this.#cancelEnd?.()
    this.#cancelSize?.()
    this.#cancelEnd = this.#cancelSize = null
  }

  async state(): Promise<ServerLogState> {
    const end = this.#o.settings.get().debugLogEndsAt
    const size = await this.#debug.size()
    this.#lastSize = size
    return end !== undefined && end > this.#o.clock.now() ? { on: true, endsAt: end, size } : { on: false, size }
  }

  /** `server_log.switch`: on for a day from now (again too), or off (its file goes). */
  async switch(on: boolean): Promise<ServerLogState> {
    if (on) {
      const end = this.#o.clock.now() + DEBUG_LOG_FOR_MS
      await this.#o.settings.set("debugLogEndsAt", end)
      this.#arm(end)
    } else await this.#switchOff()
    const s = await this.state()
    this.#o.changed?.(s)
    return s
  }

  async #switchOff(): Promise<void> {
    this.#cancelEnd?.()
    this.#cancelSize?.()
    this.#cancelEnd = this.#cancelSize = null
    if (this.#o.settings.get().debugLogEndsAt !== undefined) await this.#o.settings.set("debugLogEndsAt", undefined)
    await this.#debug.remove()
  }

  #arm(end: number): void {
    this.#cancelEnd?.()
    this.#cancelEnd = this.#o.timer.after(Math.max(0, end - this.#o.clock.now()), () => {
      void (async () => {
        // The clock may have been moved: only an end that has come ends it.
        if (this.#o.settings.get().debugLogEndsAt !== end) return
        if (end > this.#o.clock.now()) return this.#arm(end)
        await this.#switchOff()
        this.#o.changed?.(await this.state())
      })()
    })
    const tickSize = () => {
      this.#cancelSize = this.#o.timer.after(DEBUG_SIZE_EVERY_MS, () => {
        void (async () => {
          if (!this.isOn()) return
          const before = this.#lastSize
          const s = await this.state()
          if (s.size !== before) this.#o.changed?.(s)
          tickSize()
        })()
      })
    }
    this.#cancelSize?.()
    tickSize()
  }
}
