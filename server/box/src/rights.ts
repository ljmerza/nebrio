/**
 * Rights lent for a look (DESIGN §9.4). A session can shut its folders even to their owner, by accident too: Go's folder of modules, `chmod -R a-w`.
 * The files are the same user's, so whoever looks at them, moves them or puts one back gives itself the right for that time and takes it back
 * afterwards. What each had is on disk before it is changed, so a server cut off in between gives it back at its next start.
 */
import fs from "node:fs"
import { at, codeOf, isIn, statOf } from "./raw.ts"

/** Its file among those of a run. */
export const RIGHTS = "rights"

const MODE = 0o7777
const FULL = 0o700
const READ = 0o400

export class Rights {
  readonly #file: string
  /** What each had, in the order they were given: a folder before what is in it. */
  readonly #had = new Map<string, number>()

  /** `file`: where it is written down. What stands there from before still has to be given back. */
  constructor(file: string) {
    this.#file = file
    let text = ""
    try {
      text = fs.readFileSync(file, "utf8")
    } catch {
      return
    }
    for (const line of text.split("\n")) {
      try {
        const [p, mode] = JSON.parse(line) as [unknown, unknown]
        if (typeof p !== "string") continue
        if (mode === null) this.#drop(p)
        else if (typeof mode === "number" && !this.#had.has(p)) this.#had.set(p, mode & MODE)
      } catch {
        /* the last line of a server that was cut off: nothing was changed by it yet */
      }
    }
  }

  #note(p: string, mode: number | null): void {
    fs.appendFileSync(this.#file, `${JSON.stringify([p, mode])}\n`, { mode: 0o600 })
  }
  #drop(p: string): void {
    for (const k of [...this.#had.keys()]) if (isIn(k, [p])) this.#had.delete(k)
  }

  /** Whether its owner may do everything with this folder now, or read this file. False: it isn't ours to say. */
  give(p: string): boolean {
    const st = statOf(p)
    if (!st || st.isSymbolicLink()) return false
    const want = st.isDirectory() ? FULL : READ
    if ((st.mode & want) === want) return true
    try {
      if (!this.#had.has(p)) {
        this.#note(p, st.mode & MODE)
        this.#had.set(p, st.mode & MODE)
      }
      fs.chmodSync(at(p), (st.mode & MODE) | want)
      return true
    } catch {
      return false
    }
  }
  /** Runs `f`, and once more with the rights of these where the first time they were what was missing. */
  with<T>(places: readonly string[], f: () => T): T {
    try {
      return f()
    } catch (e) {
      if (!["EACCES", "EPERM"].includes(codeOf(e))) throw e
      if (!places.map((p) => this.give(p)).every(Boolean)) throw e
      return f()
    }
  }
  /** What it had by itself, while it is lent more. */
  modeOf(p: string, st: fs.Stats): number {
    return this.#had.get(p) ?? st.mode & MODE
  }
  /** It isn't there any more: what stands there later is another. */
  forget(p: string): void {
    if (![...this.#had.keys()].some((k) => isIn(k, [p]))) return
    this.#drop(p)
    try {
      this.#note(p, null)
    } catch {
      /* then a later one at this place may get the rights of this one */
    }
  }
  /** Everything has its own again, the innermost first. Those that couldn't have it. */
  back(): string[] {
    const failed: string[] = []
    for (const [p, mode] of [...this.#had].reverse()) {
      const st = statOf(p)
      if (!st || st.isSymbolicLink()) continue
      try {
        // Without the bits for another user's rights: those were taken off.
        fs.chmodSync(at(p), mode & 0o1777)
      } catch {
        failed.push(p)
      }
    }
    this.#had.clear()
    fs.rmSync(this.#file, { force: true })
    return failed
  }
}
