/** A disk for the tests that can be stopped or filled after any step, and the search for a secret's pieces. */
import fs from "node:fs"
import path from "node:path"
import { type Disk, realDisk } from "../../../storage/src/index.ts"

/** A disk that counts what changes it. After `stopAfter` such steps the server is gone: nothing works any more. After
 *  `fullAfter` nothing new can be written; renaming and deleting still can. `before` runs ahead of each step. */
export class TrickDisk implements Disk {
  steps = 0
  stopAfter = Infinity
  fullAfter = Infinity
  log: string[] = []
  before?: (what: string, file: string, n: number) => void
  readonly d = realDisk
  #gone(): void {
    if (this.steps >= this.stopAfter) throw Object.assign(new Error("the server is gone"), { code: "EIO" })
  }
  #step(what: string, file: string): void {
    this.before?.(what, file, this.steps)
    this.#gone()
    if ((what === "make" || what === "write") && this.steps >= this.fullAfter) throw Object.assign(new Error("no space"), { code: "ENOSPC" })
    this.steps++
    this.log.push(`${what} ${path.basename(file).replace(/[0-9a-f]{12}/, "*")}`)
  }
  async lstat(p: string) {
    this.#gone()
    return this.d.lstat(p)
  }
  async realpath(p: string) {
    this.#gone()
    return this.d.realpath(p)
  }
  async open(p: string, flags: number, mode: number) {
    this.#gone()
    const making = (flags & fs.constants.O_CREAT) !== 0
    if (making) this.#step("make", p)
    const h = await this.d.open(p, flags, mode)
    const over = !making && (flags & fs.constants.O_RDWR) !== 0
    return {
      // Writing over what is there takes no new room: it goes on a full disk too.
      write: async (a: Uint8Array, b: number, c: number, e: number | null) => {
        this.#step(over ? "overwrite" : "write", p)
        return h.write(a, b, c, e)
      },
      read: (a: Uint8Array, b: number, c: number, e: number | null) => h.read(a, b, c, e),
      sync: () => h.sync(),
      chmod: (m: number) => h.chmod(m),
      stat: () => h.stat(),
      close: () => h.close(),
    }
  }
  async rename(a: string, b: string) {
    this.#step("rename", b)
    return this.d.rename(a, b)
  }
  async unlink(p: string) {
    this.#step("unlink", p)
    return this.d.unlink(p)
  }
  async mkdir(p: string, m: number) {
    this.#step("mkdir", p)
    return this.d.mkdir(p, m)
  }
  async rmdir(p: string) {
    this.#step("rmdir", p)
    return this.d.rmdir(p)
  }
  readdir(p: string) {
    return this.d.readdir(p)
  }
  async chmod(p: string, m: number) {
    this.#step("chmod", p)
    return this.d.chmod(p, m)
  }
  syncDir(p: string) {
    this.#gone()
    return this.d.syncDir(p)
  }
  uid() {
    return this.d.uid()
  }
}

/** Every run of 12 characters of `secret` that stands in `text`. */
export function leaks(secret: string, text: string): string[] {
  const out: string[] = []
  for (let i = 0; i + 12 <= secret.length; i++) if (text.includes(secret.slice(i, i + 12))) out.push(secret.slice(i, i + 12))
  return out
}
