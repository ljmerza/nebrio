/**
 * The pairing link (PROTOCOL.md §2.1): `https://<address>/join#speaks=1&proof=…&code=…&at=…&paired=…&name=…`. Everything with a meaning stands
 * after `#`, which no browser sends. The order lets an app refuse first (what is spoken), then know who must answer (the proof), then holds
 * the secret, then where to look, and last the only free text, so that a name cut off harms nothing.
 */
import { limits, type Address } from "../../codec/src/index.ts"
import { hostPort } from "./net-ranges.ts"
import { LINK_ADDRESSES_MAX, LINK_CHARS_MOST, LINK_NAME_CHARS_LEAST } from "./values.ts"

export const JOIN_PATH = "/join"

export interface LinkParts {
  /** SHA-256 of the server's certificate. */
  proof: string
  code: string
  /** The computer's own addresses; the first is where the page is opened. */
  direct: readonly Address[]
  /** The address the owner gave out, if there is one. */
  stated: Address | null
  /** The server's name, cleaned. */
  name: string
}

/** `null`: there is no address to open it at. As many addresses go in as leave the code coarse enough to be read (`LINK_CHARS_MOST`), the likeliest always. */
export function pairingLink({ proof, code, direct, stated, name }: LinkParts): string | null {
  const all = direct.slice(0, LINK_ADDRESSES_MAX).map(hostPort)
  const paired = stated && !all.includes(hostPort(stated)) ? hostPort(stated) : null
  const first = all[0] ?? paired
  if (first === undefined || first === null) return null
  const linkWith = (at: readonly string[], called: string): string => {
    const parts = [`speaks=${limits.PROTOCOL_VERSION}`, `proof=${proof}`, `code=${code}`]
    if (at.length > 0) parts.push(`at=${at.join(",")}`)
    if (paired !== null) parts.push(`paired=${paired}`)
    parts.push(`name=${called}`)
    return `https://${first}${JOIN_PATH}#${parts.join("&")}`
  }
  const whole = encodeURIComponent(name)
  const least = Math.min(whole.length, LINK_NAME_CHARS_LEAST)
  let at = all
  while (at.length > 1 && linkWith(at, "").length + least > LINK_CHARS_MOST) at = at.slice(0, -1)
  return linkWith(at, cut(name, Math.max(least, LINK_CHARS_MOST - linkWith(at, "").length)))
}

/** The name as it stands in the link, of whole characters, within so many. */
function cut(name: string, most: number): string {
  let written = ""
  for (const c of name) {
    const next = written + encodeURIComponent(c)
    if (next.length > most) break
    written = next
  }
  return written
}
