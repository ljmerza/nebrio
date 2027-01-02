import assert from "node:assert/strict"
import {
  createDispatcher, emptyHandlers, readAppFrame, writeAnswer, writeCli, WriteError, writeEvent, writeReply,
  type AnyRequest, type CliName, type DispatchProblem, type HandlerTable, type Refusal, type RememberedEntry, type RememberedStore, type Timer,
} from "../src/index.ts"
import { loadSample } from "../src/testing/index.ts"

/** A timer that only fires when told to. */
export function fakeTimer() {
  const timers: { ms: number; fn: () => void; cancelled: boolean }[] = []
  const timer: Timer = {
    after(ms, fn) {
      const t = { ms, fn, cancelled: false }
      timers.push(t)
      return () => {
        t.cancelled = true
      }
    },
  }
  return {
    timer,
    timers,
    /** Fires every timer not yet fired or cancelled. */
    fireAll() {
      for (const t of timers) {
        if (!t.cancelled) {
          t.cancelled = true
          t.fn()
        }
      }
    },
  }
}

/** Waits for promise callbacks queued so far to run. */
export const settle = () => new Promise<void>((r) => setImmediate(r))

/** A message as a test takes it apart: any field may be there, and may be wrong. */
export type Obj = Record<string, any>
/** A sample's value, fresh each time, so that a test may change it. */
export const sample = (name: string) => JSON.parse(loadSample(name).text) as Obj

/** A request as the server has it once read. */
export function request(v: Obj): AnyRequest {
  const r = readAppFrame(JSON.stringify(v))
  assert.equal(r.kind, "request", JSON.stringify(r))
  return (r as { request: AnyRequest }).request
}

/** The request `v` is read as, and the digest a yes for it would be bound to. */
export function digestOf(v: Obj): string {
  const r = readAppFrame(JSON.stringify(v))
  assert.ok(r.kind === "request", JSON.stringify(r))
  return r.digest
}

/** `v` is read and refused, for `cause` at `field`; given the refusal, a test may look at the rest of it. */
export function refusedAt(v: unknown, cause: string, field?: string, note?: string): Refusal {
  const r = readAppFrame(typeof v === "string" ? v : JSON.stringify(v))
  assert.ok(r.kind === "refused", `${note ?? ""} ${JSON.stringify(r)}`)
  assert.equal(r.refusal.cause, cause, note)
  if (field !== undefined) assert.equal(r.refusal.field, field, note)
  return r.refusal
}

/** What would send `v`, so that it can be asked whether it does. */
export const event = (v: Obj) => () => writeEvent(v as never)
export const answer = (v: Obj) => () => writeAnswer(v as never)
export const record = (name: CliName, v: Obj) => () => writeCli(name, v as never)

/** Nothing is sent, and the error says where and never what: `secret` is a value that stood there. */
export function unsent(send: () => unknown, path: string, secret?: string): void {
  assert.throws(send, (e: unknown) => {
    assert.ok(e instanceof WriteError, String(e))
    assert.equal(e.path, path, e.message)
    if (secret !== undefined) assert.ok(!e.message.includes(secret), "the value is never in the error")
    return true
  })
}

/** What becomes of `v` when its handler answers `reply`: what is answered, what the server's own log hears, how often the handler ran. */
export async function answered(v: Obj, reply: unknown, announced?: readonly string[]) {
  const problems: DispatchProblem[] = []
  let ran = 0
  const table = { ...emptyHandlers<null>(), [v.type]: () => { ran++; return reply } } as HandlerTable<null>
  const h = await createDispatcher(table, { timer: fakeTimer().timer, announced, onProblem: (p) => problems.push(p) }).handle(JSON.stringify(v), null)
  assert.equal(h.kind, "answer")
  return { reply: (h.kind === "answer" ? h.reply : {}) as Obj, problems: problems as Obj[], ran, text: h.kind === "answer" ? writeReply(h, 1, false) : "" }
}

/** A store of remembered answers that keeps them in a list; `refuse` makes it a full disk. */
export function fakeStore() {
  const entries: RememberedEntry[] = []
  const state = { refuse: false, entries, dropBefore: [] as number[] }
  const store: RememberedStore = {
    async add(entry, dropBefore) {
      if (state.refuse) throw new Error("ENOSPC: /home/priya/.local/state")
      entries.push(entry)
      state.dropBefore.push(dropBefore)
    },
    async forget(deviceId) {
      for (let i = entries.length - 1; i >= 0; i--) if (entries[i].deviceId === deviceId) entries.splice(i, 1)
    },
  }
  return { store, state }
}
