/**
 * Starts one of the person's own programs for a push (DESIGN §10.17): by its full path, with exactly the arguments and the
 * environment given, without a shell and without a terminal, so that nothing it asks can be answered. It has a group of its own, and
 * at its time the whole group is ended. Of its output only so much is kept as a person's sentence needs.
 */
import { spawn } from "node:child_process"
import * as path from "node:path"
import { errorWord, type Ran, type RunAsk, type Runner } from "./ports.ts"
import { PUSH } from "./values.ts"

/** Keeps the first bytes of a stream and lets the rest go by, so that a talkative program neither waits nor fills the memory. */
class Said {
  readonly #parts: Buffer[] = []
  #bytes = 0
  take(part: Buffer): void {
    if (this.#bytes >= PUSH.outputBytes) return
    const p = part.subarray(0, PUSH.outputBytes - this.#bytes)
    this.#parts.push(p)
    this.#bytes += p.length
  }
  get text(): string {
    return Buffer.concat(this.#parts).toString("utf8")
  }
}

export const systemRunner: Runner = {
  run(o: RunAsk): Promise<Ran> {
    if (!path.isAbsolute(o.program)) return Promise.resolve({ kind: "not_started", why: "no_full_path" })
    return new Promise((resolve) => {
      const out = new Said()
      const err = new Said()
      let child: ReturnType<typeof spawn>
      try {
        child = spawn(o.program, [...o.args], { cwd: o.folder, env: { ...o.env }, shell: false, detached: true, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
      } catch (e) {
        resolve({ kind: "not_started", why: errorWord(e) })
        return
      }
      let ended = false
      const end = (r: Ran): void => {
        if (ended) return
        ended = true
        clearTimeout(timer)
        resolve(r)
      }
      const endGroup = (): void => {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL")
        } catch {
          // It is gone already.
        }
      }
      const timer = setTimeout(() => {
        endGroup()
        end({ kind: "over_time", out: out.text, err: err.text })
        // A program that left its group may hold the pipes: they aren't waited for.
        child.stdout?.destroy()
        child.stderr?.destroy()
      }, o.ms)
      child.stdout!.on("data", (p: Buffer) => out.take(p))
      child.stderr!.on("data", (p: Buffer) => err.take(p))
      // One that doesn't read what it is given has closed its end: no fault of ours.
      child.stdin!.on("error", () => {})
      child.stdin!.end(o.input ?? "")
      child.on("error", (e) => end({ kind: "not_started", why: errorWord(e) }))
      child.on("close", (code) => {
        // What it left running in its group ends with it.
        endGroup()
        end({ kind: "ended", code: code ?? -1, out: out.text, err: err.text })
      })
    })
  },
}
