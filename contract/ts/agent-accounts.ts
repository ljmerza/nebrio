/**
 * Several accounts for each agent (T-3 as §13 has it). An account is a configuration folder of the
 * agent's own that the agent itself signs in to. The server makes the folder, names it, starts the agent with it and asks the
 * agent whose it is. It never opens what the agent keeps there to sign in with, and no message here has a place for any of it.
 * The app's side is `nebrio.model.accounts` (`AgentAccounts.kt`).
 */
import { obj, str, int, bool, open, arr, each, lit, union, byFlag, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readAgent, type At, type AgentKind } from "./common.ts"

/** What of the person's own setup an added account may share with the usual folder. Chosen when it is added, and said ever after. */
export const sharedParts = ["instructions", "settings", "skills", "tool_servers"] as const
export type SharedPart = (typeof sharedParts)[number]
export interface Shared {
  part: SharedPart | Unlisted
  /**
   * `follows`: what changes in the usual folder counts here too, and no program writes it from here (instructions, skills).
   * `copied_once`: put there before the agent first ran in it, and each folder's own from then on (MCP servers, settings).
   */
  how: "copied_once" | "follows" | Unlisted
  /** Names of what was left out (a setting that carries a key, an MCP server's sign-in). Never a value. */
  leftOut?: string[]
}
export const readShared: Reader<Shared> = obj(
  { part: open(sharedParts), how: open(["copied_once", "follows"] as const) },
  { leftOut: arr(str({ max: 200 }), { max: 100 }) },
) as Reader<Shared>

/** The agent's own sign-in while it runs in a folder: its program, its words, in a terminal the person sees. */
export interface SigningIn {
  attemptId: string
  startedAt: At
  /** It is ended then if nobody finished it. */
  endsAt: At
  step:
    | { kind: "starting" }
    /** Its terminal can be opened (PROTOCOL §8). `page`: the page the agent has printed, to open on this device. */
    | { kind: "in_terminal"; page?: string }
    /** The agent's program has ended; the agent is being asked how it stands. */
    | { kind: "checking" }
    | { kind: "done"; at: At }
    /** `not_allowed` only where the agent's own answer says so when it is asked afterwards. What its terminal showed isn't read: that ends as `closed`, and the person has read why there. */
    | { kind: "failed"; why: "closed" | "not_allowed" | "stopped" | "timed_out" | "other" | Unlisted; says?: string }
    | Unrecognised<string>
}
export const readSigningIn: Reader<SigningIn> = obj({
  attemptId: str({ min: 1, max: 64 }),
  startedAt: readAt,
  endsAt: readAt,
  step: union("kind", {
    starting: obj({ kind: lit("starting") }),
    in_terminal: obj({ kind: lit("in_terminal") }, { page: str({ max: 4000 }) }),
    checking: obj({ kind: lit("checking") }),
    done: obj({ kind: lit("done"), at: readAt }),
    failed: obj({ kind: lit("failed"), why: open(["closed", "not_allowed", "stopped", "timed_out", "other"] as const) }, { says: str({ max: 500 }) }),
  } as never),
}) as Reader<SigningIn>

/** How an account stands, as the agent itself answers when asked. `not_known`: it couldn't be asked; never shown as signed out. */
const states = ["not_known", "signed_in", "signed_out"] as const

export interface AgentAccount {
  accountId: string
  /** The person's own name for it, unlike any other of the same agent. */
  name: string
  /** The folder the agent uses by itself (`~/.claude`, `~/.codex`). Always there, and never removed from here. */
  usual: boolean
  main: boolean
  /** New sessions start with it. */
  inUse: boolean
  state: (typeof states)[number] | Unlisted
  /** What the agent said when asked, the address half covered ("p…a@example.org"). Kept in memory only. Absent: it didn't say. */
  whose?: string
  plan?: string
  /** When the agent says this sign-in ends. */
  endsAt?: At
  askedAt?: At
  /** Why it is `not_known`. */
  says?: string
  /** Sessions running with it now. They stay with it until they are restarted. */
  running: number
  /** Where it lies on the server, for the person's own shell. */
  folder: string
  /** Empty for the usual one, whose setup it is. */
  shares: Shared[]
  addedAt?: At
  latestUseAt?: At
  signingIn?: SigningIn
}
export const readAgentAccount: Reader<AgentAccount> = obj(
  {
    accountId: str({ min: 1, max: 64 }), name: str({ min: 1, max: 36 }), usual: bool(), main: bool(), inUse: bool(), state: open(states),
    running: int({ min: 0 }), folder: str({ max: 4096 }), shares: arr(readShared, { max: 10 }),
  },
  { whose: str({ max: 120 }), plan: str({ max: 80 }), endsAt: readAt, askedAt: readAt, says: str({ max: 300 }), addedAt: readAt, latestUseAt: readAt, signingIn: readSigningIn },
) as Reader<AgentAccount>

/**
 * What the isolated sessions of this agent are signed in with: made once, by the agent, for all of them. Not in the list of accounts: no session outside a container
 * ever starts with it. The server knows of it only what the agent answers from inside.
 */
export interface IsolatedSignIn {
  /** `not_made`: nobody has signed in there yet. */
  state: (typeof states)[number] | "not_made" | Unlisted
  whose?: string
  plan?: string
  endsAt?: At
  askedAt?: At
  says?: string
  signingIn?: SigningIn
}
export const readIsolatedSignIn: Reader<IsolatedSignIn> = obj(
  { state: open([...states, "not_made"] as const) },
  { whose: str({ max: 120 }), plan: str({ max: 80 }), endsAt: readAt, askedAt: readAt, says: str({ max: 300 }), signingIn: readSigningIn },
) as Reader<IsolatedSignIn>

export interface AccountsOfAgent {
  agent: AgentKind | Unlisted
  /** Changes when the list, a name or the one in use does; `accounts.use` names the one the person saw. */
  revision: string
  /** The main one first, then by name. At most `MAX_ACCOUNTS`, and never empty while the agent is installed. */
  accounts: AgentAccount[]
  /** Absent: this computer has no isolated sessions, or not with this agent. */
  isolated?: IsolatedSignIn
  /** `set_outside`: the server itself was started with the agent's folder or sign-in set, so a choice here wouldn't count. */
  canAdd: { possible: true } | { possible: false; why: "managed" | "not_installed" | "set_outside" | "too_old" | Unlisted; says: string }
}
export const MAX_ACCOUNTS = 10
export const readAccountsOfAgent: Reader<AccountsOfAgent> = obj(
  {
    agent: readAgent,
    revision: str({ min: 1, max: 64 }),
    accounts: each(readAgentAccount, { max: 50 }),
    canAdd: byFlag(
      "possible",
      obj({ possible: lit(true) }),
      obj({ possible: lit(false), why: open(["managed", "not_installed", "set_outside", "too_old"] as const), says: str({ max: 300 }) }),
    ),
  },
  { isolated: readIsolatedSignIn },
) as Reader<AccountsOfAgent>

/** Where the agent's sign-in is to run: an account's folder, or, once for all of them, the isolated sessions' own. */
export type SignInPlace = { kind: "account"; accountId: string } | { kind: "isolated" }
export const readSignInPlace: Reader<SignInPlace> = union("kind", {
  account: obj({ kind: lit("account"), accountId: str({ min: 1, max: 64 }) }),
  isolated: obj({ kind: lit("isolated") }),
} as never) as Reader<SignInPlace>

/** Beside a session: the account whose folder it runs with. Absent: isolated, with a provider, or the server doesn't know. */
export interface AccountOfSession {
  accountId: string
  /** Its name now; of an account removed since, the last one it had. */
  name: string
  /** It was removed since: going on needs another account. Only ever true. */
  removed?: true
}
export const readAccountOfSession: Reader<AccountOfSession> = obj({ accountId: str({ min: 1, max: 64 }), name: str({ min: 1, max: 36 }) }, { removed: lit(true) }) as Reader<AccountOfSession>

export type { At }
