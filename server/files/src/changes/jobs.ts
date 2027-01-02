/** What the worker is asked and what it gives back. Plain data: it crosses to another thread. */
import type { ChangeHow, ChangePlace, DiffSide, DiffView, IncompleteWhy } from "../../../codec/src/index.ts"
import type { JudgeOptions } from "../judge.ts"
import type { Stake } from "./stake.ts"

/** The judge's settings as they were when the job was given, so the worker judges as `files.open` would then. */
export interface JudgeFacts {
  home: string
  platform: string
  settings: ReturnType<JudgeOptions["settings"]>
  workedIn: string[]
  privatePlaces: string[]
  attachmentsDir?: string
}

export interface PlaceAsk {
  /** As it is shown. */
  folder: string
  /** Where it really is; judged open already. */
  real: string
  /** Null: no commits are asked for. `since` in seconds, as commits have it. */
  commits: { max: number; notFrom?: string; since?: number } | null
}

/** A file the session's own tools changed, every call on it put together. */
export interface Touched {
  /** Absolute, as the agent named it. */
  path: string
  /** Where it was before it was moved. */
  origin: string
  how?: ChangeHow
  /** The first call says it wasn't there before. */
  wasMade: boolean
  /** When the first call was over: a copy taken after that isn't of the time before. */
  firstOverAt?: number
  /** When it was last changed. */
  at?: number
  /** No call says that it worked: it is only listed when it can be seen that it did something. */
  maybe: boolean
}

/** What is kept of a file as it was before the session (`store.ts`), by its real path. */
export interface Kept {
  real: string
  state: "absent" | "copy" | "not_copied"
  file?: string
  size: number
  at: number
}

/** While a command ran. */
export interface Window {
  from: number
  to: number
  text: string
}

export interface SessionAsk {
  /** What its tools named, as the calls tell it. */
  workedOn: Touched[]
  windows: Window[]
  kept: Kept[]
}

export type Job =
  | { kind: "look"; judge: JudgeFacts; ms: number; places: PlaceAsk[]; session?: SessionAsk }
  | { kind: "diff"; judge: JudgeFacts; ms: number; folder: string; path: string; side: DiffSide; session?: SessionAsk }
  /** What could be lost for good there, and where it is sent; null outside a repository. */
  | { kind: "stake"; judge: JudgeFacts; ms: number; real: string }
  /** Where `HEAD` is: 40 zeros before the first commit, null outside a repository. */
  | { kind: "head"; judge: JudgeFacts; ms: number; real: string }
  /** The folder its `HEAD` and index are in, to be watched; null outside a repository. */
  | { kind: "where"; judge: JudgeFacts; ms: number; real: string }

export interface PictureBytes {
  mime: string
  bytes: Uint8Array
}

export type DiffResult =
  | { r: "view"; view: Exclude<DiffView, { kind: "picture" }> }
  | { r: "picture"; path: string; how: ChangeHow; before?: PictureBytes; after?: PictureBytes }
  | { r: "gone"; what: "commit" | "copy" }
  | { r: "cant"; why: IncompleteWhy }

export type Result<J extends Job["kind"]> = J extends "look" ? ChangePlace[] : J extends "diff" ? DiffResult : J extends "stake" ? Stake | null : string | null
