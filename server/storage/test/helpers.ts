/**
 * Test tools: a clock that moves when told, a disk that fails or stops at a chosen step, and state folders that are
 * made in `test/place.ts` and removed after.
 */
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import { realDisk, type Disk, type DiskHandle, type DiskStat } from "../src/disk.ts"
import type { Clock } from "../src/clock.ts"
import type { OwnerNotice } from "../src/notices.ts"
import { SealKey } from "../src/seal.ts"
import { StateFolder } from "../src/state-folder.ts"
import { openServerStorage, type ServerStorage } from "../src/index.ts"
import { PLACE as SCRATCH } from "../../../test/place.ts"

const here = path.dirname(fileURLToPath(import.meta.url))
export const FIXTURES = path.join(here, "fixtures")

export class FakeClock implements Clock {
  t: number
  constructor(t = 1_797_238_800_000) {
    this.t = t
  }
  now(): number {
    return this.t
  }
  advance(ms: number): void {
    this.t += ms
  }
}

/** A fresh state folder (0700); `cleanup()` removes it. */
export async function tempRoot(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  await fsp.mkdir(SCRATCH, { recursive: true })
  const base = await fsp.mkdtemp(path.join(SCRATCH, "t-"))
  const root = path.join(base, "state")
  await fsp.mkdir(root, { mode: 0o700 })
  await fsp.chmod(root, 0o700)
  return {
    root,
    cleanup: async () => {
      // Folders a test made read-only must be writable again to be removed.
      const walk = async (p: string): Promise<void> => {
        const s = await fsp.lstat(p).catch(() => null)
        if (!s || !s.isDirectory()) return
        await fsp.chmod(p, 0o700).catch(() => {})
        for (const n of await fsp.readdir(p).catch(() => [])) await walk(path.join(p, n))
      }
      await walk(base)
      await fsp.rm(base, { recursive: true, force: true })
    },
  }
}

/** Thrown by a `FaultyDisk` from the step it was told to stop at, and from every step after: the process is gone. */
export class Stopped extends Error {
  constructor(step: number) {
    super(`stopped at step ${step}`)
    this.name = "Stopped"
  }
}

export interface Step {
  n: number
  op: string
  path: string
}

/**
 * Wraps the real disk. Counts every operation (handle operations included) once `armed`; can stop at step `stopAt`
 * (a write at that step writes half its bytes first), fail chosen operations with an error code, or hold an operation
 * until released.
 */
export class FaultyDisk implements Disk {
  armed = false
  step = 0
  steps: Step[] = []
  stopAt: number | null = null
  dead = false
  fail: ((op: string, p: string) => string | undefined) | null = null
  hold: ((op: string, p: string) => Promise<void> | undefined) | null = null
  uidValue: number | null = null

  async #before(op: string, p: string, partial?: () => Promise<void>): Promise<void> {
    if (this.dead) throw new Stopped(this.step)
    if (this.armed) {
      this.step++
      this.steps.push({ n: this.step, op, path: p })
      if (this.stopAt !== null && this.step === this.stopAt) {
        if (partial) await partial()
        this.dead = true
        throw new Stopped(this.step)
      }
    }
    const code = this.fail?.(op, p)
    if (code) {
      const e = new Error(`${code}: injected (${op} ${p})`) as NodeJS.ErrnoException
      e.code = code
      throw e
    }
    const h = this.hold?.(op, p)
    if (h) await h
  }

  async lstat(p: string): Promise<DiskStat> {
    await this.#before("lstat", p)
    return realDisk.lstat(p)
  }
  async open(p: string, flags: number, mode: number): Promise<DiskHandle> {
    await this.#before("open", p)
    const h = await realDisk.open(p, flags, mode)
    const self = this
    return {
      async write(data, offset, length, position) {
        await self.#before("write", p, async () => {
          await h.write(data, offset, Math.floor(length / 2), position)
        })
        return h.write(data, offset, length, position)
      },
      async read(buffer, offset, length, position) {
        await self.#before("read", p)
        return h.read(buffer, offset, length, position)
      },
      async sync() {
        await self.#before("fsync", p)
        return h.sync()
      },
      async chmod(mode) {
        await self.#before("fchmod", p)
        return h.chmod(mode)
      },
      async stat() {
        await self.#before("fstat", p)
        return h.stat()
      },
      async close() {
        // Closing always happens (the kernel closes a dead process's files); only counted.
        if (self.armed && !self.dead) {
          self.step++
          self.steps.push({ n: self.step, op: "close", path: p })
          if (self.stopAt !== null && self.step === self.stopAt) {
            self.dead = true
            await h.close()
            throw new Stopped(self.step)
          }
        }
        return h.close()
      },
    }
  }
  async rename(a: string, b: string): Promise<void> {
    await this.#before("rename", b)
    return realDisk.rename(a, b)
  }
  async unlink(p: string): Promise<void> {
    await this.#before("unlink", p)
    return realDisk.unlink(p)
  }
  async mkdir(p: string, mode: number): Promise<void> {
    await this.#before("mkdir", p)
    return realDisk.mkdir(p, mode)
  }
  async rmdir(p: string): Promise<void> {
    await this.#before("rmdir", p)
    return realDisk.rmdir(p)
  }
  async readdir(p: string): Promise<string[]> {
    await this.#before("readdir", p)
    return realDisk.readdir(p)
  }
  async chmod(p: string, mode: number): Promise<void> {
    await this.#before("chmod", p)
    return realDisk.chmod(p, mode)
  }
  async syncDir(p: string): Promise<void> {
    await this.#before("fsync-dir", p)
    return realDisk.syncDir(p)
  }
  async realpath(p: string): Promise<string> {
    await this.#before("realpath", p)
    return realDisk.realpath(p)
  }
  uid(): number {
    return this.uidValue ?? realDisk.uid()
  }
}

/** Notices collected in a list. */
export function collector(): { notices: OwnerNotice[]; notify: (n: OwnerNotice) => void } {
  const notices: OwnerNotice[] = []
  return { notices, notify: (n) => notices.push(n) }
}

/** Notices that say something was damaged (none must appear after a stop part-way through a write). */
export function damageNotices(ns: OwnerNotice[]): OwnerNotice[] {
  return ns.filter((n) => ["devices_broken", "devices_from_prev", "kept_messages_lost", "left_in_place", "list_lost", "providers_lost", "sealed_reset", "set_aside", "settings_reset"].includes(n.kind))
}

export function folderFor(root: string, disk: Disk = realDisk, clock: Clock = new FakeClock()): { folder: StateFolder; notices: OwnerNotice[] } {
  const c = collector()
  return { folder: new StateFolder({ root, disk, clock, notify: c.notify }), notices: c.notices }
}

export async function openAll(root: string, disk: Disk = realDisk, clock: Clock = new FakeClock()): Promise<{ storage: ServerStorage; notices: OwnerNotice[] }> {
  const c = collector()
  const r = await openServerStorage({ root, disk, clock, notify: c.notify, settings: { projectsFolder: "/home/owner/projects", phoneWayIn: true } })
  if (!r.ok) throw new Error(`storage refused: ${r.check.why}`)
  return { storage: r.storage, notices: c.notices }
}

/** Runs `fn` in a state folder of its own, removed afterwards. */
export async function withRoot(fn: (root: string, clock: FakeClock) => Promise<void>): Promise<void> {
  const { root, cleanup } = await tempRoot()
  try {
    await fn(root, new FakeClock())
  } finally {
    await cleanup()
  }
}

/** Seals `value` as the server whose key lies in `root` would, and puts it there. */
export async function writeSealed(root: string, rel: string, value: object, open: readonly string[] = []): Promise<void> {
  writeRaw(root, rel, { ...value, seal: await new SealKey(folderFor(root).folder).seal(rel, value, open) })
}

export function readJsonFile(root: string, rel: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"))
}

export function writeRaw(root: string, rel: string, content: string | object, mode = 0o600): void {
  const p = path.join(root, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 })
  fs.writeFileSync(p, typeof content === "string" ? content : JSON.stringify(content), { mode })
  fs.chmodSync(p, mode)
}

export function modeOf(root: string, rel: string): number {
  return fs.statSync(path.join(root, rel)).mode & 0o777
}

export function exists(root: string, rel: string): boolean {
  try {
    fs.lstatSync(path.join(root, rel))
    return true
  } catch {
    return false
  }
}

export function listDir(root: string, rel = ""): string[] {
  return fs.readdirSync(path.join(root, rel)).sort()
}

export function sha(c: string): string {
  return c.repeat(64).slice(0, 64)
}

/** The SHA-256 of a word, for the digests that have to differ. */
export const digest = (word: string): string => createHash("sha256").update(word).digest("hex")
