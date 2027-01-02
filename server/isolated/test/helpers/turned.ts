/** An agent outside whose helpers become isolated sessions, in a world: what its hooks bring, and the small helper that follows. */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { TestContext } from "node:test"
import type { Decided, HeldCall } from "../../../asks/src/ports.ts"
import { writeCli, type SessionSummary, type StartedBy } from "../../../codec/src/index.ts"
import type { TurnedRecord } from "../../../../contract/ts/turned.ts"
import { ASKER, ASKER2, by, settle, until, World, type WorldOptions } from "./world.ts"

/** The agent's list of its helper types, as it writes it into the conversation. */
export const TYPES: Record<string, { tools: string; own?: true }> = {
  "general-purpose": { tools: "*", own: true }, "nebrio-runner": { tools: "Bash" }, Explore: { tools: "All tools except Agent, Edit, Write, NotebookEdit", own: true }, reader: { tools: "Read, Grep, Glob" }, "handing-over": { tools: "Read, SubagentHandback" }, builder: { tools: "Read, Edit, Bash" },
}
export function listTypes(w: World, types: typeof TYPES | null, more: Record<string, unknown> = {}): string {
  const file = path.join(w.root, `conversation-${randomUUID().slice(0, 8)}.jsonl`)
  const lines = [JSON.stringify({ type: "user", message: { content: "hello" } })]
  if (types) lines.push(JSON.stringify({ type: "attachment", attachment: {
    type: "agent_listing_delta", addedTypes: Object.keys(types), addedLines: Object.entries(types).map(([n, t]) => `- ${n}: made up (Tools: ${t.tools})`), removedTypes: [],
    builtInTypes: Object.entries(types).filter(([, t]) => t.own).map(([n]) => n), isInitial: true, ...more,
  } }))
  fs.writeFileSync(file, `${lines.join("\n")}\n`)
  return file
}

/** "Always" is on, the folder is trusted, and `ASKER` works in it. */
export async function turning(t: TestContext | null, o: WorldOptions = {}): Promise<World> {
  const w = await World.make(t, { limit: 3, files: { "a.txt": "a\n" }, ...o })
  await w.ok("isolated_note.set", { note: "always" }, { yes: ["isolated_always"] })
  await w.trust(w.folder)
  for (const id of [ASKER, ASKER2]) {
    const card = w.cards.get(id)!
    w.cards.set(id, { ...card, project: { ...(card.project as SessionSummary["project"]), folder: w.folder } })
    w.sealed.turned.begins(id, "new")
  }
  return w
}
let calls = 0
export const call = (w: World, o: Partial<HeldCall> = {}): HeldCall => ({
  sessionId: ASKER, callId: `toolu_${++calls}`, tool: "Agent", input: { prompt: "Repair the tuner", description: "Repair the tuner", subagent_type: "general-purpose" }, folder: w.folder, conversation: listTypes(w, TYPES), ...o,
})
export async function ticketOf(w: World, o: Partial<HeldCall> = {}): Promise<string> {
  const d = await w.sealed.turned.decide(call(w, o))
  assert.equal(d.kind, "turned", JSON.stringify(d))
  return (d as Extract<Decided, { kind: "turned" }>).ticket
}
export interface GoBetween {
  ticket: string
  helper: string
  /** Its command, until it returns. `stop` is what the end of its process does. */
  run(o?: { by?: StartedBy }): { done: Promise<any>; stop(): void }
  watch(id: string, o?: { by?: StartedBy }): { done: Promise<any>; stop(): void }
}
/** The small helper the call became, bound to its ticket by its first command's hook. */
export async function goBetween(w: World, o: Partial<HeldCall> = {}): Promise<GoBetween> {
  const ticket = await ticketOf(w, o)
  const helper = `h-${ticket}`
  assert.equal(await w.sealed.turned.bind(ticket, { sessionId: o.sessionId ?? ASKER, helperId: helper }), true)
  const follows = (f: (c: { by: StartedBy; signal: AbortSignal }) => Promise<any>, who = by(o.sessionId ?? ASKER)) => {
    const a = new AbortController()
    return { stop: () => a.abort(), done: f({ by: who, signal: a.signal }).then((r) => {
      if (r.ok) writeCli("cli.isolated.record", r.record)
      return r
    }) }
  }
  return {
    ticket, helper, run: (x) => follows((c) => w.sealed.isolated.run(ticket, c), x?.by), watch: (id, x) => follows((c) => w.sealed.isolated.watch(id, c), x?.by),
  }
}
/** The session that stands in its place, once it runs. */
export async function its(w: World, ticket: string): Promise<string> {
  const id = (): string | undefined => stored(w).find((c: any) => c.ticket === ticket)?.sessionId
  await until(() => {
    const i = id()
    return i !== undefined && w.sealed.command.status(i).ok && (w.sealed.command.status(i) as any).sessions?.[0]?.state !== "starting" && w.terminals.some((x) => x.sessionId === i)
  })
  await settle()
  return id()!
}
/** What is kept of the calls, on disk. */
export const stored = (w: World): any[] => w.storage.turnedCalls.list() as any[]
/** The end of one whose record is there: what it was. */
export async function record(done: Promise<any>): Promise<TurnedRecord> {
  const r = await done
  assert.equal(r.ok, true, JSON.stringify(r))
  return r.record
}
export const standsFor = (w: World, id: string): any => w.parts.get(id)?.sealedRun?.inPlaceOf
/** Moves the clock by steps, so that whatever falls due happens in its order. */
export async function goes(w: World, ms: number, step = 10_000): Promise<void> {
  for (let gone = 0; gone < ms; gone += step) {
    w.h.move(Math.min(step, ms - gone))
    await settle(6)
  }
}
