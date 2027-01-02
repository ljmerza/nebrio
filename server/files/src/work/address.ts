/** A remote's address in parts that were each held to a short list of characters, or why it isn't one to push to. Nothing is asked and nothing opened. */
import type { PlaceFound } from "./types.ts"

export type Cannot = Extract<PlaceFound, { r: "cannot" }>

/** `kind`: fixed words, or the few letters an address begins with. Never more of it: it may hold a password. */
export const notAllowed = (kind: string): Cannot => ({ r: "cannot", why: "address_not_allowed", says: `Its code is kept at an address of a kind Nebrio doesn't push to (${kind}).` })

export interface Address {
  address: string
  over: "https" | "ssh"
  host: string
  path: string
}

/** There the port is known, so another one is a mistake or a trap. */
const KNOWN_HOSTS = new Set(["bitbucket.org", "codeberg.org", "github.com", "gitlab.com"])
const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,62}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9_-]{0,62}[A-Za-z0-9])?){0,20}$/
const USER = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/

/** Folders by name, none hidden behind a sign that means something: no `%`, `?`, `..`, nothing that begins as an option does. */
function goodWay(p: string): boolean {
  const parts = p.replace(/\/$/, "").split("/")
  return p.length <= 500 && parts.every((x, i) => (i === 0 ? /^~?[A-Za-z0-9._+@-]*$/ : /^[A-Za-z0-9._+@-]+$/).test(x) && x !== "" && x !== "." && x !== ".." && !x.startsWith("-")) && parts.at(-1) !== ".git"
}

/** An address in its parts, or why it isn't one to push to. */
export function readAddress(said: string): Address | Cannot {
  const helper = /^([A-Za-z0-9]{1,20})::/.exec(said)
  if (helper) return notAllowed(`${helper[1]}::`)
  const url = /^([A-Za-z][A-Za-z0-9+.-]{0,19}):\/\/([^/]*)(\/.*)?$/s.exec(said)
  let over: "https" | "ssh"
  let who: string | undefined
  let host: string
  let port: string | undefined
  let way: string
  if (url) {
    const kind = url[1]!.toLowerCase()
    if (kind !== "https" && kind !== "ssh") return notAllowed(/^[a-z]+$/.test(kind) ? `${kind}:` : "no address it knows")
    over = kind
    const at = url[2]!.lastIndexOf("@")
    who = at < 0 ? undefined : url[2]!.slice(0, at)
    // A name alone may be a key as well: with https there is no telling, and it would stand in the open.
    if (who !== undefined && (over === "https" || who.includes(":"))) return notAllowed("with a name or password in it")
    const h = /^([^:]*)(?::([^:]*))?$/.exec(url[2]!.slice(at + 1))
    if (!h) return notAllowed("no address it knows")
    host = h[1]!
    port = h[2]
    way = (url[3] ?? "").slice(1)
  } else {
    // `user@host:path`; a `/` before the first `:` makes it a path here.
    const s = /^(?:([^@/:]*)@)?([^@/:]{2,}):(.*)$/s.exec(said)
    if (!s) return notAllowed(/^[^:@]*$/.test(said) || /^[./~]/.test(said) ? "a folder" : "no address it knows")
    over = "ssh"
    who = s[1]
    host = s[2]!
    way = s[3]!
  }
  const top = !url && way.startsWith("/")
  if (!HOST.test(host) || host.length > 253 || (who !== undefined && !USER.test(who)) || !goodWay(top ? way.slice(1) : way)) return notAllowed("with something unusual in it")
  const small = host.toLowerCase()
  const usual = over === "https" ? 443 : 22
  let n = usual
  if (port !== undefined && port !== "") {
    if (!/^[1-9]\d{0,4}$/.test(port) || (n = Number(port)) > 65_535) return notAllowed("with an unusual port")
    if (n !== usual && KNOWN_HOSTS.has(small)) return notAllowed("with an unusual port")
  }
  const more = n === usual ? "" : `:${n}`
  const by = who === undefined ? "" : `${who}@`
  way = way.replace(/\/$/, "")
  return {
    address: !url ? `${by}${host}:${way}` : over === "https" ? `https://${small}${more}/${way}` : `ssh://${by}${host}${more}/${way}`,
    over, host: small + more, path: way.replace(/(?<=[^/])\.git$/, ""),
  }
}
