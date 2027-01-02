/**
 * The terminals the agents' own sign-ins run in (PROTOCOL §11.5, DESIGN §10.5, TS-97). Whoever runs sign-ins starts one
 * here for an attempt; a person's device sees it and types there through a view (`view.ts`).
 *
 * - **Kept nowhere.** The berth keeps no earlier lines, and lets nobody in once the program has ended. Nothing is logged or written. The server gives
 *   out nothing of the screen but the page to open, and that only at a host its maker documents. What is typed passes unread.
 * - **Apart.** No list, file, shell or typist of the other terminals knows these: they have names of another kind, and their berths answer only
 *   to a key that is in this server's memory.
 * - **Gone with its server.** An attempt is in memory only, so nobody could show or end it after a restart: the berth ends the program when the
 *   connection of the server that started it goes, and in any case when its time is up.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import xtermHeadless from "@xterm/headless"
import type { Terminal as TerminalType } from "@xterm/headless"
import { isSignInPage } from "../../codec/src/index.ts"
import { openTerminalChannel } from "./channel.ts"
import { ensureOwnFolder, signInIdFromSocketName, socketPath } from "./folder.ts"
import { BerthClient, BerthGone } from "./berth/client.ts"
import { LaunchRefused, agentEnv, launchBerth, withoutSignIn } from "./berth/launch.ts"
import type { Agent, Ended, BerthHello } from "./berth/protocol.ts"
import { AGREE_MS, DEAD_SOCKET_MS, HUNG_MS, SIGN_IN_LIFE_MS } from "./numbers.ts"
import { addressesOn } from "./screen/addresses.ts"
import type { OpenView } from "./view.ts"

const { Terminal } = xtermHeadless

export interface SignInOptions {
  /** The berths' folder, the same as `createTerminals` has. */
  dir: string
  /** How long a sign-in may take. */
  lifeMs?: number
  /** After asking the program to end, how long before it is killed. */
  killAfterMs?: number
}

export interface SignInRequest {
  /** Made by whoever runs sign-ins; the address of its terminal names it. */
  attemptId: string
  agent: Agent
  /** The agent's own program with its own words for signing in, as its maker documents them. Or the container program that runs it. */
  program: string
  args?: string[]
  /** The folder it runs in: any folder of the server's, not the account's. */
  folder: string
  /** What is added to the server's environment: the one variable that names the account's folder. */
  env?: Record<string, string>
  baseEnv?: Record<string, string | undefined>
  /** The hosts its maker documents for signing in. Only a page at one of them is ever given on. */
  hosts: readonly string[]
  cols?: number
  rows?: number
}

export interface SignInEnd {
  at: number
  /** `lost`: its berth went without a word. */
  how: "exited" | "lost" | "stopped" | "timed_out"
  exitCode?: number
  signal?: string
}

export interface SignInTerminal {
  readonly attemptId: string
  readonly agent: Agent
  readonly startedAt: number
  readonly endsAt: number
  /** The page the agent asks to open, while its terminal shows it. */
  page(): string | undefined
  /** Told at each change. Returns how to stop. */
  onPage(told: (page: string | undefined) => void): () => void
  readonly ended: Promise<SignInEnd>
  /** Ends the program. Harmless when it is over. */
  end(): void
}

export interface SignInTerminals {
  /** Throws `LaunchRefused`; an attempt that is there already is refused as `berth_failed`. One at a time for each agent is the caller's to keep. */
  start(req: SignInRequest): Promise<SignInTerminal>
  /** While it runs. */
  get(attemptId: string): SignInTerminal | undefined
  /** How to open a view of its terminal; null when that sign-in is over. */
  view(attemptId: string): OpenView | null
  /** Ends every sign-in: the server stops. The views are closed before this, by their own `stop`. */
  stop(): void
}

interface Attempt {
  terminal: SignInTerminal
  terminalId: string
  key: string
  /** Lets go of it at once, as the server stops. */
  drop(): void
}

export function createSignInTerminals(opts: SignInOptions): SignInTerminals {
  const { dir } = opts
  const lifeMs = opts.lifeMs ?? SIGN_IN_LIFE_MS
  ensureOwnFolder(dir)
  const attempts = new Map<string, Attempt>()
  const starting = new Set<string>()
  let stopped = false

  void clearDead(dir)

  async function start(req: SignInRequest): Promise<SignInTerminal> {
    if (stopped || attempts.has(req.attemptId) || starting.has(req.attemptId)) throw new LaunchRefused("berth_failed")
    starting.add(req.attemptId)
    try {
      const key = crypto.randomBytes(32).toString("hex")
      const hello = await launchBerth(dir, {
        agent: req.agent, program: req.program, args: req.args ?? [], folder: req.folder, env: withoutSignIn(agentEnv(req.baseEnv ?? process.env, req.env ?? {})),
        ...(req.cols !== undefined ? { cols: req.cols } : {}), ...(req.rows !== undefined ? { rows: req.rows } : {}),
        ...(opts.killAfterMs !== undefined ? { killAfterMs: opts.killAfterMs } : {}), signIn: { key, lifeMs },
      })
      const client = await keep(socketPath(dir, hello.id), key)
      if (!client || stopped) {
        client?.close()
        kill(hello, "SIGTERM")
        throw new LaunchRefused("berth_failed")
      }
      const a = attempt(req, client, key)
      attempts.set(req.attemptId, a)
      client.start()
      return a.terminal
    } finally {
      starting.delete(req.attemptId)
    }
  }

  function attempt(req: SignInRequest, client: BerthClient, key: string): Attempt {
    const { startedAt } = client.info
    const endsAt = startedAt + lifeMs
    const pages = new PageWatch(client, req.hosts)
    let stopping = false
    let over = false
    let tell!: (e: SignInEnd) => void
    const ended = new Promise<SignInEnd>((r) => (tell = r))
    let hung = setTimeout(() => kill(client.info, "SIGKILL"), endsAt - Date.now() + HUNG_MS)
    hung.unref()

    function finish(e: SignInEnd): void {
      if (over) return
      over = true
      clearTimeout(hung)
      pages.stop()
      attempts.delete(req.attemptId)
      client.close()
      tell(e)
    }
    const why = (e: Ended | undefined): SignInEnd["how"] =>
      e?.timedOut ? "timed_out" : stopping || e?.why === "ended_by_request" ? "stopped" : e ? "exited" : Date.now() >= endsAt ? "timed_out" : "lost"
    client.endedHandlers.push((e) =>
      finish({ at: e.at, how: why(e), ...(e.exitCode !== undefined ? { exitCode: e.exitCode } : {}), ...(e.signal ? { signal: e.signal } : {}) }))
    client.closeHandlers.push(() => finish({ at: Date.now(), how: why(undefined) }))

    return {
      terminalId: client.info.id, key,
      terminal: {
        attemptId: req.attemptId, agent: req.agent, startedAt, endsAt, ended,
        page: () => pages.page,
        onPage: (told) => pages.on(told),
        end() {
          if (over || stopping) return
          stopping = true
          client.end()
          clearTimeout(hung)
          hung = setTimeout(() => kill(client.info, "SIGKILL"), HUNG_MS)
          hung.unref()
        },
      },
      drop() {
        stopping = true
        client.end()
        finish({ at: Date.now(), how: "stopped" })
      },
    }
  }

  return {
    start,
    get: (attemptId) => attempts.get(attemptId)?.terminal,
    view(attemptId) {
      const a = attempts.get(attemptId)
      return a ? (socket) => openTerminalChannel(socket, { dir, terminalId: a.terminalId, key: a.key }) : null
    },
    stop() {
      if (stopped) return
      stopped = true
      for (const a of [...attempts.values()]) a.drop()
    },
  }
}

/** The connection the program lives by. A busy computer gets a few tries; the program hasn't started before one is there. */
async function keep(sock: string, key: string): Promise<BerthClient | null> {
  for (let i = 0; i < 3; i++) {
    try {
      return await BerthClient.connect(sock, { role: "server", who: "server", output: true, keep: true, key })
    } catch {
      /* once more */
    }
  }
  return null
}

function kill(h: BerthHello, signal: "SIGKILL" | "SIGTERM"): void {
  try {
    if (h.berthPid) process.kill(h.berthPid, signal)
  } catch {
    /* gone */
  }
}

/** Sockets of sign-ins whose berths died without cleaning up. A living one doesn't refuse: it only doesn't answer who has no key. */
async function clearDead(dir: string): Promise<void> {
  let names: string[] = []
  try {
    names = fs.readdirSync(dir).filter((f) => signInIdFromSocketName(f) !== null)
  } catch {
    return
  }
  await Promise.all(names.map(async (name) => {
    const sock = path.join(dir, name)
    try {
      const st = fs.lstatSync(sock)
      if (!st.isSocket() || st.uid !== process.getuid?.() || Date.now() - st.mtimeMs <= DEAD_SOCKET_MS) return
      const c = await BerthClient.connect(sock, { role: "server", who: "server", output: false }).catch((e: unknown) => e)
      if (c instanceof BerthGone && c.why === "refused") fs.unlinkSync(sock)
      else if (c instanceof BerthClient) c.close()
    } catch {
      /* already gone */
    }
  }))
}

/** Looks in a sign-in's terminal for the one thing the server may know of it: the page, at one of `hosts`. */
export class PageWatch {
  page: string | undefined
  readonly #hosts: readonly string[]
  readonly #term: TerminalType
  readonly #told = new Set<(page: string | undefined) => void>()
  #seen: string | undefined
  #timer: NodeJS.Timeout | undefined
  #stopped = false

  constructor(client: BerthClient, hosts: readonly string[]) {
    this.#hosts = [...hosts]
    this.#term = new Terminal({ cols: client.info.cols, rows: client.info.rows, scrollback: 0, allowProposedApi: true, logLevel: "off" })
    client.screenHandlers.push((s) => {
      if (this.#stopped) return
      this.#term.reset()
      this.#term.resize(s.cols, s.rows)
      this.#write(s.data)
    })
    client.outputHandlers.push((d) => this.#write(d))
    client.sizeHandlers.push((s) => {
      if (this.#stopped) return
      this.#term.resize(s.cols, s.rows)
      this.#soon()
    })
  }

  on(told: (page: string | undefined) => void): () => void {
    this.#told.add(told)
    return () => void this.#told.delete(told)
  }

  stop(): void {
    if (this.#stopped) return
    this.#stopped = true
    clearTimeout(this.#timer)
    this.#term.dispose()
  }

  #write(data: string): void {
    if (this.#stopped) return
    this.#term.write(data)
    this.#soon()
  }

  #soon(): void {
    this.#timer ??= setTimeout(() => {
      // From here on what comes in asks for a look of its own: this one may be over before that is on the screen.
      this.#timer = undefined
      this.#term.write("", () => this.#look())
    }, AGREE_MS).unref()
  }

  #look(): void {
    if (this.#stopped) return
    // The lowest is the newest: an agent that needs another try prints a new page below the old one.
    const page = addressesOn(this.#term).findLast((a) => isSignInPage(a, this.#hosts))
    if (page !== this.#seen) {
      this.#seen = page
      this.#soon()
      return
    }
    if (page === this.page) return
    this.page = page
    for (const told of [...this.#told]) {
      try {
        told(page)
      } catch {
        /* a listener's trouble is its own */
      }
    }
  }
}
