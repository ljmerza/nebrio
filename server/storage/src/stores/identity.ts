/**
 * `identity/` (STORAGE §2.2): `server.key` (0600) and `server.crt`, the pair that comes after them, `next.key` (0600) and `next.crt`, and
 * `server-id`. The way in makes keys and certificates and says when; here they are only kept.
 *
 * A pair is good when the key is on P-256 and the certificate is the key's. One that isn't stays where it is and the owner is told: with a
 * new one in its place no device would know the server again. `server-id` is written once and never over another.
 *
 * Two files can't be written in one step, so a pair always comes into `server.*` by way of `next.*`, the very first one too: there it is
 * whole before `server.key` is touched, and it goes only when both are in place. A server that was stopped on the way finds its key
 * standing in `server.key` already and does it again from the beginning (`#finish`).
 */
import { createPrivateKey, X509Certificate } from "node:crypto"
import { StorageError } from "../disk.ts"
import type { ReadResult, StateFolder } from "../state-folder.ts"

export const SERVER_KEY = "identity/server.key"
export const SERVER_CRT = "identity/server.crt"
export const NEXT_KEY = "identity/next.key"
export const NEXT_CRT = "identity/next.crt"
export const SERVER_ID = "identity/server-id"

export type PairState =
  | { kind: "missing" }
  | { kind: "ok"; keyPem: string; certificateText: string; cert: X509Certificate }
  /** Half of it missing, not to be read as what it should be, not on P-256, or a certificate for another key. */
  | { kind: "damaged"; detail: string }
  | { kind: "unreadable"; error: StorageError }

type Text = Exclude<ReadResult, { kind: "ok" }> | { kind: "ok"; text: string } | { kind: "damaged" }

/** `null`: Node can't read it as that. */
function parsed<T>(make: () => T): T | null {
  try {
    return make()
  } catch {
    return null
  }
}

/** Whether these two, in PEM, are a pair: a key on P-256, and its certificate. */
export function checkPair(keyPem: string, certificateText: string): PairState {
  const key = parsed(() => createPrivateKey(keyPem))
  if (key?.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return { kind: "damaged", detail: "key" }
  const cert = parsed(() => new X509Certificate(certificateText))
  if (!cert) return { kind: "damaged", detail: "certificate" }
  return cert.checkPrivateKey(key) ? { kind: "ok", keyPem, certificateText, cert } : { kind: "damaged", detail: "certificate isn't the key's" }
}

function pairOf(key: Text, crt: Text): PairState {
  for (const half of [key, crt]) if (half.kind === "unreadable") return half
  if (key.kind === "missing" && crt.kind === "missing") return { kind: "missing" }
  if (key.kind !== "ok") return { kind: "damaged", detail: `key ${key.kind}` }
  if (crt.kind !== "ok") return { kind: "damaged", detail: `certificate ${crt.kind}` }
  return checkPair(key.text, crt.text)
}

/** As long as the contract takes one (`contract/ts/connection.ts`), and plain, since it also stands in the names of volumes (`box-volumes.ts`). */
const SERVER_ID_MADE_OF = /^[A-Za-z0-9._-]{1,64}$/

export class IdentityStore {
  readonly folder: StateFolder
  #current: PairState = { kind: "missing" }
  #next: PairState = { kind: "missing" }
  #serverId: Text = { kind: "missing" }

  private constructor(folder: StateFolder) {
    this.folder = folder
  }

  static async open(folder: StateFolder): Promise<IdentityStore> {
    const s = new IdentityStore(folder)
    await s.reload()
    return s
  }

  async #text(rel: string): Promise<Text> {
    const r = await this.folder.readFile(rel)
    if (r.kind !== "ok") return r
    const text = parsed(() => new TextDecoder("utf-8", { fatal: true }).decode(r.data))
    return text === null ? { kind: "damaged" } : { kind: "ok", text }
  }

  /** Reads `identity/` as at the start, and ends what a stop had left half done. */
  async reload(): Promise<void> {
    const key = await this.#text(SERVER_KEY)
    this.#current = pairOf(key, await this.#text(SERVER_CRT))
    const nextCrt = await this.#text(NEXT_CRT)
    this.#next = pairOf(await this.#text(NEXT_KEY), nextCrt)
    await this.#finish(key, nextCrt)
    this.#tell(SERVER_KEY, this.#current.kind)

    const id = await this.#text(SERVER_ID)
    this.#serverId = id.kind === "ok" ? this.#idIn(id.text) : id
    this.#tell(SERVER_ID, this.#serverId.kind)
  }

  #idIn(text: string): Text {
    const id = text.trimEnd()
    return SERVER_ID_MADE_OF.test(id) ? { kind: "ok", text: id } : { kind: "damaged" }
  }

  #tell(file: string, found: Text["kind"]): void {
    if (found === "damaged" || found === "unreadable") this.folder.notify({ kind: "left_in_place", file, why: found })
  }

  /** The server was stopped in `promote`. */
  async #finish(key: Text, nextCrt: Text): Promise<void> {
    const [now, next] = [this.#current, this.#next]
    // `server.key` is the next one's already.
    if (next.kind === "ok" && key.kind === "ok" && key.text === next.keyPem && (now.kind !== "ok" || now.certificateText === next.certificateText)) return this.promote()
    // Both are in place, and only the last file is still to go.
    if (next.kind === "damaged" && now.kind === "ok" && nextCrt.kind === "ok" && nextCrt.text === now.certificateText && !(await this.folder.info(NEXT_KEY))) await this.#nextGoes()
  }

  /** The key and certificate in use. */
  current(): PairState {
    return this.#current
  }

  /** The pair that comes after them, once it is made. */
  next(): PairState {
    return this.#next
  }

  /** `null`: none was made yet. Throws where one is there and can't be used. */
  serverId(): string | null {
    const s = this.#serverId
    if (s.kind === "missing") return null
    if (s.kind === "ok") return s.text
    throw new StorageError(s.kind === "damaged" ? "blocked" : s.error.why, SERVER_ID)
  }

  async createServerId(id: string): Promise<void> {
    if (!SERVER_ID_MADE_OF.test(id)) throw new Error("not a server id")
    if (this.#serverId.kind !== "missing") throw new StorageError("blocked", SERVER_ID, undefined, `${SERVER_ID}: already there`)
    await this.folder.writeFile(SERVER_ID, `${id}\n`, { mode: 0o644 })
    this.#serverId = { kind: "ok", text: id }
  }

  /** The very first pair. Refused where anything of one is there, good or not. */
  async createCurrent(keyPem: string, certificateText: string): Promise<void> {
    const there = this.#current.kind !== "missing" || (await this.folder.info(SERVER_KEY)) || (await this.folder.info(SERVER_CRT))
    if (checkPair(keyPem, certificateText).kind === "ok" && there) throw new StorageError("blocked", SERVER_KEY, undefined, `${SERVER_KEY}: already there`)
    await this.writeNext(keyPem, certificateText)
    await this.promote()
  }

  /** The pair that comes after the one in use. One written before and not used yet goes. */
  async writeNext(keyPem: string, certificateText: string): Promise<void> {
    const p = checkPair(keyPem, certificateText)
    if (p.kind !== "ok") throw new Error(`not a usable key and certificate (${p.kind === "damaged" ? p.detail : p.kind})`)
    await this.folder.writeFile(NEXT_KEY, keyPem, { mode: 0o600 })
    await this.folder.writeFile(NEXT_CRT, certificateText, { mode: 0o644 })
    this.#next = p
  }

  /** The next pair becomes the one in use. */
  async promote(): Promise<void> {
    const n = this.#next
    if (n.kind !== "ok") throw new StorageError("blocked", NEXT_KEY, undefined, `${NEXT_KEY}: none that can be used`)
    await this.folder.writeFile(SERVER_KEY, n.keyPem, { mode: 0o600 })
    await this.folder.writeFile(SERVER_CRT, n.certificateText, { mode: 0o644 })
    this.#current = n
    await this.#nextGoes()
  }

  async #nextGoes(): Promise<void> {
    await this.folder.remove(NEXT_KEY)
    await this.folder.remove(NEXT_CRT)
    this.#next = { kind: "missing" }
  }
}
