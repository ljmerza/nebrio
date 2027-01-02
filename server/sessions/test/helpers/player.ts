/**
 * Plays sessions by a script: agents that start, work, clear, go back, die. Each leaves the traces a real one leaves (its process, its files,
 * its terminal), and its reports go through `reports`, where a test holds them back, turns them round, doubles or drops them.
 */
import { World, uuid, type NewsIn } from "./world.ts"

export interface Agent {
  id: string
  n: number
  pid: number
  folder: string
  path: string
  terminalId?: string
  startedAt: number
}

export class Player {
  readonly w: World
  /** Told as they come, unless a test takes them first. */
  reports: (news: NewsIn) => void
  #pid = 5000
  constructor(w: World) {
    this.w = w
    this.reports = (n) => w.news(n)
  }

  #tell(a: Agent, o: object): void {
    this.reports({ agent: "claude_code", sessionId: a.id, pid: a.pid, at: this.w.time.now, ...(a.terminalId ? { terminalId: a.terminalId } : {}), ...o } as NewsIn)
  }
  async #file(a: Agent, status: "busy" | "idle"): Promise<void> {
    await this.w.processFile(a.pid, { sessionId: a.id, cwd: a.folder, startedAt: a.startedAt, procStart: String(a.pid * 7), kind: "interactive", entrypoint: "cli", status, statusUpdatedAt: this.w.time.now })
  }
  /** Time goes on between two things that happen. */
  pause(ms = 3_000): Promise<void> {
    return this.w.advance(ms)
  }

  async start(n: number, o: { held?: boolean; parent?: number } = {}): Promise<Agent> {
    const { w } = this
    const pid = ++this.#pid
    const folder = await w.makeFolder(`p${n}`)
    // A tool of an agent starts what it starts through a shell.
    const shell = o.parent === undefined ? undefined : ++this.#pid
    if (shell !== undefined) w.process({ pid: shell, argv: ["bash", "-c", "claude"], cwd: folder, ppid: o.parent! })
    w.process({ pid, argv: ["claude"], cwd: folder, ...(shell !== undefined ? { ppid: shell } : {}) })
    const a: Agent = { id: uuid(n), n, pid, folder, path: "", startedAt: w.time.now }
    if (o.held) a.terminalId = `t${n}`
    a.path = await w.claudeConvo(a.id, folder)
    await this.#file(a, "idle")
    if (a.terminalId) w.terminal({ terminalId: a.terminalId, pid, folder })
    this.#tell(a, { kind: "began", how: "new", path: a.path, folder })
    return a
  }
  async turn(a: Agent): Promise<void> {
    await this.w.say(a.path, { turn: { kind: "open", startedAt: this.w.time.now, by: "person" } })
    await this.#file(a, "busy")
    if (a.terminalId) this.w.terminal({ terminalId: a.terminalId, folder: a.folder, screen: { kind: "box", working: true } })
    this.#tell(a, { kind: "turn_began" })
    this.#tell(a, { kind: "step", tool: "Read", summary: "Reading" })
  }
  async over(a: Agent, how: "done" | "failed" | "stopped" = "done"): Promise<void> {
    await this.w.say(a.path, { turn: { kind: "closed", endedAt: this.w.time.now, how } })
    await this.#file(a, "idle")
    if (a.terminalId) this.w.terminal({ terminalId: a.terminalId, folder: a.folder, screen: { kind: "box", working: false } })
    this.#tell(a, { kind: "turn_ended", how })
  }
  /** `/clear`: the same process and terminal go on with a new conversation. */
  async clear(a: Agent, n: number): Promise<Agent> {
    const b: Agent = { ...a, id: uuid(n), n, path: await this.w.claudeConvo(uuid(n), a.folder) }
    await this.#file(b, "idle")
    this.#tell(b, { kind: "began", how: "cleared", path: b.path })
    return b
  }
  /** Going back, as whoever does it notes it: another conversation in the same terminal, and the old one is no more. */
  async goBack(a: Agent, n: number): Promise<Agent> {
    const b: Agent = { ...a, id: uuid(n), n, path: await this.w.claudeConvo(uuid(n), a.folder) }
    await this.w.watcher.move(a.id, { to: b.id, how: "went_back", old: "gone", at: this.w.time.now })
    await this.#file(b, "idle")
    this.#tell(b, { kind: "began", how: "picked_up", path: b.path })
    return b
  }
  /** Ends by itself, or is killed: then nobody says a word. */
  quit(a: Agent, o: { killed?: boolean } = {}): void {
    this.w.kill(a.pid)
    if (a.terminalId) this.w.terminal({ terminalId: a.terminalId, folder: a.folder, ended: { at: this.w.time.now } })
    if (!o.killed) this.#tell(a, { kind: "left" })
  }
}
