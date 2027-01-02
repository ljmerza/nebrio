/**
 * `nebrio logs` (PROTOCOL §10.7): the server's own log from its files, so it works when the server doesn't, followed when asked; or the logs a device
 * sent. What was masked as it was stored is masked once more as it is shown, and nothing in it can move the cursor (SAFETY NS-27).
 */
import fs from "node:fs"
import path from "node:path"
import type { AppLogsIndex, DevicesFile } from "../../../contract/ts/storage.ts"
import { clean, mask } from "../../conversations/src/index.ts"
import { SERVER_LOG } from "./names.ts"
import { BETWEEN_LOOKS_MS } from "./numbers.ts"

/** Several times what a log may grow to: only a file that isn't one is longer. */
const MAX = 32 * 1024 * 1024
/** The older parts of the log, oldest first (STORAGE §2.6). */
const PARTS = [".4", ".3", ".2", ".1", ""]
const shown = (line: string): string => clean(mask(line).text).text

/** "2h", "30m", "3d", "45s", a date, or a date and time. Null: none of these. */
export function sinceWhen(text: string, now: number): number | null {
  const m = /^(\d{1,5})(s|m|h|d)$/.exec(text)
  if (m) return now - Number(m[1]) * { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as "s"]
  if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?Z?)?$/.test(text)) return null
  // A day alone is the owner's own day, not one of the zero meridian's.
  const at = Date.parse(text.length === 10 ? `${text}T00:00:00` : text.replace(" ", "T"))
  return Number.isNaN(at) ? null : at
}

/** Never a link, never more than there should be. Null: it isn't there. */
function read(file: string, from = 0): Buffer | null {
  let fd: number
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
  } catch {
    return null
  }
  try {
    const s = fs.fstatSync(fd)
    if (!s.isFile()) return null
    const start = Math.max(from, s.size - MAX)
    const buf = Buffer.alloc(Math.max(0, s.size - start))
    let got = 0
    while (got < buf.length) {
      const n = fs.readSync(fd, buf, got, buf.length - got, start + got)
      if (n === 0) break
      got += n
    }
    return buf.subarray(0, got)
  } finally {
    fs.closeSync(fd)
  }
}

const at = (line: string): number => Date.parse(/^\S+/.exec(line)?.[0] ?? "")

/** The server's log, oldest first. Without `since`, the last `lines`. Null: there is none. */
export function serverLog(state: string, o: { since?: number; lines?: number }): string[] | null {
  const parts = PARTS.map((x) => read(path.join(state, `${SERVER_LOG}${x}`)))
  if (parts.every((p) => p === null)) return null
  let lines = parts.flatMap((p) => (p ?? Buffer.alloc(0)).toString("utf8").split("\n")).filter((l) => l !== "")
  if (o.since !== undefined) {
    // A line without a time belongs to the one before it.
    let keep = false
    lines = lines.filter((l) => {
      const t = at(l)
      if (!Number.isNaN(t)) keep = t >= o.since!
      return keep
    })
  }
  if (o.lines !== undefined) lines = lines.slice(-o.lines)
  return lines.map(shown)
}

/** Says each line put in from now on, through the log's own moving aside, until `stop` is called. */
export function followLog(state: string, say: (line: string) => void, everyMs = BETWEEN_LOOKS_MS): { stop(): void } {
  const file = path.join(state, SERVER_LOG)
  const id = (): { ino: number; size: number } | null => {
    try {
      const s = fs.lstatSync(file)
      return { ino: s.ino, size: s.size }
    } catch {
      return null
    }
  }
  let was = id()
  let pos = was?.size ?? 0
  let rest: Buffer = Buffer.alloc(0)
  const take = (from: string): void => {
    const b = read(from, pos)
    if (!b || b.length === 0) return
    pos += b.length
    rest = Buffer.concat([rest, b])
    for (let i; (i = rest.indexOf(10)) >= 0; rest = rest.subarray(i + 1)) if (i > 0) say(shown(rest.subarray(0, i).toString("utf8")))
  }
  const look = (): void => {
    const now = id()
    if (!now) return
    if (was && now.ino !== was.ino) {
      take(`${file}.1`) // what came in before it was moved aside
      pos = 0
      rest = Buffer.alloc(0)
    } else if (now.size < pos) pos = 0
    was = now
    take(file)
  }
  const t = setInterval(look, everyMs)
  return {
    stop() {
      clearInterval(t)
      look()
    },
  }
}

export type DeviceLogs = { ok: true; deviceId: string; name: string; logs: { file: string; receivedAt: number; lines: string[] }[] } | { ok: false; says: string }

/** The logs a device sent, by its name or its id, oldest first. */
export function deviceLogs(state: string, wanted: string, since?: number): DeviceLogs {
  let devices: DevicesFile["devices"] = []
  try {
    const d = (JSON.parse(read(path.join(state, "devices.json"))?.toString("utf8") ?? "null") as DevicesFile | null)?.devices
    if (Array.isArray(d)) devices = d
  } catch {
    /* an id still finds them */
  }
  const byId = devices.find((d) => d.deviceId === wanted)
  const named = byId ? [byId] : devices.filter((d) => d.name.toLowerCase() === wanted.toLowerCase())
  if (named.length > 1) return { ok: false, says: `${named.length} devices are called that. Name one by its id: ${named.map((d) => d.deviceId).join(", ")}.` }
  // One unpaired since keeps its folder for a while; only its id still names it.
  const deviceId = named[0]?.deviceId ?? (/^[A-Za-z0-9_-]{1,80}$/.test(wanted) && fs.existsSync(path.join(state, "app-logs", wanted)) ? wanted : null)
  if (deviceId === null || !/^[A-Za-z0-9_-]{1,80}$/.test(deviceId)) return { ok: false, says: `No paired device is called '${shown(wanted)}'.${devices.length > 0 ? ` There are: ${devices.map((d) => shown(d.name)).join(", ")}.` : ""}` }
  const dir = path.join(state, "app-logs", deviceId)
  let index: AppLogsIndex["logs"] = []
  try {
    const l = (JSON.parse(read(path.join(dir, "index.json"))?.toString("utf8") ?? "null") as AppLogsIndex | null)?.logs
    if (Array.isArray(l)) index = l
  } catch {
    return { ok: false, says: "The list of that device's logs can't be read." }
  }
  const logs = index
    .filter((l) => /^[\w.:-]+\.log$/.test(l.file) && !l.file.startsWith(".") && (since === undefined || l.receivedAt >= since))
    .sort((a, b) => a.receivedAt - b.receivedAt)
    .flatMap((l) => {
      const b = read(path.join(dir, l.file))
      return b ? [{ file: l.file, receivedAt: l.receivedAt, lines: b.toString("utf8").replace(/\n$/, "").split("\n").map(shown) }] : []
    })
  return { ok: true, deviceId, name: shown(named[0]?.name ?? deviceId), logs }
}
