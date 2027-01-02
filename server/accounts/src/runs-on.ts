/**
 * What Claude Code runs on, as one list (PROTOCOL §11.21): worked out from the accounts of Claude Code and the providers each time one of them changes, and
 * kept nowhere. Which one new sessions start on is the accounts' (`newOn`, sealed). Nothing here moves a session or chooses for the person.
 */
import type { EntryKind, RunsOn, RunsOnEntry } from "../../codec/src/index.ts"
import type { ProviderEntry } from "../../storage/src/index.ts"
import type { AgentAccounts, Replied, Yes } from "./agent-accounts/service.ts"
import { kindOf, type Givens } from "./given.ts"
import type { Known, Picture } from "./ports.ts"
import type { Providers } from "./providers/index.ts"
import { ANTHROPIC, OPENROUTER, serviceOf } from "./providers/services.ts"
import * as SAYS from "./says.ts"
import type { KeptTrouble, Standing } from "./standing.ts"
import { sha256 } from "./util.ts"

const CLAUDE = "claude_code"

/** Who is paid for sessions on it, as far as it is known here. */
export function paidFor(kind: EntryKind, e?: Pick<ProviderEntry, "address" | "kind" | "serviceId">): string {
  const service = kind === "anthropic_key" ? ANTHROPIC : kind === "openrouter" ? OPENROUTER : kind === "service" && e ? kindOf(e).serviceId : undefined
  if (kind === "subscription") return SAYS.PAID_BY_SUBSCRIPTION
  if (kind === "own_setup") return SAYS.PAID_AS_SET_UP
  return serviceOf(service)?.paid ?? SAYS.paidAt(e?.address)
}
/** Who sees what is written, as far as it is known here. */
export function seenBy(kind: EntryKind, e?: Pick<ProviderEntry, "address" | "kind" | "serviceId">): string {
  const service = kind === "anthropic_key" || kind === "subscription" ? ANTHROPIC : kind === "openrouter" ? OPENROUTER : kind === "service" && e ? kindOf(e).serviceId : undefined
  if (kind === "own_setup") return SAYS.SEEN_AS_SET_UP
  return serviceOf(service)?.sees ?? SAYS.seenAt(e?.address)
}

const troubleSays = (t: KeptTrouble): string => t.says ?? SAYS.ACCOUNT_TROUBLE[t.trouble.kind as keyof typeof SAYS.ACCOUNT_TROUBLE] ?? SAYS.ACCOUNT_TROUBLE.wait

export interface RunsOnListOptions {
  accounts: AgentAccounts
  providers: Providers
  standing: Pick<Standing, "trouble">
  givens: Pick<Givens, "ownSetup">
  picture: Pick<Picture, "setRunsOn">
  sessions: () => readonly Known[]
  isRunning: (k: Known) => boolean
  deviceName: (deviceId: string) => string | undefined
}

export class RunsOnList {
  readonly #o: RunsOnListOptions
  #ownSetup = false
  #shown = ""
  #started = false

  constructor(o: RunsOnListOptions) {
    this.#o = o
  }

  /** How the usual folder is set up can change at the computer: looked at before the list is shown whole, and with each look at the accounts. */
  async look(): Promise<void> {
    this.#ownSetup = await this.#o.givens.ownSetup().catch(() => false)
    this.publish()
  }
  async start(): Promise<void> {
    this.#started = true
    await this.look()
  }
  stop(): void {
    this.#started = false
  }

  /** What new sessions start on: always something that is there. */
  forNew(): string {
    const { accounts, providers } = this.#o
    const id = accounts.newOn(CLAUDE)
    const p = id === undefined ? undefined : providers.get(id)
    return p && p.removedAt === undefined ? p.id : accounts.inUseId(CLAUDE)
  }

  /** Undefined: Claude Code isn't installed. */
  list(): RunsOn | undefined {
    const { accounts, providers, standing } = this.#o
    const of = accounts.list().find((a) => a.agent === CLAUDE)
    if (!of || (of.accounts.length === 0 && !of.canAdd.possible && of.canAdd.why === "not_installed")) return undefined
    const forNew = this.forNew()
    const subscriptions = of.accounts.map((a): RunsOnEntry => {
      const kind = a.usual && this.#ownSetup ? "own_setup" : "subscription"
      const trouble = a.inUse ? standing.trouble(CLAUDE) : undefined
      const stands: Pick<RunsOnEntry, "says" | "state"> =
        kind === "own_setup" ? { state: "ready", says: SAYS.SET_UP_BY_THEM }
          : a.state === "signed_out" || trouble?.trouble.kind === "sign_in" ? { state: "signed_out", says: a.says ?? SAYS.NOT_SIGNED_IN_TO_IT }
            : trouble ? { state: "trouble", says: troubleSays(trouble) }
              : a.state === "signed_in" ? { state: "ready", ...(a.says ? { says: a.says } : {}) } : { state: "not_known", says: a.says ?? SAYS.NOT_ASKED_YET }
      return { entryId: a.accountId, name: a.name, kind, paid: paidFor(kind), forNew: a.accountId === forNew, ...stands, running: a.running, isolated: { possible: false, says: SAYS.ISOLATED_OWN_SIGN_IN } }
    })
    const rest = providers.kept().map((e): RunsOnEntry => {
      const k = kindOf(e)
      const trouble = providers.trouble(e.id)
      return {
        entryId: e.id, name: e.name, ...k, paid: paidFor(k.kind, e), forNew: e.id === forNew,
        ...(trouble ? { state: "trouble" as const, says: trouble.says ?? SAYS.PROVIDER_TROUBLE[trouble.kind as keyof typeof SAYS.PROVIDER_TROUBLE] ?? SAYS.PROVIDER_TROUBLE.silent } : providers.untried(e.id) ? { state: "not_known" as const, says: SAYS.NOT_TRIED_YET } : { state: "ready" as const }),
        running: this.#running(e.id), isolated: e.address.startsWith("https:") ? { possible: true } : { possible: false, says: SAYS.ISOLATED_NEEDS_HTTPS },
      }
    }).sort((a, b) => a.name.localeCompare(b.name) || (a.entryId < b.entryId ? -1 : 1))
    const entries = [...subscriptions, ...rest]
    return { revision: `ro-${sha256(JSON.stringify([forNew, entries.map((e) => [e.entryId, e.name])])).slice(0, 16)}`, entries }
  }

  #running(providerId: string): number {
    return this.#o.sessions().filter((k) => k.summary.provider.id === providerId && this.#o.isRunning(k)).length
  }

  publish(deviceId?: string): void {
    if (!this.#started) return
    const list = this.list()
    const text = JSON.stringify(list ?? null)
    if (!list || text === this.#shown) return
    this.#shown = text
    this.#o.picture.setRunsOn(list, deviceId === undefined ? undefined : this.#o.deviceName(deviceId))
  }

  /** `runs_on.use`. A subscription becomes the one in use, as at `accounts.use`; something with a key stands beside it, and the one in use stays. */
  async use<R>(req: { entryId: string; basedOn: string; deviceId?: string }, yes: (q: { kind: "use_entry"; says: string; warning?: string }) => R | undefined): Promise<Replied<{ done: true; already: boolean; running: number }> | { ask: R }> {
    const { accounts, providers } = this.#o
    const now = this.list()
    const entry = now?.entries.find((e) => e.entryId === req.entryId)
    if (!now || !entry) return { refused: "gone", says: SAYS.entryGone(accounts.folders(CLAUDE).find((f) => f.accountId === req.entryId)?.name ?? providers.nameOf(req.entryId)), retry: "no" }
    const others = now.entries.filter((e) => e !== entry).reduce((n, e) => n + e.running, 0)
    if (entry.forNew) return { ok: { done: true, already: true, running: others } }
    if (now.revision !== req.basedOn) return { refused: "stale", says: SAYS.LIST_CHANGED_SINCE, retry: "now" }
    const asks = (): R | undefined => yes({ kind: "use_entry", says: SAYS.startsOnFromNow(entry.name, others), ...(entry.kind === "subscription" ? {} : { warning: entry.paid }) })
    const by = req.deviceId === undefined ? {} : { deviceId: req.deviceId }
    // What the accounts' own request asks of the agent and refuses holds here too; only its question is this one's. With the usual folder set up for something else there is no sign-in to ask about.
    if (entry.kind === "subscription") {
      const as: Yes<R> = () => asks()
      return accounts.use({ agent: CLAUDE, accountId: entry.entryId, basedOn: accounts.revision(CLAUDE), ...by }, as)
    }
    const own = entry.kind === "own_setup"
    if (own && accounts.inUseId(CLAUDE) !== entry.entryId) {
      const cannot = await accounts.cannotChoose(CLAUDE)
      if (cannot) return { refused: "machine_cannot", says: cannot, retry: "no" }
    }
    const ask = asks()
    if (ask !== undefined) return { ask }
    if (this.list()?.revision !== req.basedOn) return { refused: "stale", says: SAYS.LIST_CHANGED_SINCE, retry: "now" }
    const wrote = await accounts.startOn(CLAUDE, own ? { accountId: entry.entryId } : { providerId: entry.entryId }, req.deviceId)
    return wrote ? { ok: { done: true, already: false, running: others } } : { refused: "server_broke", says: SAYS.NOT_STORED, retry: "later" }
  }
}
