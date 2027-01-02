/**
 * What Claude Code runs on (PROTOCOL.md §11.21): one list for each server, over the two sets that stay underneath. An entry is either a
 * subscription, which is an account of Claude Code (`agent-accounts.ts`), or something with an address and a key of the person's, which is a provider
 * (`accounts.ts`). An entry's id is that account's or that provider's: what only the one kind has (whose it is, the address, the models, the credit)
 * is said there, and nothing twice. Codex isn't here: it has accounts of its own.
 * The app's side is `nebrio.model.accounts` (`RunsOn.kt`).
 */
import { obj, str, int, bool, open, arr, each, lit, byFlag, type Reader, type Unlisted } from "./read.ts"

/**
 * What an entry is. `own_setup`: the usual folder, where Claude Code itself says that it is set up for a cloud's service and not for a subscription.
 * `service`: one of the list `runs_on.services` gives. `own_address`: any other.
 */
export const entryKinds = ["anthropic_key", "openrouter", "own_address", "own_setup", "service", "subscription"] as const
export type EntryKind = (typeof entryKinds)[number]

/** `not_known`: it couldn't be asked, or nobody has asked yet; never shown as in order, nor as in trouble. */
export const entryStates = ["not_known", "ready", "signed_out", "trouble"] as const

export interface RunsOnEntry {
  /** The account's or the provider's. No two of either have the same. */
  entryId: string
  /** The person's own, unlike any other of the list. */
  name: string
  kind: EntryKind | Unlisted
  /** Of a `service`: which one, by the list's id. The list may have lost it since: then it is an address like any other. */
  serviceId?: string
  /** Who is paid, and how, as far as this program knows. One sentence of the server's. */
  paid: string
  /** New sessions start on it unless something else is chosen. Exactly one of the list. */
  forNew: boolean
  state: (typeof entryStates)[number] | Unlisted
  /** What is wrong, or why it isn't known. Always there with `trouble`. */
  says?: string
  /** Sessions running on it now. They stay on it until somebody moves them. */
  running: number
  /** Whether an isolated session can run on it, and why not. */
  isolated: { possible: true } | { possible: false; says: string }
}
export const readRunsOnEntry: Reader<RunsOnEntry> = obj(
  {
    entryId: str({ min: 1, max: 64 }), name: str({ min: 1, max: 36 }), kind: open(entryKinds), paid: str({ max: 300 }), forNew: bool(), state: open(entryStates), running: int({ min: 0 }),
    isolated: byFlag("possible", obj({ possible: lit(true) }), obj({ possible: lit(false), says: str({ max: 300 }) })),
  },
  { serviceId: str({ max: 40 }), says: str({ max: 500 }) },
) as Reader<RunsOnEntry>

export interface RunsOn {
  /** Changes when an entry comes or goes, gets another name, or another one is for new sessions; `runs_on.use` names the one the person saw. */
  revision: string
  /** The subscriptions first, the main one before the others, then the rest; each by name. */
  entries: RunsOnEntry[]
}
export const readRunsOn: Reader<RunsOn> = obj({ revision: str({ min: 1, max: 64 }), entries: each(readRunsOnEntry, { max: 100 }) }) as Reader<RunsOn>

/** Where a start names the isolated sessions' own sign-in instead of an entry (§11.5, §11.13). No entry has this id. */
export const ISOLATED_SIGN_IN = "isolated"

/** A service the form knows of. Help for filling it in and never a condition: each field can be changed there. */
export interface Service {
  serviceId: string
  name: string
  /** Where it answers, the usual one first; `where` says for whom, when there are several. Empty: always Anthropic's own, and the form asks for none. */
  addresses: { address: string; where?: string }[]
  /** `any_word`: it wants one and doesn't look at it. */
  key: "any_word" | "needed" | Unlisted
  /** Who gets to see what the person and Claude Code write. One sentence. */
  sees: string
  /** Who is paid, and how. One sentence. */
  paid: string
  /** What else its documentation says that the person should know before they decide, a sentence each. */
  notes: string[]
}
export const readService: Reader<Service> = obj({
  serviceId: str({ min: 1, max: 40 }), name: str({ min: 1, max: 40 }), addresses: arr(obj({ address: str({ max: 2000 }) }, { where: str({ max: 40 }) }), { max: 10 }),
  key: open(["any_word", "needed"] as const), sees: str({ max: 300 }), paid: str({ max: 300 }), notes: arr(str({ max: 300 }), { max: 10 }),
}) as Reader<Service>
