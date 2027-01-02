/**
 * One server for each state folder: `server.lock` in it, made only where there is none, with who holds it. A lock is left behind where its
 * server is gone: on this computer that is told by the process; from another one (two containers that share the volume, DESIGN §11.6) by the
 * file, which its server touches while it runs.
 */
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

/** How often a server shows that it still holds its lock, and after how much silence another computer's counts as left: two touches missed and the slow way's 10 s. */
const TOUCH_MS = 10_000
const SILENT_MS = 30_000

export interface LockHeld {
  release(): void
  readonly file: string
}
export type LockResult = { ok: true; lock: LockHeld; tookOver: boolean } | { ok: false; why: "in_use"; pid: number } | { ok: false; why: "no_folder"; says: string }

interface LockFile {
  pid: number
  /** The computer's name for itself: a container has one of its own. */
  host: string
  startedAt: number
  /** Tells this start from every other: a process's number is used again. */
  token: string
}

/** The locks this very process holds: one with our own number that isn't among them was left by an earlier process of the same number. */
const ours = new Set<string>()

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as { code?: string }).code === "EPERM"
  }
}

function read(file: string): LockFile | null {
  try {
    const o = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<LockFile>
    return typeof o.pid === "number" && typeof o.token === "string" && typeof o.host === "string" ? { pid: o.pid, host: o.host, startedAt: Number(o.startedAt) || 0, token: o.token } : null
  } catch {
    return null
  }
}
const touchedAt = (file: string): number => {
  try {
    return fs.statSync(file).mtimeMs
  } catch {
    return 0
  }
}

/** Whether a server holds this folder now: while none answers yet, it is still starting. */
export function lockIsHeld(state: string, now: () => number = Date.now): boolean {
  const file = path.join(state, "server.lock")
  const l = read(file)
  return l !== null && (l.host === os.hostname() ? pidAlive(l.pid) : now() - touchedAt(file) < SILENT_MS)
}

export interface LockOptions {
  pid?: number
  host?: string
  now?: () => number
  alive?(pid: number): boolean
  /** Tests only: called between finding a lock left behind and taking it away. */
  between?(): void
}

/** The state folder is made (0700) when it isn't there. */
export function takeLock(state: string, o: LockOptions = {}): LockResult {
  const pid = o.pid ?? process.pid
  const host = o.host ?? os.hostname()
  const now = o.now ?? Date.now
  const alive = o.alive ?? pidAlive
  const file = path.join(state, "server.lock")
  const no = (what: string, e: unknown): LockResult => ({ ok: false, why: "no_folder", says: `${what} (${(e as { code?: string }).code ?? "error"}).` })
  try {
    if (!fs.lstatSync(state, { throwIfNoEntry: false })) fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  } catch (e) {
    return no(`The state folder ${state} can't be made`, e)
  }
  const held = (l: LockFile): boolean => {
    if (l.host !== host) return now() - touchedAt(file) < SILENT_MS
    return l.pid === pid ? ours.has(l.token) : alive(l.pid)
  }

  const token = randomUUID()
  // Written beside its place and linked in: whoever finds a lock finds it whole.
  const mine = path.join(state, `.server.lock.${token}`)
  let tookOver = false
  try {
    fs.writeFileSync(mine, JSON.stringify({ pid, host, startedAt: now(), token } satisfies LockFile), { mode: 0o600, flag: "wx" })
    // Three tries: another starter may take the same one away in between.
    for (let i = 0; i < 3; i++) {
      try {
        fs.linkSync(mine, file)
        ours.add(token)
        const touch = setInterval(() => {
          try {
            if (read(file)?.token === token) fs.utimesSync(file, new Date(), new Date())
          } catch {
            /* the disk's trouble; the next touch comes */
          }
        }, TOUCH_MS)
        touch.unref()
        return {
          ok: true,
          tookOver,
          lock: {
            file,
            release() {
              clearInterval(touch)
              ours.delete(token)
              if (read(file)?.token === token) fs.rmSync(file, { force: true })
            },
          },
        }
      } catch (e) {
        if ((e as { code?: string }).code !== "EEXIST") throw e
      }
      const there = read(file)
      if (there && held(there)) return { ok: false, why: "in_use", pid: there.pid }
      o.between?.()
      // Moved aside first: of two starters that found it left, one moves it. If it was a new one by then, it goes back.
      const aside = path.join(state, `.server.lock.left.${token}`)
      try {
        fs.renameSync(file, aside)
      } catch {
        continue
      }
      const moved = read(aside)
      if (moved && moved.token !== there?.token) {
        try {
          fs.linkSync(aside, file)
        } catch {
          /* somebody holds it already */
        }
        fs.rmSync(aside, { force: true })
        return { ok: false, why: "in_use", pid: moved.pid }
      }
      fs.rmSync(aside, { force: true })
      tookOver = true
    }
    return { ok: false, why: "in_use", pid: read(file)?.pid ?? 0 }
  } catch (e) {
    return no(`The lock in ${state} can't be written`, e)
  } finally {
    fs.rmSync(mine, { force: true })
  }
}
