/**
 * Some choices may be made by a paired device alone (STORAGE §2.4, §2.9; SAFETY NS-10), yet they lie in a file any
 * program of the owner's can write. So the server puts a seal on it, HMAC-SHA-256 in hex under `identity/settings.key`
 * (0600), and a file that somebody else has touched no longer fits.
 *
 * Under the seal are the file's name, a line break and the object in canonical JSON (`canonical.ts`). Because the
 * name is in it, one file's seal is no good on another. Left out are the `seal` itself and such fields as the caller
 * declares free; a field from a newer version isn't among those and is covered.
 *
 * The key comes into being with the first seal; checking never makes one. If it is gone, or has fewer than 32 bytes
 * (then it is laid aside), there is a new one, and every seal is wrong once. Any 32 bytes or more are a key.
 *
 * Against a program that runs as the owner this is no wall (SAFETY NS-10): it can read the key, or bring back
 * yesterday's file with yesterday's seal.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { canonical } from "./canonical.ts"
import type { StorageError } from "./disk.ts"
import type { StateFolder } from "./state-folder.ts"

export const SETTINGS_KEY = "identity/settings.key"
const KEY_BYTES = 32

type KeyRead = { kind: "ok"; key: Buffer } | { kind: "missing" } | { kind: "damaged" } | { kind: "unreadable"; error: StorageError }

/** One for each state folder (`storage.sealKey`): two would each make a key. */
export class SealKey {
  readonly folder: StateFolder
  #key: Buffer | null = null
  #making: Promise<Buffer> | null = null

  constructor(folder: StateFolder) {
    this.folder = folder
  }

  async #read(): Promise<KeyRead> {
    if (this.#key) return { kind: "ok", key: this.#key }
    const r = await this.folder.readFile(SETTINGS_KEY)
    if (r.kind !== "ok") return r
    if (r.data.length < KEY_BYTES) return { kind: "damaged" }
    this.#key = r.data
    return { kind: "ok", key: r.data }
  }

  async #make(): Promise<Buffer> {
    const r = await this.#read()
    if (r.kind === "ok") return r.key
    if (r.kind === "unreadable") throw r.error
    if (r.kind === "damaged") {
      const storedAs = await this.folder.setAside(SETTINGS_KEY)
      this.folder.notify({ kind: "set_aside", file: SETTINGS_KEY, storedAs, why: "damaged" })
    }
    const key = randomBytes(KEY_BYTES)
    await this.folder.writeFile(SETTINGS_KEY, key, { mode: 0o600 })
    this.#key = key
    return key
  }

  /** The key, made if there is none. Rejects with a `StorageError` when it can't be read or written. */
  #ready(): Promise<Buffer> {
    if (this.#key) return Promise.resolve(this.#key)
    this.#making ??= this.#make().finally(() => (this.#making = null))
    return this.#making
  }

  /** The seal for `value` as the content of `file`; a `seal` already in it doesn't count. */
  async seal(file: string, value: object, open: readonly string[] = []): Promise<string> {
    return sealWith(await this.#ready(), file, value, open)
  }

  /**
   * Whether `value.seal` is this server's for `file`. Never makes a key: without one, or with a damaged one, every seal is
   * `wrong`. `unreadable`: the key is there and can't be read, so nothing can be said; don't write over the file.
   */
  async check(file: string, value: object, open: readonly string[] = []): Promise<"good" | "unreadable" | "wrong"> {
    const r = await this.#read()
    if (r.kind === "unreadable") return "unreadable"
    if (r.kind !== "ok") return "wrong"
    const got = (value as { seal?: unknown }).seal
    if (typeof got !== "string") return "wrong"
    const a = Buffer.from(got, "utf8")
    const b = Buffer.from(sealWith(r.key, file, value, open), "utf8")
    return a.length === b.length && timingSafeEqual(a, b) ? "good" : "wrong"
  }
}

function sealWith(key: Buffer, file: string, value: object, open: readonly string[]): string {
  const body = Object.fromEntries(Object.entries(value).filter(([k]) => k !== "seal" && !open.includes(k)))
  return createHmac("sha256", key).update(`${file}\n${canonical(body)}`).digest("hex")
}
