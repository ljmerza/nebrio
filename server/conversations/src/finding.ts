/**
 * Where a session's conversation is, the history, and the search over all conversations (PROTOCOL §6.2). What the agents keep is the
 * history: nothing of it is copied, and a conversation is there as long as its file is. The look-ups the server itself makes with an
 * agent are in none of the answers (SAFETY AS-34).
 */
import * as path from "node:path"
import type { HistoryItem, LookupResult, SearchHit, SessionMove } from "../../codec/src/index.ts"
import { rowName } from "./accounts.ts"
import { eachOf } from "./few.ts"
import { Glances } from "./glance.ts"
import { clean, shortText } from "./guard.ts"
import { confinedTo, folderIsThere } from "./inside.ts"
import { HISTORY_LIMITS, SHORT } from "./limits.ts"
import { findConversations, listConversations, type ListedConversation } from "./list.ts"
import type { Homes } from "./locate.ts"
import type { Clock, HiddenLookUps, KnownSessions } from "./ports.ts"
import type { ConversationAt, Said } from "./said.ts"
import { searchConversations } from "./search.ts"
import type { WentBack } from "./went-back.ts"

/** `not_yet`: the session is there and runs; its agent writes the file only with the first message. */
export type Located = { at: ConversationAt } | { refused: "gone" } | { refused: "not_yet" } | { refused: "moved"; moved: SessionMove }

export interface FinderOptions {
  homes: Homes
  sessions: KnownSessions
  lookUps?: HiddenLookUps
  clock: Clock
  /** Who went back through this server; the search leaves out what they left. */
  wentBack?: WentBack
  /** The calendar day of a moment, `YYYY-MM-DD`; absent: in the time zone this program runs in, the server's. */
  dayOf?: (at: number) => string
}

/** One day of `history.page`. `more`: how many conversations of that day aren't among `items`. */
export interface HistoryDay {
  day: string
  items: HistoryItem[]
  more?: number
}

const NAMELESS = "Unnamed conversation"

function dayHere(at: number): string {
  const d = new Date(at)
  const two = (n: number): string => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** How it ended, by what its own file says. A turn that never ended was cut off by a restart. */
function outcomeOf(said: Said): HistoryItem["outcome"] {
  if (said.turn.kind === "open") return "computer_went_down"
  if (said.turn.kind === "none") return "done"
  return said.turn.how === "wall" ? "failed" : said.turn.how
}

export class Finder {
  readonly #o: FinderOptions
  readonly #glances = new Glances()

  constructor(o: FinderOptions) {
    this.#o = o
  }

  #hidden(c: { id: string; at: ConversationAt }): boolean {
    return this.#o.lookUps?.has(c.id) === true || this.#o.lookUps?.has(c.at.sessionId) === true
  }

  /** The conversation the messages call `sessionId`, of either agent. */
  async #find(sessionId: string): Promise<ListedConversation | undefined> {
    const bare = sessionId.split("@")[0]!
    for (const agent of ["claude_code", "codex"] as const) {
      const found = (await findConversations(this.#o.homes, agent, bare)).find((c) => c.id === sessionId || (sessionId.includes("@") && `${bare}@${c.account?.accountId}` === sessionId))
      if (found) return this.#hidden(found) ? undefined : found
    }
    return undefined
  }

  /** On the list and not over: its file is still to come. */
  #runs(sessionId: string): boolean {
    const { sessions, lookUps } = this.#o
    const state = sessions.listed(sessionId)?.state
    if (state === undefined || lookUps?.has(sessionId)) return false
    return sessions.runsSince(sessionId) !== undefined || ("kind" in state && state.kind !== "at_rest")
  }

  /** For whoever reads a session's conversation. One that went on elsewhere is still read as long as its file is there. */
  async locate(sessionId: string): Promise<Located> {
    const found = await this.#find(sessionId)
    const moved = this.#o.sessions.movedTo(sessionId)
    if (moved && (!found || moved.old === "gone")) return { refused: "moved", moved }
    if (found) return { at: found.at }
    return { refused: this.#runs(sessionId) ? "not_yet" : "gone" }
  }

  /** Which agent's conversation it is, as the list or its file says. */
  async whichAgent(sessionId: string): Promise<ConversationAt["agent"] | undefined> {
    const listed = this.#o.sessions.listed(sessionId)?.agent
    if (listed === "claude_code" || listed === "codex") return listed as ConversationAt["agent"]
    return (await this.#find(sessionId))?.at.agent
  }

  async lookup(sessionId: string): Promise<LookupResult> {
    if (this.#o.lookUps?.has(sessionId)) return { kind: "gone" }
    const session = this.#o.sessions.listed(sessionId)
    if (session) return { kind: "listed", session }
    const moved = this.#o.sessions.movedTo(sessionId)
    if (moved) return { kind: "moved", moved }
    const found = await this.#find(sessionId)
    const item = found && (await this.#item(found))
    return item ? { kind: "history", item } : { kind: "gone" }
  }

  /**
   * `days` days on which something ended, the newest first, from before `beforeDay`. Days without any are passed over: a page that holds
   * none would leave the app without a day to go on from. It stops at a whole day before `HISTORY_LIMITS.maxBytes`; the first day comes
   * whatever its size, or nobody would ever get past it.
   */
  async history(days: number, beforeDay?: string): Promise<{ days: HistoryDay[]; reachedStart: boolean }> {
    const dayOf = this.#o.dayOf ?? dayHere
    const { sessions } = this.#o
    const over = (await listConversations(this.#o.homes)).filter((c) => !this.#hidden(c) && !sessions.listed(c.id) && sessions.movedTo(c.id)?.old !== "gone")
    const ofEachDay = Map.groupBy(over, (c) => dayOf(c.lastWrittenAt))
    const all = [...ofEachDay.keys()].filter((day) => beforeDay === undefined || day < beforeDay).sort().reverse()
    const out: HistoryDay[] = []
    let bytes = Buffer.byteLength(JSON.stringify({ days: [], reachedStart: false }))
    for (const day of all.slice(0, days)) {
      const ended = ofEachDay.get(day)!
      const items = (await eachOf(ended.slice(0, HISTORY_LIMITS.itemsPerDay), HISTORY_LIMITS.atOnce, (c) => this.#item(c))).filter((i) => i !== undefined)
      const more = ended.length - HISTORY_LIMITS.itemsPerDay
      const one: HistoryDay = { day, items, ...(more > 0 ? { more } : {}) }
      const size = Buffer.byteLength(JSON.stringify(one)) + 1 // the comma behind it
      if (out.length && bytes + size > HISTORY_LIMITS.maxBytes) break
      bytes += size
      out.push(one)
    }
    return { days: out, reachedStart: out.length === all.length }
  }

  async search(query: string): Promise<{ hits: SearchHit[]; incomplete: boolean }> {
    const all = (await listConversations(this.#o.homes)).filter((c) => !this.#hidden(c))
    const byPath = new Map(all.map((c) => [c.at.path, c]))
    return searchConversations(
      all.map((c) => ({ at: c.at, id: c.id, ...(c.twin && c.account ? { account: c.account.name } : {}) })),
      query,
      async ({ at }) => {
        const c = byPath.get(at.path)!
        const said = await this.#glances.of(at, c.bytes, c.lastWrittenAt)
        return { name: this.#nameOf(c, said), project: path.basename(this.#folderOf(c, said)) }
      },
      { clock: this.#o.clock, wentBack: this.#o.wentBack },
    )
  }

  #nameOf(c: ListedConversation, said: Said | null): string {
    const kept = this.#o.sessions.kept(c.id)
    const listed = this.#o.sessions.listed(c.id)?.name.text.text
    return kept?.name ?? listed ?? said?.title?.text ?? kept?.task ?? said?.firstMessage ?? said?.openedWith ?? NAMELESS
  }
  #folderOf(c: ListedConversation, said: Said | null): string {
    return this.#o.sessions.kept(c.id)?.folder ?? said?.folder ?? ""
  }

  /** Who started it, by name. Undefined: nobody did as far as is known, or its conversation was deleted. */
  async #starterOf(sessionId: string): Promise<HistoryItem["starter"]> {
    const id = this.#o.sessions.starterOf(sessionId)
    if (id === undefined) return undefined
    const listed = this.#o.sessions.listed(id)
    if (listed) return { sessionId: id, name: listed.name.text }
    const c = await this.#find(id)
    const said = c && (await this.#glances.of(c.at, c.bytes, c.lastWrittenAt))
    return c && said ? { sessionId: c.id, name: rowName(this.#nameOf(c, said), c.twin ? c.account?.name : undefined) } : undefined
  }

  async #item(c: ListedConversation): Promise<HistoryItem | undefined> {
    const said = await this.#glances.of(c.at, c.bytes, c.lastWrittenAt)
    if (!said) return undefined
    const kept = this.#o.sessions.kept(c.id)
    const folder = this.#folderOf(c, said)
    const starter = await this.#starterOf(c.id)
    // A folder only a container names isn't asked for on this computer.
    const ours = kept?.folder !== undefined || confinedTo(c.at.path) === null
    return {
      sessionId: c.id,
      agent: c.at.agent,
      name: rowName(this.#nameOf(c, said), c.twin ? c.account?.name : undefined),
      project: { folder: clean(folder).text, name: shortText(path.basename(folder), SHORT.name).text },
      endedAt: c.lastWrittenAt,
      ...(said.lastWords ? { lastWords: shortText(said.lastWords.text, SHORT.lastWords) } : {}),
      outcome: kept?.outcome ?? outcomeOf(said),
      folderAway: !(ours && folder !== "" && (await folderIsThere(folder))),
      ...(starter ? { starter } : {}),
    }
  }
}
