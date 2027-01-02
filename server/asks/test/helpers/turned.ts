/** A stand-in for the piece that decides what a helper becomes (14b): it answers what the test puts in, and keeps what it is told. */
import type { Decided, HeldCall, Standing, Turned } from "../../src/ports.ts"

export class FakeTurned implements Turned {
  isOn = true
  noWorkflows = false
  /** Sessions for which "always" holds, and whether a session that begins becomes one. */
  readonly held = new Set<string>()
  holdsNew = false
  /** What the next calls are answered: one for all, or by the call. */
  next: Decided | ((call: HeldCall) => Decided | Promise<Decided>) = { kind: "goes_on" }
  readonly calls: HeldCall[] = []
  readonly began: [string, string][] = []
  readonly standings = new Map<string, Standing>()
  /** Tickets already bound, and to whom. */
  readonly bound = new Map<string, { sessionId: string; helperId: string }>()
  readonly helpers = new Map<string, { kind: "go_between"; ticket: string } | { kind: "let_out" }>()
  readonly readers = new Set<string>()
  readonly out: string[] = []
  readonly ended: string[] = []
  waiting: { ticket: string; askedBy?: string }[] = []
  readonly handedOver: [string, string][] = []

  on(): boolean {
    return this.isOn
  }
  workflowsOff(): boolean {
    return this.noWorkflows
  }
  begins(sessionId: string, how: "cleared" | "condensed" | "new" | "picked_up"): void {
    this.began.push([sessionId, how])
    if (this.holdsNew) this.held.add(sessionId)
  }
  holds(sessionId: string): boolean {
    return this.held.has(sessionId)
  }
  async decide(call: HeldCall): Promise<Decided> {
    this.calls.push(call)
    return typeof this.next === "function" ? this.next(call) : this.next
  }
  async bind(ticket: string, helper: { sessionId: string; helperId: string }): Promise<boolean> {
    const b = this.bound.get(ticket)
    if (!this.standings.has(ticket) || (b && b.helperId !== helper.helperId)) return false
    this.bound.set(ticket, helper)
    return true
  }
  known(_sessionId: string, helperId: string): { kind: "go_between"; ticket: string } | { kind: "let_out" } | undefined {
    return this.helpers.get(helperId)
  }
  async onlyReads(_sessionId: string, helperType: string): Promise<boolean> {
    return this.readers.has(helperType)
  }
  async letOut(_sessionId: string, helperId: string): Promise<void> {
    this.out.push(helperId)
    this.helpers.set(helperId, { kind: "let_out" })
  }
  standing(ticket: string): Standing | undefined {
    return this.standings.get(ticket)
  }
  async countSentBack(ticket: string, counts: Standing["sentBack"]): Promise<void> {
    this.standings.get(ticket)!.sentBack = counts
  }
  async goBetweenEnded(ticket: string): Promise<void> {
    this.ended.push(ticket)
  }
  toHandOver(_sessionId: string, askedBy?: string): string[] {
    return this.waiting.filter((w) => w.askedBy === askedBy).map((w) => w.ticket)
  }
  async given(ticket: string, how: "beside" | "in_place"): Promise<void> {
    this.handedOver.push([ticket, how])
    this.waiting = this.waiting.filter((w) => w.ticket !== ticket)
  }

  /** A session in place of a helper: running unless said otherwise. */
  stands(ticket: string, more: Partial<Standing> = {}): Standing {
    const s: Standing = { isolatedId: "c41e-pears", over: false, record: "Nebrio: the isolated session still runs.", sentBack: { inARow: 0, inAll: 0 }, ...more }
    this.standings.set(ticket, s)
    return s
  }
}
