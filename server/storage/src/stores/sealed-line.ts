/**
 * `sealed-line.json` (0600; STORAGE §2.9, DESIGN §10.2): isolated starts that wait for a place, in the order they joined.
 *
 * Missing → an empty line. Damaged → set aside, the line is empty, the owner told how many were lost if that can be read;
 * nothing is started from a guess. `starting` puts the new session's id on disk before anything is made, so a stop can't start
 * one twice (SAFETY TS-111): at the next start `existing` takes out those whose session is there, and the others in `starting`
 * begin again under the same id. One that couldn't start is listed for a day.
 *
 * A removed device (TS-6): what it, or a schedule it had set, still had waiting doesn't start. What runs goes on.
 */
import type { SealedLineFile } from "../../../../contract/ts/storage.ts"
import { JsonStore, keepWhere, OverFile } from "../json-store.ts"
import type { StateFolder } from "../state-folder.ts"
import { COULD_NOT_START_FOR } from "../limits.ts"
import { inWordsWhat, sealedLineShape } from "../shapes.ts"
import { countIn } from "./schedules.ts"

export const SEALED_LINE = "sealed-line.json"
/** Said of a waiting start whose device is gone. */
export const ASKER_REMOVED_SAYS = "The device that asked for it was removed."

export type WaitingStart = SealedLineFile["waiting"][number]
type CouldNotStart = Extract<WaitingStart["waiting"]["state"], { kind: "could_not_start" }>

export type WaitsFor = "internet" | "memory" | "place" | "room"

const waits = (w: WaitingStart): boolean => inWordsWhat(w.waiting.state) === "waiting"
const couldnt = (w: WaitingStart): boolean => inWordsWhat(w.waiting.state) === "could_not_start"

export class SealedLineStore extends OverFile<JsonStore<SealedLineFile>> {
  static async open(folder: StateFolder): Promise<SealedLineStore> {
    return new SealedLineStore(
      await JsonStore.open<SealedLineFile>(folder, {
        file: SEALED_LINE,
        mode: 0o600,
        shape: sealedLineShape,
        empty: () => ({ format: 1, waiting: [] }),
        limit: (d, now) => keepWhere(d.waiting, ({ waiting: { state } }) => !(inWordsWhat(state) === "could_not_start" && now - (state as CouldNotStart).at >= COULD_NOT_START_FOR)),
        onLost: (read, how) => {
          const lost = countIn(read, "waiting")
          return { kind: "list_lost", file: SEALED_LINE, ...(lost === undefined ? {} : { lost }), ...how }
        },
        forgetDevice(d, deviceId, at) {
          const ended: string[] = []
          for (const w of d.waiting) {
            const by = w.waiting.startedBy
            if (!waits(w) || inWordsWhat(by) !== "device" || (by as unknown as { deviceId: string }).deviceId !== deviceId) continue
            w.waiting.state = { kind: "could_not_start", why: "asker_gone", says: ASKER_REMOVED_SAYS, at }
            ended.push(w.waiting.waitId)
          }
          return ended
        },
        deviceIds: (v) => v.waiting.filter(waits).flatMap((w) => (inWordsWhat(w.waiting.startedBy) === "device" ? [(w.waiting.startedBy as unknown as { deviceId: string }).deviceId] : [])),
      }),
    )
  }

  /** In the order they joined; those that couldn't start among them. */
  list(): readonly WaitingStart[] {
    return this.store.get().waiting
  }

  /** How many wait or are being started: the places of the line that are taken. */
  length(): number {
    return this.list().filter((w) => !couldnt(w)).length
  }

  /** Joins at the end. `false`: `most` wait already (looked at when its turn comes, so two at once can't both take the last place). */
  join(w: WaitingStart, most: number): Promise<boolean> {
    return this.store.update((d) => {
      if (d.waiting.filter((x) => !couldnt(x)).length >= most) return false
      d.waiting.push(structuredClone(w))
      return true
    })
  }

  /**
   * What it waits for now, so that the app says it right after a restart too. One that waits for the internet has no place in the line
   * (PROTOCOL §11.19). Written only when it changes: it is looked at again every few seconds.
   */
  async waitsFor(waitId: string, what: WaitsFor): Promise<void> {
    const is = (w: WaitingStart) => (w.waiting.state as { for?: WaitsFor }).for ?? "place"
    const now = this.list().find((x) => x.waiting.waitId === waitId)
    if (!now || !waits(now) || is(now) === what) return
    await this.store.update((d) => {
      const w = d.waiting.find((x) => x.waiting.waitId === waitId)
      if (!w || !waits(w)) return
      w.waiting.state = { kind: "waiting", for: what }
      if (what === "internet") delete w.waiting.place
    })
  }

  /** Its place came free: on disk before anything is made. `false`: it doesn't wait any more, so nothing may be started. */
  starting(waitId: string, sessionId: string, at: number): Promise<boolean> {
    return this.store.update((d) => {
      const w = d.waiting.find((x) => x.waiting.waitId === waitId)
      if (!w || !waits(w)) return false
      w.waiting.state = { kind: "starting", since: at, sessionId }
      w.sessionId = sessionId
      return true
    })
  }

  /** It couldn't begin: listed for a day, with why. */
  couldNotStart(waitId: string, why: CouldNotStart["why"], says: string, at: number): Promise<boolean> {
    return this.store.update((d) => {
      const w = d.waiting.find((x) => x.waiting.waitId === waitId)
      if (!w) return false
      w.waiting.state = { kind: "could_not_start", why, says, at }
      delete w.sessionId
      return true
    })
  }

  /** Out of the line: it began, or was taken out. */
  remove(waitId: string): Promise<boolean> {
    return this.store.update((d) => {
      const n = d.waiting.length
      keepWhere(d.waiting, (w) => w.waiting.waitId !== waitId)
      return d.waiting.length !== n
    })
  }

  /** At the start, before a place is given out: takes out the entries whose session is there, and names those to be begun again under the id they have. */
  existing(sessionIds: Iterable<string>): Promise<{ waitId: string; sessionId: string }[]> {
    const there = new Set(sessionIds)
    return this.store.update((d) => {
      keepWhere(d.waiting, (w) => w.sessionId === undefined || !there.has(w.sessionId))
      return d.waiting.flatMap((w) => (inWordsWhat(w.waiting.state) === "starting" && w.sessionId !== undefined ? [{ waitId: w.waiting.waitId, sessionId: w.sessionId }] : []))
    })
  }

  /** Waiting starts of these schedules, whose device was removed. Names those that ended. */
  schedulesStopped(scheduleIds: readonly string[], at: number): Promise<string[]> {
    return this.store.update((d) => {
      const ended: string[] = []
      for (const w of d.waiting) {
        const by = w.waiting.startedBy as unknown as { kind: string; scheduleId?: string }
        if (!waits(w) || by.kind !== "schedule" || !scheduleIds.includes(by.scheduleId!)) continue
        w.waiting.state = { kind: "could_not_start", why: "asker_gone", says: ASKER_REMOVED_SAYS, at }
        ended.push(w.waiting.waitId)
      }
      return ended
    })
  }
}
