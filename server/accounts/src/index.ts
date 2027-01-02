/**
 * The agents' accounts, the other providers, going on after a stop, the lists of models and the report. NOTES.md says how it is joined to the rest.
 *
 *   const places = new AccountPlaces({ storage, usual })   // first: the sessions, the conversations and Codex need it
 *   const accounts = await createAccounts({ ... })
 *   core.serve(accounts.handlers)
 *   await accounts.start()
 */
import fs from "node:fs/promises"
import path from "node:path"
import type { HiddenLookUps } from "../../conversations/src/index.ts"
import type { Handlers } from "../../live/src/index.ts"
import { FILES } from "../../storage/src/index.ts"
import { Activity } from "./activity.ts"
import { ClaudeAccounts } from "./agent-accounts/claude.ts"
import { FOLDER_VARIABLE } from "./agent-accounts/folders.ts"
import { AgentAccounts } from "./agent-accounts/service.ts"
import { Shares } from "./agent-accounts/shares.ts"
import { ClaudeCommands } from "./claude/auth.ts"
import { HiddenLookups, LOOKUP_MARK } from "./claude/lookup.ts"
import { ownSignInEnv, TOKEN_VARIABLE } from "./env.ts"
import { forStarts, type ForStarts } from "./for-starts.ts"
import { accountRequests } from "./handlers.ts"
import { Health } from "./health.ts"
import { LookBeforeStart } from "./last-look.ts"
import { Givens } from "./given.ts"
import { RunsOnList } from "./runs-on.ts"
import { Models } from "./models.ts"
import {
  realRunner, systemClock, systemTimer,
  type AccountAgent, type AgentName, type Clock, type CodexPort, type Core, type IsolatedAgain, type IsolatedBox, type Known, type Program, type Report, type Runner, type Sessions,
  type SignInTerminals, type Storage, type TerminalsServer, type Timer, type TomlReader, type Typist,
} from "./ports.ts"
import { realHttp, type HttpPort } from "./providers/http.ts"
import { Providers } from "./providers/index.ts"
import { SessionProviders } from "./session-provider.ts"
import { SignIns, type SignInWaits } from "./signin.ts"
import { Standing } from "./standing.ts"
import { Stops } from "./stops.ts"

export type { AccountAgent, AccountsProblem, CodexPort, IsolatedAgain, IsolatedBox, Program, Report, Runner, SignInTerminals, TomlReader } from "./ports.ts"
export type { ForStarts } from "./for-starts.ts"
export type { HttpPort } from "./providers/http.ts"
export { AccountPlaces, type AccountFolder } from "./agent-accounts/folders.ts"
export { insideOf, settingsOf, type Given, type GivenAsked, type GivenTerminals, type NotGiven } from "./given.ts"
export { SERVICES, serviceOf } from "./providers/services.ts"
export { readAnswer } from "./agent-accounts/claude.ts"
export { agentPath, realAgentPath, NotOurs } from "./agent-accounts/paths.ts"
export { LookBeforeStart as LastLook, StartRefused } from "./last-look.ts"
export { NOT_KNOWN } from "./providers/index.ts"
export { GO_ON_AFTER_LIMIT, GO_ON_AFTER_PROVIDER, GO_ON_AFTER_SIGN_IN } from "./says.ts"

export interface AccountsOptions {
  core: Core
  storage: Storage
  sessions: Sessions
  terminals: TerminalsServer
  typist: Typist
  /** `createSignInTerminals` of the terminals, for the sign-ins an agent runs in its own terminal. */
  signInTerminals: SignInTerminals
  /** Claude Code's program (never looked for here), its usual folder, and what the host starts it with. Null: it isn't installed. */
  claude: { program: Program; folder: string; env?: Record<string, string> } | null
  codex?: CodexPort
  /** Codex's own commands with a folder. Absent: Codex isn't in the list of accounts. */
  codexAccounts?: AccountAgent
  isolatedBox?: IsolatedBox
  /** Absent: an isolated session that is over is only read. */
  isolatedAgain?: IsolatedAgain
  toml: TomlReader
  /** A folder of the server's own (0700) where the hidden look-ups and the sign-ins run. */
  ownFolder: string
  /** A Mac opens a sign-in's page in a window of its own. */
  machine: "linux" | "mac"
  /** Where an organisation's settings of Claude Code lie on this computer. */
  managedSettings: readonly string[]
  /** What the server itself was started with. Of the agents' own variables only the names are looked at. */
  startedWith: Readonly<Record<string, string | undefined>>
  /** The provider an isolated session's own record names; undefined: none, or there is no record. */
  recordedProvider?(sessionId: string): string | undefined
  report?: Report
  clock?: Clock
  timer?: Timer
  runner?: Runner
  http?: HttpPort
  /** Resolves a name to its addresses. */
  lookup?(host: string): Promise<string[]>
  /** The address a process was started with. */
  addressOf?(pid: number): Promise<string | undefined>
  zone?: string
  waits?: { signIn?: Partial<SignInWaits>; lookUpStart?: number; lookUpRead?: number; answer?: number; key?: number }
}

export interface Accounts {
  readonly handlers: Handlers
  /** For the piece that starts sessions. */
  readonly forStarts: ForStarts
  /** Claude Code's report about itself, for whoever answers `health.read` (its `refresh` goes in). Undefined: it couldn't be read, and there is none from before. */
  readonly health: Pick<Health, "read">
  /** The sessions the hidden look-ups are: never shown, searched or counted (AS-34). */
  readonly hidden: HiddenLookUps
  /** The folders they and the sign-ins run in. */
  readonly hiddenFolders: readonly string[]
  /** Every start of an agent goes past it: `lastLook.guard(terminals)` in place of the terminals. */
  readonly lastLook: LookBeforeStart
  /** What a session of Claude Code goes with, and `givens.guard(terminals)`: the terminals for whoever starts one (DESIGN §10.37). */
  readonly givens: Givens
  readonly runsOn: RunsOnList
  /** Whoever hears of a trouble, an update or jobs of an older version tells it here. */
  readonly standing: Standing
  /** The isolated sessions' own sign-in. */
  readonly agentAccounts: AgentAccounts
  readonly providers: Providers
  readonly stops: Stops
  start(): Promise<void>
  stop(): Promise<void>
}

export async function createAccounts(o: AccountsOptions): Promise<Accounts> {
  const { core, storage, sessions } = o
  const clock = o.clock ?? systemClock
  const timer = o.timer ?? systemTimer
  const report: Report = o.report ?? (() => {})
  const runner = o.runner ?? realRunner
  const { picture } = core
  const computer = () => picture.view().server.name
  // As they are kept: the picture leaves out a setting until its feature is announced, and "off" would be taken for "on" while the server starts.
  const settings = () => storage.settings.get()
  const withCodex = () => settings().withCodex
  const lookUpFolder = path.join(o.ownFolder, "look-up")
  const signInFolder = path.join(o.ownFolder, "sign-in")
  for (const f of [lookUpFolder, signInFolder]) await fs.mkdir(f, { recursive: true, mode: 0o700 })

  // Wherever Claude Code is asked or its settings are read, it is with the folder of the account in use at that moment.
  let agentAccounts!: AgentAccounts
  let providers!: Providers
  let stops!: Stops
  const claudeFolder = (): string => agentAccounts.startWith("claude_code")?.folder ?? o.claude?.folder ?? ""
  const inUse = (): Record<string, string> => agentAccounts.startWith("claude_code")?.env ?? {}
  const env = (): Record<string, string> => ({ ...o.claude?.env, ...inUse() })
  const program = (): Program | null => o.claude?.program ?? null
  const codexServesInUse = (): boolean => {
    const at = agentAccounts.startWith("codex")
    return at === undefined || (o.codex?.servesFolder?.() ?? o.codexAccounts?.usualFolder) === at.folder
  }

  // Everything that starts an agent in a terminal goes past the last look, the sign-ins too.
  const lastLook = new LookBeforeStart({ claudeDir: () => o.claude?.folder ?? "", managedSettings: [...o.managedSettings], codexDir: () => o.codexAccounts?.usualFolder, toml: o.toml, report })
  // The sign-ins alone go past it without `givens`: they run no session.
  const terminals = lastLook.guard(o.terminals)
  const givens: Givens = new Givens({
    lastLook, managedSettings: o.managedSettings, startedWith: o.startedWith, added: () => o.claude?.env ?? {}, usualFolder: () => o.claude?.folder ?? "",
    startWith: (id) => agentAccounts.startWith("claude_code", id), provider: (id) => providers.get(id), keyFolder: (id, name, key) => agentAccounts.keyFolder(id, name, key),
  })
  let runsOn: RunsOnList | undefined
  const signInTerminals: SignInTerminals = {
    get: (id) => o.signInTerminals.get(id),
    start: async (s) => {
      const baseEnv = ownSignInEnv(s.baseEnv ?? { ...o.startedWith })
      await lastLook.orThrow({ agent: s.agent, program: s.program, args: s.args ?? [], folder: s.folder, env: s.env ?? {}, baseEnv })
      return o.signInTerminals.start({ ...s, baseEnv })
    },
  }

  const commands = o.claude ? new ClaudeCommands(o.claude.program, runner, report, ownSignInEnv({ ...o.startedWith, ...o.claude.env }), inUse) : null
  const lookups = new HiddenLookups({
    terminals: givens.guard(o.terminals), claude: program, folder: lookUpFolder, configDir: claudeFolder, env, clock, report,
    given: async () => {
      const g = await givens.make()
      return "no" in g ? undefined : g
    },
    ...(o.waits?.lookUpStart !== undefined ? { startMs: o.waits.lookUpStart } : {}), ...(o.waits?.lookUpRead !== undefined ? { readMs: o.waits.lookUpRead } : {}),
  })
  const standing = new Standing({
    clock, timer, report, picture, accounts: storage.accounts, claude: commands, lookups, withCodex, sessions, claudeFolder, computer, codexServesInUse,
    providersAvailable: () => providers.anyUsable(),
    // Never waited for: whoever says so may stand in the very line this would wait in.
    signedInAgain: (ended) => {
      void stops.afterSignIn(ended.occurrence).catch(() => {})
      void health.signedIn().catch(() => {})
    },
    ...(o.codex ? { codex: o.codex } : {}), ...(o.zone !== undefined ? { zone: o.zone } : {}),
  })
  const health = new Health({ clock, report, lookups, standing, claudeFolder, managedSettings: o.managedSettings })
  providers = new Providers({
    clock, timer, report, picture, store: storage.providers, kept: await storage.files.open(FILES.sessionProviders), http: o.http ?? realHttp, sessions,
    waiting: (id) => stops.waitingOn(id), ...(o.lookup ? { lookup: (host) => o.lookup!(host) } : {}), ...(o.waits?.key !== undefined ? { keyWait: o.waits.key } : {}),
    otherNames: () => agentAccounts.folders("claude_code").filter((f) => !f.removed && f.runsOn === undefined).map((f) => f.name),
    isForNew: (id) => runsOn?.forNew() === id, listChanged: () => runsOn?.publish(),
    // Without its folder it is made at the first start; what stood in the way is said then.
    saved: (e) => agentAccounts.keyFolder(e.id, e.name, e.key ?? "").then(() => {}, () => report({ kind: "store_failed", what: "accounts" })),
    removed: (id) => agentAccounts.keyFolderGone(id),
  })

  /** The account a session runs with; the usual one where nothing says so, and an agent without a list of accounts has one alone. */
  const accountOf = (k: Known): string => {
    const agent = k.summary.agent as AgentName
    return k.summary.account?.accountId ?? agentAccounts.folders(agent).find((f) => f.usual)?.accountId ?? agentAccounts.inUseId(agent)
  }
  stops = new Stops({
    clock, timer, report, sessions, standing, providers, continuations: storage.continuations, sessionsState: storage.sessionsState, terminals: o.terminals, typist: o.typist,
    claudeFolder, withAccountInUse: (k) => accountOf(k) === agentAccounts.inUseId(k.summary.agent as AgentName),
    continueAfterSignIn: () => settings().continueAfterSignIn, ...(o.codex ? { codex: o.codex } : {}), ...(o.isolatedAgain ? { isolatedAgain: o.isolatedAgain } : {}),
  })

  /** An agent was signed in to in an account's folder: what waited for that goes on, and nothing of another account. */
  const signedInTo = async (agent: AgentName, accountId: string): Promise<void> => {
    const itsOwn = (k: Known): boolean => k.summary.agent === agent && accountOf(k) === accountId
    const inUse = agentAccounts.inUseId(agent) === accountId
    const before = inUse ? standing.trouble(agent) : undefined
    if (inUse) {
      await standing.ended(agent)
      await standing.check(agent, false)
      // Not waited for: it takes some 20 s, and nothing hangs on it.
      if (agent === "claude_code") void health.signedIn().catch(() => {})
    }
    await stops.afterSignIn(before?.trouble.kind === "sign_in" ? before.occurrence : `signin:${clock.now()}`, itsOwn)
  }
  const signIns = new SignIns({
    clock, timer, report, picture, terminals, claude: program, env, folder: signInFolder, computer, window: o.machine === "mac", runner,
    ...(o.waits?.signIn ? { waits: o.waits.signIn } : {}),
    signedIn: async (_kind, of) => {
      standing.setSignInRunning(false)
      const all = agentAccounts.folders("claude_code")
      const at = all.find((f) => !f.usual && !f.removed && f.folder === of[FOLDER_VARIABLE.claude_code]) ?? all.find((f) => f.usual)
      if (at) await signedInTo("claude_code", at.accountId)
      void agentAccounts.look("claude_code", true)
    },
  })

  /** Its process is there, it is at work, or Codex's own server has it open. */
  const isRunning = (k: Known): boolean =>
    k.pid !== undefined || (k.terminalId !== undefined && o.terminals.list().some((t) => t.terminalId === k.terminalId && !t.ended)) ||
    ["under_way", "asks_you"].includes(String((k.summary.state as { kind?: string }).kind)) || (k.summary.agent === "codex" && o.codex?.drives(k.id) === true)
  const onItsAccount = (k: Known): boolean => (providers.paidThrough(k.id) ?? k.summary.provider.id) === "subscription"
  const names = new Set(Object.values(FOLDER_VARIABLE).filter((v) => !!o.startedWith[v]))
  if (TOKEN_VARIABLE in o.startedWith) names.add(TOKEN_VARIABLE)
  agentAccounts = new AgentAccounts({
    clock, timer, report, storage, startedWith: names, terminals: signInTerminals, picture, shares: new Shares({ toml: o.toml }), signInFolder, computer,
    agents: [
      ...(o.claude && commands ? [new ClaudeAccounts({ program: o.claude.program, commands, usualFolder: o.claude.folder, managedSettings: [...o.managedSettings], machine: o.machine, env: o.claude.env ?? {} })] : []),
      ...(o.codexAccounts ? [o.codexAccounts] : []),
    ],
    ...(o.isolatedBox ? { box: o.isolatedBox } : {}), ...(o.waits?.answer !== undefined ? { answerWait: o.waits.answer } : {}),
    otherNames: () => providers.kept().map((e) => e.name), listChanged: (deviceId) => runsOn?.publish(deviceId), looked: async (agent) => (agent === "claude_code" ? runsOn?.look() : undefined),
    deviceName: (id) => picture.view().devices.find((d) => d.deviceId === id)?.name,
    agentOn: (agent) => agent !== "codex" || withCodex(),
    signInElsewhere: (agent) => agent === "claude_code" && signIns.running(),
    running: (agent, accountId) => sessions.list().filter((k) => k.summary.agent === agent && !k.summary.sealed && accountOf(k) === accountId && onItsAccount(k) && isRunning(k)).length,
    switched: (agent) => void standing.accountChanged(agent, "switched").then(() => (agent === "claude_code" ? stops.accountChanged() : undefined)).catch(() => {}),
    otherPerson: (agent) => void standing.accountChanged(agent, "at_the_computer").catch(() => {}),
    signedIn: (agent, place) => void (place.kind === "account" && signedInTo(agent, place.accountId).catch(() => {})),
  })

  runsOn = new RunsOnList({
    accounts: agentAccounts, providers, standing, givens, picture, sessions: () => sessions.list(), isRunning, deviceName: (id) => picture.view().devices.find((d) => d.deviceId === id)?.name,
  })
  const list = runsOn

  const models = new Models({ clock, report, lookups, standing, providers, claudeFolder, codexServesInUse, ...(o.codex ? { codex: o.codex } : {}) })
  const hiddenFolders = [lookUpFolder, signInFolder]
  const activity = new Activity({ clock, timer, report, files: storage.files, sessions, folders: () => agentAccounts.folders(), hiddenFolders, ...(o.zone !== undefined ? { zone: o.zone } : {}) })
  const sessionProviders = new SessionProviders({
    sessions, providers, timer, keyOf: (accountId) => agentAccounts.folders("claude_code").find((f) => f.accountId === accountId)?.runsOn, takenOff: (id) => storage.sessionsState.isTakenOff(id),
    ...(o.recordedProvider ? { recorded: (id) => o.recordedProvider!(id) } : {}), ...(o.addressOf ? { addressOf: (pid) => o.addressOf!(pid) } : {}),
  })
  const unhear: (() => void)[] = []

  return {
    handlers: accountRequests({
      standing, signIns, agentAccounts, providers, runsOn: list, stops, models, activity, remembered: storage.remembered, computer, withCodex,
      async signOut() {
        if (!commands) return false
        await commands.logout()
        const s = await commands.authStatus()
        const done = s.kind === "ok" && !s.value.loggedIn
        report({ kind: "signed_out", agent: "claude_code", how: done ? "done" : "not_confirmed" })
        if (done) await standing.heard("claude_code", { kind: "sign_in", why: "ended" }, { at: clock.now(), from: "sign_out" })
        await standing.check("claude_code", false)
        void agentAccounts.look("claude_code", true)
        return done
      },
    }),
    forStarts: forStarts({ agentAccounts, standing, providers, models, newestOn: () => picture.view().settings.newestModel === true, lastLook, givens, runsOn: list }),
    health,
    hidden: { has: (id) => lookups.has(id) },
    hiddenFolders,
    lastLook,
    givens,
    runsOn: list,
    standing,
    agentAccounts,
    providers,
    stops,
    async start() {
      await o.terminals.ready()
      // Which account is in use comes first: after it, agents are asked.
      await agentAccounts.open()
      for (const agent of ["claude_code", "codex"] as const) {
        const since = agentAccounts.index.get(agent).added.find((a) => a.accountId === agentAccounts.inUseId(agent))?.latestUseAt
        if (since !== undefined) standing.accountSince(agent, since)
      }
      // A server that was stopped in the middle of one leaves nothing hidden running.
      await signIns.endLeftovers()
      for (const t of o.terminals.list()) if (t.startedFor === LOOKUP_MARK && !t.ended) o.terminals.end(t.terminalId)
      providers.start()
      await standing.start({ connections: () => core.connections() })
      unhear.push(standing.onChange(() => list.publish()), sessions.onChange(() => {
        standing.sessionsChanged()
        providers.publish()
        agentAccounts.publish()
      }))
      await sessionProviders.start()
      await stops.start()
      agentAccounts.start()
      await list.start()
      activity.start()
      core.offer("activity_report", "continue_after_signin", "providers", "runs_on")
    },
    async stop() {
      for (const u of unhear.splice(0)) u()
      stops.stop()
      standing.stop()
      providers.stop()
      list.stop()
      signIns.stop()
      agentAccounts.stop()
      sessionProviders.stop()
      await activity.stop()
    },
  }
}
