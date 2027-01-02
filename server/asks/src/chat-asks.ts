/**
 * What the chat can't read in the agent's files about asks. Questions and plans stand in them: the chat names those by the agent's own call,
 * `call-<callId>`, and learns here who settled one (`settledBy`) and whether it is still open on the agent's own screen (`stillOpen`). One whose
 * call isn't certain is said nothing of: the chat then shows what the file does. Asks about tools, and for work outside, are the server's own:
 * their entries are made here, by the ask's own id, where the conversation stood when it was asked.
 *
 * - `settledBy` fits server/conversations' `ConversationFiles` and `Chats`. All of this is in memory: after a restart the file's word stands, and the
 *   entries made here are gone.
 * - `withAsks` stands around server/conversations' chat requests: it marks the entries that pass, puts its own among them, and sends an update of
 *   its own when something of that changes. The numbers of the updates stay without a gap: every one of its own moves those after it by one, and a
 *   cursor coming in is counted back.
 */
import type { Ask, AskSettlement, ChatEntry, ConversationRef, ShortText } from "../../codec/src/index.ts"
import { CHAT_LIMITS, ORDER_PER_LINE } from "../../conversations/src/index.ts"
import type { Channel, Handlers, RequestContext } from "../../live/src/core.ts"
import { CHAT_PLACES_MAX, CHAT_SETTLED_MAX } from "./numbers.ts"

/** What `withAsks` needs to know. */
export interface StillOpen {
  stillOpen(askId: string): boolean
  onChange(fn: (askId: string) => void): () => void
  /** The asks whose entries aren't in the agent's files: one of them, and those of a conversation in the order they were asked. */
  own?(askId: string): OwnAsk | undefined
  ownIn?(c: ConversationRef): OwnAsk[]
}

export interface OwnAsk {
  askId: string
  sessionId: string
  helperId?: string
  kind: "outside" | "tool"
  short: ShortText
  at: number
  settled?: AskSettlement
}

export class ChatAsks implements StillOpen {
  readonly #settled = new Map<string, { by: AskSettlement["by"]; deviceName?: string }>()
  readonly #open = new Set<string>()
  readonly #listeners = new Set<(askId: string) => void>()
  readonly #own = new Map<string, OwnAsk>()

  own = (askId: string): OwnAsk | undefined => this.#own.get(askId)

  ownIn = (c: ConversationRef): OwnAsk[] => [...this.#own.values()].filter((a) => a.sessionId === c.sessionId && a.helperId === c.helperId)

  opened(ask: Ask): void {
    if (ask.kind !== "tool" && ask.kind !== "outside") return
    this.#own.set(ask.id, { askId: ask.id, sessionId: ask.sessionId, ...(ask.helper ? { helperId: ask.helper.id } : {}), kind: ask.kind, short: ask.short, at: ask.openedAt })
    if (this.#own.size > CHAT_SETTLED_MAX) this.#own.delete(this.#own.keys().next().value!)
    // The gate's question stands on the agent's own screen from its first moment.
    if (ask.kind === "outside") this.#open.add(ask.id)
    this.#changed(ask.id)
  }

  /** Who settled an ask of the chat, as every device is told it; undefined: not known here. */
  settledBy = (askId: string): { by: AskSettlement["by"]; deviceName?: string } | undefined => this.#settled.get(askId)

  stillOpen = (askId: string): boolean => this.#open.has(askId)

  onChange = (fn: (askId: string) => void): (() => void) => {
    this.#listeners.add(fn)
    return () => this.#listeners.delete(fn)
  }

  /** The agent's own screen has this question, and it waits for the answer there. */
  left(id: string): void {
    this.#set(id, true)
  }

  settled(id: string, s: AskSettlement): void {
    const own = this.#own.get(id)
    if (own) {
      own.settled = s.by === "this_device" ? { ...s, by: "other_device" } : s
      this.#open.delete(id)
      return this.#changed(id)
    }
    // `gone`: it went without an answer that was seen here. The file says what came of it.
    if (s.outcome !== "gone") {
      const device = s.by === "this_device" || s.by === "other_device"
      this.#settled.delete(id)
      this.#settled.set(id, { by: device ? "other_device" : s.by, ...(device && s.deviceName !== undefined ? { deviceName: s.deviceName } : {}) })
      if (this.#settled.size > CHAT_SETTLED_MAX) this.#settled.delete(this.#settled.keys().next().value!)
    }
    this.#set(id, false)
  }

  #set(id: string, on: boolean): void {
    if (this.#open.has(id) === on) return
    if (on) this.#open.add(id)
    else this.#open.delete(id)
    this.#changed(id)
  }

  #changed(id: string): void {
    for (const fn of [...this.#listeners]) fn(id)
  }
}

/** How the chat names the ask about a call of the agent's. */
export const chatId = (callId: string): string => `call-${callId}`

type AskEntry = Extract<ChatEntry, { kind: "ask" }>
interface Update {
  type: "chat_update"
  conversation: ConversationRef
  epoch: string
  revision: number
  upserts: ChatEntry[]
  removed: string[]
  appends: { id: string; from: number; text: string }[]
}

/** One connection following one conversation. Until its follow is answered, what comes waits here with the number it will have. */
interface Follower {
  channel: Channel
  waiting: Update[] | undefined
}

/** One conversation: the reader's count of its updates, and where between them this put its own. */
interface Place {
  conversation: ConversationRef
  epoch: string | undefined
  /** The reader's last number known here: exact while somebody follows. */
  revision: number
  /** For each update of its own, the reader's number it came after, and the ask it was about. */
  own: { after: number; askId: string }[]
  /** Where its own entries stand. */
  placed: Map<string, number>
  /** The highest place of the reader's entries known here. */
  last: number
  /** Questions seen in it and not settled, as last seen. */
  asks: Map<string, AskEntry>
  followers: Set<Follower>
}

/** Where in a line's thousand its own entries begin: behind every block a line has. */
const OWN_FROM = ORDER_PER_LINE - 100

type ChatRequests = Pick<Handlers, "chat.follow" | "chat.page" | "chat.unfollow">

/** server/conversations' chat requests, with `stillOpen` as it is and the entries that aren't in the agent's files. */
export function withAsks<H extends ChatRequests>(inner: H, asks: StillOpen): H {
  const places = new Map<string, Place>()

  /** Updates made here: of an epoch that is over they say nothing. */
  const ownUpdates = new WeakSet<Update>()

  const marked = (e: ChatEntry): ChatEntry => {
    if (e.kind !== "ask") return e
    const a = e as AskEntry
    const stillOpen = a.settled === undefined && asks.stillOpen(a.askId)
    return a.stillOpen === stillOpen ? a : { ...a, stillOpen }
  }
  const learn = (p: Place, entries: readonly ChatEntry[], removed: readonly string[] = []) => {
    for (const id of removed) p.asks.delete(id)
    for (const e of entries) {
      p.last = Math.max(p.last, e.order)
      if (e.kind !== "ask") continue
      if ((e as AskEntry).settled === undefined) p.asks.set(e.id, e as AskEntry)
      else p.asks.delete(e.id)
    }
  }
  /** How many of its own updates came before the reader's update `revision`, or `andAfter` it but before the next. */
  const ownBefore = (p: Place, revision: number, andAfter: boolean) => p.own.filter(({ after }) => (andAfter ? after <= revision : after < revision)).length
  const begin = (p: Place, epoch: string) => {
    p.epoch = epoch
    p.revision = 0
    p.own = []
    p.placed.clear()
    p.last = 0
    p.asks.clear()
  }
  /** Its own entry stands behind the line the conversation had come to; once it stands somewhere it stays there. */
  const placeBehind = (p: Place, askId: string, order: number): number => {
    const line = Math.floor(order / ORDER_PER_LINE) * ORDER_PER_LINE
    const taken = new Set(p.placed.values())
    let at = line + OWN_FROM
    while (taken.has(at) && at < line + ORDER_PER_LINE - 1) at++
    p.placed.set(askId, at)
    return at
  }
  const entryOf = (a: OwnAsk, order: number): ChatEntry =>
    ({ id: a.askId, order, at: a.at, kind: "ask", askId: a.askId, askKind: a.kind, short: a.short, ...(a.settled ? { settled: a.settled } : {}), stillOpen: a.settled === undefined && asks.stillOpen(a.askId) })
  /** Its own entries among a page of the reader's: those asked after the page's first entry, and before the entries that `before` begins. */
  const ownAmong = (p: Place, entries: readonly ChatEntry[], reachedStart: boolean, before = Infinity): ChatEntry[] => {
    const from = reachedStart ? 0 : (entries[0]?.order ?? Infinity)
    const out: ChatEntry[] = []
    for (const a of asks.ownIn?.(p.conversation) ?? []) {
      let order = p.placed.get(a.askId)
      if (order === undefined) {
        const behind = entries.findLast((e) => e.at !== undefined && e.at <= a.at)?.order ?? (reachedStart ? 0 : undefined)
        if (behind === undefined) continue
        order = placeBehind(p, a.askId, behind)
      }
      if (order >= from && order < before) out.push(entryOf(a, order))
    }
    return out
  }
  const byOrder = (x: ChatEntry, y: ChatEntry) => x.order - y.order
  const send = (f: Follower, u: Update) => {
    if (f.waiting) f.waiting.push(u)
    else f.channel.send({ ...u, upserts: u.upserts.map(marked) } as unknown as Parameters<Channel["send"]>[0])
  }

  asks.onChange((askId) => {
    for (const p of places.values()) {
      if (p.epoch === undefined) continue
      const own = asks.own?.(askId)
      let upserts: ChatEntry[]
      if (own) {
        if (own.sessionId !== p.conversation.sessionId || own.helperId !== p.conversation.helperId) continue
        // Counted though nobody looks: whoever comes back with a cursor gets what came after it.
        upserts = [entryOf(own, p.placed.get(askId) ?? placeBehind(p, askId, p.last))]
      } else {
        upserts = [...p.asks.values()].filter((e) => e.askId === askId)
        // Nobody has the conversation open: whoever comes back gets its open questions with the answer.
        if (upserts.length === 0 || ![...p.followers].some((f) => !f.waiting)) continue
      }
      p.own.push({ after: p.revision, askId })
      const u: Update = { type: "chat_update", conversation: p.conversation, epoch: p.epoch, revision: p.revision + p.own.length, upserts, removed: [], appends: [] }
      ownUpdates.add(u)
      for (const f of [...p.followers]) send(f, u)
    }
  })

  const placeOf = (c: ConversationRef): Place => {
    const key = `${c.sessionId}/${c.helperId ?? ""}`
    const p = places.get(key) ?? { conversation: c, epoch: undefined, revision: 0, own: [], placed: new Map(), last: 0, asks: new Map(), followers: new Set() }
    places.delete(key)
    places.set(key, p)
    if (places.size > CHAT_PLACES_MAX) {
      // One with updates of its own stays: without its count a cursor couldn't be read.
      for (const [k, x] of places) if (x !== p && x.followers.size === 0 && x.own.length === 0) return places.delete(k), p
    }
    return p
  }

  const follow = inner["chat.follow"]!
  const page = inner["chat.page"]!
  return {
    ...inner,
    "chat.follow": async (req, ctx) => {
      const p = placeOf(req.conversation)
      let mine: Follower | undefined
      const through: RequestContext = new Proxy(ctx, {
        get(t, k) {
          if (k !== "follow") {
            const v = Reflect.get(t, k, t) as unknown
            return typeof v === "function" ? v.bind(t) : v
          }
          return (key: string): Channel => {
            const channel = t.follow(key)
            const f: Follower = { channel, waiting: [] }
            mine = f
            p.followers.add(f)
            channel.onEnd(() => p.followers.delete(f))
            return new Proxy(channel, {
              get(c, k2) {
                if (k2 === "send") {
                  return (u: Update) => {
                    if (u.epoch !== p.epoch) begin(p, u.epoch)
                    if (u.revision > p.revision) {
                      p.revision = u.revision
                      learn(p, u.upserts, u.removed)
                    }
                    send(f, { ...u, revision: u.revision + ownBefore(p, u.revision, false) })
                  }
                }
                const v = Reflect.get(c, k2, c) as unknown
                return typeof v === "function" ? v.bind(c) : v
              },
            })
          }
        },
      })
      const { cursor } = req
      const ofCursor = cursor?.epoch === p.epoch
      const counted = cursor && cursor.epoch === p.epoch ? { ...cursor, revision: cursor.revision - p.own.filter(({ after }, i) => after + i + 1 <= cursor.revision).length } : cursor
      const r = await follow(counted ? { ...req, cursor: counted } : req, through)
      if (!r.ok || !mine) {
        if (mine) p.followers.delete(mine)
        return r
      }
      const a = r.ok
      const waited = (mine.waiting ?? []).filter((u) => !ownUpdates.has(u) || u.epoch === a.epoch)
      // Read anew since this was answered: the app hears of the new epoch next, and follows again.
      const old = waited.some((u) => u.epoch !== a.epoch)
      if (!old) {
        if (a.epoch !== p.epoch) begin(p, a.epoch)
        // What came after the answer was made is known already, and newer.
        const newer = new Set(waited.flatMap((u) => [...u.upserts.map((e) => e.id), ...u.removed]))
        learn(p, a.entries.filter((e) => !newer.has(e.id)), a.removed.filter((id) => !newer.has(id)))
        p.revision = Math.max(p.revision, a.revision)
      }
      const revision = old ? a.revision : a.revision + ownBefore(p, a.revision, true)
      const entries = new Map(a.entries.map((e) => [e.id, marked(e)] as const))
      if (!a.reset && !old) {
        // What changed about the open questions while this app was away is in no count of the reader's.
        for (const e of p.asks.values()) if (!entries.has(e.id)) entries.set(e.id, marked(e))
        for (const [i, { after, askId }] of p.own.entries()) {
          const own = ofCursor && after + i + 1 > cursor!.revision ? asks.own?.(askId) : undefined
          if (own) entries.set(askId, entryOf(own, p.placed.get(askId)!))
        }
      }
      if (a.reset && !old) for (const e of ownAmong(p, a.entries, a.reachedStart)) entries.set(e.id, e)
      mine.waiting = undefined
      for (const u of waited) if (u.epoch !== a.epoch || (!old && u.revision > revision)) send(mine, u)
      const all = [...entries.values()].sort(byOrder)
      // More than an app takes: the oldest wait for the page before.
      const cut = a.reset && all.length > CHAT_LIMITS.maxFollowEntries
      return { ok: { ...a, revision, entries: cut ? all.slice(-CHAT_LIMITS.maxFollowEntries) : all, reachedStart: a.reachedStart && !cut } }
    },
    "chat.page": async (req, ctx) => {
      const r = await page(req, ctx)
      if (!r.ok) return r
      const p = places.get(`${req.conversation.sessionId}/${req.conversation.helperId ?? ""}`)
      // An older question further up, still open: known from here on. One known already may be newer than this page.
      if (p?.epoch !== undefined) for (const e of r.ok.entries) if (e.kind === "ask" && (e as AskEntry).settled === undefined && !p.asks.has(e.id)) p.asks.set(e.id, e as AskEntry)
      const all = [...r.ok.entries.map(marked), ...(p?.epoch !== undefined ? ownAmong(p, r.ok.entries, r.ok.reachedStart, req.before) : [])].sort(byOrder)
      const cut = all.length > req.limit
      return { ok: { ...r.ok, entries: cut ? all.slice(-req.limit) : all, reachedStart: r.ok.reachedStart && !cut } }
    },
  }
}
