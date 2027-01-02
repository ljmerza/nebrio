/** Isolated sessions as `nebrio sealed …` starts, follows and ends them, in a world. */
import assert from "node:assert/strict"
import { writeCli, type SessionSummary, type StartedBy } from "../../../codec/src/index.ts"
import type { CommandStart } from "../../src/asked.ts"
import type { No } from "../../../box/src/refused.ts"
import { ASKER, by, sample, until, type World } from "./world.ts"

export const AGENT: StartedBy = by(ASKER)

/** A refusal, by its exit code and cause; its words. What a caller prints of it is what the contract's writer takes. */
export function refused(a: unknown, exit: number, cause: string): string {
  const r = a as No
  assert.equal(r.ok, false, JSON.stringify(a))
  assert.deepEqual([r.exitCode, r.cause], [exit, cause], r.says)
  assert.ok(r.says.length > 0)
  return r.says
}
/** Asks for one in project `i`, whose folder the person trusts. */
export async function ask(w: World, i: number | string, more: Partial<CommandStart> = {}) {
  const folder = more.folder ?? w.project(i)
  if (!trusted.get(w)?.has(folder)) {
    await w.trust(folder)
    trusted.set(w, (trusted.get(w) ?? new Set()).add(folder))
  }
  return w.sealed.command.start({ task: `Task ${i}`, startedBy: AGENT, ...more, folder })
}
const trusted = new WeakMap<World, Set<string>>()
/** One that runs; its id. */
export async function running(w: World, i: number | string, more: Partial<CommandStart> = {}): Promise<string> {
  const a = await ask(w, i, more)
  assert.ok(a.ok && "started" in a, JSON.stringify([a, w.problems]))
  writeCli("cli.sealed.started", a.started)
  return a.started.sessionId
}
/** One that waits; its waiting id. */
export async function queued(w: World, i: number | string, more: Partial<CommandStart> = {}): Promise<string> {
  const a = await ask(w, i, { wait: true, ...more })
  assert.ok(a.ok && "queued" in a, JSON.stringify(a))
  writeCli("cli.sealed.queued", a.queued)
  return a.queued.waitId
}
/** Everything a follower hears. */
export function follow(w: World, id: string): any[] {
  const got: any[] = []
  const f = w.sealed.command.follow(id, (l) => {
    writeCli("cli.sealed.line", l)
    got.push(structuredClone(l))
  })
  assert.ok(f.ok, JSON.stringify(f))
  return got
}
/** The card of one with nothing open, as the contract's sample has it. */
export const resting = (more: Partial<SessionSummary> = {}): Partial<SessionSummary> => {
  const { sealed: _s, ...card } = sample("session_changed~finishes-soon").session
  return { ...card, lastWords: { text: "Done.", cut: false, covered: false, cleaned: false }, ...more }
}
/** A list and a preset as an app sends them. */
export const listOf = (listId: string, places: string[], agentsMay: boolean, more: Record<string, unknown> = {}) => ({ kind: "put_list", listId, name: listId, places, agentsMay, ...more })
export const presetOf = (presetId: string, what: Record<string, unknown>, agentsMay: boolean, more: Record<string, unknown> = {}) => ({
  kind: "put_preset", presetId, name: presetId, what: { network: "internet_only", readFolders: [], ...what }, agentsMay, ...more,
})
/** The switch that shuts the whole internet to agents. */
export async function noInternet(w: World, on: boolean): Promise<void> {
  await w.storage.settings.setAgentsNoInternet(on, { deviceId: "dev-77" })
  w.sealed.settingsChanged()
}

/** The line as a person reads it: place, name, state, and why it couldn't start. */
export const seen = (w: World): string[] => w.line().waiting.map((x: any) => [x.place ?? "-", x.name.text, x.state.kind, ...(x.state.why ? [x.state.why] : [])].join(" "))
/** The task a start of the line's was for. */
export const taskOf = (s: any): string => s.first.text.split("\n").at(-1)
export const begun = (w: World): string[] => w.starts.map(taskOf)
/** Nothing is being started any more. */
export const calm = (w: World): Promise<unknown> => until(() => w.sealed.command.status().ok && (w.sealed.command.status() as any).sessions.every((x: any) => x.state !== "starting") && w.line().waiting.every((x: any) => x.state.kind !== "starting"))
/** The clock goes on by this much, a step at a time, so that whatever falls due is done in its order; a try of the line's gets the real time it needs. */
export async function pass(w: World, ms: number, step = 5_000): Promise<void> {
  for (let gone = 0; gone < ms; gone += step) {
    w.h.move(step)
    await new Promise((r) => setTimeout(r, 12))
    await until(() => w.held !== null || !w.line().waiting.some((x) => (x.state as { kind?: string }).kind === "starting"))
  }
}
export async function limit(w: World, to: number | "no_limit"): Promise<void> {
  await w.ok("sealed.limit.set", { limit: to === "no_limit" ? { kind: "no_limit" } : { kind: "up_to", count: to } }, { yes: ["sealed_no_limit"] })
}
