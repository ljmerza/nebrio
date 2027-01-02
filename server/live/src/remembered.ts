/**
 * The same request sent twice is done once (PROTOCOL.md §4.2). The codec's `createOnce` does it; here is what is around it: the disk behind it,
 * and a device that was removed and is paired again.
 */
import { createOnce, MESSAGE_TAKEN, type Once } from "../../codec/src/index.ts"
import type { RememberedStore as StoredAnswers } from "../../storage/src/index.ts"
import { storageWhy, type AnswerMemory, type Clock, type RememberedEntry, type Report } from "./ports.ts"

/** The storage's `remembered`, as the core uses it. */
export function answersOnDisk(stored: StoredAnswers): AnswerMemory {
  return {
    known: () => stored.store.get().answers,
    async add(e) {
      // The storage drops what is older than 8 days with each write, and numbers the time itself.
      const kept = e.type === MESSAGE_TAKEN
        ? await stored.rememberMessage(e.deviceId, e.requestId, e.ok)
        : await stored.remember({ deviceId: e.deviceId, requestId: e.requestId, type: e.type, requestSha256: e.requestSha256, ...(e.refused !== undefined ? { refused: e.refused } : { ok: e.ok }) })
      if (kept === "in_memory") throw Object.assign(new Error("not on disk"), { why: "in_memory" })
    },
    forget: (deviceId) => stored.forgetDevice(deviceId),
  }
}

/** One `Once` for each device, so that one removed and paired again begins anew. */
export class RepeatsByDevice {
  readonly #clock: Clock
  readonly #memory: AnswerMemory
  readonly #report: Report
  /** What was on disk when the server began, until the device it is of asks for the first time. */
  readonly #known = new Map<string, RememberedEntry[]>()
  readonly #devices = new Map<string, Once>()

  constructor(o: { clock: Clock; memory: AnswerMemory; report: Report }) {
    this.#clock = o.clock
    this.#memory = o.memory
    this.#report = o.report
    for (const e of o.memory.known()) {
      const mine = this.#known.get(e.deviceId)
      if (mine) mine.push(e)
      else this.#known.set(e.deviceId, [e])
    }
  }

  of(deviceId: string): Once {
    let once = this.#devices.get(deviceId)
    if (!once) {
      once = createOnce({
        clock: this.#clock,
        known: this.#known.get(deviceId) ?? [],
        store: {
          add: (e, dropBefore) =>
            this.#memory.add(e, dropBefore).catch((err) => {
              this.#report({ kind: "remember_failed", type: e.type, why: storageWhy(err) })
              throw err
            }),
          forget: (id) => this.#memory.forget(id),
        },
      })
      this.#known.delete(deviceId)
      this.#devices.set(deviceId, once)
    }
    return once
  }

  /** The device was removed: nothing of it is known, and nothing it still asks is remembered. */
  forget(deviceId: string): Promise<void> {
    return this.of(deviceId).forget(deviceId).catch((e) => this.#report({ kind: "forget_failed", why: storageWhy(e) }))
  }

  /** It is paired again. */
  begin(deviceId: string): void {
    this.#devices.delete(deviceId)
  }
}
