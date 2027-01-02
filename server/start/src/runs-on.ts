/**
 * What a session of Claude Code is to run on, in one place for every way to begin or go on (PROTOCOL §11.21): which entry of the list is meant, what is
 * refused of it, and the yes it takes. What the session is then given is the accounts' to say (`Launcher.given`).
 */
import type { Question } from "../../codec/src/index.ts"
import { ISOLATED_SIGN_IN } from "../../codec/src/index.ts"
import type { Whose } from "./accounts.ts"
import { refuse, type Core, type Refusal } from "./core.ts"
import type { Agent, Entry, GivenAsked, Known, Provider } from "./ports.ts"
import { SAYS } from "./says.ts"

/** What a request names; at most one of them (the codec sees to that). */
export interface Named {
  runsOn?: string | undefined
  providerId?: string | undefined
}
export interface On {
  /** Null: a subscription, or the isolated sessions' own sign-in. */
  provider: Provider | null
  /** For `Launcher.given`. */
  asked: GivenAsked
  questions: Question[]
}

export class RunsOnChoice {
  readonly #c: Core
  readonly #whose: Whose

  constructor(c: Core, whose: Whose) {
    this.#c = c
    this.#whose = whose
  }

  /** For a new session outside a container. `usual`: what it is without a word. */
  forStart(agent: Agent, named: Named, model: string | undefined, usual: "for_new" | "subscription" = "for_new"): On | Refusal {
    const { accounts } = this.#c.o
    if (agent === "codex") return this.#codex(named) ?? { provider: null, asked: {}, questions: [] }
    if (named.providerId !== undefined) return named.providerId === "subscription" ? { provider: null, asked: {}, questions: [] } : this.#provider(named.providerId, "providerId", model)
    if (named.runsOn === undefined) {
      const forNew = usual === "for_new" ? accounts.forNew() : undefined
      return forNew !== undefined && this.#c.o.providers.get(forNew) ? this.#provider(forNew, "runsOn", model) : { provider: null, asked: {}, questions: [] }
    }
    if (named.runsOn === ISOLATED_SIGN_IN) return refuse("invalid", SAYS.onlyIsolated, "no", { field: "runsOn" })
    const entry = this.entry(named.runsOn)
    if ("refused" in entry) return entry
    if (!entry.isSubscription) return this.#provider(entry.entryId, "runsOn", model)
    return this.#signedOut(entry) ?? { provider: null, asked: { runsOn: entry.entryId }, questions: [] }
  }

  /** For an isolated one: without a word, its own sign-in. The id of a provider, or undefined. */
  forIsolated(agent: Agent, named: Named): { providerId: string | undefined } | Refusal {
    const { runsOn, providerId } = named
    if (agent === "codex") return this.#codex({ runsOn: runsOn === ISOLATED_SIGN_IN ? undefined : runsOn, providerId }) ?? { providerId: undefined }
    if (runsOn === undefined) return { providerId: providerId === "subscription" ? undefined : providerId }
    if (runsOn === ISOLATED_SIGN_IN) return { providerId: undefined }
    const entry = this.entry(runsOn)
    if ("refused" in entry) return entry
    return entry.isolated.possible ? { providerId: entry.entryId } : refuse("forbidden", entry.isolated.says, "no", { field: "runsOn" })
  }

  /** The yes for one that charges. */
  paid(provider: Provider, model: string | undefined): Question[] {
    return provider.charges && !provider.isFree(model) ? [{ kind: "paid_provider", says: SAYS.paidProvider(provider.name) }] : []
  }
  #provider(id: string, field: "providerId" | "runsOn", model: string | undefined): On | Refusal {
    const provider = this.#c.o.providers.get(id)
    if (!provider) return refuse(field === "runsOn" ? "gone" : "machine_cannot", SAYS.noProvider, "no", { field })
    return { provider, asked: { providerId: id }, questions: this.paid(provider, model) }
  }
  #codex(named: Named): Refusal | null {
    if (named.runsOn !== undefined) return refuse("invalid", SAYS.onlyClaudeRunsOn, "no", { field: "runsOn" })
    return named.providerId !== undefined && named.providerId !== "subscription" ? refuse("invalid", SAYS.onlyClaudeProviders, "no", { field: "providerId" }) : null
  }

  entry(id: string): Entry | Refusal {
    return this.#c.o.accounts.entry(id) ?? refuse("gone", SAYS.entryGone(this.#c.o.providers.nameOf(id) ?? this.#c.o.accounts.folders("claude_code").find((f) => f.accountId === id)?.name), "no", { field: "runsOn" })
  }
  #signedOut(e: Entry): Refusal | null {
    return e.state === "signed_out" ? refuse("invalid", SAYS.entrySignedOut(e.name), "no", { field: "runsOn" }) : null
  }
  /** One a session could go on with, as far as the list knows. */
  takes(id: string): Entry | Refusal {
    const e = this.entry(id)
    return "refused" in e ? e : (this.#signedOut(e) ?? e)
  }

  /** The entry a session runs on; undefined: that isn't known. */
  of(id: string, known: Known | undefined): string | undefined {
    const provider = this.#whose.providerId(id, known)
    if (provider !== undefined) return provider
    return this.#whose.hasNone(id, known) === "isolated" ? ISOLATED_SIGN_IN : this.#whose.id(id, "claude_code", known)
  }
  /** What it is called, for the sentence that says from what to what. */
  nameOf(entryId: string | undefined): string {
    if (entryId === ISOLATED_SIGN_IN) return SAYS.isolatedSignIn
    if (entryId === undefined) return ""
    return this.#c.o.accounts.entry(entryId)?.name ?? this.#c.o.providers.nameOf(entryId) ?? this.#c.o.accounts.folders("claude_code").find((f) => f.accountId === entryId)?.name ?? ""
  }
}
