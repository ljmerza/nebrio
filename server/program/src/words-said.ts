/**
 * What a session's file says word for word, for those who must know it exactly: how often the person said these words (the typist, before and
 * after its Enter), the whole of the agent's last words, and which of the person's messages came from which app.
 */
import { createHash } from "node:crypto"
import { REMEMBERED_FOR, SENT_MESSAGES_MOST, type JsonStore } from "../../storage/src/index.ts"
import { ConversationReader } from "../../conversations/src/index.ts"
import type { ConversationAt, PersonFacts } from "../../conversations/src/index.ts"
import type { SentMessagesFile } from "../../../contract/ts/storage.ts"
import type { Handlers } from "../../live/src/index.ts"

const spaced = (words: string): string => words.replace(/\s+/g, " ").trim()

/** So many conversations are held read, so that a look after each key reads only what is new: a person types in one, and has a few open side by side. */
const READ_MOST = 8

export class PersonWords {
  readonly #read = new Map<string, { reader: ConversationReader; said: { text: string; at?: number }[] }>()

  /** 0 when there is no such file yet. `more`: something may follow the words, as a message's files do with Codex. */
  async times(at: ConversationAt, words: string, more = false): Promise<number> {
    const r = await this.#now(at)
    if (!r) return 0
    const meant = spaced(words)
    return [...r.said.map((s) => s.text), ...r.queued].filter((s) => s === meant || (more && s.startsWith(meant === "" ? "" : `${meant} `))).length
  }

  /** Where words given to the agent at `since` or later stand: its files' paths may follow them. */
  async where(at: ConversationAt, words: string, since: number): Promise<"neither" | "queued" | "said"> {
    const r = await this.#now(at)
    const meant = spaced(words)
    const same = (s: string): boolean => s === meant || s.startsWith(`${meant} `)
    if (r?.said.some((s) => (s.at === undefined || s.at + CLOCK_ROUNDING_MS >= since) && same(s.text))) return "said"
    return r?.queued.some(same) ? "queued" : "neither"
  }

  async #now(at: ConversationAt): Promise<{ said: { text: string; at?: number }[]; queued: string[] } | undefined> {
    let r = this.#read.get(at.path)
    this.#read.delete(at.path)
    if (!r) {
      const said: { text: string; at?: number }[] = []
      r = { said, reader: new ConversationReader(at, { keepEntries: false, tail: { pollMs: 0 }, reset: () => void (said.length = 0), personFacts: (text, at) => void said.push({ text: spaced(text), at }) as undefined }) }
    }
    this.#read.set(at.path, r)
    if (this.#read.size > READ_MOST) this.#read.delete(this.#read.keys().next().value!)
    await r.reader.readOnce()
    return r.reader.exists ? { said: r.said, queued: r.reader.said().queued.map((q) => spaced(q.text)) } : undefined
  }
}

export async function lastWords(at: ConversationAt): Promise<string | undefined> {
  const r = new ConversationReader(at, { keepEntries: false, tail: { pollMs: 0 } })
  await r.readOnce()
  return r.exists ? r.said().lastWords?.text : undefined
}

/** An agent's clock and ours are the same computer's; a file's time may still be rounded. */
const CLOCK_ROUNDING_MS = 1_000
/** As long as the message's id is known (`remembered.json`). */
const SENT_FOR_MS = REMEMBERED_FOR

type Sent = SentMessagesFile["sent"][number]
type Noted = { messageId: string; text: string; dictated?: boolean; attachments: readonly unknown[] }
const digestOf = (words: string): string => createHash("sha256").update(words).digest("hex")

/**
 * Which app a message in the chat came from, with its id, so that the app shows it once (PROTOCOL §6.5). The agent's file has only the words:
 * the latest message with the same words that was sent before them is the one. Kept over a restart, by the digests of the words alone.
 */
export class SentMessages {
  readonly #store: JsonStore<SentMessagesFile>
  readonly #sent: Sent[]
  readonly #now: () => number
  #written: Promise<void> = Promise.resolve()
  readonly #from: (deviceId: string) => "desktop" | "phone" | undefined

  constructor(o: { store: JsonStore<SentMessagesFile>; now(): number; from(deviceId: string): "desktop" | "phone" | undefined }) {
    this.#store = o.store
    this.#sent = structuredClone(o.store.get().sent) as Sent[]
    this.#now = o.now
    this.#from = o.from
  }

  /** Must be known before the agent writes them down, so before they are typed: resolves once it is on the disk. */
  note(m: Noted, deviceId: string): Promise<void> {
    const words = spaced(m.text)
    const digest = digestOf(words)
    if (this.#sent.some((s) => s.messageId === m.messageId && s.digest === digest)) return this.#written
    const from = this.#from(deviceId)
    this.#sent.push({ digest, length: words.length, at: this.#now(), messageId: m.messageId as Sent["messageId"], ...(from ? { from } : {}), ...(m.dictated ? { dictated: true } : {}), ...(m.attachments.length ? { attachments: structuredClone(m.attachments) as NonNullable<Sent["attachments"]> } : {}) })
    const old = this.#now() - SENT_FOR_MS
    while (this.#sent.length > SENT_MESSAGES_MOST || this.#sent[0]!.at < old) this.#sent.shift()
    const now = structuredClone(this.#sent)
    // The disk may refuse: then it is known until the server stops.
    return (this.#written = this.#store.update((d) => void (d.sent = now)).catch(() => {}))
  }

  noting(send: NonNullable<Handlers["message.send"]>): NonNullable<Handlers["message.send"]> {
    return (req, ctx) => {
      void this.note(req, ctx.deviceId)
      return send(req, ctx)
    }
  }

  /** A session's first message is one like any other. */
  notingFirst(start: NonNullable<Handlers["session.start"]>): NonNullable<Handlers["session.start"]> {
    return (req, ctx) => {
      if (req.firstMessage) void this.note(req.firstMessage, ctx.deviceId)
      return start(req, ctx)
    }
  }

  readonly facts = (text: string, at: number | undefined): PersonFacts | undefined => {
    const said = spaced(text)
    /** The digest of its beginning, for each length one of ours has: files' paths may follow the words. */
    const begins = new Map<number, string | null>()
    const digestTo = (length: number): string | null => {
      let d = begins.get(length)
      if (d === undefined) begins.set(length, (d = said.length === length || (length > 0 && said[length] === " ") ? digestOf(said.slice(0, length)) : null))
      return d
    }
    const s = this.#sent.findLast((x) => (at === undefined || x.at <= at + CLOCK_ROUNDING_MS) && digestTo(x.length) === x.digest)
    if (!s) return undefined
    return { messageId: s.messageId, length: s.length, ...(s.attachments ? { attachments: s.attachments } : {}), ...(s.from ? { from: s.from } : {}), ...(s.dictated ? { dictated: true } : {}) }
  }
}
