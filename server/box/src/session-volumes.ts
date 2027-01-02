/**
 * The agent's own folder of each isolated session (STORAGE, SAFETY TS-107): a volume of Docker's named by the session, whole, with
 * nothing of another's. The server never opens one: it makes it, asks whose it is, and takes it away with the session's record.
 */
import { LABEL_SERVER, labelArgs } from "./container.ts"
import type { DockerResult } from "./ports.ts"
import { isObj, SESSION_ID } from "./util.ts"

const PREFIX = "nebrio-box-home-"
/** Docker answers at once or is busy; making or deleting waits for its disk. */
const ASK_MS = 8_000
const CHANGE_MS = 20_000
export const sessionVolume = (id: string): string => `${PREFIX}${id}`

export class SessionVolumes {
  readonly #docker: (args: string[], timeoutMs?: number) => Promise<DockerResult>
  readonly #tag: string

  constructor(docker: (args: string[], timeoutMs?: number) => Promise<DockerResult>, tag: string) {
    this.#docker = docker
    this.#tag = tag
  }

  async #whose(name: string): Promise<"mine" | "none" | "anothers" | "not_known"> {
    const r = await this.#docker(["volume", "inspect", "--format", "{{json .}}", name], ASK_MS)
    if (r.code !== 0) return /No such volume/i.test(r.stderr) ? "none" : "not_known"
    try {
      const v: unknown = JSON.parse(r.stdout)
      if (!isObj(v) || v.Name !== name) return "not_known"
      return isObj(v.Labels) && v.Labels[LABEL_SERVER] === this.#tag ? "mine" : "anothers"
    } catch {
      return "not_known"
    }
  }

  /**
   * There for this session. `fresh`: a new session, for which what lies there under its name counts as nobody's words and goes first. One that
   * isn't this server's is never used and never removed.
   */
  async ready(id: string, fresh: boolean): Promise<"had" | "made" | "anothers" | "failed"> {
    if (!SESSION_ID.test(id)) return "failed"
    const name = sessionVolume(id)
    const now = await this.#whose(name)
    if (now === "anothers") return "anothers"
    if (now === "not_known") return "failed"
    if (now === "mine" && !fresh) return "had"
    if (now === "mine" && !(await this.remove(id))) return "failed"
    const r = await this.#docker(["volume", "create", ...labelArgs(this.#tag, id), name], CHANGE_MS)
    // Asked again: one that somebody else made meanwhile is given as if it were new.
    if (r.code !== 0) return "failed"
    const then = await this.#whose(name)
    return then === "mine" ? "made" : then === "anothers" ? "anothers" : "failed"
  }

  /** True: it is gone, or there was none. */
  async remove(id: string): Promise<boolean> {
    if (!SESSION_ID.test(id) || (await this.#whose(sessionVolume(id))) === "anothers") return false
    const r = await this.#docker(["volume", "rm", sessionVolume(id)], CHANGE_MS)
    return r.code === 0 || /No such volume/i.test(r.stderr)
  }

  /** At the server's start: those of sessions that have no record go. */
  async sweep(keep: ReadonlySet<string>): Promise<void> {
    const r = await this.#docker(["volume", "ls", "--filter", `label=${LABEL_SERVER}=${this.#tag}`, "--format", "{{.Name}}"], CHANGE_MS)
    if (r.code !== 0) return
    for (const n of r.stdout.split("\n").map((x) => x.trim())) if (n.startsWith(PREFIX) && !keep.has(n.slice(PREFIX.length))) await this.remove(n.slice(PREFIX.length))
  }
}
