/**
 * Steps the end-to-end tests share: pairing a made-up phone through the owner's socket, asking with an explicit yes,
 * and waiting for a condition.
 */
import { open } from "../../src/owner-client.ts"
import type { RunningServer } from "../../src/server.ts"
import { connect, pair, type Live, type Paired } from "./device.ts"

export function wayInPort(s: RunningServer): number {
  const st = s.wayIn.status()
  if (st.kind !== "on") throw new Error(`the way in is ${st.kind}`)
  return st.port
}

/** `pair` on the way in's owner socket, the phone pairs with the code it shows; resolves once the display says paired. */
export async function pairThroughOwner(s: RunningServer, name = "Rehearsal Phone"): Promise<{ phone: Paired; code: string; lines: Record<string, unknown>[] }> {
  const conv = await open(s.lies.wayInSocket)
  if ("kind" in conv) throw new Error("the owner's socket isn't there")
  try {
    conv.send({ cmd: "pair" })
    const first = await conv.next(10_000)
    if (!first || first.kind !== "code") throw new Error(`pair: ${JSON.stringify(first)}`)
    const phone = await pair(wayInPort(s), String(first.link), name)
    // The display hears one last line (`paired`), and the connection ends.
    const lines: Record<string, unknown>[] = [first]
    for (let l = await conv.next(10_000); l; l = await conv.next(10_000)) lines.push(l)
    return { phone, code: String(first.code), lines }
  } finally {
    conv.close()
  }
}

export async function pairedAndLive(s: RunningServer, name?: string): Promise<{ phone: Paired; live: Live; code: string }> {
  const { phone, code } = await pairThroughOwner(s, name)
  return { phone, live: await connect(phone), code }
}

/** A request; when the server asks for an explicit yes, the same request again with it (as the app does after the person's yes). */
export async function askYes(live: Live, type: string, fields: Record<string, unknown> = {}, ms?: number): Promise<any> {
  const a = await live.ask(type, fields, ms)
  if (a.refused?.cause !== "needs_confirmation") return a
  return live.ask(type, { ...fields, confirmed: [a.refused.confirmation.id] }, ms)
}

export async function until<T>(f: () => T | Promise<T>, what: string, ms = 30_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v as NonNullable<T>
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** The kind of a watched session's state ("working", "resting", ...), or undefined. */
export function stateOf(s: RunningServer, sessionId: string): string | undefined {
  const st = s.watcher.get(sessionId)?.summary.state as { kind?: string } | undefined
  return st?.kind
}
