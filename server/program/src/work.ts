/**
 * The server's half of `nebrio work` (PROTOCOL §11.18): finds the session a script was called from, keeps the limits, and hands the piece on. How
 * it is shown and counted is the sessions' piece's.
 */
import { randomBytes } from "node:crypto"
import { shortText } from "../../conversations/src/index.ts"
import type { Clock } from "../../live/src/index.ts"
import type { Computer, ProcessInfo, Watcher } from "../../sessions/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import { ANNOUNCED_AN_HOUR, ANNOUNCED_MOST } from "../../storage/src/limits.ts"
import type { TerminalsServer } from "../../terminals/src/index.ts"
import { WORK_NAME_CHARS, WORK_SAY_EVERY_MS, WORK_WORDS_CHARS } from "./numbers.ts"

export type WorkCause = "no_session" | "not_found" | "too_many" | "usage" | "other"
export type WorkSays<T = object> = ({ ok: true } & T) | { ok: false; cause: WorkCause; says: string }

/** Who calls: the process that called the command, and the key it found in its environment. */
export interface Caller {
  pid: number
  key?: string
}
export type WorkHow = "done" | "failed" | "stopped"
const ENDED = { done: "succeeded", failed: "failed", stopped: "stopped" } as const
const HOUR = 3_600_000

const no = (cause: WorkCause, says: string) => ({ ok: false, cause, says }) as const
const NO_SESSION = no("no_session", "Nothing below a session called this, so there is nothing to announce it under. The script can go on without it.")
// Never whether another session has it (SAFETY TS-139).
const NOT_FOUND = no("not_found", "No work of this session has this id.")

export interface WorkOptions {
  clock: Clock
  computer: Pick<Computer, "processes">
  awaited: Pick<ServerStorage["awaited"], "begin" | "end" | "program" | "say">
  watcher: Pick<Watcher, "list" | "sessionOfProcess" | "workChanged">
  terminals: Pick<TerminalsServer, "terminalOfKey">
}

export class Work {
  readonly #o: WorkOptions
  /** When each session began its pieces, within the hour. */
  readonly #begun = new Map<string, number[]>()
  readonly #saidAt = new Map<string, number>()

  constructor(o: WorkOptions) {
    this.#o = o
  }

  async begin(who: Caller, name: string, pid?: number): Promise<WorkSays<{ workId: string; sessionId: string; at: number }>> {
    if (name.trim() === "") return no("usage", "The work needs a name to be shown by: `nebrio work begin <name>`.")
    const all = await this.#processes()
    const sessionId = this.#sessionOf(who, all)
    if (sessionId === undefined) return NO_SESSION
    const lives = all.get(pid ?? who.pid)
    if (!lives) return no("usage", `No process ${pid ?? who.pid} runs on this computer.`)
    const now = this.#o.clock.now()
    const lately = (this.#begun.get(sessionId) ?? []).filter((at) => now - at < HOUR)
    if (lately.length >= ANNOUNCED_AN_HOUR) return no("too_many", `This session has announced ${ANNOUNCED_AN_HOUR} pieces of work within an hour. The script can go on without this one.`)
    const workId = `w-${randomBytes(4).toString("hex")}`
    if (!(await this.#o.awaited.begin({ workId, sessionId, name: shortText(name, WORK_NAME_CHARS), process: { pid: lives.pid, began: lives.start } }))) {
      return no("too_many", `This session already has ${ANNOUNCED_MOST} pieces of work announced. End one first; the script can go on without this one.`)
    }
    // Only what was begun counts: a refused one leaves no trace.
    this.#begun.set(sessionId, [...(this.#begun.get(sessionId) ?? []).filter((at) => now - at < HOUR), now])
    this.#o.watcher.workChanged(sessionId)
    return { ok: true, workId, sessionId, at: now }
  }

  async say(who: Caller, workId: string, words: string | undefined, progress?: { done: number; of: number }): Promise<WorkSays> {
    const sessionId = this.#sessionOf(who, await this.#processes())
    if (sessionId === undefined) return NOT_FOUND
    const now = this.#o.clock.now()
    const mark = `${sessionId} ${workId}`
    // One that comes too soon is passed over, but an id that isn't there is still said to be none.
    const early = now - (this.#saidAt.get(mark) ?? -Infinity) < WORK_SAY_EVERY_MS
    if (early) return { ok: true }
    const a = this.#o.awaited.say(workId, sessionId, { ...(words?.trim() ? { last: shortText(words, WORK_WORDS_CHARS) } : {}), ...(progress ? { progress } : {}) })
    if (a === "not_found") return NOT_FOUND
    if (a === "taken") {
      this.#saidAt.set(mark, now)
      this.#o.watcher.workChanged(sessionId)
    }
    return { ok: true }
  }

  async end(who: Caller, workId: string, how: WorkHow, words?: string): Promise<WorkSays> {
    const sessionId = this.#sessionOf(who, await this.#processes())
    if (sessionId === undefined) return NOT_FOUND
    const a = await this.#o.awaited.end(workId, sessionId, ENDED[how], words?.trim() ? shortText(words, WORK_WORDS_CHARS) : undefined)
    if (a === "not_found") return NOT_FOUND
    this.#saidAt.delete(`${sessionId} ${workId}`)
    if (a === "taken") this.#o.watcher.workChanged(sessionId)
    return { ok: true }
  }

  async #processes(): Promise<Map<number, ProcessInfo>> {
    return new Map((await this.#o.computer.processes()).map((p) => [p.pid, p]))
  }

  /**
   * The four steps of DESIGN §10.31: up from the caller to a session's own program; else up to a program that was seen below one before; else by the
   * key Nebrio put into the session's environment; else none. Read anew: a script may have begun after the last look.
   */
  #sessionOf(who: Caller, all: ReadonlyMap<number, ProcessInfo>): string | undefined {
    const up: ProcessInfo[] = []
    for (let p = all.get(who.pid); p && !up.includes(p); p = p.ppid === undefined ? undefined : all.get(p.ppid)) up.push(p)
    for (const p of up) {
      const id = this.#o.watcher.sessionOfProcess(p.pid)
      if (id !== undefined) return id
    }
    for (const p of up) {
      const seen = this.#o.awaited.program({ pid: p.pid, began: p.start })
      if (seen) return seen.sessionId
    }
    const terminalId = who.key === undefined ? undefined : this.#o.terminals.terminalOfKey(who.key)
    return terminalId === undefined ? undefined : this.#o.watcher.list().find((k) => k.terminalId === terminalId)?.id
  }
}
