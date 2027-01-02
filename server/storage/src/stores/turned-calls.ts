/**
 * `turned-calls.json` (0600: it holds tasks; STORAGE §2.9, DESIGN §10.30): calls for a helper that became isolated sessions, each
 * under its ticket, and the helpers a person let run on the computer.
 *
 * A call is on disk before anybody hears of its ticket (`make`), and that a ticket was used before anything is started for it
 * (`use`), so a stop in between can't start a second one (SAFETY TS-128). Who may use it is bound once (`bind`): the first
 * go-between started for the call.
 *
 * Missing or damaged → no old ticket is good and nobody is known to have been let out, so more work for such a helper is asked.
 *
 * How long: a ticket nobody used `TICKET_UNUSED_FOR`; a used one until `TURNED_FOR` after its session's end (`endedAt`; where nobody
 * noted that, after the record, unless it says that the session isn't over); at most
 * `TURNED_MOST`, and then none is dropped for a new one: no helper is turned. One let out: as long as the asking session.
 */
import type { At } from "../../../../contract/ts/common.ts"
import type { TurnedCallsFile } from "../../../../contract/ts/storage.ts"
import { JsonStore, keepWhere, OverFile } from "../json-store.ts"
import type { StateFolder } from "../state-folder.ts"
import { TICKET_UNUSED_FOR, TURNED_FOR, TURNED_MOST } from "../limits.ts"
import { turnedCallsShape } from "../shapes.ts"

export const TURNED_CALLS = "turned-calls.json"

export type TurnedCall = TurnedCallsFile["calls"][number]
export type LetOut = TurnedCallsFile["outside"][number]
/** A call as the gate hears it, with the ticket drawn for it. */
export type NewTurnedCall = Pick<TurnedCall, "askedAs" | "askedBy" | "askedIn" | "helperType" | "model" | "task" | "ticket" | "toolUseId">

export type Made =
  /** On disk: its ticket may be told. */
  | { kind: "made"; call: Readonly<TurnedCall> }
  /** The same call was asked before: its ticket holds, the new one is worth nothing. */
  | { kind: "there"; call: Readonly<TurnedCall> }
  /** Too many are kept: no helper is turned, and the agent is told so. */
  | { kind: "full" }

/** `start`: the first use, on disk now. `follow`: used before, so nothing is started. `lapsed`: no such ticket, or not any more. */
export type TicketUse = "follow" | "lapsed" | "not_yours" | "start"

/** After these its session still runs, or waits for a place or for the person. Any other record is of its end. */
const NOT_OVER: readonly string[] = ["asks", "still_runs"]

function stands(c: TurnedCall, now: At): boolean {
  if (c.usedAt === undefined) return now - c.madeAt < TICKET_UNUSED_FOR
  if (c.endedAt !== undefined) return now - c.endedAt < TURNED_FOR
  return c.record === undefined || NOT_OVER.includes(c.record.outcome) || now - c.record.at < TURNED_FOR
}

export class TurnedCallsStore extends OverFile<JsonStore<TurnedCallsFile>> {
  static async open(folder: StateFolder): Promise<TurnedCallsStore> {
    return new TurnedCallsStore(
      await JsonStore.open<TurnedCallsFile>(folder, {
        file: TURNED_CALLS,
        mode: 0o600,
        shape: turnedCallsShape,
        empty: () => ({ format: 1, calls: [], outside: [] }),
        limit: (d, now) => keepWhere(d.calls, (c) => stands(c, now)),
      }),
    )
  }

  #now(): At {
    return this.store.folder.clock.now()
  }

  /** The call of a ticket that still stands. */
  get(ticket: string): Readonly<TurnedCall> | undefined {
    return this.list().find((c) => c.ticket === ticket)
  }

  list(): readonly Readonly<TurnedCall>[] {
    const now = this.#now()
    return this.store.get().calls.filter((c) => stands(c, now))
  }

  /** Keeps a call under its ticket. Resolves once on disk; a rejection means that there is no ticket to tell. */
  make(c: NewTurnedCall): Promise<Made> {
    return this.store.update((d): Made => {
      const now = this.#now()
      keepWhere(d.calls, (x) => stands(x, now))
      const there = d.calls.find((x) => x.askedIn === c.askedIn && x.toolUseId === c.toolUseId)
      if (there) return { kind: "there", call: structuredClone(there) }
      if (d.calls.some((x) => x.ticket === c.ticket)) throw new Error("this ticket is taken: draw another")
      if (d.calls.length >= TURNED_MOST) return { kind: "full" }
      const call: TurnedCall = { ...structuredClone(c), madeAt: now, sentBack: { inARow: 0, inAll: 0 } }
      d.calls.push(call)
      return { kind: "made", call: structuredClone(call) }
    })
  }

  /** Binds a ticket to the go-between `helper` of the session that asked, at its first step. `true`: it is that one's, now or since before. */
  async bind(ticket: string, askedIn: string, helper: string): Promise<boolean> {
    let its = false
    await this.change(ticket, (c) => {
      if (c.askedIn === askedIn) c.goBetween ??= helper
      its = c.askedIn === askedIn && c.goBetween === helper
    })
    return its
  }

  /** The go-between runs its command. Only after `start` may a session be started or put in the line; a rejection means: don't. */
  use(ticket: string, askedIn: string, helper: string): Promise<TicketUse> {
    return this.store.update((d): TicketUse => {
      const now = this.#now()
      const c = d.calls.find((x) => x.ticket === ticket && stands(x, now))
      if (!c) return "lapsed"
      if (c.askedIn !== askedIn || c.goBetween !== helper) return "not_yours"
      if (c.usedAt !== undefined) return "follow"
      c.usedAt = now
      return "start"
    })
  }

  /** What becomes of it: its wait and session, who follows, how often it was sent back, the record, how it was handed over and when its session ended. `false`: it doesn't stand any more. */
  change(ticket: string, fn: (c: TurnedCall) => void): Promise<boolean> {
    return this.store.update((d) => {
      const now = this.#now()
      const c = d.calls.find((x) => x.ticket === ticket && stands(x, now))
      if (!c) return false
      fn(c)
      return true
    })
  }

  /** A person let this helper run on the computer, once: another message to it asks again. */
  letOut(o: LetOut): Promise<void> {
    return this.store.update((d) => {
      keepWhere(d.outside, (x) => !(x.askedIn === o.askedIn && x.helper === o.helper))
      d.outside.push(structuredClone(o))
    })
  }

  /** By the helper's id or its name. `false` says only that nothing is known of it, which is no leave to go on. */
  wasLetOut(askedIn: string, helper: string): boolean {
    return this.store.get().outside.some((o) => o.askedIn === askedIn && (o.helper === helper || o.name === helper))
  }

  /** The sessions there are: helpers let out by any other are forgotten. */
  sessionsAre(sessionIds: Iterable<string>): Promise<void> {
    const there = new Set(sessionIds)
    return this.store.update((d) => keepWhere(d.outside, (o) => there.has(o.askedIn)))
  }
}
