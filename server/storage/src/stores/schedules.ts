/**
 * `schedules.json` (0600; STORAGE §2.8): repeating messages and later starts, with the yeses given for them.
 *
 * Missing → none. Damaged → set aside, nothing runs, and `lost` says how many were lost (0: it can't be told) until it was
 * told once. A run is written with `update` before it acts: that resolves only once it is on disk, so a stop in between can't
 * send twice. An ended one is listed for 14 days.
 *
 * A removed device (SAFETY NS-15): every schedule it set stops, and each yes it gave is void, also one for another's schedule,
 * with what was agreed by it (`facts`): which sentence was whose yes isn't kept, so the next start asks anew.
 * What was agreed for reach (`less`) stays in the schedule as it was (TS-52).
 */
import { randomBytes } from "node:crypto"
import type { SchedulesFile } from "../../../../contract/ts/storage.ts"
import { JsonStore, keepWhere, OverFile } from "../json-store.ts"
import type { StateFolder } from "../state-folder.ts"
import { ENDED_SCHEDULE_FOR } from "../limits.ts"
import { inWordsWhat, schedulesShape } from "../shapes.ts"

export const SCHEDULES = "schedules.json"
/** Said of a schedule whose device is gone. */
export const SETTER_REMOVED_SAYS = "The device that set it was removed."

export type KeptSchedule = SchedulesFile["schedules"][number]

/** Ended, or stopped until somebody starts it again. */
const isOver = (s: KeptSchedule["schedule"]): boolean => ["ended", "stopped"].includes(inWordsWhat(s.state))

/** How many a damaged list held, if it is a list at all. */
export function countIn(read: unknown, key: string): number | undefined {
  const list = typeof read === "object" && read !== null ? (read as Record<string, unknown>)[key] : undefined
  return Array.isArray(list) ? list.length : undefined
}

export class SchedulesStore extends OverFile<JsonStore<SchedulesFile>> {
  #lost: number | undefined

  private constructor(store: JsonStore<SchedulesFile>, lost: number | undefined) {
    super(store)
    this.#lost = lost
  }

  static async open(folder: StateFolder): Promise<SchedulesStore> {
    let count: number | undefined
    const store = await JsonStore.open<SchedulesFile>(folder, {
      file: SCHEDULES,
      mode: 0o600,
      shape: schedulesShape,
      // A list that begins now has missed nothing before now.
      empty: () => ({ format: 1, schedules: [], lastTickAt: folder.clock.now() }),
      limit: (d, now) => keepWhere(d.schedules, ({ schedule: { state } }) => !(inWordsWhat(state) === "ended" && now - (state as { at: number }).at >= ENDED_SCHEDULE_FOR)),
      onLost: (read, how) => {
        count = countIn(read, "schedules")
        return { kind: "list_lost", file: SCHEDULES, ...(count === undefined ? {} : { lost: count }), ...how }
      },
      forgetDevice(d, deviceId, at) {
        const stopped: string[] = []
        for (const s of d.schedules) {
          const yeses = s.agreed.length
          keepWhere(s.agreed, (a) => a.deviceId !== deviceId)
          if (s.agreed.length < yeses) delete s.facts
          const { schedule } = s
          if (schedule.setBy.deviceId !== deviceId || isOver(schedule)) continue
          schedule.state = { kind: "stopped", why: "setter_removed", at, says: SETTER_REMOVED_SAYS }
          delete schedule.nextAt
          schedule.revision = randomBytes(8).toString("hex")
          stopped.push(schedule.id)
        }
        return stopped
      },
      deviceIds: (v) => [...v.schedules.filter((s) => !isOver(s.schedule)).map((s) => s.schedule.setBy.deviceId), ...v.schedules.flatMap((s) => s.agreed.map((a) => a.deviceId))],
    })
    return new SchedulesStore(store, store.lost ? (count ?? 0) : undefined)
  }

  list(): readonly KeptSchedule[] {
    return this.store.get().schedules
  }

  get(id: string): KeptSchedule | undefined {
    return this.list().find((s) => s.schedule.id === id)
  }

  /** How many were lost when the server began (0: it can't be told), once: whoever asks tells every device. */
  takeLost(): number | undefined {
    const lost = this.#lost
    this.#lost = undefined
    return lost
  }

  update<R>(fn: (d: SchedulesFile) => R): Promise<R> {
    return this.store.update(fn)
  }
}
