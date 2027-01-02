/**
 * The server's view of one held terminal: a connection to its berth, an emulator of its own fed from the berth's
 * stream, and what the screen says now.
 *
 * - A screen is believed only when two reads at least `confirmMs` apart, with the screen quiet before each, agree. So a menu
 *   caught half redrawn, or one changing while it is read, is never reported, let alone half of each.
 * - A menu keeps its showing id while it stays the same menu (same question, options, steps); any other screen in between, or
 *   a different menu, gives the next one a new id. A press names the id it was shown, so it can't land on another menu.
 * - "starting" turns into "unreadable" once the agent has had `startupMs` to draw its box.
 * - A menu that can't be read has an id that says so, and nothing can be pressed on it.
 */
import xtermHeadless from "@xterm/headless"
import type { Terminal as TerminalType } from "@xterm/headless"
import type { HeldTerminal, Masker, ScreenSays } from "./ports.ts"
import type { BerthClient } from "./berth/client.ts"
import type { Ended, ScreenMessage } from "./berth/protocol.ts"
import { ModeTracker, type Modes } from "./berth/sequences.ts"
import { newShowingId, toTerminalMenu } from "./menu.ts"
import { gridFromTerminal, type Grid } from "./screen/grid.ts"
import { readScreen } from "./screen/read.ts"
import type { MenuRead, Reading } from "./screen/reading.ts"
import { MEASURED, type BlockedReader } from "./screen/blocked.ts"
import { AGREE_MS, JUST_AFTER_MS, QUIET_MS, READ_AT_LATEST_MS, SETTLE_MS, START_SHOWS_MS } from "./numbers.ts"

const { Terminal } = xtermHeadless

export interface TrackerTiming {
  /** No output for this long before a read. */
  quietMs: number
  /** A read happens at the latest this long after output began, quiet or not (it then counts only if confirmed). */
  maxWaitMs: number
  /** The second read that confirms the first comes this long after it. */
  confirmMs: number
  /** How long "starting" may last. */
  startupMs: number
}

export const DEFAULT_TIMING: TrackerTiming = { quietMs: QUIET_MS, maxWaitMs: READ_AT_LATEST_MS, confirmMs: AGREE_MS, startupMs: START_SHOWS_MS }

export interface Showing {
  id: string
  menu: MenuRead
  /** Where the program itself put its mark when it asked; absent when somebody's keys may have moved it before it was first seen. */
  started?: MenuRead["cursor"]
}

export class Tracker {
  readonly id: string
  readonly client: BerthClient
  readonly timing: TrackerTiming
  readonly mask: Masker
  #term: TerminalType
  #modes = new ModeTracker()
  #says: ScreenSays = { kind: "starting" }
  #showing: Showing | undefined
  #believed: Reading | undefined
  #candidate: string | undefined
  /** How often something was typed that may move a mark, as the berth tells it; and how often it had been at the candidate's first look. */
  #typed = 0
  #typedAtCandidate = 0
  /** All that was typed up to this count is spent: a box or a menu was seen whole after it. -1: not known. */
  #spent: number
  #readTimer: NodeJS.Timeout | undefined
  #firstUnread = 0
  #lastOutput = 0
  #startupTimer: NodeJS.Timeout | undefined
  #changed: () => void
  readonly #blocked: BlockedReader[]
  #gotScreen = false
  #stopped = false
  #waiters: (() => void)[] = []

  constructor(client: BerthClient, changed: () => void, mask: Masker, timing: Partial<TrackerTiming> = {}, blocked: Iterable<BlockedReader> = MEASURED.values()) {
    this.client = client
    this.mask = mask
    this.#blocked = [...blocked]
    this.id = client.info.id
    this.timing = { ...DEFAULT_TIMING, ...timing }
    this.#changed = changed
    this.#term = new Terminal({ cols: client.info.cols, rows: client.info.rows, scrollback: 0, allowProposedApi: true, logLevel: "off" })
    client.screenHandlers.push((s) => this.#screen(s))
    client.outputHandlers.push((d) => this.#output(d))
    client.sizeHandlers.push((s) => this.#resize(s.cols, s.rows))
    client.endedHandlers.push(() => this.#changed())
    this.#spent = client.info.typed === false ? 0 : -1
    client.typedHandlers.push(() => void this.#typed++)
    client.startedHandlers.push(() => this.#changed())
    client.closeHandlers.push(() => this.stop())
    const left = client.info.startedAt + this.timing.startupMs - Date.now()
    this.#startupTimer = setTimeout(() => this.#schedule(0), Math.max(0, left) + JUST_AFTER_MS)
    this.#startupTimer.unref()
  }

  get says(): ScreenSays {
    return this.#says
  }

  get showing(): Showing | undefined {
    return this.#showing
  }

  /** The last believed reading (box rows, menu rows and cursor for typing). */
  get believed(): Reading | undefined {
    return this.#believed
  }

  /** The modes the program has set, as seen in its output (bracketed paste, …). */
  get modes(): Modes {
    return this.#modes.modes
  }

  get lastOutputAt(): number {
    return this.#lastOutput
  }

  held(): HeldTerminal {
    const i = this.client.info
    return {
      terminalId: i.id, agent: i.agent, ...(i.pid !== undefined ? { pid: i.pid } : {}), folder: i.folder, startedAt: i.startedAt,
      ...(i.startedFor ? { startedFor: i.startedFor } : {}), cols: i.cols, rows: i.rows, screen: this.#says,
      ...(i.ended ? { ended: heldEnded(i.ended) } : {}),
    }
  }

  get ended(): Ended | undefined {
    return this.client.info.ended
  }

  stop(): void {
    if (this.#stopped) return
    this.#stopped = true
    clearTimeout(this.#readTimer)
    clearTimeout(this.#startupTimer)
    for (const w of this.#waiters.splice(0)) w()
    this.#term.dispose()
  }

  get stopped(): boolean {
    return this.#stopped
  }

  // ---- reading now, for typing

  /** Everything received so far is in the emulator. */
  flushed(): Promise<void> {
    if (this.#stopped) return Promise.resolve()
    return new Promise((resolve) => this.#term.write("", () => resolve()))
  }

  /** Reads the screen as it is now (after everything received), without waiting for it to settle and without telling anyone. */
  async lookNow(): Promise<Reading> {
    await this.flushed()
    if (this.#stopped) return { says: { kind: "unreadable" } }
    return readScreen(this.client.info.agent, this.grid(), this.client.info.folder, this.#blocked)
  }

  /** Whoever typed has seen on the screen that the program took all of it: none of it can move the mark of a menu still to come. */
  keysTaken(): void {
    this.#spent = this.#typed
  }

  grid(): Grid {
    return gridFromTerminal(this.#term, this.#modes.modes.sync)
  }

  /**
   * Waits until the screen has been quiet for `quietMs` (or `maxMs` has passed), then reads it twice `confirmMs` apart; returns the reading
   * if both agree, otherwise null (it was still changing).
   */
  async settle(maxMs = SETTLE_MS): Promise<Reading | null> {
    const until = Date.now() + maxMs
    for (;;) {
      await this.flushed()
      const quietFor = Date.now() - this.#lastOutput
      if (quietFor >= this.timing.quietMs || Date.now() >= until) break
      await sleep(Math.min(this.timing.quietMs - quietFor, until - Date.now()) + 1)
    }
    const a = await this.lookNow()
    await sleep(this.timing.confirmMs)
    const b = await this.lookNow()
    return keyOf(a) === keyOf(b) ? b : null
  }

  /** Resolves when output arrives or `ms` passes. */
  outputOrTimeout(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(done, ms)
      const self = this
      function done(): void {
        clearTimeout(t)
        const i = self.#waiters.indexOf(done)
        if (i >= 0) self.#waiters.splice(i, 1)
        resolve()
      }
      this.#waiters.push(done)
    })
  }

  // ---- the stream

  #screen(s: ScreenMessage): void {
    if (this.#stopped) return
    this.#gotScreen = true
    this.#term.reset()
    if (this.#term.cols !== s.cols || this.#term.rows !== s.rows) this.#term.resize(s.cols, s.rows)
    this.#modes = new ModeTracker()
    this.#modes.feed(s.data)
    this.#write(s.data)
    this.#changed()
  }

  #output(data: string): void {
    if (this.#stopped || !this.#gotScreen) return
    this.#modes.feed(data)
    this.#write(data)
  }

  #write(data: string): void {
    this.#lastOutput = Date.now()
    this.#term.write(data)
    for (const w of this.#waiters.splice(0)) w()
    if (!this.#firstUnread) this.#firstUnread = Date.now()
    const waited = Date.now() - this.#firstUnread
    this.#schedule(Math.max(0, Math.min(this.timing.quietMs, this.timing.maxWaitMs - waited)))
  }

  #resize(cols: number, rows: number): void {
    if (this.#stopped) return
    if (this.#term.cols !== cols || this.#term.rows !== rows) {
      this.#term.resize(cols, rows)
      // Which rows came back from above only the berth's screen knows.
      if (this.#gotScreen) this.client.requestScreen()
    }
    this.#changed()
    this.#schedule(this.timing.quietMs)
  }

  #schedule(ms: number): void {
    if (this.#stopped) return
    clearTimeout(this.#readTimer)
    this.#readTimer = setTimeout(() => void this.#read(), ms)
    this.#readTimer.unref()
  }

  async #read(): Promise<void> {
    if (this.#stopped) return
    this.#firstUnread = 0
    const typed = this.#typed
    const r = await this.lookNow()
    if (this.#stopped) return
    const key = keyOf(r)
    if (key !== this.#candidate) {
      // Seen once: believed only if the next look, a little later, agrees.
      this.#candidate = key
      this.#typedAtCandidate = typed
      this.#schedule(this.timing.confirmMs)
      return
    }
    this.#believe(r)
    if (r.says.kind !== "box" && !r.menu?.readable) return
    if (this.#typedAtCandidate === typed) {
      this.#spent = Math.max(this.#spent, typed)
    } else {
      // Typed since the first look: whether the program has taken that too, the next look tells.
      this.#typedAtCandidate = typed
      this.#schedule(this.timing.confirmMs)
    }
  }

  #believe(r: Reading): void {
    this.#believed = r
    let says: ScreenSays
    if (r.says.kind === "menu" && r.menu) {
      const same = this.#showing && this.#showing.menu.identity === r.menu.identity
      const started = same ? this.#showing!.started : this.#spent === this.#typed ? r.menu.cursor : undefined
      this.#showing = { id: same ? this.#showing!.id : newShowingId(toTerminalMenu("", r.menu, this.mask).kind !== "unreadable"), menu: r.menu, ...(started !== undefined ? { started } : {}) }
      says = { kind: "menu", which: r.menu.which, menu: toTerminalMenu(this.#showing.id, r.menu, this.mask) }
    } else {
      this.#showing = undefined
      if (r.says.kind === "menu") says = { kind: "unreadable" }
      else if (r.says.kind === "starting" && Date.now() - this.client.info.startedAt >= this.timing.startupMs) says = { kind: "unreadable" }
      else says = r.says
    }
    if (JSON.stringify(says) !== JSON.stringify(this.#says)) {
      this.#says = says
      this.#changed()
    }
  }
}

/** What makes two reads the same: what they say and everything in a menu's region, the cursor and ticks too. */
function keyOf(r: Reading): string {
  return JSON.stringify(r.says) + "\n" + (r.menu?.full ?? "") + "\n" + (r.box ? `${r.box.top}:${r.box.bottom}` : "")
}

export function sameReading(a: Reading, b: Reading): boolean {
  return keyOf(a) === keyOf(b)
}

function heldEnded(e: Ended): NonNullable<HeldTerminal["ended"]> {
  return { at: e.at, ...(e.exitCode !== undefined ? { exitCode: e.exitCode } : {}), ...(e.signal ? { signal: e.signal } : {}) }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
}
