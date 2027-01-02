/**
 * The four calls between the two halves of this part. The box and the door (start, watch, end, again, and what lies under them) know nothing of a
 * line, a command or a copy's work; the line and what stands above it knows nothing of containers. They meet here and nowhere else.
 */
import type { SealedCopy } from "../../codec/src/index.ts"
import type { SealedLook, SealedReached, SealedTried, StartedBy } from "../../codec/src/index.ts"
import type { Allowed, IsolatedFacts, ToWait, WaitedEnd, WaitedRequest } from "./ports.ts"
import type { Refused } from "./refused.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"

/** How one ended, in the record's own words. */
export type OverBecause = "finished" | "time_up" | "stopped" | "nobody_waited" | "broke" | "room_used_up" | "computer_full" | "memory_used_up" | "gave_way"

/** The box asks: a place for this session, and the folder its container is to be given. */
export interface PlaceAsked {
  sessionId: string
  /** The real folder it was started for. */
  folder: string
  onCopy: boolean
  signal: AbortSignal
  /** What it was given to write itself; left out: as all of them. */
  disk?: RoomSize | undefined
}
export type PlaceTaken = { folder: string; copy?: SealedCopy }

/** The box tells: a session has ended, and what the end look found. */
export interface SessionEnded {
  /** Every id it had, the newest last. */
  ids: readonly string[]
  /** Undefined: it was cut off before anything could be known, as by a stop of the server. */
  by: OverBecause | undefined
  /** "stopped" is also said of one whose program left by itself: here a person ended it. */
  person?: true
  /** What broke, or what it was ended for. */
  says?: string
  look: SealedLook
  /** The kind of helper it was asked for as, where there was none of that name inside. */
  notThere?: string
}

/** What the box asks of the line. */
export interface Places {
  /**
   * Awaited before anything of the session is made. What a command started is on disk as starting when this answers; asked twice for one
   * session it answers the same.
   */
  takePlace(p: PlaceAsked): Promise<PlaceTaken | Refused>
  ended(e: SessionEnded): void
}

export interface StartAsked {
  facts: IsolatedFacts
  /** The device its settings and its provider are looked up for; empty: none. */
  deviceId: string
  by: StartedBy
  /** What it is told first. */
  words: string
  /** Asked before each step: false once nobody wants it any more. */
  may(): boolean
  model?: string
  effort?: string
  /** The kind of helper it stands in for. */
  helperType?: string
}
export type StartAnswer = { ok: true; sessionId: string } | { ok: false; refused: Refused["refused"]; withdrawn?: true }

/** What the box asks of who gives out memory and keeps the line. */
export interface MemoryHere {
  has(): boolean
  take(sessionId: string): { free(): void } | null
  join(w: ToWait): Promise<{ waitId: string } | Refused>
  waitsAs(sessionId: string): string | undefined
}

/** What the line asks of the box. */
export interface BoxHalf {
  /** One of a device's that waited for memory. */
  startWaited(w: WaitedRequest): Promise<WaitedEnd>
  start(s: StartAsked): Promise<StartAnswer>
  /** Settles when its container is gone, its folder was looked at and its record says so. */
  end(sessionId: string, by: OverBecause): Promise<void>
  /** What its door counted so far. */
  reached(sessionId: string): { reached?: SealedReached; tried?: SealedTried }
}

/** What the line may look at before it asks for a start. Nothing of this makes, starts or ends anything. */
export interface BoxLooks {
  /** Docker asked now. */
  ready(): Promise<{ ok: true } | { ok: false; why: string; says: string }>
  /** What a choice comes to on this computer: every folder judged, and whether its agent could speak to its maker. */
  judge(v: Allowed, folder: string): Promise<IsolatedFacts | Refused>
  /** What the agent would ask at its first start in this folder; null: nothing. `wait`: until its questions were read. */
  asks(folder: string, wait: boolean): Promise<"own" | "trust" | "not_read" | null>
  /** Whether another isolated session can change one of these folders, or one of them. */
  held(folders: readonly string[]): boolean
  /** Whether less is free on a disk it would write to than the computer keeps for itself. */
  low(folders: readonly string[]): boolean
  /** The same in a command's words; null: there is room. */
  full(folders: readonly string[]): Promise<string | null>
  /** Whether this session's container is there and runs. */
  isUp(sessionId: string): boolean
  /** Whether a session that runs reaches and works in what was agreed, and in nothing else. */
  asAgreed(sessionId: string, facts: IsolatedFacts): boolean
}
