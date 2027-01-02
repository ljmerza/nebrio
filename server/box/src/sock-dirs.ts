/**
 * Where a door's and a hook's socket lie. A Unix socket's path has room for little more than a hundred bytes: where the state folder is too deep for
 * that, a short folder of the owner's own is made for them, new each time, and taken away again.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ensurePrivateDir } from "./util.ts"

/** The longest path a Unix socket may have on Linux (`sun_path` less its closing zero). */
export const SOCKET_PATH_MAX = 107
/** The longest name of the sockets in it (container.ts, hooks.ts). */
const LONGEST = "ready.sock"

/** Of a run or of one command alone, by its made-up letters. */
export const shortDirFor = (base: string, ref: string): string => path.join(base, `nebrio-box-${ref}`)

export class SockDirs {
  readonly #base: string | undefined
  readonly #uid: number

  constructor(base: string | undefined, uid: number) {
    this.#base = base
    this.#uid = uid
  }

  /** `own` where its path is short enough, else a short one; null: none can be made. `made`: this one has its short one already. */
  make(ref: string, own: string, made = false): string | null {
    if (Buffer.byteLength(path.join(own, LONGEST)) <= SOCKET_PATH_MAX) {
      ensurePrivateDir(own)
      return own
    }
    const base = this.#where(ref)
    if (base === null) return null
    const dir = shortDirFor(base, ref)
    try {
      // One that was there already isn't ours to use, nor to remove.
      fs.mkdirSync(dir, { mode: 0o700 })
    } catch {
      if (!made) return null
    }
    return this.#ours(dir) ? dir : null
  }
  /** Goes, if it is still ours as made. */
  drop(ref: string): void {
    const base = this.#where(ref)
    if (base === null) return
    const dir = shortDirFor(base, ref)
    try {
      const l = fs.lstatSync(dir)
      if (l.isDirectory() && l.uid === this.#uid) fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* gone already */
    }
  }

  /** The first place it may be made in: absolute, reached through no link, a folder only the owner (or, sticky, only each file's owner) may change, and short enough. */
  #where(ref: string): string | null {
    for (const b of this.#base !== undefined ? [this.#base] : [process.env.XDG_RUNTIME_DIR ?? "", os.tmpdir()]) {
      if (!b || !path.isAbsolute(b) || path.resolve(b) !== b) continue
      try {
        if (fs.realpathSync.native(b) !== b) continue
        const st = fs.lstatSync(b)
        if (!st.isDirectory()) continue
        const mine = st.uid === this.#uid && (st.mode & 0o022) === 0
        const sticky = (st.mode & 0o1000) !== 0 && (st.uid === 0 || st.uid === this.#uid)
        if (!mine && !sticky) continue
      } catch {
        continue
      }
      if (Buffer.byteLength(path.join(shortDirFor(b, ref), LONGEST)) <= SOCKET_PATH_MAX) return b
    }
    return null
  }
  #ours(dir: string): boolean {
    try {
      const st = fs.lstatSync(dir)
      return st.isDirectory() && st.uid === this.#uid && (st.mode & 0o777) === 0o700
    } catch {
      return false
    }
  }
}
