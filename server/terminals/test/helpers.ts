/**
 * What the tests share: a temporary folder (removed after), the made-up agent started under a
 * real berth with a control socket, and making sure no berth or agent outlives the tests.
 */
import { it as plainIt } from "node:test"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { agentEnv, launchBerth, type LaunchSpec } from "../src/berth/launch.ts"
import type { BerthHello } from "../src/berth/protocol.ts"
import type { ConversationLook, Masker } from "../src/ports.ts"
import type { TypingTiming } from "../src/typing.ts"
import { SIZE_START } from "../src/numbers.ts"
import { PLACE as SCRATCH } from "../../../test/place.ts"

/** Waits short enough for a test and long enough for a busy computer. */
export const FAST = { quietMs: 60, maxWaitMs: 250, confirmMs: 80 }
export const QUICK: Partial<TypingTiming> = { gapMs: 10, showsMs: 1_500, settleMs: 1_000, wordsShowMs: 2_500, boxEmptiesMs: 2_500, conversationMs: 2_500, stopMs: 3_000, turnMs: 8_000 }

/** A test that starts a berth or a server ends by itself after this, however it goes wrong: over twice the longest one on a busy computer. */
const TEST_MS = 60_000
/** `it`, with that limit, for every file that starts any. */
export const it = (name: string, run: () => unknown): void => void plainIt(name, { timeout: TEST_MS }, run as () => Promise<void>)

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const FAKE = path.join(HERE, "fake-agent.ts")

/** A fresh folder for one test file; short, since Unix socket paths are limited to about 100 bytes. */
export function tempDir(tag: string): string {
  fs.mkdirSync(SCRATCH, { recursive: true })
  return fs.mkdtempSync(path.join(SCRATCH, `${tag.slice(0, 6)}-`))
}

export function removeDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
}

const started: BerthHello[] = []

/** Remembers a berth started elsewhere (by a server under test), so `killAll` ends it too. */
export function track(h: { pid?: number; berthPid: number }): void {
  started.push(h as BerthHello)
}

/** Every made-up agent's control end still open: `killAll` closes them, so a test that fails half way can't keep the run waiting. */
const fakes = new Set<Fake>()

/** Ends every berth and agent the tests started (SIGKILL after a moment), and closes every made-up agent's control socket. */
export async function endBerths(): Promise<void> {
  for (const f of [...fakes]) f.close()
  for (const h of started.splice(0)) {
    for (const pid of [h.pid, h.berthPid]) {
      try {
        if (pid) process.kill(pid, "SIGTERM")
      } catch {
        /* gone */
      }
    }
    await new Promise((r) => setTimeout(r, 30))
    for (const pid of [h.pid, h.berthPid]) {
      try {
        if (pid) process.kill(pid, "SIGKILL")
      } catch {
        /* gone */
      }
    }
  }
}

export function alive(pid: number | undefined): boolean {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** One line of JSON from the made-up agent. */
export type FakeEvent = Record<string, any>

/** The control end of one made-up agent. */
export class Fake {
  events: FakeEvent[] = []
  keys = ""
  #sock: net.Socket | null = null
  #waiters: (() => void)[] = []
  #server: net.Server
  readonly socketPath: string

  constructor(dir: string, name: string) {
    this.socketPath = path.join(dir, `${name}.ctl`)
    this.#server = net.createServer((s) => {
      this.#sock = s
      let buf = ""
      s.on("data", (d) => {
        buf += d.toString("utf8")
        let i: number
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i)
          buf = buf.slice(i + 1)
          if (!line.trim()) continue
          const e = JSON.parse(line) as FakeEvent
          if (typeof e.keys === "string") this.keys += e.keys
          this.events.push(e)
          for (const w of this.#waiters.splice(0)) w()
        }
      })
      s.on("error", () => {})
    })
    this.#server.listen(this.socketPath)
    fakes.add(this)
  }

  send(o: object): void {
    this.#sock?.write(JSON.stringify(o) + "\n")
  }

  /** Waits for an event that `test` accepts (looking at those already seen too). */
  async waitFor(test: (e: FakeEvent) => boolean, ms = 30_000): Promise<FakeEvent> {
    const until = Date.now() + ms
    for (;;) {
      const e = this.events.find(test)
      if (e) return e
      const left = until - Date.now()
      if (left <= 0) throw new Error(`the made-up agent didn't say it in time (seen: ${this.events.map((x) => Object.keys(x)[0]).join(",")})`)
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, left)
        this.#waiters.push(() => {
          clearTimeout(t)
          resolve()
        })
      })
    }
  }

  close(): void {
    fakes.delete(this)
    this.#sock?.destroy()
    this.#server.close()
  }
}

/** The made-up agents by their terminal, for `conversation`. */
const playedIn = new Map<string, Fake>()

/** Stands in for whoever reads the agents' conversations: what the made-up agent says it was sent or has queued. */
export const conversation: ConversationLook = {
  async timesSaid(terminalId, words) {
    const plain = (s: string): string => s.replace(/\s+/g, "")
    return playedIn.get(terminalId)?.events.filter((e) => [e.sent, e.queued].some((s) => typeof s === "string" && plain(s) === plain(words))).length ?? null
  },
}

/** Stands in for the one masker (DESIGN §6.3), which is the conversations': it covers what begins `sk-` and what stands behind `Bearer`. */
export const mask: Masker = (text) => {
  const covered = text.replace(/\bsk-[\w-]{8,}|(?<=\bBearer )[\w.-]{8,}/g, "⟦hidden⟧")
  return { text: covered, covered: covered !== text }
}

export interface Started {
  hello: BerthHello
  fake: Fake
}

/** Starts the made-up agent under a real berth in `dir`, and waits until it is drawn (unless `waitReady` is false: only for its berth). */
export async function startFake(dir: string, o: { look?: "claude" | "codex"; name?: string; waitReady?: boolean; cols?: number; rows?: number; unwatchedMs?: number; lingerMs?: number; killAfterMs?: number; extraEnv?: Record<string, string> } = {}): Promise<Started> {
  const look = o.look ?? "claude"
  const fake = new Fake(dir, o.name ?? `f${started.length}${Math.floor(Math.random() * 1e6)}`)
  const spec: LaunchSpec = {
    agent: look === "codex" ? "codex" : "claude_code",
    program: process.execPath,
    args: [FAKE, look],
    folder: dir,
    env: agentEnv({ ...process.env, TMUX: "/tmp/tmux-1/default,1,0", CLAUDECODE: "1", COLUMNS: "7" }, { FAKE_CONTROL: fake.socketPath, ...(o.extraEnv ?? {}) }),
    // As wide as the recorded screens were drawn, as high as a session of ours starts.
    cols: o.cols ?? 100,
    rows: o.rows ?? SIZE_START.rows,
    lingerMs: o.lingerMs ?? 300,
    killAfterMs: o.killAfterMs ?? 500,
    ...(o.unwatchedMs !== undefined ? { unwatchedMs: o.unwatchedMs } : {}),
  }
  let hello: BerthHello
  try {
    hello = await launchBerth(dir, spec)
    started.push(hello)
    playedIn.set(hello.id, fake)
    if (o.waitReady !== false) await fake.waitFor((e) => e.ready === true, 30_000)
  } catch (e) {
    // Its control socket would keep the test process alive.
    fake.close()
    throw e
  }
  return { hello, fake }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Polls `test` until it is true or `ms` pass. */
export async function until(test: () => boolean | Promise<boolean>, ms = 30_000, what = "a condition"): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return
    await sleep(25)
  }
  throw new Error(`timed out waiting for ${what}`)
}
