/**
 * What a session wrote where the server can't look or can't be sure that it sees all: the volume with its agent's own folder, the shared
 * file with the sign-in, and its folders on this computer, whatever rights, names and depths it gave them. A container of ours beside the session
 * counts it when it is asked (door/count.sh, door/count.py) and writes the answer into a folder of the run's. An answer that doesn't come is one that
 * fails, and that is never taken for "nothing new" (DESIGN §10.33, SAFETY TS-152).
 */
import fs from "node:fs"
import path from "node:path"
import { isObj, readJsonSmall } from "./util.ts"

/** Bytes as blocks, and files. */
export type Sum = [bytes: number, files: number]
export interface Count {
  /** The number it was asked with. */
  n: number
  /** There are more files than it may have: what is counted is only a part. */
  capped: boolean
  /** The volume with its agent's folder. */
  own: Sum[]
  /** Its files in the server's folder: conversations and what its tools fetched. */
  also: Sum[]
  /** The folders it may change, the first its own or its copy. */
  work: Sum[]
  /** Without a name, and still open. */
  held: Sum
  signin: number
  /** Folders and what is new in them, the largest first, by the place they lie in (`work0`) and their name there. */
  most: [bytes: number, place: string, where: string][]
  /** Free room where Docker keeps its volumes, which may be a disk of its own. */
  room?: { total: number; bytes: number; files: number; ffree: number }
  /** The memory of the machine the containers run in. */
  memory?: { total: number; free: number } | null
  tookMs: number
  cpuMs: number
}
/** Sixty-four folders with their names. */
const COUNT_BYTES = 512 * 1024
export const COUNT_FOLDER = "count"

const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0
const numbers = (v: unknown, ...keys: string[]): boolean => isObj(v) && keys.every((k) => number(v[k]))
const sum = (v: unknown): v is Sum => Array.isArray(v) && v.length === 2 && v.every(number)
const sums = (v: unknown): v is Sum[] => Array.isArray(v) && v.every(sum)

/** The last answer: a count, or the number of one that couldn't be made; null: none that can be read. */
export function readCount(runDir: string): Count | { n: number; cannot: string } | null {
  const v = readJsonSmall(path.join(runDir, COUNT_FOLDER, "count"), COUNT_BYTES)
  if (!v || !number(v.n)) return null
  if (typeof v.cannot === "string") return { n: v.n, cannot: v.cannot.slice(0, 60) }
  const most = Array.isArray(v.most) && v.most.every((m) => Array.isArray(m) && m.length === 3 && number(m[0]) && typeof m[1] === "string" && typeof m[2] === "string")
  if (typeof v.capped !== "boolean" || !sums(v.own) || !sums(v.also) || !sums(v.work) || !sum(v.held) || !most || !number(v.signin) || !number(v.tookMs) || !number(v.cpuMs)) return null
  if ((v.room !== undefined && !numbers(v.room, "total", "bytes", "files", "ffree")) || (isObj(v.memory) && !numbers(v.memory, "total", "free"))) return null
  return v as unknown as Count
}

/** Asks for one: false when nobody waits there to count. `most`: files after which it may stop; 0: none. */
export type AskCounter = (runDir: string, n: number, most: number) => boolean
export const askCounter: AskCounter = (runDir, n, most) => {
  let fd: number | undefined
  try {
    // Never waits: without a reader this fails.
    fd = fs.openSync(path.join(runDir, COUNT_FOLDER, "ask"), fs.constants.O_WRONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW)
    if (!fs.fstatSync(fd).isFIFO()) return false
    fs.writeSync(fd, `${n} ${most}\n`)
    return true
  } catch {
    return false
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

/** One count at a time, and for how long the one that was asked for has shown no sign of life. Time is what its caller counts: a computer that slept hasn't been failing to count. */
export class OwnCount {
  readonly #dir: string
  readonly #ask: AskCounter
  #n = 0
  #open = false
  #sign = ""
  /** Without a sign since, by the caller's time. */
  #since = 0
  /** Another counter was asked for since the last sign. */
  #anew = false
  #tried = 0
  /** Whoever counts took the last question; and the first number whose answer will do. */
  #heard = false
  #from = 0

  constructor(runDir: string, ask: AskCounter) {
    this.#dir = runDir
    this.#ask = ask
    // An answer to a server before this one is none to this.
    this.#n = Math.max(0, Math.floor(readCount(runDir)?.n ?? 0))
  }
  get asked(): boolean {
    return this.#open
  }
  ask(now: number, most: number): void {
    if (!this.#open) {
      this.#since = now
      this.#anew = false
    }
    this.#open = true
    this.#sign = this.#going()
    this.#from = this.#n + 1
    this.#again(now, most)
  }
  #again(now: number, most: number): void {
    this.#tried = now
    this.#heard = this.#ask(this.#dir, ++this.#n, most)
  }
  #going(): string {
    try {
      const s = fs.statSync(path.join(this.#dir, COUNT_FOLDER, "going"))
      return `${s.ino} ${s.mtimeMs}`
    } catch {
      return ""
    }
  }
  /** The answer once it is there; else for how long there was no sign. `renew`: nobody seems to count, and another counter is to be made, said once. */
  look(now: number, o: { away: boolean; stillMs: number; most: number }): { count: Count } | { stillMs: number; renew: boolean } {
    const a = readCount(this.#dir)
    if (a && a.n >= this.#from && a.n <= this.#n && !("cannot" in a)) {
      this.#open = false
      return { count: a }
    }
    const sign = this.#going()
    // Docker is away: a counter that died can't be replaced, nor a session be stopped, so standing still says nothing until it is back.
    if (sign !== this.#sign || o.away) {
      this.#sign = sign
      this.#since = now
      this.#anew = false
    }
    const stillMs = now - this.#since
    // Nothing is asked twice while it may still be counting; what couldn't be counted, or found nobody, is asked again, and so is one that came in another's place.
    const failed = a?.n === this.#n || !this.#heard
    const renew = !this.#anew && stillMs >= o.stillMs / 3
    if (renew) this.#anew = true
    else if ((failed || this.#anew) && now - this.#tried >= o.stillMs / 6) this.#again(now, o.most)
    return { stillMs, renew }
  }
}
