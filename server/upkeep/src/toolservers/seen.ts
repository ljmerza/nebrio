/**
 * What this server was last told of MCP servers, in memory only: by a running session when somebody looked (`state`,
 * `tools`), and by a sign-in or sign-out that worked (`signedIn`). Never a sign-in's own data.
 *
 * A state is news for a while; after that the page says only what the files say.
 */
import type { ToolServerItem } from "../../../codec/src/index.ts"
import { TOOL_STATE_FOR_MS } from "../numbers.ts"
import type { AgentKind, Clock } from "../ports.ts"

/** Every MCP server of ten accounts in ten folders, at five each: more than a person looks at while any of it is news. */
const KEPT_MOST = 10 * 10 * 5

interface Told {
  at: number
  state?: ToolServerItem["state"]
  tools?: ToolServerItem["tools"]
  signedIn?: boolean
}

export class Seen {
  readonly #clock: Clock
  readonly #told = new Map<string, Told>()

  constructor(clock: Clock) {
    this.#clock = clock
  }

  /** `accountId`: of an added account; what is known of one account's MCP server says nothing of another's. */
  #key(agent: AgentKind, name: string, folder: string | undefined, accountId: string | undefined): string {
    return JSON.stringify([agent, name, folder ?? null, accountId ?? null])
  }

  /** What a session said; `needs_sign_in` also says it isn't signed in. */
  told(agent: AgentKind, name: string, folder: string, t: { state: ToolServerItem["state"]; tools: ToolServerItem["tools"]; signedIn?: boolean }, accountId?: string): void {
    const signedIn = t.signedIn ?? (t.state === "needs_sign_in" ? false : this.#told.get(this.#key(agent, name, folder, accountId))?.signedIn)
    this.#put(agent, name, folder, accountId, { at: this.#clock.now(), state: t.state, tools: t.tools, ...(signedIn !== undefined ? { signedIn } : {}) })
  }

  /** A sign-in or sign-out worked: what was seen before it no longer holds. */
  signed(agent: AgentKind, name: string, folder: string | undefined, signedIn: boolean, accountId?: string): void {
    for (const k of [...this.#told.keys()]) {
      const [a, n, , id] = JSON.parse(k) as [string, string, string | null, string | null]
      if (a === agent && n === name && id === (accountId ?? null)) this.#told.delete(k)
    }
    this.#put(agent, name, folder, accountId, { at: this.#clock.now(), signedIn })
  }

  of(agent: AgentKind, name: string, folder: string | undefined, accountId?: string): Omit<Told, "at"> | undefined {
    const t = this.#told.get(this.#key(agent, name, folder, accountId)) ?? this.#told.get(this.#key(agent, name, undefined, accountId))
    if (!t) return undefined
    const { at, ...rest } = t
    return this.#clock.now() - at <= TOOL_STATE_FOR_MS ? rest : t.signedIn !== undefined ? { signedIn: t.signedIn } : undefined
  }

  #put(agent: AgentKind, name: string, folder: string | undefined, accountId: string | undefined, t: Told): void {
    const k = this.#key(agent, name, folder, accountId)
    this.#told.delete(k)
    this.#told.set(k, t)
    // Bounded: the oldest goes.
    if (this.#told.size > KEPT_MOST) this.#told.delete(this.#told.keys().next().value!)
  }
}
