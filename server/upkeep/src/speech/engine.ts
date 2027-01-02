/**
 * The server's own recogniser, run when it is wanted: its process starts with a pass or a take and ends
 * when nobody has needed it for ten minutes, so its memory (1.3 to 1.9 GB) is taken only while somebody dictates. When it
 * ends by itself, what was asked of it fails and nothing else does.
 */
import { spawn, type ChildProcess } from "node:child_process"
import { existsSync } from "node:fs"
import { availableParallelism } from "node:os"
import { join } from "node:path"
import { LISTENER_RESTS_AFTER_MS, MINUTE, SECOND } from "../numbers.ts"
import type { Timer } from "../ports.ts"
import { SpeechTrouble } from "./trouble.ts"
import { cleanWords } from "./words.ts"

export const ENGINE_TIMES = {
  restMs: LISTENER_RESTS_AFTER_MS,
  /** Checking and reading a gigabyte from a slow disk; it takes 2 to 3 s on a quick one. */
  loadMs: MINUTE,
  /** 30 s of sound, the longest piece, are read in under 2 s; slower than spoken is of no use. */
  readMs: 30 * SECOND,
}
/** More threads than these don't make it quicker. */
const THREADS_MOST = 4

/** Switches off crash dumps, and swap where the system's own manager can: sound isn't to reach the disk (SAFETY TS-21). */
const WITHOUT_TRACE = `ulimit -c 0
manager="$1" runtime="$2"; shift 2
if [ -n "$manager" ] && XDG_RUNTIME_DIR="$runtime" "$manager" --user --scope --quiet -p MemorySwapMax=0 true 2>/dev/null; then
  export XDG_RUNTIME_DIR="$runtime"
  exec "$manager" --user --scope --quiet -p MemorySwapMax=0 env -u XDG_RUNTIME_DIR "$@"
fi
exec "$@"`
const SYSTEMD_RUN = "/usr/bin/systemd-run"

export interface EngineFiles {
  home: string
  files: { path: string; bytes: number; sha256: string }[]
}

/** How a start or a run ended: `rested` and `stopped` were meant. */
export type EngineEnd = "wrong_file" | "did_not_start" | "died" | "slow" | "rested" | "stopped"

interface Job {
  pcm: Buffer
  signal: AbortSignal
  resolve(words: string): void
  reject(e: Error): void
}

export interface EngineOptions {
  timer: Timer
  /** Told of every end, and whether it had been ready. */
  ended(why: EngineEnd): void
  threads?: number
  /** The `systemd-run` that starts it without swap; null: none (default: the system's, on Linux in a user's own session). */
  withoutSwap?: string | null
}

export class SpeechEngine {
  readonly #o: EngineOptions
  readonly #threads: number
  readonly #withoutSwap: string | null
  #child: ChildProcess | null = null
  #loaded = false
  #waiting: { resolve(): void; reject(e: Error): void }[] = []
  #now: { id: number; job: Job } | null = null
  #queue: Job[] = []
  #nth = 0
  #cancel: (() => void) | null = null

  constructor(o: EngineOptions) {
    this.#o = o
    // Half the computer at most: whatever else it does goes on.
    const half = Math.max(1, Math.floor(availableParallelism() / 2))
    this.#threads = Math.min(o.threads ?? THREADS_MOST, half)
    const system = process.platform === "linux" && !!process.env.XDG_RUNTIME_DIR && existsSync(SYSTEMD_RUN) ? SYSTEMD_RUN : null
    this.#withoutSwap = o.withoutSwap !== undefined ? o.withoutSwap : system
  }

  running(): boolean {
    return this.#child !== null
  }

  /** Starts it if it isn't running; resolves when it takes sound. */
  warm(from: EngineFiles): Promise<void> {
    if (!this.#child) this.#start(from)
    if (this.#loaded) {
      if (!this.#now) this.#within(ENGINE_TIMES.restMs, "rested")
      return Promise.resolve()
    }
    return new Promise((resolve, reject) => this.#waiting.push({ resolve, reject }))
  }

  /** The words in `pcm`. One at a time: others wait their turn. */
  read(from: EngineFiles, pcm: Buffer, signal: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new SpeechTrouble("listener_stopped", true))
      this.#queue.push({ pcm, signal, resolve, reject })
      this.warm(from).catch(() => {})
      this.#next()
    })
  }

  stop(why: EngineEnd = "stopped"): void {
    const c = this.#child
    this.#cancel?.()
    this.#cancel = null
    if (!c) return
    const started = this.#loaded
    this.#child = null
    this.#loaded = false
    c.removeAllListeners()
    c.on("error", () => {})
    c.kill("SIGKILL")
    const trouble = new SpeechTrouble(!started ? "cannot_listen" : why === "slow" ? "too_slow" : "listener_stopped", true)
    const left = [...(this.#now ? [this.#now.job] : []), ...this.#queue, ...this.#waiting]
    this.#now = null
    this.#queue = []
    this.#waiting = []
    for (const j of left) j.reject(trouble)
    this.#o.ended(why)
  }

  /** Ends the process if `ms` pass before the next call of this. */
  #within(ms: number, why: EngineEnd): void {
    this.#cancel?.()
    this.#cancel = this.#o.timer.after(ms, () => this.stop(why))
  }

  #start(from: EngineFiles): void {
    const args = ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "reader.ts"), from.home, String(this.#threads)]
    // No crash dumps, none of the server's variables (keys may be among them), nothing it prints kept.
    const c = spawn("/bin/sh", ["-c", WITHOUT_TRACE, "sh", this.#withoutSwap ?? "", process.env.XDG_RUNTIME_DIR ?? "", process.execPath, ...args], {
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8" },
      cwd: "/",
    })
    this.#child = c
    const ended = () => {
      if (this.#child === c) this.stop(this.#loaded ? "died" : "did_not_start")
    }
    c.on("error", ended)
    c.on("exit", ended)
    c.on("message", (m: { ready?: true; wrong?: true; id?: number; words?: unknown }) => {
      if (this.#child !== c) return
      if (m.wrong) return this.stop("wrong_file")
      if (m.ready) {
        this.#loaded = true
        for (const w of this.#waiting.splice(0)) w.resolve()
      } else if (this.#now && m.id === this.#now.id) {
        const { job } = this.#now
        this.#now = null
        job.resolve(cleanWords(String(m.words ?? "")))
      }
      this.#next()
    })
    this.#within(ENGINE_TIMES.loadMs, "did_not_start")
    c.send({ files: from.files }, (e) => {
      if (e) ended()
    })
  }

  #next(): void {
    if (!this.#loaded || this.#now) return
    let job = this.#queue.shift()
    while (job?.signal.aborted) {
      job.reject(new SpeechTrouble("listener_stopped", true))
      job = this.#queue.shift()
    }
    if (!job) return this.#within(ENGINE_TIMES.restMs, "rested")
    this.#now = { id: ++this.#nth, job }
    this.#within(ENGINE_TIMES.readMs, "slow")
    this.#child!.send({ id: this.#nth, pcm: job.pcm }, (e) => {
      if (e && this.#loaded) this.stop("died")
    })
  }
}
