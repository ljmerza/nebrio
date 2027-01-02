/** What the fake container program keeps, in one file that several of its processes change one after the other. */
import { createHash, randomBytes } from "node:crypto"
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { InImage } from "./fake-docker.ts"

export interface Image { id: string; name: string; labels: Record<string, string>; env: string[]; user: string; folder: string; command: string[]; programs: Record<string, InImage>; created: string; args: Record<string, string> }
export interface Mounted { type: "bind" | "tmpfs" | "volume"; source: string; name?: string; subpath?: string; target: string; readOnly: boolean }
export interface Container {
  id: string
  name: string
  image: string
  imageId: string
  words: string[]
  /** The options it was made with, by their long names; several of one kind in a list. */
  options: Record<string, string[]>
  env: string[]
  labels: Record<string, string>
  mounts: Mounted[]
  networks: string[]
  networkMode: string
  user: string
  folder: string
  created: string
  status: "created" | "exited" | "running"
  /** All its programs stand still: it runs, and does nothing. */
  paused?: boolean
  /** The kernel ended a program in it for want of memory. */
  oomKilled?: boolean
  pid: number
  exitCode: number
  startedAt: string
  finishedAt: string
}
export interface Event { Type: string; Action: string; Actor: { ID: string; Attributes: Record<string, string> }; status: string; id: string; from: string; scope: "local"; time: number; timeNano: number }

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export class Kept {
  images: Record<string, Image> = {}
  containers: Record<string, Container> = {}
  volumes: Record<string, { name: string; labels: Record<string, string>; created: string }> = {}
  networks: Record<string, { name: string; driver: string; internal: boolean; labels: Record<string, string> }> = { bridge: { name: "bridge", driver: "bridge", internal: false, labels: {} }, host: { name: "host", driver: "host", internal: false, labels: {} }, none: { name: "none", driver: "null", internal: false, labels: {} } }

  find(word: string): Container | undefined {
    const w = word.replace(/^\//, "")
    return Object.values(this.containers).find((c) => c.name === w || c.id === w || (w.length >= 4 && c.id.startsWith(w)))
  }
  findImage(word: string): Image | undefined {
    const w = /[:@]/.test(word) ? word : `${word}:latest`
    return Object.values(this.images).find((i) => i.name === w || i.id === word || i.id.slice(7).startsWith(word) || `${i.name.split(":")[0]}@${i.id}` === word)
  }
  addImage(o: { name: string; programs: Record<string, InImage>; command?: string[]; labels?: Record<string, string>; env?: string[]; user?: string; folder?: string; args?: Record<string, string> }): Image {
    const name = o.name.includes(":") ? o.name : `${o.name}:latest`
    for (const [id, i] of Object.entries(this.images)) if (i.name === name) delete this.images[id]
    const id = `sha256:${createHash("sha256").update(JSON.stringify(o)).digest("hex")}`
    return (this.images[id] = { id, name, labels: o.labels ?? {}, env: ["PATH=/usr/local/bin:/usr/bin:/bin", ...(o.env ?? [])], user: o.user ?? "", folder: o.folder ?? "/", command: o.command ?? [], programs: o.programs, created: new Date().toISOString(), args: o.args ?? {} })
  }
}

export class DockerState {
  readonly #folder: string
  constructor(folder: string) {
    this.#folder = folder
  }
  get events(): string {
    return join(this.#folder, "events.jsonl")
  }
  volumeFolder(name: string): string {
    return join(this.#folder, "volumes", name)
  }
  read(): Kept {
    const at = join(this.#folder, "state.json")
    const kept: Kept = Object.assign(new Kept(), existsSync(at) ? JSON.parse(readFileSync(at, "utf8")) : {})
    return kept
  }
  /** Changes it with nobody else between; a container whose process is gone without a word counts as ended. */
  change<T>(f: (s: Kept) => T): T {
    const lock = join(this.#folder, "lock")
    for (;;) {
      try {
        mkdirSync(lock)
        break
      } catch {
        // Held by a process that died: a change is a file read and written, milliseconds; five seconds are a computer that hangs a thousand times as long.
        if (existsSync(lock) && Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 5000) rmSync(lock, { recursive: true, force: true })
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3)
      }
    }
    // A refusal ends the process in the middle of a change: the lock goes all the same.
    const release = () => rmSync(lock, { recursive: true, force: true })
    process.on("exit", release)
    try {
      const s = this.read()
      for (const c of Object.values(s.containers)) if (c.status === "running" && c.pid && !alive(c.pid)) this.ended(s, c, 137)
      const got = f(s)
      const at = join(this.#folder, "state.json")
      writeFileSync(`${at}.new`, JSON.stringify(s))
      renameSync(`${at}.new`, at)
      return got
    } finally {
      process.off("exit", release)
      release()
    }
  }
  ended(s: Kept, c: Container, code: number): void {
    if (c.status !== "running") return
    Object.assign(c, { status: "exited", paused: false, exitCode: code, pid: 0, finishedAt: new Date().toISOString() })
    this.tell("container", "die", c.id, { ...c.labels, image: c.image, name: c.name, exitCode: String(code) })
    if (c.options.rm) {
      delete s.containers[c.id]
      this.tell("container", "destroy", c.id, { ...c.labels, image: c.image, name: c.name })
    }
  }
  tell(Type: string, Action: string, ID: string, Attributes: Record<string, string>): void {
    const now = Date.now()
    const e: Event = { status: Action, id: ID, from: Attributes.image ?? "", Type, Action, Actor: { ID, Attributes }, scope: "local", time: Math.floor(now / 1000), timeNano: now * 1e6 }
    appendFileSync(this.events, JSON.stringify(e) + "\n")
  }
}
export const newId = (): string => randomBytes(32).toString("hex")
