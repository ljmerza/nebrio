/**
 * The server side of the terminals: finds the berths in their folder (again after a restart), keeps a tracker on each, and is
 * the others' `Terminals`. It also starts a terminal for a device and ends one.
 *
 * - Discovery: the folder is read at start, on every change `fs.watch` reports, and every `rescanMs` besides (a watch can
 *   miss things). A socket that refuses connections is a leftover of a berth that died: it is removed. One that accepts
 *   and doesn't answer is a hung berth: it is left alone, not listed, and tried again later with growing waits.
 * - Several servers may watch the same berths at once; each has its own connection and its own reading. None of them owns a
 *   berth; ending one is asked of the berth, which ends its program.
 * - `onChange` is told at most ten times a second per terminal, with the latest; with null once a terminal has gone.
 * - What `start()` gives back, and every terminal `ready()` found, is known at once to `get()`, `list()` and `tracker()`, and stays
 *   until it has ended and been let go. A connection already being made (by a look at the folder racing the start) is waited for,
 *   never skipped; `start()` keeps trying a berth it started, past any wait, and refuses (ending that berth) if it can't watch it.
 */
import fs from "node:fs"
import type { HeldTerminal, Masker, Terminals } from "./ports.ts"
import { BerthClient, BerthGone } from "./berth/client.ts"
import { LaunchRefused, agentEnv, launchBerth, withoutSignIn, type LaunchSpec } from "./berth/launch.ts"
import { ensureOwnFolder, idFromSocketName, isSessionKey, socketPath } from "./folder.ts"
import type { MenuRead } from "./screen/reading.ts"
import { Tracker, type TrackerTiming } from "./tracker.ts"
import type { BlockedReader } from "./screen/blocked.ts"
import {
  ASK_AGAIN_MAX_MS, ASK_AGAIN_MS, DEAD_SOCKET_MS, ENDED_LISTED_MS, BERTH_ANSWERS_MS, MAX_OPTIONS, NEW_SOCKET_MS, RESCAN_MS, TELL_EVERY_MS, TRY_AGAIN_MS,
  WATCH_STARTED_MS,
} from "./numbers.ts"
import type { Agent } from "./berth/protocol.ts"
import type { BerthRecord } from "../../../contract/ts/server-model.ts"

export interface TerminalsOptions {
  /** The berths' folder (`berthsFolder`; 0700, the owner's). */
  dir: string
  /** The one masker (DESIGN §6.3), for the words of menus. */
  mask: Masker
  rescanMs?: number
  berthAnswersMs?: number
  /** How long an ended terminal stays listed after it ended, so others can learn how it ended. */
  keepEndedMs?: number
  timing?: Partial<TrackerTiming>
  /** At most this often per terminal, `onChange` is told (ms). */
  tellEveryMs?: number
  /** Readers of the prompt after a turn; without it those of the measured versions (`screen/blocked.ts`). */
  blocked?: Iterable<BlockedReader>
}

/** What a phone may start: the agent, and the folder; the program comes from the server's own settings. */
export interface StartRequest {
  agent: Agent
  folder: string
  program: string
  args?: string[]
  /** Variables added to the server's environment (after the cleaning in `agentEnv`). A subscription's sign-in is never passed on (`withoutSignIn`). */
  env?: Record<string, string>
  baseEnv?: Record<string, string | undefined>
  cols?: number
  rows?: number
  startedFor?: string
  unwatchedMs?: number
  lingerMs?: number
}

/** Where a menu's mark stands: see `TerminalsServer.mark`. */
export interface MenuMark {
  started?: number
  now?: number
}

export interface TerminalsServer extends Terminals {
  /** Resolves once the first look at the folder is done (every berth found has been asked). */
  ready(): Promise<void>
  get(terminalId: string): HeldTerminal | undefined
  tracker(terminalId: string): Tracker | undefined
  /**
   * The terminal whose agent was started with this key (`NEBRIO_SESSION_KEY`, DESIGN §10.31), while that agent runs; for `nebrio work`, when the
   * processes above a script don't tell whose it is. The keys themselves are given to nobody.
   */
  terminalOfKey(key: string): string | undefined
  /** What the berth says of it as the contract's `BerthRecord`. The session in it is another part's: see `berths.ts`. */
  record(terminalId: string): BerthRecord | undefined
  /**
   * Whose size the terminal has now (the contract's `sizeOwner`): a device's id, `"computer"` for a shell on the computer, or
   * undefined when not known.
   */
  sizeOwner(terminalId: string): string | undefined
  /** When somebody at the computer last pressed a key in it, as far as is known. A phone's keys aren't meant. */
  keysAt(terminalId: string): number | undefined
  /**
   * Where the program's own mark stands in the menu showing as `showingId` (DESIGN §10.2), as indexes into that menu's `options`.
   * `started`: where the program itself put it when it asked. Absent when that isn't certain: somebody's keys may have moved it before it was first
   * seen. `now`: where it was last seen. Absent when it isn't on one of the options. Undefined when that
   * showing has gone or can't be read.
   */
  mark(terminalId: string, showingId: string): MenuMark | undefined
  /**
   * Starts a terminal; resolves with it once its berth answers and this server watches it, so `get()`, `list()` and `tracker()` know
   * it at once. Throws `LaunchRefused` (`berth_failed` too when the berth can't be watched, or the server stopped meanwhile).
   */
  start(req: StartRequest): Promise<HeldTerminal>
  /** Asks a terminal's berth to end its program. False when there is no such terminal or it has already ended. */
  end(terminalId: string): boolean
  /** Looks at the folder now. */
  rescan(): Promise<void>
  /** Lets go of every berth (they keep running). */
  stop(): void
  readonly dir: string
}

interface Entry {
  tracker: Tracker
  /** When it was last told, and whether a telling is waiting. */
  toldAt: number
  timer?: NodeJS.Timeout
  removeTimer?: NodeJS.Timeout
}

/** From the berth's `who` to the contract's `sizeOwner`. */
export function sizeOwnerOf(who: string | undefined): string | undefined {
  if (who === "computer") return "computer"
  if (who?.startsWith("device:") && who.length > 7) return who.slice(7)
  return undefined
}

export function createTerminals(opts: TerminalsOptions): TerminalsServer {
  const dir = opts.dir
  const rescanMs = opts.rescanMs ?? RESCAN_MS
  const berthAnswersMs = opts.berthAnswersMs ?? BERTH_ANSWERS_MS
  const keepEndedMs = opts.keepEndedMs ?? ENDED_LISTED_MS
  const tellEveryMs = opts.tellEveryMs ?? TELL_EVERY_MS
  ensureOwnFolder(dir)

  const entries = new Map<string, Entry>()
  /** Connections being made, so a second asker waits for the first instead of taking "not yet" for an answer. */
  const connecting = new Map<string, Promise<void>>()
  /** Berths that didn't answer: when to try again, and how long the wait was. */
  const backoff = new Map<string, { until: number; wait: number }>()
  const listeners = new Set<(id: string, now: HeldTerminal | null) => void>()
  /**
   * Terminals let go after their end whose berths may still linger in the folder: never watched again, so a terminal once told gone
   * stays gone. Forgotten once their socket has left the folder.
   */
  const ending = new Set<string>()
  let stopped = false

  function tell(id: string, now: HeldTerminal | null): void {
    for (const l of [...listeners]) {
      try {
        l(id, now)
      } catch {
        /* a listener's trouble is its own */
      }
    }
  }

  function changed(id: string): void {
    const e = entries.get(id)
    if (!e || stopped) return
    if (e.timer) return
    const wait = Math.max(0, e.toldAt + tellEveryMs - Date.now())
    e.timer = setTimeout(() => {
      e.timer = undefined
      if (entries.get(id) !== e) return
      e.toldAt = Date.now()
      tell(id, e.tracker.held())
    }, wait)
    e.timer.unref()
  }

  function remove(id: string): void {
    const e = entries.get(id)
    if (!e) return
    entries.delete(id)
    if (e.tracker.client.info.ended) ending.add(id)
    clearTimeout(e.timer)
    clearTimeout(e.removeTimer)
    e.tracker.stop()
    e.tracker.client.close()
    tell(id, null)
  }

  /** Watches a berth unless already watched; resolves once that is settled either way. `force` passes over a wait after a failure. */
  function connect(id: string, force = false): Promise<void> {
    if (entries.has(id) || ending.has(id) || stopped) return Promise.resolve()
    const already = connecting.get(id)
    if (already) return already
    const b = backoff.get(id)
    if (!force && b && b.until > Date.now()) return Promise.resolve()
    const p = attempt(id).finally(() => connecting.delete(id))
    connecting.set(id, p)
    return p
  }

  async function attempt(id: string): Promise<void> {
    const sock = socketPath(dir, id)
    try {
      const client = await BerthClient.connect(sock, { role: "server", who: "server", output: true, sessionKey: true }, berthAnswersMs)
      if (stopped || client.info.id !== id) {
        client.close()
        if (!stopped) setBackoff(id)
        return
      }
      backoff.delete(id)
      const ended = client.info.ended
      if (ended && ended.at + keepEndedMs <= Date.now()) {
        // Ended longer ago than an ended terminal is kept: it would only be listed to be let go at once.
        client.close()
        ending.add(id)
        return
      }
      const entry: Entry = { tracker: new Tracker(client, () => changed(id), opts.mask, opts.timing ?? {}, opts.blocked), toldAt: 0 }
      entries.set(id, entry)
      client.endedHandlers.push(() => {
        changed(id)
        clearTimeout(entry.removeTimer)
        entry.removeTimer = setTimeout(() => remove(id), keepEndedMs)
        entry.removeTimer.unref()
      })
      client.closeHandlers.push(() => {
        if (entries.get(id) === entry) remove(id)
      })
      client.start()
      if (client.info.ended) {
        entry.removeTimer = setTimeout(() => remove(id), Math.max(0, client.info.ended.at + keepEndedMs - Date.now()))
        entry.removeTimer.unref()
      }
      changed(id)
    } catch (e) {
      if (e instanceof BerthGone && e.why === "refused") {
        // Nobody listens: a berth that died without cleaning up. Only a socket file is removed, only ours, and only one that has been
        // there a while (a berth may still be starting behind a fresh one).
        try {
          const st = fs.lstatSync(sock)
          if (st.isSocket() && st.uid === process.getuid?.() && Date.now() - st.mtimeMs > DEAD_SOCKET_MS) fs.unlinkSync(sock)
          else setBackoff(id, NEW_SOCKET_MS)
        } catch {
          /* already gone */
        }
      } else setBackoff(id, ASK_AGAIN_MS)
    }
  }

  function setBackoff(id: string, first = ASK_AGAIN_MS): void {
    const prev = backoff.get(id)
    const wait = Math.min(ASK_AGAIN_MAX_MS, prev ? prev.wait * 2 : first)
    backoff.set(id, { until: Date.now() + wait, wait })
  }

  async function rescan(): Promise<void> {
    if (stopped) return
    let names: string[] = []
    try {
      names = fs.readdirSync(dir)
    } catch {
      return
    }
    const ids = names.map(idFromSocketName).filter((x): x is string => x !== null)
    const present = new Set(ids)
    for (const id of ending) if (!present.has(id)) ending.delete(id)
    await Promise.all(ids.map((id) => connect(id)))
  }

  let watcher: fs.FSWatcher | undefined
  try {
    watcher = fs.watch(dir, { persistent: false }, () => void rescan())
    watcher.on("error", () => {})
  } catch {
    /* the periodic look still works */
  }
  const interval = setInterval(() => void rescan(), rescanMs)
  interval.unref()
  /**
   * The first look: every berth in the folder, and once more at once for any that didn't answer in time (a busy moment), so a berth
   * `ready()` could have found is known when it resolves. A hung berth costs it at most two connect time limits.
   */
  async function firstLook(): Promise<void> {
    await rescan()
    if (stopped) return
    let names: string[] = []
    try {
      names = fs.readdirSync(dir)
    } catch {
      return
    }
    const again = names.map(idFromSocketName).filter((x): x is string => x !== null && !entries.has(x) && !ending.has(x) && backoff.has(x))
    await Promise.all(again.map((id) => connect(id, true)))
  }
  const first = firstLook()

  return {
    dir,
    ready: () => first,
    list: () => [...entries.values()].map((e) => e.tracker.held()),
    get: (id) => entries.get(id)?.tracker.held(),
    tracker: (id) => entries.get(id)?.tracker,
    terminalOfKey(key) {
      if (!isSessionKey(key)) return undefined
      for (const [id, { tracker }] of entries) if (tracker.client.sessionKey === key && !tracker.ended) return id
      return undefined
    },
    record(id) {
      const i = entries.get(id)?.tracker.client.info
      if (!i) return undefined
      return {
        berthId: id, origin: i.origin ?? "app", localAttachments: i.shells, sizeOwner: sizeOwnerOf(i.sizeBy) ?? "computer",
        cols: i.cols, rows: i.rows, ...(i.ended?.exitCode !== undefined ? { exitCode: i.ended.exitCode } : {}),
      }
    },
    keysAt: (id) => entries.get(id)?.tracker.client.info.keysAt,
    sizeOwner: (id) => sizeOwnerOf(entries.get(id)?.tracker.client.info.sizeBy),
    mark(id, showingId) {
      const s = entries.get(id)?.tracker.showing
      if (!s || s.id !== showingId || !s.menu.readable) return undefined
      // Only what the menu as it is told has among its options.
      const at = (c: MenuRead["cursor"] | undefined): c is number => typeof c === "number" && c >= 0 && c < Math.min(s.menu.options.length, MAX_OPTIONS)
      return { ...(at(s.started) ? { started: s.started } : {}), ...(at(s.menu.cursor) ? { now: s.menu.cursor } : {}) }
    },
    onChange(told) {
      listeners.add(told)
      return () => listeners.delete(told)
    },
    async start(req) {
      const spec: LaunchSpec = {
        agent: req.agent, program: req.program, args: req.args ?? [], folder: req.folder,
        env: withoutSignIn(agentEnv(req.baseEnv ?? process.env, req.env ?? {})),
        ...(req.cols !== undefined ? { cols: req.cols } : {}), ...(req.rows !== undefined ? { rows: req.rows } : {}),
        ...(req.startedFor ? { startedFor: req.startedFor } : {}),
        ...(req.unwatchedMs !== undefined ? { unwatchedMs: req.unwatchedMs } : {}), ...(req.lingerMs !== undefined ? { lingerMs: req.lingerMs } : {}),
      }
      const hello = await launchBerth(dir, spec)
      // Watched before it is given back: a look at the folder may already be connecting to it (then that is waited for), or a connection
      // may have failed on a busy computer (then it is tried again at once, for a while).
      const until = Date.now() + WATCH_STARTED_MS
      while (!entries.has(hello.id) && !stopped && Date.now() < until) {
        await connect(hello.id, true)
        if (entries.has(hello.id) || stopped || !fs.existsSync(socketPath(dir, hello.id))) break
        await new Promise((r) => setTimeout(r, TRY_AGAIN_MS))
      }
      const e = entries.get(hello.id)
      if (e && !stopped) return e.tracker.held()
      // Nobody here can watch it: a terminal given back would be one this server doesn't know. It is ended (SIGTERM asks its berth to
      // end its program) and the start refused.
      try {
        if (hello.berthPid) process.kill(hello.berthPid, "SIGTERM")
      } catch {
        /* already gone */
      }
      throw new LaunchRefused("berth_failed")
    },
    end(id) {
      const e = entries.get(id)
      if (!e || e.tracker.ended || e.tracker.client.closed) return false
      e.tracker.client.end()
      return true
    },
    rescan,
    stop() {
      if (stopped) return
      stopped = true
      clearInterval(interval)
      watcher?.close()
      for (const id of [...entries.keys()]) {
        const e = entries.get(id)!
        clearTimeout(e.timer)
        clearTimeout(e.removeTimer)
        e.tracker.stop()
        e.tracker.client.close()
      }
      entries.clear()
      listeners.clear()
    },
  }
}
