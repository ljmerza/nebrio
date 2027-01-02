/**
 * Codex's asks that wait for an answer: handed to the desk once each, answered once, and gone as soon as Codex waits no more. Codex sends the open ones
 * again after each new connection, under new ids; so an ask is known by what it is about, and an answer given while nothing could be sent goes out then.
 *
 * Codex waits as long as it takes, and so does this: no clock ends an ask. What isn't understood is never shown. On the shared server it gets no
 * answer from here: every client there is sent the same request and the first answer settles it for all, and nobody has recorded whether an
 * error is such an answer (recorded). Said nothing, the person's own terminal can still answer; said wrongly, it might no longer be asked.
 * A private server has this one client, so nobody is left to wait for and it is refused at once.
 */
import { METHOD_MAX, RESEND_GRACE_MS } from "../numbers.ts"
import type { AgentAsk, AgentReply, Desk } from "../ports.ts"
import { quietly, realTimer } from "../small.ts"
import { mapRequest, NOT_ASKS, type MappedAsk } from "./asks.ts"
import type { WhatWentWrong, Connected } from "./link.ts"
import type { RpcId, ServerRequest } from "./rpc.ts"
import { NOT_SUPPORTED } from "./words.ts"

export interface OpenAsksOptions {
  desk: Desk
  now: () => number
  /** Until one that wasn't sent again after a new connection counts as settled elsewhere. */
  resendGraceMs?: number
  report(p: WhatWentWrong): void
}

/** What an ask needs of the session it is asked in. */
export interface AsksSessions {
  /** The connection it is on now; undefined: none, or it isn't held any more. */
  connection(sessionId: string): Connected | undefined
  item(threadId: string, itemId: string, sessionId: string): Record<string, unknown> | undefined
  /** Puts words into the turn that runs. */
  intoTurn(sessionId: string, words: string): void
  /** Has the turn stopped, by the person's word. */
  stop(sessionId: string): void
}

interface OpenAsk {
  readonly sessionId: string
  readonly key: string
  mapped?: MappedAsk
  turnId?: string
  /** Codex's id for it, on the connection of this round. */
  rpcId: RpcId
  round: number
  told?: ReturnType<Desk["agentAsked"]>
  reply?: AgentReply
  sent: boolean
  /** Ends the wait for Codex to send it again. */
  grace?: () => void
}

export class OpenAsks {
  readonly #o: OpenAsksOptions
  readonly #sessions: AsksSessions
  readonly #open = new Set<OpenAsk>()

  constructor(o: OpenAsksOptions, sessions: AsksSessions) {
    this.#o = o
    this.#sessions = sessions
  }

  /** Whether one waits in this session. */
  in(sessionId: string): boolean {
    return this.#of(sessionId).length > 0
  }

  #of(sessionId: string): OpenAsk[] {
    return [...this.#open].filter((a) => a.sessionId === sessionId)
  }

  /** Codex asks something. `whose`: the session, and its helper when that asks; undefined: none that is held here. */
  asked(c: Connected, r: ServerRequest, whose: { sessionId: string; helperId?: string } | undefined): void {
    if (!whose || NOT_ASKS.has(r.method)) return void this.#notOurs(c, r.id)
    const { sessionId, helperId } = whose
    const mapped = mapRequest(r, { item: (threadId, itemId) => this.#sessions.item(threadId, itemId, sessionId) })
    const key = mapped?.key ?? JSON.stringify([r.method, sessionId, r.params.itemId ?? r.id])
    const again = this.#again(sessionId, key, c.round, r.id)
    if (again) {
      Object.assign(again, { rpcId: r.id, round: c.round }, mapped && { mapped })
      again.grace?.()
      if (again.reply && !again.sent) this.#answer(again, again.reply)
      return
    }
    const at = mapped?.startedAtMs ?? this.#o.now()
    const turnId = mapped?.turnId ?? (typeof r.params.turnId === "string" ? r.params.turnId : undefined)
    const a: OpenAsk = { sessionId, key, mapped, turnId, rpcId: r.id, round: c.round, sent: false }
    if (!mapped) {
      this.#o.report({ kind: "codex_ask_not_understood", method: r.method.replace(/[^\w/]/g, "").slice(0, METHOD_MAX) || "other" })
      if (this.#notOurs(c, r.id)) return
    }
    this.#open.add(a)
    if (!mapped) return
    const ask = { agent: "codex", sessionId, callId: mapped.callId, at, ...(helperId !== undefined ? { helperId } : {}), ...mapped.body } as AgentAsk
    // Where the desk fails it still stands in Codex, for its own window.
    quietly(() => {
      a.told = this.#o.desk.agentAsked(ask, (reply) => {
        if (!this.#open.has(a) || a.reply) return
        a.reply = reply
        this.#answer(a, reply)
      })
    })
  }

  /** Refuses at once what nobody else can answer. */
  #notOurs(c: Connected, id: RpcId): boolean {
    if (c.mode !== "private") return false
    c.conn.respondError(id, NOT_SUPPORTED.code, NOT_SUPPORTED.message)
    return true
  }

  /** The one that Codex sends again with this. Two can be about the same (an MCP server asks twice in the same words): on one connection their ids tell them apart. */
  #again(sessionId: string, key: string, round: number, id: RpcId): OpenAsk | undefined {
    const same = this.#of(sessionId).filter((a) => a.key === key)
    return same.find((a) => a.rpcId === id) ?? same.find((a) => a.round !== round)
  }

  #answer(a: OpenAsk, reply: AgentReply): void {
    const c = this.#sessions.connection(a.sessionId)
    // Without a connection, or before Codex has asked again on the new one: it is sent then.
    if (!c || c.round !== a.round || !a.mapped || !c.conn.respond(a.rpcId, a.mapped.answer(reply))) return
    a.sent = true
    const words = a.mapped.wordsAfterRefusal(reply)
    if (words !== undefined) this.#sessions.intoTurn(a.sessionId, words)
    if (reply.kind === "cancel") this.#sessions.stop(a.sessionId)
  }

  /** Codex says that a request is settled, from here or by another client. */
  resolved(round: number, id: RpcId): void {
    for (const a of [...this.#open]) if (a.round === round && a.rpcId === id) this.#drop(a, "agent")
  }

  /** The session is on a new connection. What Codex doesn't send again soon was settled while nobody listened. */
  joinedAgain(sessionId: string, round: number): void {
    for (const a of this.#of(sessionId)) {
      if (a.round === round) continue
      a.grace?.()
      a.grace = realTimer.after(this.#o.resendGraceMs ?? RESEND_GRACE_MS, () => {
        if (a.round !== this.#sessions.connection(sessionId)?.round) this.#drop(a, "agent")
      })
    }
  }

  /** A turn has ended, and what it asked with it; without its id, whichever it was. */
  turnEnded(sessionId: string, turnId: string | undefined): void {
    for (const a of this.#of(sessionId)) if (turnId === undefined || a.turnId === undefined || a.turnId === turnId) this.#drop(a, "turn_ended")
  }

  /** The session has gone; without one, all of them. */
  gone(sessionId?: string): void {
    for (const a of sessionId === undefined ? [...this.#open] : this.#of(sessionId)) this.#drop(a, "agent")
  }

  #drop(a: OpenAsk, how: "agent" | "turn_ended"): void {
    if (!this.#open.delete(a)) return
    a.grace?.()
    // One answered from here needs no word.
    if (!a.sent) quietly(() => a.told?.gone(how))
  }
}
