/**
 * The one place that says what a session of Claude Code goes with (DESIGN §10.37, SAFETY TS-165 to TS-168): from what it runs on to its environment, the
 * `env` of its `--settings`, and whose sign-in or key that is. Every way to start one outside a container asks here, and the terminals take no start
 * without the answer (`guard`), so a way that forgets it doesn't start. The first start of an isolated session and each going on of it ask `insideOf`.
 *
 * - A subscription's sign-in goes to Anthropic alone: none of the names of LISTS §20 is left of what the server inherited, and `--settings`, which stands
 *   above the person's settings and the folder's, says Anthropic's address and every other name empty.
 * - A key goes to its own address alone. Address and key are read from one record at one moment. The key is in the environment and in no file (AS-1); so
 *   what a settings file could still put over it is compared once more right before the start (`last-look.ts`).
 * - A key for Anthropic goes with a folder nobody is signed in to: whatever Claude Code is answered about the key, there is nothing else to go by.
 * - `own_setup`: the person, or their organisation, has set the usual folder up for a key or a cloud of their own. That is theirs: nothing is closed there.
 */
import path from "node:path"
import { CLAUDE_HELPERS, envIn, isModelVariable, leadsBy, leadsClaude, RUNS_ON_VARIABLES, type StartRequest, type TerminalsServer } from "../../terminals/src/index.ts"
import type { EntryKind, ProviderPicks } from "../../codec/src/index.ts"
import type { ProviderEntry } from "../../storage/src/index.ts"
import type { AccountFolder } from "./agent-accounts/folders.ts"
import { readSettingsFile } from "./agent-accounts/paths.ts"
import { TOKEN_VARIABLE } from "./env.ts"
import { StartRefused, type LookBeforeStart } from "./last-look.ts"
import type { FolderEnv } from "./ports.ts"
import { ANTHROPIC_HOST } from "./providers/check.ts"
import { keyToSend } from "./providers/no-key.ts"
import { serviceFor } from "./providers/services.ts"
import { ACCOUNT_REMOVED, NOT_GIVEN, PROVIDER_GONE, keyFolderUnmade } from "./says.ts"

type Env = Record<string, string | undefined>
export type AccountStart = AccountFolder & { env: FolderEnv }

/** What a session goes with. Made here alone; it holds the key, so it is never logged, kept or sent. */
export interface Given {
  readonly entryId: string
  readonly name: string
  readonly kind: EntryKind
  /** The provider's id; null: a subscription, or what the person set up themselves. */
  readonly providerId: string | null
  /** The folder it runs in. */
  readonly account: AccountStart
  /** Where it goes. Undefined: as the person set it up. */
  readonly address: string | undefined
  /** Laid over what it inherits. Its key is here and nowhere else. */
  readonly env: Readonly<Record<string, string>>
  /** For `--settings`; empty where nothing is closed. No key is in it. */
  readonly settings: { readonly env: Readonly<Record<string, string>>; readonly helpers: Readonly<Record<string, string>> }
}
export type NotGiven = { no: "account_gone" | "entry_gone" | "not_made"; says: string }

/** What to go with: an entry of the list, or a provider and the account whose folder it runs in. Without a word: the account in use. */
export interface GivenAsked {
  runsOn?: string | undefined
  accountId?: string | undefined
  /** Null or left out: the subscription. */
  providerId?: string | null | undefined
}

/** The variables of a provider's own models, by what the person named each for (code.claude.com/docs/en/model-config), the main one first. */
const MODEL_VARIABLES = {
  main: "ANTHROPIC_MODEL",
  large: "ANTHROPIC_DEFAULT_OPUS_MODEL",
  middle: "ANTHROPIC_DEFAULT_SONNET_MODEL",
  small: "ANTHROPIC_DEFAULT_HAIKU_MODEL",
} as const
const MODEL_PLACES = Object.keys(MODEL_VARIABLES) as (keyof typeof MODEL_VARIABLES)[]

/** Those that hold a sign-in, or renew one. What only adds lines to a report leads nowhere. */
const SIGN_IN_HELPERS = CLAUDE_HELPERS.filter((k) => /^(?:apiKey|aws|gcp)/.test(k))

/** The settings as the file of `--settings` has them. */
export const settingsOf = (g: Given): Record<string, unknown> => (Object.keys(g.settings.env).length === 0 ? {} : { ...g.settings.helpers, env: { ...g.settings.env } })

/** What a provider is asked with: address and key of one record, and the models the person named. Not for a key for Anthropic, which is no other address. */
function keyEnv(e: ProviderEntry): Record<string, string> {
  const named = e.models as ProviderPicks
  const models = Object.fromEntries(MODEL_PLACES.flatMap((place) => (named[place] ? [[MODEL_VARIABLES[place], named[place]]] : [])))
  return e.kind === "anthropic_key"
    ? { ANTHROPIC_API_KEY: keyToSend(e.key), ...models }
    : { ANTHROPIC_BASE_URL: e.address, ANTHROPIC_AUTH_TOKEN: keyToSend(e.key), ANTHROPIC_API_KEY: "", ...models }
}

/** The same for the door of an isolated session, which puts the key on outside the container (§11.13): null when there is none any more. */
export function insideOf(e: ProviderEntry | undefined): Record<string, string> | null {
  return !e || e.removedAt !== undefined ? null : keyEnv(e)
}

/** What kind of entry a provider is. A service is known by its host too: what was set up before the list has no `serviceId`. */
export function kindOf(e: Pick<ProviderEntry, "address" | "kind" | "serviceId">): { kind: "anthropic_key" | "openrouter" | "own_address" | "service"; serviceId?: string } {
  if (e.kind === "anthropic_key" || e.kind === "openrouter") return { kind: e.kind }
  const s = serviceFor(e)
  return s ? { kind: "service", serviceId: s } : { kind: "own_address" }
}

const isOn = (v: string | undefined): boolean => !["", "0", "false"].includes((v ?? "").trim().toLowerCase())
/** Whether these bring a key, a cloud or a sign-in of the person's own. Only names are looked at, and whether there is a value. */
function brings(env: Env): boolean {
  return Object.keys(env).some((k) => ["cloud", "cloud_address", "sign_in"].includes(leadsBy(k) ?? "") && isOn(env[k]))
}

export interface GivensOptions {
  /** Every folder of Claude Code's, and the one in use. */
  startWith: (accountId?: string) => AccountStart | undefined
  usualFolder: () => string
  provider: (id: string) => ProviderEntry | undefined
  /** The folder of a key for Anthropic, made where it is missing. */
  keyFolder: (providerId: string, name: string, key: string) => Promise<AccountStart>
  managedSettings: readonly string[]
  /** What the server itself was started with. */
  startedWith: Readonly<Env>
  /** What is added for Claude Code on this computer. */
  added: () => Readonly<Record<string, string>>
  lastLook: LookBeforeStart
}

/** A start as whoever starts Claude Code asks for it: what it goes with, beside what the terminals are asked. */
export type GivenStart = StartRequest & {
  given?: Given
  /** An isolated session's: what runs is its container's program, and what its agent goes with stays outside, with the door (`insideOf`). */
  inContainer?: true
}
export type GivenTerminals = Omit<TerminalsServer, "start"> & { start(req: GivenStart): ReturnType<TerminalsServer["start"]> }

export class Givens {
  readonly o: GivensOptions
  /** Those made here. A copy, or one somebody put together, isn't one. */
  readonly #made = new WeakSet<Given>()

  constructor(o: GivensOptions) {
    this.o = o
  }

  async make(asked: GivenAsked = {}): Promise<Given | NotGiven> {
    // One name for both: no account and no provider have the same id.
    const named = asked.runsOn
    const providerId = named !== undefined ? (this.o.provider(named) ? named : null) : asked.providerId === "subscription" ? null : asked.providerId ?? null
    if (providerId !== null) return this.#ofProvider(providerId, asked.accountId)
    const account = this.o.startWith(named ?? asked.accountId)
    if (!account || account.runsOn !== undefined) return { no: "account_gone", says: ACCOUNT_REMOVED }
    const own = account.usual && (await this.ownSetup())
    return this.#keep({
      entryId: account.accountId, name: account.name, kind: own ? "own_setup" : "subscription", providerId: null, account, address: own ? undefined : ANTHROPIC_HOST, env: { ...account.env },
      settings: own ? { env: {}, helpers: {} } : closed({}, ANTHROPIC_HOST, undefined),
    })
  }

  async #ofProvider(id: string, accountId: string | undefined): Promise<Given | NotGiven> {
    // Read once: a change while the folder is made can't put one entry's key beside another's address.
    const e = structuredClone(this.o.provider(id))
    if (!e || e.removedAt !== undefined) return { no: "entry_gone", says: PROVIDER_GONE }
    const env = keyEnv(e)
    let account: AccountStart | undefined
    if (e.kind === "anthropic_key") {
      try {
        account = await this.o.keyFolder(e.id, e.name, env.ANTHROPIC_API_KEY!)
      } catch {
        return { no: "not_made", says: keyFolderUnmade(e.name) }
      }
    } else account = this.o.startWith(accountId)
    if (!account) return { no: "account_gone", says: ACCOUNT_REMOVED }
    const address = e.kind === "anthropic_key" ? ANTHROPIC_HOST : e.address
    return this.#keep({
      entryId: e.id, name: e.name, kind: kindOf(e).kind, providerId: e.id, account, address, env: { ...env, ...account.env },
      settings: closed(env, address, e.kind === "anthropic_key" ? "ANTHROPIC_API_KEY" : "ANTHROPIC_AUTH_TOKEN"),
    })
  }

  #keep(g: Given): Given {
    this.#made.add(g)
    return Object.freeze(g)
  }

  /** The person or their organisation has set up the usual folder, or this server's surroundings, for a key or a cloud: it isn't a subscription then. */
  async ownSetup(): Promise<boolean> {
    const { [TOKEN_VARIABLE]: _never, ...around } = { ...this.o.startedWith, ...this.o.added() }
    if (brings(around)) return true
    const files = [path.join(this.o.usualFolder(), "settings.json"), ...this.o.managedSettings]
    for (const file of files) {
      const r = await readSettingsFile(file)
      if (r.kind !== "text") continue
      try {
        const s: unknown = JSON.parse(r.text.replace(/^\uFEFF/, ""))
        if (brings(envIn(s)) || SIGN_IN_HELPERS.some((k) => typeof (s as Record<string, unknown> | null)?.[k] === "string" && (s as Record<string, string>)[k]!.trim() !== "")) return true
      } catch {
        // The last look says what it makes of a file that can't be read.
      }
    }
    return false
  }

  /** What it inherits, without anything that leads elsewhere or signs with something else. Said as absent, so that a runner that lays it over its own leaves it out too. */
  clean(g: Given, base: Env): Env {
    if (g.kind === "own_setup") return { ...base }
    return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, leadsClaude(k) || (g.providerId !== null && isModelVariable(k)) ? undefined : v]))
  }

  /** The whole of a start's additions: what is added for Claude Code here, and over it what it goes with. */
  over(g: Given, added: Readonly<Record<string, string>>): Record<string, string> {
    const kept = Object.entries(this.clean(g, added)).filter((x): x is [string, string] => x[1] !== undefined)
    return { ...Object.fromEntries(kept), ...g.env }
  }

  isOurs(g: Given | undefined): g is Given {
    return g !== undefined && this.#made.has(g)
  }

  /** `terminals` that start Claude Code only with what was made here, after the last look. An isolated session's start is its container program's. */
  guard(terminals: TerminalsServer): GivenTerminals {
    const start: GivenTerminals["start"] = async (req) => {
      const { given, inContainer, ...rest } = req
      if (req.agent !== "claude_code" || inContainer) {
        await this.o.lastLook.orThrow(rest)
        return terminals.start(rest)
      }
      if (!this.isOurs(given)) throw new StartRefused(NOT_GIVEN)
      const whole = { ...rest, baseEnv: this.clean(given, req.baseEnv ?? process.env), env: this.over(given, req.env ?? {}) }
      await this.o.lastLook.orThrow(whole, given)
      return terminals.start(whole)
    }
    return new Proxy(terminals, {
      get(t, name) {
        if (name === "start") return start
        const v: unknown = Reflect.get(t, name, t)
        return typeof v === "function" ? v.bind(t) : v
      },
    }) as GivenTerminals
  }
}

/** All of it said, `key` alone left out: that one is only in the environment. A subscription keeps the models the person set. */
function closed(env: Readonly<Record<string, string>>, address: string, key: string | undefined): Given["settings"] {
  const names = RUNS_ON_VARIABLES.filter((k) => k !== key && (key !== undefined || !isModelVariable(k)))
  return {
    env: Object.fromEntries(names.map((k) => [k, k === "ANTHROPIC_BASE_URL" ? address : env[k] ?? ""])),
    helpers: Object.fromEntries(SIGN_IN_HELPERS.map((k) => [k, ""])),
  }
}
