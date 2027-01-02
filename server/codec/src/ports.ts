/**
 * What this part needs from outside and doesn't make itself. Whoever joins the server hands them in; the tests hand in fakes.
 */
import type { At, DeviceId, Refusal, RequestId } from "../../../contract/ts/common.ts"

/** The time now, in milliseconds since 1970. */
export interface Clock {
  now(): At
}

/** Makes an id nobody can guess and that never comes twice: at least 128 random bits, at most 128 characters. */
export type NewSecretId = () => string

/** How somebody waits. */
export interface Timer {
  /** Calls `fn` once after `ms` milliseconds; the returned function cancels that. */
  after(ms: number, fn: () => void): () => void
}

/** One answer kept, as `remembered.json` holds it (STORAGE.md §2.5, `RememberedFile.answers`). */
export interface RememberedEntry {
  deviceId: DeviceId
  requestId: RequestId
  type: string
  requestSha256: string
  answeredAt: At
  ok?: unknown
  refused?: Refusal
}

/** Who keeps the remembered answers on disk (STORAGE.md §2.5). */
export interface RememberedStore {
  /** Keeps `entry` and drops what is older than `dropBefore`. Resolves once it is safe on disk; rejects when it can't be. */
  add(entry: RememberedEntry, dropBefore: At): Promise<void>
  /** A device was removed: nothing of it is kept. */
  forget(deviceId: DeviceId): Promise<void>
}
