/**
 * `NEBRIO_PHONE_ADDRESS`: the address phones shall use, which the container can't know. Once the server answers, this gives it the address and turns
 * the way in on, by the owner's own commands. It does so once for each address: a way in that the owner has turned off since stays off, also over a
 * restart and a rebuild.
 */
import { isIPv6 } from "node:net"
import { FIRST_PORT, readRow } from "../server/program/src/port-row.ts"
import { nebrio, PHONE_ADDRESS_VARIABLE, say, standing, STATE_VARIABLE, wait, type Nebrio } from "./own.ts"

/** How often it is looked whether the server answers yet; a look takes about half a second itself. */
const LOOK_MS = 1_000
/** A first start makes keys and folders in a few seconds; on a small and busy computer in ten times that. */
export const STARTS_WITHIN_MS = 120_000

/** `host`, `host:port`, `[v6]`, `[v6]:port` or a bare v6 address, as `host:port`, with the server's own port where none is said; null: none of these. */
export function phoneAddress(said: string, own = FIRST_PORT): string | null {
  const s = said.trim()
  if (isIPv6(s)) return `[${s}]:${own}`
  const m = /^(?:\[([^\]]+)\]|([A-Za-z0-9.-]+))(?::(\d{1,5}))?$/.exec(s)
  if (!m || (m[1] !== undefined && !isIPv6(m[1]))) return null
  const port = m[3] === undefined ? own : Number(m[3])
  if (port < 1 || port > 65535) return null
  return `${m[1] !== undefined ? `[${m[1]}]` : m[2]}:${port}`
}

export interface Inputs {
  said: string
  /** The port the server listens on for apps. */
  port: number
  run: Nebrio
  say(words: string): void
  now(): number
  wait(ms: number): Promise<void>
}

export async function giveAddress(i: Inputs): Promise<boolean> {
  const no = (words: string): false => (i.say(words), false)
  const address = phoneAddress(i.said, i.port)
  if (address === null) return no(`${PHONE_ADDRESS_VARIABLE} isn't an address. Say the computer's own, as 192.168.1.20 or attic-box.vpn.example:${i.port}. The way in for phones stays as it was.`)
  const until = i.now() + STARTS_WITHIN_MS
  let s = await standing(i.run)
  while (!s) {
    if (i.now() >= until) return no(`the server doesn't answer, so phones weren't given ${address}. Restart the container.`)
    await i.wait(LOOK_MS)
    s = await standing(i.run)
  }
  if (s.statedAddress === address) return true
  // The address last: with it there, both were done.
  for (const words of [["way-in", "on"], ["way-in", "address", address]]) {
    const r = await i.run(words)
    if (r.code !== 0) return no(`phones can't be given ${address}. \`nebrio ${words.join(" ")}\` says: ${(r.err || r.out).trim() || "nothing"}`)
  }
  i.say(`phones are given ${address}. \`nebrio pair\` in this container shows a code for one.`)
  return true
}

if (import.meta.main) {
  const row = readRow(process.env[STATE_VARIABLE] ?? "/data/state")
  const port = row.state === "ok" ? row.row.apps : FIRST_PORT
  process.exitCode = (await giveAddress({ said: process.env[PHONE_ADDRESS_VARIABLE] ?? "", port, run: nebrio, say, now: Date.now, wait })) ? 0 : 1
}
