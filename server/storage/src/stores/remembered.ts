/**
 * `remembered.json` (STORAGE §2.5, PROTOCOL §4.2): answers to requests already handled, per device and request id, and the
 * message ids already taken, for 8 days.
 *
 * - Call `remember()` before the answer is sent: it resolves once the answer is on disk, so a restart in between still
 *   recognises the repeat. Until then `lookup` doesn't know it.
 * - The disk refuses: the true answer is sent all the same. `remember()` then resolves `"in_memory"`: the repeat is recognised
 *   while this server runs, and the answer goes to the disk with the next write that succeeds.
 * - What must never be on disk (an answer with a pass or a ticket, a proposal for a push, any question about an account) the
 *   caller says with `onlyInMemory`.
 * - Only outcomes are remembered: a refusal `busy` or `server_broke` is not (the repeat is tried again).
 * - A repeat whose request hash differs from the remembered one is `different` (refuse it `invalid`).
 * - Missing or damaged → empty.
 *
 * A message id taken is an entry of type `message.taken` whose `requestId` is the message's id; requests never match them.
 */
import { createHash } from "node:crypto"
import type { RememberedFile } from "../../../../contract/ts/storage.ts"
import type { Refusal } from "../../../../contract/ts/common.ts"
import { StorageError } from "../disk.ts"
import { JsonStore, keepWhere, OverFile } from "../json-store.ts"
import type { StateFolder } from "../state-folder.ts"
import { rememberedShape } from "../shapes.ts"
import { REMEMBERED_FOR } from "../limits.ts"

export const REMEMBERED = "remembered.json"
export const TAKEN_TYPE = "message.taken"

export type RememberedAnswer = RememberedFile["answers"][number]

export type Lookup =
  | { kind: "new" }
  | { kind: "repeat"; answer: RememberedAnswer }
  /** The same request id with other fields: refuse `invalid`. */
  | { kind: "different"; answer: RememberedAnswer }

const NOT_OUTCOMES = new Set(["busy", "server_broke"])

/** Drops what is too old. One from a clock that ran ahead counts as answered now: it is recognised, and still ends. */
function limitRemembered(d: RememberedFile, now: number): void {
  for (const a of d.answers) if (a.answeredAt > now) a.answeredAt = now
  keepWhere(d.answers, (a) => now - a.answeredAt < REMEMBERED_FOR)
}

const same = (a: RememberedAnswer, b: { deviceId: string; requestId: string; type: string }): boolean =>
  a.deviceId === b.deviceId && a.requestId === b.requestId && (a.type === TAKEN_TYPE) === (b.type === TAKEN_TYPE)

export class RememberedStore extends OverFile<JsonStore<RememberedFile>> {
  /** Answers that aren't on disk: those that must not be, and those the disk refused (`owed`). */
  #memory: { answer: RememberedAnswer; owed: boolean }[] = []

  static async open(folder: StateFolder): Promise<RememberedStore> {
    const store = await JsonStore.open<RememberedFile>(folder, {
      file: REMEMBERED,
      mode: 0o600,
      shape: rememberedShape,
      empty: () => ({ format: 1, answers: [] }),
      limit: limitRemembered,
    })
    return new RememberedStore(store)
  }

  #find(key: { deviceId: string; requestId: string; type: string }): RememberedAnswer | undefined {
    const now = this.store.folder.clock.now()
    keepWhere(this.#memory, (m) => now - m.answer.answeredAt < REMEMBERED_FOR)
    return this.#memory.find((m) => same(m.answer, key))?.answer ?? this.store.get().answers.find((a) => same(a, key) && now - a.answeredAt < REMEMBERED_FOR)
  }

  /** Whether a request was already answered. */
  lookup(deviceId: string, requestId: string, type: string, requestSha256: string): Lookup {
    const a = this.#find({ deviceId, requestId, type: type === TAKEN_TYPE ? "" : type })
    if (!a) return { kind: "new" }
    if (a.type !== type || a.requestSha256 !== requestSha256) return { kind: "different", answer: a }
    return { kind: "repeat", answer: a }
  }

  /** The first answer stays. One with other fields under the same id throws. */
  async #keep(e: RememberedAnswer, onlyInMemory: boolean): Promise<"in_memory" | "remembered"> {
    const clash = (cur: RememberedAnswer): void => {
      if (cur.type !== e.type || cur.requestSha256 !== e.requestSha256) throw new Error("request id already used for other fields")
    }
    const inMemory = this.#memory.find((m) => same(m.answer, e))
    if (inMemory) {
      clash(inMemory.answer)
      if (!inMemory.owed) return "in_memory"
    }
    if (onlyInMemory) {
      const cur = this.#find(e)
      if (cur) clash(cur)
      else this.#memory.push({ answer: e, owed: false })
      return "in_memory"
    }
    let owed: RememberedAnswer[] = []
    try {
      await this.store.update((d) => {
        const cur = d.answers.find((x) => same(x, e))
        if (cur) clash(cur)
        owed = this.#memory.filter((m) => m.owed && !d.answers.some((x) => same(x, m.answer))).map((m) => m.answer)
        d.answers.push(...structuredClone(owed))
        if (!d.answers.some((x) => same(x, e))) d.answers.push(e)
      })
    } catch (err) {
      if (!(err instanceof StorageError)) throw err
      if (!this.#memory.some((m) => same(m.answer, e))) this.#memory.push({ answer: e, owed: true })
      return "in_memory"
    }
    keepWhere(this.#memory, (m) => !owed.includes(m.answer))
    return "remembered"
  }

  /**
   * Remembers an answer. Exactly one of `ok` and `refused`. `"not_an_outcome"` for `busy` and `server_broke`, which are not
   * remembered. If the same request id is already remembered with the same fields the first answer stays; with other fields
   * it throws.
   */
  remember(a: { deviceId: string; requestId: string; type: string; requestSha256: string; ok?: unknown; refused?: Refusal; onlyInMemory?: boolean }): Promise<"in_memory" | "not_an_outcome" | "remembered"> {
    if ((a.ok === undefined) === (a.refused === undefined)) return Promise.reject(new Error("exactly one of ok and refused"))
    if (a.type === TAKEN_TYPE) return Promise.reject(new Error(`${TAKEN_TYPE} is not a request type`))
    if (a.refused && NOT_OUTCOMES.has(a.refused.cause)) return Promise.resolve("not_an_outcome")
    const e: RememberedAnswer = { deviceId: a.deviceId, requestId: a.requestId, type: a.type, requestSha256: a.requestSha256, answeredAt: this.store.folder.clock.now() }
    if (a.ok !== undefined) e.ok = structuredClone(a.ok)
    else e.refused = structuredClone(a.refused!)
    return this.#keep(e, a.onlyInMemory ?? false)
  }

  /** The first result for a message id this device sent, if any. */
  messageTaken(deviceId: string, messageId: string): unknown | undefined {
    return this.#find({ deviceId, requestId: messageId, type: TAKEN_TYPE })?.ok
  }

  /** Records that a message id was taken, with its result. The first record stays. */
  rememberMessage(deviceId: string, messageId: string, result: unknown): Promise<"in_memory" | "remembered"> {
    const requestSha256 = createHash("sha256").update(messageId).digest("hex")
    return this.#keep({ deviceId, requestId: messageId, type: TAKEN_TYPE, requestSha256, answeredAt: this.store.folder.clock.now(), ok: structuredClone(result) }, false)
  }

  /** Forgets one answer: the page of a sign-in that is over or stood still for `SIGN_IN_PAGE_FOR`. */
  forget(deviceId: string, requestId: string): Promise<void> {
    const key = { deviceId, requestId, type: "" }
    keepWhere(this.#memory, (m) => !same(m.answer, key))
    return this.store.update((d) => keepWhere(d.answers, (a) => !same(a, key)))
  }

  /** Drops what a removed device had (no answer can be asked of it any more). */
  forgetDevice(deviceId: string): Promise<void> {
    keepWhere(this.#memory, (m) => m.answer.deviceId !== deviceId)
    return this.store.update((d) => keepWhere(d.answers, (a) => a.deviceId !== deviceId))
  }
}
