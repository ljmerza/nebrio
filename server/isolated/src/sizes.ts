/**
 * How much each isolated session may take, and how the computer stands (PROTOCOL §11.20, DESIGN §10.33): the page of the app and `nebrio sealed room`,
 * the two sizes, and another size for one session. What follows from a size is the watch's (box/room-watch.ts) and the start's; here it is only said.
 */
import type { IsolatedRoom, RoomChange, RoomSettings, RoomSize } from "../../../contract/ts/room.ts"
import { ok, refuse } from "../../codec/src/index.ts"
import type { Handlers } from "../../live/src/index.ts"
import type { Cards } from "../../box/src/card.ts"
import type { Machine } from "../../box/src/machine.ts"
import type { Records } from "../../box/src/records.ts"
import { sizeIn } from "../../box/src/room.ts"
import type { Runs } from "../../box/src/run.ts"
import { SAYS } from "../../box/src/words.ts"
import type { Copies } from "./copies.ts"
import type { Kept } from "./kept.ts"
import type { MemoryRoom } from "./room.ts"

/** The page isn't kept waiting for a count of everything; what isn't known by then is left out, and is known the next time. */
const TAKEN_MS = 2000

export type SizeSet = { ok: true; already: boolean } | { ok: false; why: "invalid" | "gone" | "no_room" | "not_kept"; says: string }

export interface SizesDeps {
  m: Machine
  records: Records
  runs: Runs
  cards: Pick<Cards, "changed">
  copies: Copies
  kept: Pick<Kept, "taken" | "could">
  memory: MemoryRoom
  /** What it has written by the last count since this server started. */
  written(sessionId: string): number | undefined
  /** One of the two is another now. */
  changed(deviceId?: string): Promise<void>
}

export class Sizes {
  readonly #d: SizesDeps
  constructor(d: SizesDeps) {
    this.#d = d
  }

  sizes(): RoomSettings {
    return this.#d.m.sizes()
  }
  async read(): Promise<IsolatedRoom> {
    const { kept, memory } = this.#d
    return memory.read(await kept.taken(TAKEN_MS))
  }
  async set(change: RoomChange, deviceId?: string): Promise<SizeSet> {
    const { m, memory } = this.#d
    const size = sizeIn(change.size)
    if (!size || (change.kind !== "disk" && change.kind !== "memory")) return { ok: false, why: "invalid", says: SAYS.room.notASize }
    if (change.kind === "memory") {
      const can = memory.canBe(size)
      if (!can.ok) return { ok: false, why: "invalid", says: can.says }
    }
    try {
      const { already } = await m.o.storage.settings.setRoom(change.kind, size, m.memory()?.totalBytes ?? 0)
      if (!already) await this.#d.changed(deviceId)
      return { ok: true, already }
    } catch {
      return { ok: false, why: "not_kept", says: SAYS.command.notKept }
    }
  }

  /** Another size for one, running or ended. It starts nothing. */
  async more(sessionId: string, disk: unknown): Promise<SizeSet> {
    const { m, records, runs, cards, copies } = this.#d
    const size = sizeIn(disk)
    if (!size) return { ok: false, why: "invalid", says: SAYS.room.notASize }
    const run = runs.of(sessionId)
    const id = run ? runs.recordId(run.st) : sessionId
    const rec = await records.know(id)
    if (!rec) return { ok: false, why: "gone", says: SAYS.room.noSuch }
    const keep = copies.keepOf(rec)
    if (rec.copy && (keep === undefined || !copies.keeps().includes(keep))) return { ok: false, why: "gone", says: SAYS.room.copyGone }
    const written = this.#d.written(id) ?? rec.written?.bytes ?? 0
    if (size.kind === "up_to") {
      if (size.gb * m.room.gb <= written) return { ok: false, why: "invalid", says: SAYS.room.less(written) }
      const files = rec.written?.files ?? 0
      if (size.gb * m.room.filesPerGb <= files) return { ok: false, why: "invalid", says: SAYS.room.lessFiles(files) }
    }
    if (JSON.stringify(sizeIn(rec.disk)) === JSON.stringify(size)) return { ok: true, already: true }
    const low = m.low([rec.copy ? copies.dir : rec.writeFolder])
    if (low) return { ok: false, why: "no_room", says: SAYS.room.noMore(low.bytes, low.kept, await this.#d.kept.could().catch(() => 0)) }
    try {
      await records.update(id, (d) => void (d.disk = size as RoomSize))
    } catch {
      return { ok: false, why: "not_kept", says: SAYS.command.notKept }
    }
    cards.changed(id)
    return { ok: true, already: false }
  }

  get handlers(): Required<Pick<Handlers, "isolated_room.read" | "isolated_room.set" | "sealed.more_room">> {
    return {
      "isolated_room.read": async () => ok(await this.read()),
      "isolated_room.set": async (req, ctx) => {
        const r = await this.set(req.change as RoomChange, ctx.deviceId)
        return r.ok ? ok({ done: true, already: r.already }) : r.why === "invalid" ? refuse("invalid", r.says, "no", { field: "change" }) : refuse("server_broke", r.says, "now")
      },
      "sealed.more_room": async (req) => {
        const r = await this.more(req.sessionId, req.disk)
        if (r.ok) return ok({ done: true, already: r.already })
        return r.why === "invalid" ? refuse("invalid", r.says, "no", { field: "disk" }) : r.why === "gone" ? refuse("gone", r.says) : r.why === "no_room" ? refuse("no_room", r.says, "later") : refuse("server_broke", r.says, "now")
      },
    }
  }
}
