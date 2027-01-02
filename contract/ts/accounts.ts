/**
 * Accounts part: can the agents work right now, and if not, why and what fixes it.
 * Also allowance, providers, sign-in, models, a session's use, the activity report, health and agent updates.
 * The app's side is `nebrio.model.accounts`.
 */
import { obj, str, int, bool, open, arr, nullable, lit, union, json, byFlag, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readMoney, readAgent, type At, type Money, type AgentKind, type ProviderId, type AttemptId } from "./common.ts"

/**
 * A model as named to the person. `id` is what is passed to the agent; `label` is for display. A session's is the whole id of the
 * model that answered; a list for choosing may hold the agent's short word, and an allowance page names only a family: so two
 * places are matched by `label`, never by `id`.
 */
export interface ModelRef {
  id: string
  label: string
}
export const readModelRef: Reader<ModelRef> = obj({ id: str({ max: 200 }), label: str({ max: 120 }) }) as Reader<ModelRef>

// ---------------------------------------------------------------------------------------------------------------------
// The account as a whole (the card on Home).

/**
 * What stops the subscription (or Codex's account) as a whole. The person wants to know at once what is wrong, whether it
 * ends by itself and when, and what they can do now. Causes that need different steps never look alike:
 * signing in; waiting for somebody else's decision (a plan or trial over, switched off by an organisation, on hold);
 * something to buy, raise or renew (which errand, on which page); another model; only waiting; nobody can say.
 * The order is the order in which the app looks for something to offer (PROTOCOL.md §6.10).
 */
export type AccountHindrance =
  | { kind: "sign_in"; why: "ended" | "never" | "refused" | Unlisted; planMayBeOver?: boolean }
  /** Somebody else's decision. `page`: where to turn, when the agent names one. */
  | { kind: "held"; by: "maker" | "organisation" | "plan_over" | Unlisted; page?: string }
  /** Something to buy, raise or renew; each errand on a page of its own. */
  | { kind: "pay"; errand: "balance" | "extra_use" | "own_cap" | "prepaid" | Unlisted; page?: string }
  /** Without `endsAt` nobody knows the end. */
  | { kind: "wait"; window: "service" | "short" | "week" | Unlisted; endsAt?: At }
  /** The program has no words for it: the standing's `says` is the agent's own. */
  | { kind: "other" }
export const readAccountHindrance: Reader<AccountHindrance | Unrecognised<string>> = union("kind", {
  sign_in: obj({ kind: lit("sign_in"), why: open(["ended", "never", "refused"] as const) }, { planMayBeOver: bool() }),
  held: obj({ kind: lit("held"), by: open(["maker", "organisation", "plan_over"] as const) }, { page: str({ max: 2000 }) }),
  pay: obj({ kind: lit("pay"), errand: open(["balance", "extra_use", "own_cap", "prepaid"] as const) }, { page: str({ max: 2000 }) }),
  wait: obj({ kind: lit("wait"), window: open(["service", "short", "week"] as const) }, { endsAt: readAt }),
  other: obj({ kind: lit("other") }),
} as never)

const windowWords = ["short", "week"] as const

/**
 * How an agent's account stands. Three states that must never be confused: not found out yet, fine, stopped.
 * `unknown` raises no alarm and makes no promise.
 */
export type AccountStanding =
  | { state: "unknown" }
  | {
      state: "fine"
      via: "api_billing" | "plan" | Unlisted
      /** The plan's name as the agent reports it, e.g. "Max". */
      plan?: string
      /** A limit was reached and paid extra usage is covering replies (calm card: it costs money now). */
      paidExtra?: { until?: At }
    }
  | {
      state: "stopped"
      trouble: AccountHindrance | Unrecognised<string>
      since: At
      /** Names this one time of trouble. The server keeps it on disk until the trouble ends, so every further report of it, and the state after a restart, carry the same. */
      occurrence: string
      /** The agent's own short sentence, masked. Always present for `other` and for kinds only a newer server knows. */
      says?: string
      /** The agent has promised to pick up by itself at this moment (a separate fact from the end). */
      resumesAt?: At
    }
export const readAccountStanding: Reader<AccountStanding | Unrecognised<string>> = union("state", {
  unknown: obj({ state: lit("unknown") }),
  fine: obj(
    { state: lit("fine"), via: open(["api_billing", "plan"] as const) },
    { plan: str({ max: 80 }), paidExtra: obj({}, { until: readAt }) },
  ),
  stopped: obj(
    { state: lit("stopped"), trouble: readAccountHindrance, since: readAt, occurrence: str({ max: 128 }) },
    { says: str({ max: 500 }), resumesAt: readAt },
  ),
} as never)

/** One model whose own week is used up, while others work. */
export interface ModelOut {
  model: ModelRef
  endsAt?: At
}
export const readModelOut: Reader<ModelOut> = obj({ model: readModelRef }, { endsAt: readAt }) as Reader<ModelOut>

// ---------------------------------------------------------------------------------------------------------------------
// Allowance.

/** One window of the plan. Only windows that exist are sent: a plan without a short window has no `short` entry. */
export interface AllowanceWindow {
  which: "short" | "week" | Unlisted
  /** Its length in minutes (300 and 10080 for the usual two). */
  lengthMinutes: number
  /** Whole percent used. Within one window it falls only by 10 points or more: after a smaller step down the server goes on sending the figure before. */
  usedPercent: number
  resetsAt: At
  /** It is at its limit. Then the app shows it full, whatever `usedPercent` says. */
  atLimit: boolean
}
export const readAllowanceWindow: Reader<AllowanceWindow> = obj({
  which: open(windowWords),
  lengthMinutes: int({ min: 1 }),
  usedPercent: int({ min: 0, max: 100 }),
  resetsAt: readAt,
  atLimit: bool(),
}) as Reader<AllowanceWindow>

export interface ModelAllowance {
  model: ModelRef
  usedPercent: number
  resetsAt: At
  atLimit: boolean
}
export const readModelAllowance: Reader<ModelAllowance> = obj({ model: readModelRef, usedPercent: int({ min: 0, max: 100 }), resetsAt: readAt, atLimit: bool() }) as Reader<ModelAllowance>

/** What single models have left is harder to come by; its freshness is separate so it can't make the main windows look doubtful. */
export type PerModel =
  | { state: "read"; models: ModelAllowance[]; readAt: At }
  | { state: "missing" }

export type Allowance =
  /** Nothing read yet: "numbers arrive once the agent has replied". Never zero. */
  | { state: "nothing_yet" }
  /** There is nothing to measure, and why. */
  | { state: "not_measurable"; why: "held" | "no_plan" | "signed_out" | "turned_off" | Unlisted }
  | {
      state: "read"
      windows: AllowanceWindow[]
      readAt: At
      /** `old`: the last reading can't be trusted any more (failed refreshes); shown, marked as old. */
      trust: "fresh" | "old" | Unlisted
      perModel: PerModel | Unrecognised<string>
    }
export const readAllowance: Reader<Allowance | Unrecognised<string>> = union("state", {
  nothing_yet: obj({ state: lit("nothing_yet") }),
  not_measurable: obj({ state: lit("not_measurable"), why: open(["held", "no_plan", "signed_out", "turned_off"] as const) }),
  read: obj({
    state: lit("read"),
    windows: arr(readAllowanceWindow, { max: 8 }),
    readAt: readAt,
    trust: open(["fresh", "old"] as const),
    perModel: union("state", {
      read: obj({ state: lit("read"), models: arr(readModelAllowance, { max: 16 }), readAt: readAt }),
      missing: obj({ state: lit("missing") }),
    } as never),
  }),
} as never)

// ---------------------------------------------------------------------------------------------------------------------
// An agent on this server.

/** Why an agent can't start a session here: the first thing in the way (PROTOCOL.md §6.10). */
export type NotReady = "not_installed" | "too_old" | "turned_off" | "unreachable" | "signed_out" | "held"

/** How freely an agent acts without asking. Words are this design's; the agent's own names are mapped at the server. */
export type Caution =
  /** Asks before anything beyond looking (Claude Code `default`; Codex `read-only` + `on-request`, which asks for any write, network use or anything past the sandbox — recorded). */
  | "ask"
  /** Plans first and acts only once a plan is agreed (`plan`). */
  | "plan_first"
  /** Changes files without asking, asks for the rest (`acceptEdits`; Codex `workspace-write` + `on-request` — recorded). */
  | "accept_edits"
  /** The agent's own judgement decides (`auto`). */
  | "own_judgement"
  /** Refuses anything not already allowed, without asking (`dontAsk`, Codex `never` + `read-only`). */
  | "refuse_unasked"
  /** Only looks, and has no way to ask for more. No agent of today is sent so: Codex's `read-only` with `on-request` is `ask`, with `never` it is `refuse_unasked`. */
  | "read_only"
  /** Never asks (`bypassPermissions`, Codex `never` + `danger-full-access`). The one with no second chance. */
  | "skip_asking"
export const cautionWords = ["read_only", "plan_first", "ask", "refuse_unasked", "accept_edits", "own_judgement", "skip_asking"] as const

/** One finished update, however it came. */
export interface PastUpdate {
  from: string
  to: string
  at: At
  how: "elsewhere" | "itself" | "switch" | "tap" | Unlisted
  /** Judged by the version found afterwards. */
  result: "changed" | "failed" | "unchanged" | Unlisted
  says?: string
}
const readPastUpdate: Reader<PastUpdate> = obj(
  { from: str({ max: 40 }), to: str({ max: 40 }), at: readAt, how: open(["elsewhere", "itself", "switch", "tap"] as const), result: open(["changed", "failed", "unchanged"] as const) },
  { says: str({ max: 500 }) },
) as Reader<PastUpdate>

/** Keeping one program current: the same for Claude Code, Codex and Copilot (PROTOCOL.md §6.11). */
export interface AgentUpdateState {
  /** `cannot_tell`: the newest version couldn't be learned, which is never "up to date". */
  standing: "behind" | "cannot_tell" | "current" | Unlisted
  /** Newest version known, when looked up. */
  newest?: string
  checkedAt?: At
  /** Whether a tap can update it from here; otherwise the command to run, or the reason. */
  fromPhone: { possible: true } | { possible: false; command?: string; says: string }
  /** The person's switch "keep it current". Absent on servers without `agent_upkeep`. */
  switch?: { possible: true; on: boolean; /** The device that turned it on, while it is on (SAFETY TS-118). Absent: off, or not known. */ onBy?: string } | { possible: false; why: "cannot_tell" | "container" | "no_updater" | Unlisted; says: string; command?: string }
  /** Whether the agent updates itself in the background. */
  itself: "cannot_tell" | "no" | "yes" | Unlisted
  /** An update by the switch that waits for a quiet moment. */
  waiting?: { since: At; toldAt?: At }
  /** An update under way. */
  running?: { from: string; startedAt: At }
  /** The last 20, newest first; the first entry is the last update. Empty: none seen. */
  history: PastUpdate[]
  /** A version the switch doesn't try again. */
  gaveUpOn?: string
}
export const readAgentUpdateState: Reader<AgentUpdateState> = obj(
  {
    standing: open(["behind", "cannot_tell", "current"] as const),
    fromPhone: byFlag("possible", obj({ possible: lit(true) }), obj({ possible: lit(false), says: str() }, { command: str() })),
    itself: open(["cannot_tell", "no", "yes"] as const),
    history: arr(readPastUpdate, { max: 20 }),
  },
  {
    newest: str({ max: 40 }),
    checkedAt: readAt,
    switch: byFlag("possible", obj({ possible: lit(true), on: bool() }, { onBy: str({ max: 72 }) }), obj({ possible: lit(false), why: open(["cannot_tell", "container", "no_updater"] as const), says: str({ max: 500 }) }, { command: str({ max: 500 }) })),
    waiting: obj({ since: readAt }, { toldAt: readAt }),
    running: obj({ from: str({ max: 40 }), startedAt: readAt }),
    gaveUpOn: str({ max: 40 }),
  },
) as Reader<AgentUpdateState>

/** A program that Nebrio keeps current and does nothing else with. Never offered as an agent. */
export interface CompanionStatus {
  program: "copilot" | Unlisted
  /** Installed version; absent when it couldn't be read. */
  version?: string
  update: AgentUpdateState
}
export const readCompanionStatus: Reader<CompanionStatus> = obj({ program: open(["copilot"] as const), update: readAgentUpdateState }, { version: str({ max: 40 }) }) as Reader<CompanionStatus>

/** Everything about one agent on one server that Home and the new-session sheet need. Replaced whole on change. */
export interface AgentOnServer {
  agent: AgentKind | Unlisted
  /** Installed version; absent when not installed. */
  version?: string
  readiness: { ready: true } | { ready: false; why: NotReady | Unlisted; says: string; command?: string }
  account: AccountStanding | Unrecognised<string>
  /** Models whose own week is used up. Empty when none (or not known: see `allowance.perModel`). */
  modelsOut: ModelOut[]
  allowance: Allowance | Unrecognised<string>
  /** The stored sign-in's reported end and the earliest it may stop (three days before). Absent: not known. */
  signInEnds?: { reported: At; earliest: At }
  /** The caution new sessions begin with, from the agent's settings; `skip_asking` is never sent here (sent as `ask`). */
  usualCaution: (typeof cautionWords)[number] | Unlisted
  update: AgentUpdateState
  /** The health report's summary. Absent: never read. */
  health?: { readAt: At; canReport: boolean; problems: number }
  /** Background jobs running an older version than the one installed. */
  jobsBehind: number
}
export const readAgentOnServer: Reader<AgentOnServer> = obj(
  {
    agent: readAgent,
    readiness: byFlag(
      "ready",
      obj({ ready: lit(true) }),
      obj({ ready: lit(false), why: open(["not_installed", "too_old", "turned_off", "unreachable", "signed_out", "held"] as const), says: str() }, { command: str() }),
    ),
    account: readAccountStanding,
    modelsOut: arr(readModelOut, { max: 16 }),
    allowance: readAllowance,
    usualCaution: open(cautionWords),
    update: readAgentUpdateState,
    jobsBehind: int({ min: 0 }),
  },
  {
    version: str({ max: 40 }),
    signInEnds: obj({ reported: readAt, earliest: readAt }),
    health: obj({ readAt: readAt, canReport: bool(), problems: int({ min: 0 }) }),
  },
) as Reader<AgentOnServer>

// ---------------------------------------------------------------------------------------------------------------------
// Providers.

/** `anthropic_key` (`runs_on`): a key of the person's own for Anthropic itself; its address is always Anthropic's and is never sent. */
export type ProviderKind = "anthropic_compatible" | "anthropic_key" | "openrouter" | "subscription"

/** What is wrong with a provider, told apart by the person's errand (PROTOCOL.md §6.10). */
export type ProviderTroubleKind = "key_refused" | "address_wrong" | "empty" | "cap_reached" | "paused" | "silent" | "other"

export interface ProviderHindrance {
  kind: ProviderTroubleKind | Unlisted
  since: At
  /** For a provider that asked for a pause: when it said it ends. */
  until?: At
  /** Open sessions waiting on it. */
  sessionsWaiting: number
  /** Stable id of this occurrence, for announcing once. */
  occurrence: string
  /** The provider's own short sentence, masked. Always present for `other`. */
  says?: string
}
export const readProviderHindrance: Reader<ProviderHindrance> = obj(
  { kind: open(["key_refused", "address_wrong", "empty", "cap_reached", "paused", "silent", "other"] as const), since: readAt, sessionsWaiting: int({ min: 0 }), occurrence: str() },
  { until: readAt, says: str({ max: 500 }) },
) as Reader<ProviderHindrance>

/** Credit as far as can be told (OpenRouter only). Each amount absent when it can't be learnt; never shown as zero. The three go by the alphabet: none stands for another, and no app has to show them so. */
export interface Credit {
  readAt: At
  freeRequestsLeftToday?: number
  /** What is left under the key's own cap. */
  keyRemaining?: Money
  spentToday?: Money
}
export const readCredit: Reader<Credit> = obj({ readAt: readAt }, { freeRequestsLeftToday: int({ min: 0 }), keyRemaining: readMoney, spentToday: readMoney }) as Reader<Credit>

/** What stands in for Claude Code's large, middle and small model, and the main one. Each absent = the provider's own. */
export interface ProviderPicks {
  main?: string
  large?: string
  middle?: string
  small?: string
}
export const readProviderPicks: Reader<ProviderPicks> = obj({}, { main: str({ max: 200 }), large: str({ max: 200 }), middle: str({ max: 200 }), small: str({ max: 200 }) }) as Reader<ProviderPicks>

export interface Provider {
  // As `ProvidersFile` has it (STORAGE.md §2.6): what an agent is started with, what the person tells it by, how it stands, what only programs go by.
  /** Where it sends requests (absent for the subscription). */
  address?: string
  /** Whether a key is stored. The key itself never leaves the server. */
  hasKey: boolean
  models: ProviderPicks
  /** At most 36 characters. A name already taken is refused (`provider.save`). */
  name: string
  kind: ProviderKind | Unlisted
  /** The one of `runs_on.services` the form was filled in from. Absent: an address of the person's own, or set up without the list. */
  serviceId?: string
  credit?: Credit
  sessionsUsing: number
  trouble?: ProviderHindrance
  id: ProviderId
  /** Changes on every save; sent back with an edit so a stale form is refused. */
  revision: string
}
export const readProvider: Reader<Provider> = obj(
  { hasKey: bool(), models: readProviderPicks, name: str({ max: 36 }), kind: open(["anthropic_compatible", "anthropic_key", "openrouter", "subscription"] as const), sessionsUsing: int({ min: 0 }), id: str({ max: 64 }), revision: str({ max: 64 }) },
  { address: str({ max: 2000 }), serviceId: str({ max: 40 }), credit: readCredit, trouble: readProviderHindrance },
) as Reader<Provider>

/**
 * The answer of trying a key (never costs anything, never asks a model): whether it works, and if not what the person
 * has to do (PROTOCOL.md §6.10). `says`: the provider's own short sentence, masked, where it gave one.
 */
export type KeyCheck =
  /**
   * `models`: what it offers, for the form to choose from. `noList`: it answers as such a service does and tells no models; whether it takes the key
   * shows with the first message. Never both.
   */
  | { result: "works"; credit?: Credit; models?: ModelRef[]; noList?: true }
  | { result: "key_refused"; says?: string }
  | { result: "address_wrong"; says?: string }
  | { result: "empty"; says?: string; credit?: Credit }
  | { result: "cap_reached"; says?: string; credit?: Credit }
  /** Nothing is known of the key. */
  | { result: "not_tried"; why: "no_answer" | "paused" | "service_fault" | Unlisted; says?: string; retryAfterSeconds?: number }
const keySays = { says: str({ max: 500 }) }
export const readKeyCheck: Reader<KeyCheck | Unrecognised<string>> = union("result", {
  works: obj({ result: lit("works") }, { credit: readCredit, models: arr(readModelRef, { max: 2000 }), noList: lit(true) }),
  key_refused: obj({ result: lit("key_refused") }, keySays),
  address_wrong: obj({ result: lit("address_wrong") }, keySays),
  empty: obj({ result: lit("empty") }, { ...keySays, credit: readCredit }),
  cap_reached: obj({ result: lit("cap_reached") }, { ...keySays, credit: readCredit }),
  not_tried: obj({ result: lit("not_tried"), why: open(["no_answer", "paused", "service_fault"] as const) }, { ...keySays, retryAfterSeconds: int({ min: 0 }) }),
} as never)

// ---------------------------------------------------------------------------------------------------------------------
// Signing in. One attempt per server at a time; every device sees the same one.

/** The steps of a sign-in attempt (PROTOCOL.md §6.10). */
export type SignInStep =
  | { at: "starting" }
  | { at: "page"; address: string; windowPossible: boolean }
  | { at: "checking" }
  /** Claude Code itself said that the sign-in succeeded. */
  | { at: "done" }
  /** Nothing begins again by itself: whoever wants another page asks for one (`signin.start`). */
  | { at: "ended"; why: "agent_failed" | "cancelled" | "code_refused" | "not_allowed" | "out_of_time" | "server_restarted" | Unlisted; says?: string }
export const readSignInStep: Reader<SignInStep | Unrecognised<string>> = union("at", {
  starting: obj({ at: lit("starting") }),
  page: obj({ at: lit("page"), address: str({ max: 8000 }), windowPossible: bool() }),
  checking: obj({ at: lit("checking") }),
  done: obj({ at: lit("done") }),
  ended: obj({ at: lit("ended"), why: open(["agent_failed", "cancelled", "code_refused", "not_allowed", "out_of_time", "server_restarted"] as const) }, { says: str({ max: 500 }) }),
} as never)
export interface SignIn {
  attemptId: AttemptId
  kind: "api_billing" | "plan" | Unlisted
  startedAt: At
  /** The attempt ends by itself at this moment (15 minutes without progress). */
  endsAt: At
  /** The agent was already signed in; this replaces the account in use. */
  replacing: boolean
  step: SignInStep | Unrecognised<string>
}
export const readSignIn: Reader<SignIn> = obj({
  attemptId: str({ max: 64 }),
  kind: open(["api_billing", "plan"] as const),
  startedAt: readAt,
  endsAt: readAt,
  replacing: bool(),
  step: readSignInStep,
}) as Reader<SignIn>

/** What became of a pasted code (PROTOCOL.md §6.10). */
export type CodeOutcome =
  | { kind: "taken" }
  | { kind: "incomplete" }
  | { kind: "old_page" }
  | { kind: "refused"; says: string }
  | { kind: "not_allowed"; says: string }
  | { kind: "over" }
export const readCodeOutcome: Reader<CodeOutcome | Unrecognised<string>> = union("kind", {
  taken: obj({ kind: lit("taken") }),
  incomplete: obj({ kind: lit("incomplete") }),
  old_page: obj({ kind: lit("old_page") }),
  refused: obj({ kind: lit("refused"), says: str({ max: 500 }) }),
  not_allowed: obj({ kind: lit("not_allowed"), says: str({ max: 500 }) }),
  over: obj({ kind: lit("over") }),
} as never)

// ---------------------------------------------------------------------------------------------------------------------
// Models.

export interface ModelChoice {
  model: ModelRef
  /** One line on what it is good for: the agent's or the provider's own words, else the server's for a family it knows. */
  purpose?: string
  /** How much it can hold, in tokens. */
  contextTokens?: number
  /** `family`: newer than this server knows; its size is taken from its family, and it has no `price`. Absent: as known. */
  contextFrom?: "family" | "known" | Unlisted
  /** Price of a million tokens that go `in` to the model, and of a million that come `out` of it, when the provider publishes one. */
  price?: { in: Money; out: Money }
  /** Another price once more than `tokens` go in. Absent: one price for all, or no price known. */
  priceAbove?: { tokens: number; in: Money; out: Money }
  free: boolean
  /** The plan's own week for this model, when it has one. */
  week?: { usedPercent: number; atLimit: boolean }
  /** A newer version of the same family is on the list. These come last. */
  hasNewer: boolean
  /** Efforts this model takes (Codex has them per model). Absent: the agent's usual set applies. */
  efforts?: string[]
}
export const readModelChoice: Reader<ModelChoice> = obj(
  { model: readModelRef, free: bool(), hasNewer: bool() },
  {
    purpose: str({ max: 200 }),
    contextTokens: int({ min: 0 }),
    contextFrom: open(["family", "known"] as const),
    price: obj({ in: readMoney, out: readMoney }),
    priceAbove: obj({ tokens: int({ min: 1 }), in: readMoney, out: readMoney }),
    week: obj({ usedPercent: int({ min: 0, max: 100 }), atLimit: bool() }),
    efforts: arr(str({ max: 20 }), { max: 10 }),
  },
) as Reader<ModelChoice>

// ---------------------------------------------------------------------------------------------------------------------
// What a session has used.

export interface SessionUse {
  memory:
    | { kind: "share"; percent: number; certain: boolean }
    | { kind: "unknown"; why: "just_condensed" | "not_known" | Unlisted }
  /** Absent: couldn't be read. Helpers included, each reply counted once. */
  tokens?: { fresh: number; written: number; reread: number; output: number }
  /**
   * What it has cost. `saidByAgent`: the sum is the agent's own; else the server reckoned it from the tokens and the list prices, which the app shows as an
   * estimate. Absent: `costUnsaid` says why.
   */
  cost?: { amount: Money; saidByAgent: boolean; partlyUnpriced: boolean }
  costUnsaid?: "codex" | "no_price" | "other_provider" | Unlisted
  /** The plan's windows apply to this session (shared by all its sessions). */
  usesPlanWindows: boolean
  readAt: At
}
export const readSessionUse: Reader<SessionUse> = obj(
  {
    memory: union("kind", {
      share: obj({ kind: lit("share"), percent: int({ min: 0, max: 100 }), certain: bool() }),
      unknown: obj({ kind: lit("unknown"), why: open(["just_condensed", "not_known"] as const) }),
    } as never),
    usesPlanWindows: bool(),
    readAt: readAt,
  },
  {
    tokens: obj({ fresh: int({ min: 0 }), written: int({ min: 0 }), reread: int({ min: 0 }), output: int({ min: 0 }) }),
    cost: obj({ amount: readMoney, saidByAgent: bool(), partlyUnpriced: bool() }),
    costUnsaid: open(["codex", "no_price", "other_provider"] as const),
  },
) as Reader<SessionUse>

// ---------------------------------------------------------------------------------------------------------------------
// The activity report.

/**
 * The activity report answers its questions for the period the person picks, on one server or all.
 * Idle time isn't work; where part can only be counted from the day of installing, the report says so.
 * Every period is of whole weeks, so that it is compared with one of the same weekdays, and ends today, by the calendar of the server's time zone (PROTOCOL.md §6.10).
 */
export type ReportPeriod = "fortnight" | "year"
export const reportPeriods = ["fortnight", "year"] as const

export interface TokenSplit {
  fresh: number
  written: number
  reread: number
  output: number
}
export const readTokenSplit: Reader<TokenSplit> = obj({ fresh: int({ min: 0 }), written: int({ min: 0 }), reread: int({ min: 0 }), output: int({ min: 0 }) }) as Reader<TokenSplit>

/** What a step did. Reaching into an MCP server is `other`: what it did there, only that server knows. */
export type StepKind = "changes" | "commands" | "reading" | "web" | "other"
const stepKinds = ["changes", "commands", "reading", "web", "other"] as const

/**
 * What the agents of one server did (PROTOCOL.md §6.10). Every `seconds` is work, reckoned one way: while a session or a helper of it worked, once;
 * several sessions are added up, and so may several servers be. Days are `YYYY-MM-DD` by the calendar of `timeZone`.
 */
export interface ActivityReport {
  period: ReportPeriod | Unlisted
  readAt: At
  timeZone: string
  /** First and last day of the period. */
  from: string
  to: string
  /** The first day this server counted. Later than `from`: nobody knows what was before it. */
  countedFrom: string
  /** How much? `sessions`: those begun in the period. */
  worked: { sessions: number; seconds: number }
  /** When? The period in its order: a `fortnight` by the day, a `year` by the week. Begins with `countedFrom` where that is later. */
  when: { from: string; seconds: number }[]
  /** More than usual? For a `fortnight` the whole weeks before it, the latest first, at most 12; only those counted from end to end. A `year` has its weeks in `when`. */
  weeksBefore: number[]
  /** Where did it go? */
  where: {
    /** The 20 with the most work first; `otherProjects`: what is left of them, absent when nothing is. */
    projects: { name: string; folder: string; seconds: number }[]
    otherProjects?: { count: number; seconds: number }
    /** Every step is of one kind; a kind without a step isn't listed. */
    kinds: { kind: StepKind | Unlisted; steps: number }[]
    /** Of all steps, how many helpers took. */
    helperSteps: number
  }
  /** Which agent, and does its plan suffice? How often a limit stopped it, and for how long in all. */
  agents: { agent: AgentKind | Unlisted; seconds: number; limitTimes: number; limitSeconds: number }[]
  /** What went through the models. `read` has the conversation in it again for every step. */
  tokens: { read: number; written: number }
  /** What did it ask of the person? Messages they wrote; how often an agent stood waiting for them, and for how long in all. */
  you: { messages: number; waits: number; waitedSeconds: number }
}
const reportDay = str({ min: 10, max: 10 })
const some = int({ min: 0 })
export const readActivityReport: Reader<ActivityReport> = obj({
  period: open(reportPeriods),
  readAt: readAt,
  timeZone: str({ max: 64 }),
  from: reportDay,
  to: reportDay,
  countedFrom: reportDay,
  worked: obj({ sessions: some, seconds: some }),
  when: arr(obj({ from: reportDay, seconds: some }), { max: 52 }),
  weeksBefore: arr(some, { max: 12 }),
  where: obj(
    {
      projects: arr(obj({ name: str({ max: 200 }), folder: str({ max: 4096 }), seconds: some }), { max: 20 }),
      kinds: arr(obj({ kind: open(stepKinds), steps: some }), { max: 8 }),
      helperSteps: some,
    },
    { otherProjects: obj({ count: int({ min: 1 }), seconds: some }) },
  ),
  agents: arr(obj({ agent: readAgent, seconds: some, limitTimes: some, limitSeconds: some }), { max: 8 }),
  tokens: obj({ read: some, written: some }),
  you: obj({ messages: some, waits: some, waitedSeconds: some }),
}) as Reader<ActivityReport>

// ---------------------------------------------------------------------------------------------------------------------
// Health.

export interface HealthReport {
  readAt: At
  version: string
  /** Whether this version of the agent lists problems at all. "No problems" may be said only when true. */
  canReport: boolean
  problems: { file?: string; says: string }[]
  /** Problems beyond those listed ("… +N problems"). */
  moreProblems: number
  /** How it is signed in, in its own words (masked; never the e-mail or organisation). */
  signIn?: string
  model?: string
  settingsInForce: { level: string; path: string }[]
  toolServers: { name: string; state: "connected" | "failed" | "needs_sign_in" | "off" | "pending" | Unlisted }[]
}
export const readHealthReport: Reader<HealthReport> = obj(
  {
    readAt: readAt,
    version: str({ max: 40 }),
    canReport: bool(),
    problems: arr(obj({ says: str({ max: 1000 }) }, { file: str() }), { max: 50 }),
    moreProblems: int({ min: 0 }),
    settingsInForce: arr(obj({ level: str(), path: str() }), { max: 10 }),
    toolServers: arr(obj({ name: str(), state: open(["connected", "failed", "needs_sign_in", "off", "pending"] as const) }), { max: 100 }),
  },
  { signIn: str({ max: 200 }), model: str({ max: 120 }) },
) as Reader<HealthReport>

export { json, nullable }
