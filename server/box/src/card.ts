/** What an isolated session's card is told beside its record: what changes while it runs, how it ended, and the sentence for what broke. */
import type { SealedRoom } from "../../../contract/ts/room.ts"
import type { SessionSummary } from "../../codec/src/index.ts"
import { shortText } from "../../conversations/src/index.ts"
import type { OverBecause } from "./halves.ts"
import type { Machine } from "./machine.ts"
import type { Records, SealedRecord } from "./records.ts"
import { limitOf, ROOM_NEAR, shareOf } from "./room.ts"
import type { Run, Runs } from "./run.ts"
import { MINUTE_MS, MORE_TIME_MOST_MINUTES } from "./values.ts"

type Sealed = NonNullable<SessionSummary["sealed"]>
type InPlaceOf = Sealed["inPlaceOf"]

/** All the minutes it has had and was promised, of one that ends at a time. What it waited for the person in between is none of them. */
export const minutesInAll = (r: Run, endsAt: number, waitedMs = 0): number => Math.round((endsAt - (r.st.countsFrom ?? r.st.startedAt) - waitedMs) / MINUTE_MS)
/** Whether its time is up. While it waits for the person its time stands still, however long that is. */
export const isTimeUp = (rec: SealedRecord | undefined, now: number): boolean => rec?.endsAt !== undefined && rec.waitsSince === undefined && now >= rec.endsAt

const HOW = {
  finished: "finished", time_up: "timed_out", stopped: "stopped", nobody_waited: "stopped", broke: "failed", gave_way: "gave_way", room_used_up: "room_used_up", computer_full: "computer_full", memory_used_up: "memory_used_up",
} as const satisfies Record<OverBecause, string>
/** As long as the contract lets a folder's and a program's name be on a card (contract/ts/room.ts). */
const WHERE_CHARS = 200
const PROGRAM_CHARS = 80

export class Cards {
  readonly #m: Machine
  readonly #runs: Runs
  readonly #records: Records
  /** Of one that stands in a helper's place: whose, and whether anybody waits for it. */
  inPlaceOf: (sessionId: string) => InPlaceOf = () => undefined
  /** What the last count and the kernel said of each since this server started: it stands on the card after its end too. */
  readonly #seen = new Map<string, Pick<Run, "most" | "stops">>()

  constructor(m: Machine, runs: Runs, records: Records) {
    this.#m = m
    this.#runs = runs
    this.#records = records
  }

  /** Anything of it is other than before. */
  changed(sessionId: string): void {
    const r = this.#runs.of(sessionId)
    const rec = this.#records.get(sessionId)
    const inPlaceOf = this.inPlaceOf(sessionId)
    const goesOn = r?.st.phase === "running" && this.#runs.recordId(r.st) === sessionId ? r : undefined
    const counted = goesOn?.isolated?.said()
    const part = {
      ...(goesOn?.finish?.at !== undefined ? { finishesAt: goesOn.finish.at } : {}), ...(goesOn && rec?.endsAt !== undefined ? { moreMinutes: Math.max(0, MORE_TIME_MOST_MINUTES - minutesInAll(goesOn, rec.endsAt, rec.waitedMs)) } : {}),
      ...counted, ...(inPlaceOf ? { inPlaceOf } : {}), ...(rec ? { room: this.#room(sessionId, rec, r) } : {}),
      // Its words to its maker can't be read on the way (SAFETY TS-157).
      ...(rec?.less?.network === "maker_only" && this.#m.o.sessions.get(sessionId)?.summary.agent === "codex" ? { makerUnread: true } : {}),
    }
    this.#m.o.sessions.part(sessionId, "sealedRun", Object.keys(part).length > 0 ? part : null)
  }
  /** What it may take and has taken (PROTOCOL §11.20). Not counted yet is said as that, never as nothing. */
  #room(sessionId: string, rec: SealedRecord, r: Run | undefined): SealedRoom {
    if (r) this.#seen.set(sessionId, { most: r.most, ...(r.stops ? { stops: r.stops } : {}) })
    const m = this.#m
    const disk = m.diskOf(rec)
    const { written } = rec
    const seen = this.#seen.get(sessionId)
    return {
      disk, memory: r?.st.memoryGb !== undefined ? { kind: "up_to", gb: r.st.memoryGb } : m.sizes().memory,
      ...(written ? { usedBytes: written.bytes, countedAt: written.at } : {}), near: written !== undefined && shareOf(written, limitOf(disk, m.room)) >= ROOM_NEAR,
      most: (seen?.most ?? []).map((x) => ({ where: shortText(x.where, WHERE_CHARS), bytes: x.bytes })),
      ...(seen?.stops ? { memoryStops: { times: seen.stops.times, program: shortText(seen.stops.program, PROGRAM_CHARS), at: seen.stops.at } } : {}),
    }
  }
  /** It runs now: what was said of an earlier end isn't so any more. */
  began(sessionId: string): void {
    this.#m.o.sessions.part(sessionId, "sealedEnd", null)
    this.changed(sessionId)
  }
  /** `says`: what broke, or what it was ended for; it stands as the reason on its card. */
  ended(sessionId: string, by: OverBecause | undefined, says?: string, at = this.#m.o.clock.now()): void {
    const how = by === undefined ? "server_lost" : HOW[by]
    this.#m.o.sessions.part(sessionId, "sealedEnd", { how, at, ...(says !== undefined ? { says } : {}) })
    this.changed(sessionId)
  }
  /** The server started: how those ended that no longer run, by their records. What broke has its sentence; one without was lost with the server. */
  endedBefore(): void {
    for (const id of this.#records.ids()) {
      const rec = this.#records.get(id)!
      if (rec.overBecause === undefined || this.#runs.of(id)) continue
      const says = rec.endedSays
      this.ended(id, rec.overBecause === "broke" && says === undefined ? undefined : rec.overBecause, says, rec.look?.kind === "looking" ? rec.look.since : rec.look?.at)
    }
  }
}
