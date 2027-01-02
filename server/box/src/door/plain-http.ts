/**
 * Unencrypted HTTP read request by request (DESIGN §10.15, step 3): each request's `Host` must be the name the
 * connection is for. Only what is written the one plain way goes on; anything two readers could read differently is cut,
 * or a second request could be hidden in the first one's body. A head with the agent's own sign-in in it goes nowhere here: its maker is spoken to
 * another way. That is the second wall behind leads-away.ts, and a thin one: what is encrypted isn't opened.
 */
/** The most of a request before its body: far above what any agent or tool sends. */
export const HEAD_MAX = 64 * 1024
/** The line before a piece of a body: a number, and what little may stand behind it. */
const CHUNK_LINE_MAX = 1024

const METHOD = /^[A-Z]{3,16} /
const FIRST = /^([A-Z]{3,16}) (\S{1,8192}) HTTP\/1\.[01]$/
const FIELD = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+):[ \t]*(.*?)[ \t]*$/

/** Whether these first bytes begin an HTTP request; null: not enough to tell. */
export function looksLikeHttp(b: Buffer): boolean | null {
  const s = b.subarray(0, 17).toString("latin1")
  if (METHOD.test(s)) return true
  return /^[A-Z]{1,16}$/.test(s) && s.length < 17 ? null : false
}

/** What the agent's maker gives as a key or a sign-in, by its beginning; the made-up word inside is written the same. */
const MAKERS_SIGN_IN = /\bsk-ant-[a-z]/i

export type HttpCut = "another_name" | "name_hidden" | "sign_in_elsewhere"
type State = { at: "head" } | { at: "body"; left: number } | { at: "size" } | { at: "chunk"; left: number } | { at: "trailer" }

/**
 * `feed` gives back what may go on, or why the connection is cut. `host` is the name asked for, and the port it was asked at.
 */
export class HttpGuard {
  readonly #hosts: ReadonlySet<string>
  #rest: Buffer = Buffer.alloc(0)
  #s: State = { at: "head" }
  requests = 0

  constructor(name: string, port: number) {
    this.#hosts = new Set([`${name}:${port}`, `${name}.:${port}`, ...(port === 80 ? [name, `${name}.`] : [])])
  }

  feed(b: Buffer): { on: Buffer } | { cut: HttpCut } {
    this.#rest = this.#rest.length === 0 ? b : Buffer.concat([this.#rest, b])
    const out: Buffer[] = []
    const pass = (n: number) => {
      out.push(this.#rest.subarray(0, n))
      this.#rest = this.#rest.subarray(n)
    }
    for (;;) {
      const s = this.#s
      if (s.at === "body" || s.at === "chunk") {
        const n = Math.min(s.left, this.#rest.length)
        if (n > 0) pass(n)
        s.left -= n
        if (s.left > 0) break
        if (s.at === "body") this.#s = { at: "head" }
        else {
          if (this.#rest.length < 2) break
          if (this.#rest[0] !== 13 || this.#rest[1] !== 10) return { cut: "name_hidden" }
          pass(2)
          this.#s = { at: "size" }
        }
        continue
      }
      if (s.at === "head") {
        const end = this.#rest.indexOf("\r\n\r\n")
        if (end < 0) {
          if (this.#rest.length > HEAD_MAX) return { cut: "name_hidden" }
          break
        }
        if (end > HEAD_MAX) return { cut: "name_hidden" }
        const r = this.#head(this.#rest.subarray(0, end).toString("latin1"))
        if ("cut" in r) return r
        this.requests++
        pass(end + 4)
        this.#s = r.next
        continue
      }
      const end = this.#rest.indexOf("\r\n")
      if (end < 0) {
        if (this.#rest.length > CHUNK_LINE_MAX) return { cut: "name_hidden" }
        break
      }
      const line = this.#rest.subarray(0, end).toString("latin1")
      if (s.at === "size") {
        const m = /^([0-9a-fA-F]{1,8})$/.exec(line)
        if (!m) return { cut: "name_hidden" }
        pass(end + 2)
        const n = Number.parseInt(m[1]!, 16)
        this.#s = n === 0 ? { at: "trailer" } : { at: "chunk", left: n }
        continue
      }
      // Nothing may stand after the last piece: it is one more place to hide something.
      if (line !== "") return { cut: "name_hidden" }
      pass(2)
      this.#s = { at: "head" }
    }
    return { on: Buffer.concat(out) }
  }

  #head(text: string): { next: State } | { cut: HttpCut } {
    const hidden = { cut: "name_hidden" as const }
    if (/[\u0000\n\r]/.test(text.replaceAll("\r\n", ""))) return hidden
    const [first, ...lines] = text.split("\r\n") as [string, ...string[]]
    const m = FIRST.exec(first)
    if (!m || m[1] === "CONNECT") return hidden
    // A sign-in for the agent's maker, on its way to somebody else in the clear: cut, and said as what it was.
    if (MAKERS_SIGN_IN.test(text)) return { cut: "sign_in_elsewhere" }
    let host: string | null = null
    let length: string | null = null
    let chunked = false
    for (const l of lines) {
      const f = FIELD.exec(l)
      if (!f) return hidden
      const name = f[1]!.toLowerCase()
      const value = f[2]!
      if (name === "host") {
        if (host !== null) return hidden
        host = value.toLowerCase()
      } else if (name === "content-length") {
        if (length !== null || !/^\d{1,15}$/.test(value)) return hidden
        length = value
      } else if (name === "transfer-encoding") {
        if (chunked || value.toLowerCase() !== "chunked") return hidden
        chunked = true
      } else if (name === "upgrade") return hidden
    }
    if (host === null || (chunked && length !== null)) return hidden
    if (!this.#hosts.has(host)) return { cut: "another_name" }
    const target = m[2]!
    if (!target.startsWith("/") && target !== "*") {
      // Said whole, as to a proxy: the site goes by this one, so it has to be the same.
      const u = /^http:\/\/([^/?#@\\]+)(?:[/?]|$)/i.exec(target)
      if (!u) return hidden
      if (!this.#hosts.has(u[1]!.toLowerCase())) return { cut: "another_name" }
    }
    return { next: chunked ? { at: "size" } : length !== null && Number(length) > 0 ? { at: "body", left: Number(length) } : { at: "head" } }
  }
}
