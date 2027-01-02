/**
 * Logs sent by apps (PROTOCOL §2.4 `POST /v1/app-logs`; STORAGE §2.6 `app-logs/<deviceId>/…`; SAFETY CS-59, CS-60).
 *
 * Stored as they came, under a name of the server's own (0600), never interpreted, served or copied into the server's own log. The owner is told that
 * one arrived, from which device and how large, never what is in it.
 */
import type { AppLogsIndex } from "../../../../contract/ts/storage.ts"
import { refuse, writeHttp, type Refusal } from "../../../codec/src/index.ts"
import { APP_LOG_FOR, APP_LOGS_AN_HOUR, APP_LOGS_MOST, type ServerStorage } from "../../../storage/src/index.ts"
import type { HttpRoute } from "../../../way-in/src/index.ts"
import { APP_LOGS_PATH } from "../names.ts"
import type { UpkeepNotice } from "../notices.ts"
import { APP_LOG_BYTES, DAY, HOUR, inWords, SECOND, spellBytes } from "../numbers.ts"
import type { Clock, Log, Timer } from "../ports.ts"

export interface AppLogsOptions {
  storage: Pick<ServerStorage, "folder">
  clock: Clock
  notify?: (n: UpkeepNotice) => void
  timer: Timer
  log?: Log
}

export type AppLogResult = { ok: { savedAt: string; size: number } } | { refused: Refusal }

/** The ids of paired devices, and so the names of their folders. */
const DEVICE = /^[A-Za-z0-9_-]{1,64}$/

export class AppLogs {
  readonly #o: AppLogsOptions
  #lane: Promise<unknown> = Promise.resolve()
  #cancel: (() => void) | null = null

  constructor(o: AppLogsOptions) {
    this.#o = o
  }

  /** Clears what is too old, now and each day. */
  async start(): Promise<void> {
    await this.sweep()
    this.#cancel = this.#o.timer.after(DAY, () => void this.start())
  }
  stop(): void {
    this.#cancel?.()
    this.#cancel = null
  }

  /** Takes one log from a device (already judged by the way in). */
  take(device: { deviceId: string; name: string }, body: Uint8Array): Promise<AppLogResult> {
    const run = this.#lane.then(() => this.#take(device, body))
    this.#lane = run.catch(() => {})
    return run
  }

  async #take(device: { deviceId: string; name: string }, body: Uint8Array): Promise<AppLogResult> {
    if (!DEVICE.test(device.deviceId)) return refuse("invalid", "That device can't send logs here.")
    if (body.byteLength === 0) return refuse("invalid", "The log was empty.")
    if (body.byteLength > APP_LOG_BYTES) return refuse("too_large", `The log is larger than ${spellBytes(APP_LOG_BYTES)}.`, "no", { limit: APP_LOG_BYTES, limitUnit: "bytes", size: body.byteLength })
    const now = this.#o.clock.now()
    const dir = `app-logs/${device.deviceId}`
    const index = await this.#index(dir)
    index.recent = index.recent.filter((t) => now - t < HOUR)
    if (index.recent.length >= APP_LOGS_AN_HOUR) {
      const wait = Math.ceil((index.recent[0]! + HOUR - now) / SECOND)
      return refuse("wait_first", `This device has sent ${inWords(APP_LOGS_AN_HOUR)} logs within an hour.`, "later", { retryAfterSeconds: Math.max(1, wait), limit: APP_LOGS_AN_HOUR, limitUnit: "per_hour" })
    }
    const stamp = new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-")
    let n = 1
    while (index.logs.some((l) => l.file === `${stamp}-${n}.log`)) n++
    const file = `${stamp}-${n}.log`
    await this.#o.storage.folder.writeFile(`${dir}/${file}`, Buffer.from(body), { mode: 0o600 })
    index.recent.push(now)
    index.logs.push({ file, size: body.byteLength, receivedAt: now })
    await this.#trim(dir, index, now)
    const savedAt = this.#o.storage.folder.abs(`${dir}/${file}`)
    this.#o.log?.("app_log_arrived", { size: body.byteLength })
    this.#o.notify?.({ kind: "app_log_arrived", deviceName: device.name, size: body.byteLength, savedAt })
    return { ok: { savedAt, size: body.byteLength } }
  }

  /** Drops what is too much or too old, for every device. */
  sweep(): Promise<void> {
    const run = this.#lane.then(() => this.#sweep()).catch(() => this.#o.log?.("app_logs_not_swept"))
    this.#lane = run
    return run
  }
  async #sweep(): Promise<void> {
    const now = this.#o.clock.now()
    for (const d of await this.#o.storage.folder.list("app-logs").catch(() => [] as string[])) {
      if (!DEVICE.test(d)) continue
      const dir = `app-logs/${d}`
      await this.#trim(dir, await this.#index(dir), now)
    }
  }

  async #trim(dir: string, index: AppLogsIndex, now: number): Promise<void> {
    index.logs.sort((a, b) => a.receivedAt - b.receivedAt)
    const keep = index.logs.filter((l) => now - l.receivedAt < APP_LOG_FOR).slice(-APP_LOGS_MOST)
    for (const l of index.logs) if (!keep.includes(l)) await this.#o.storage.folder.remove(`${dir}/${l.file}`).catch(() => {})
    index.logs = keep
    await this.#o.storage.folder.writeFile(`${dir}/index.json`, JSON.stringify(index), { mode: 0o600 })
  }

  async #index(dir: string): Promise<AppLogsIndex> {
    const r = await this.#o.storage.folder.readFile(`${dir}/index.json`)
    if (r.kind === "ok") {
      try {
        const j = JSON.parse(r.data.toString("utf8")) as AppLogsIndex
        if (j && j.format === 1 && Array.isArray(j.logs) && Array.isArray(j.recent)) return j
      } catch {
        // damaged: started afresh below
      }
    }
    return { format: 1, logs: [], recent: [] }
  }
}

/** The way in's route for `POST /v1/app-logs`. */
export function appLogRoute(logs: Pick<AppLogs, "take">): HttpRoute {
  return {
    method: "POST",
    path: APP_LOGS_PATH,
    credential: "device",
    takes: { body: "whole", max: APP_LOG_BYTES },
    async handle(req, reply) {
      const r = await logs.take(req.device, req.body ?? new Uint8Array())
      if ("refused" in r) reply.refuse(r.refused)
      else reply.json(200, writeHttp("http.app_log.answer", r.ok))
    },
  }
}
