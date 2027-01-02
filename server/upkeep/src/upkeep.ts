/**
 * Setup and upkeep, put together: the requests it serves on the live core, the parts of the picture it keeps, and what it gives the other parts.
 * The host makes one with `createUpkeep`, calls `start()` once the core and the storage are there, and `stop()` at the end.
 */
import { homedir } from "node:os"
import { type AgentOnServer, type AppOffer, type Battery } from "../../codec/src/index.ts"
import type { Handlers, LiveCore } from "../../live/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import type { HttpRoute } from "../../way-in/src/index.ts"
import { Health } from "./health.ts"
import { ANDROID_PACKAGE, TRIAL_PACKAGE } from "./names.ts"
import { AGENTS, PROGRAMS, sessionsIn, type AccountFolder, type AccountFolders, type AccountPaths, type AgentKind, type ClaudeProgram, type Clock, type FolderJudge, type Log, type MakeSetup, type Program, type SessionsAtWork, type SessionToolServers, type Timer } from "./ports.ts"
import { agentCommands, runProgram } from "./programs.ts"
import type { UpkeepNotice } from "./notices.ts"
import { defaultPlaces, type AgentPlaces } from "./setup/common.ts"
import { AgentSetup } from "./setup/setup.ts"
import { EveryAccount } from "./setup/every-account.ts"
import { Speech, type SpeechOptions } from "./speech/service.ts"
import { Seen } from "./toolservers/seen.ts"
import { ToolServers } from "./toolservers/service.ts"
import { AgentUpdates, type AgentUpdatesOptions } from "./updates/agent-updates.ts"
import { newestPublished } from "./updates/newest.ts"
import { askLoginShell } from "./updates/shell.ts"
import { systemPackages } from "./updates/system-packages.ts"
import { AppLogs, appLogRoute } from "./upkeep/app-logs.ts"
import { AppOffers } from "./upkeep/app-offer.ts"
import { BatteryWatch, type BatteryOptions } from "./upkeep/battery.ts"
import { ServerLogs, type LogLimits } from "./upkeep/logs.ts"
import { Looks } from "./upkeep/looks.ts"
import { ReleaseNotes } from "./upkeep/release-notes.ts"
import { githubReleases, releaseAddress, type ReleaseSource } from "./upkeep/releases.ts"
import { SelfUpdate, type Installation, type SelfUpdateOptions } from "./upkeep/self-update.ts"

export interface UpkeepOptions {
  storage: ServerStorage
  core: LiveCore
  clock: Clock
  timer: Timer
  /** This computer's name, for sentences about it. */
  serverName: () => string
  /** How this server is installed (`detectInstall`). */
  install: Installation
  /** The writers of the agents' files, joined to Codex as this server drives it. */
  makeSetup: MakeSetup
  /** The one judge of folders. */
  folders: FolderJudge
  /** The one function that gives out paths in an agent's folder. */
  paths: AccountPaths
  /** The accounts of each agent. A function, since they are made after this part: they need its `everyAccount`. Undefined: the usual folders alone. */
  accounts?: () => AccountFolders | undefined
  /** Whose account the agent works with, in plain words. */
  account?: (agent: AgentKind) => string | undefined
  /** This server's own hooks as settings, for the folders of every account once the person put them into the usual one. */
  hooks?: () => Record<string, unknown> | null
  /** The MCP servers of running sessions. Absent: no session can be asked. */
  sessionToolServers?: SessionToolServers
  /** The owner's notices on the server. */
  notify?: (n: UpkeepNotice) => void
  /** Ends this server so that the service starts it again. */
  restartNow: () => void
  log?: Log

  // ---- What is otherwise found on this computer or on the network, and what a test hands in.
  /** Where the releases are (default: what `releases.json` names); null: nowhere. */
  releases?: ReleaseSource | null
  places?: AgentPlaces
  home?: string
  shell?: AgentUpdatesOptions["shell"]
  newest?: AgentUpdatesOptions["newest"]
  packages?: AgentUpdatesOptions["packages"]
  onNetworkDisk?: AgentUpdatesOptions["onNetworkDisk"]
  sessions?: SessionsAtWork
  speech?: SpeechOptions
  battery?: Pick<BatteryOptions, "platform" | "read">
  freeDisk?: SelfUpdateOptions["freeDisk"]
  proofMs?: number
  logLimits?: LogLimits
  /** A number from 0 up to and without `below`. */
  random?: (below: number) => number
}

export interface Upkeep {
  start(): Promise<void>
  stop(): void
  /** For the way in, which gives the app out. */
  appFile(): { offer: AppOffer; path: string } | null
  /** For the way in: where the apps' logs arrive. */
  appLogRoute: HttpRoute
  /** What the accounts of an agent share, and the settings a session starts with. */
  everyAccount: EveryAccount
  /** Where the agents are, and whether a session may start now. */
  updates: AgentUpdates
  /** `setSwitch`: for whoever serves `settings.change`. */
  selfUpdate: SelfUpdate
  /** `listenOn(wayIn)`: joins the channel. */
  speech: Speech
  setup: AgentSetup
  toolServers: ToolServers
  /** `summary(agent)`: for `AgentOnServer.health`. `signedIn(agent, accountId)`: after each sign-in, so that the report is read anew. */
  health: Health
  logs: ServerLogs
}

function ownReleases(): ReleaseSource | null {
  const at = releaseAddress()
  return at && githubReleases(at)
}

export function createUpkeep(o: UpkeepOptions): Upkeep {
  const { storage, core, clock, timer } = o
  const { picture } = core
  const home = o.home ?? homedir()
  const places = o.places ?? defaultPlaces()
  const releases = (o.releases === undefined ? ownReleases() : o.releases) ?? undefined
  const notify = (n: UpkeepNotice): void => o.notify?.(n)

  const logs = new ServerLogs({ folder: storage.folder, settings: storage.settings, clock, timer, changed: (s) => picture.setServerLog(s), ...(o.logLimits ? { limits: o.logLimits } : {}) })
  const log: Log = (event, fields) => {
    logs.own.line(event, fields)
    o.log?.(event, fields)
  }

  const accounts = (): AccountFolders | undefined => o.accounts?.()
  const inUse = (agent: AgentKind): AccountFolder | undefined => {
    const a = accounts()
    return a?.list(agent).find((x) => x.accountId === a.inUseId(agent))
  }

  const updates = new AgentUpdates({
    storage, clock, timer, places: { ...places, home }, notify, log,
    serverName: o.serverName,
    shell: o.shell ?? (() => askLoginShell({ timer })),
    newest: o.newest ?? newestPublished(),
    packages: o.packages ?? systemPackages(),
    sessions: o.sessions ?? sessionsIn(picture),
    container: o.install.kind === "unavailable" && o.install.why === "container",
    accounts: (agent) => (accounts()?.list(agent) ?? []).filter((a) => !a.removed).length || 1,
    changed: (p) => tellUpdate(p),
    ...(o.onNetworkDisk ? { onNetworkDisk: o.onNetworkDisk } : {}),
  })
  /** Its page shows it at once: for an agent as a part of its own entry, which others keep. */
  const tellUpdate = (p: Program): void => {
    if (p === "copilot") return picture.setCompanions(updates.companions())
    const now = picture.view().agents.find((a: AgentOnServer) => a.agent === p)
    if (!now) return
    const version = updates.version(p)
    picture.setAgent({ ...now, ...(version !== undefined ? { version } : {}), update: updates.state(p) })
  }

  const envOf = (agent: AgentKind): Record<string, string> => ({ ...updates.env(), ...inUse(agent)?.env })
  const claude: ClaudeProgram = {
    program: async () => {
      const command = updates.path("claude_code")
      return command === undefined ? undefined : { command, env: envOf("claude_code") }
    },
    run: async (words, r) => {
      const command = updates.path("claude_code")
      return command === undefined ? { code: null } : { code: (await runProgram(command, [...words], { cwd: r.folder, timeoutMs: r.timeoutMs, env: envOf("claude_code") })).code }
    },
  }

  const seen = new Seen(clock)
  const everyAccount = new EveryAccount({ places, paths: o.paths, accounts, log, ...(o.hooks ? { hooks: o.hooks } : {}) })
  const setup = new AgentSetup({
    places, storage, clock, timer, claude, seen, accounts, everyAccount, home, log,
    makeSetup: o.makeSetup,
    folders: o.folders,
    commands: agentCommands((agent) => updates.path(agent), () => updates.env()),
    signInChanged: (s) => picture.setToolServerSignIn(s),
    serverName: o.serverName,
    about: (agent) => {
      const version = updates.version(agent)
      return { account: o.account?.(agent) ?? "Not known here", ...(version !== undefined ? { version } : {}) }
    },
    withCodex: () => storage.settings.get().withCodex,
    changed: (agent, files) => core.tell({ type: "setup_files_changed", agent, files }),
  })
  const toolServers = new ToolServers({
    setup, seen, clock, timer, log,
    accountInUse: (agent) => {
      const a = inUse(agent)
      return a?.usual ? undefined : a?.accountId
    },
    isUsual: (agent, id) => accounts()?.list(agent).find((a) => a.accountId === id)?.usual === true,
    ...(o.sessionToolServers ? { sessions: o.sessionToolServers } : {}),
  })

  const health = new Health({
    clock, log,
    version: () => updates.version("claude_code"),
    account: () => inUse("claude_code")?.accountId,
    run: async (args, timeoutMs) => {
      const command = updates.path("claude_code")
      return command === undefined ? { code: null, output: "", startFailed: true } : runProgram(command, args, { cwd: "/", timeoutMs, env: envOf("claude_code") })
    },
    inForce: () => setup.inForce(),
    changed: () => {
      const now = picture.view().agents.find((a: AgentOnServer) => a.agent === "claude_code")
      const summary = health.summary("claude_code")
      if (now && summary) picture.setAgent({ ...now, health: summary })
    },
  })

  const releaseNotes = new ReleaseNotes({ folder: storage.folder, clock, timer, log, ...(releases ? { source: releases } : {}) })
  const speech = new Speech({ ...o.speech, core, folder: storage.folder, clock, timer, log, serverName: o.serverName })
  const selfUpdate = new SelfUpdate({
    storage, clock, timer, notify, log,
    install: o.install,
    restartNow: o.restartNow,
    look: () => void looks.release(),
    changed: (u) => picture.setServerUpdate(u),
    ...(releases ? { releases } : {}), ...(o.freeDisk ? { freeDisk: o.freeDisk } : {}), ...(o.proofMs !== undefined ? { proofMs: o.proofMs } : {}),
  })
  const appOffers = new AppOffers({ storage, clock, timer, notify, log, androidPackage: ANDROID_PACKAGE, trialPackage: TRIAL_PACKAGE, changed: (offer) => picture.setAppOffer(offer), ...(releases ? { releases } : {}) })
  const looks = new Looks({ timer, log, selfUpdate: () => selfUpdate, appOffers: () => appOffers, agents: () => updates.look(), ...(releases ? { releases } : {}), ...(o.random ? { random: o.random } : {}) })
  const battery = new BatteryWatch({ clock, timer, ...o.battery, changed: (b: Battery) => picture.setServer({ ...picture.view().server, battery: b }) })
  const appLogs = new AppLogs({ storage, clock, timer, notify, log })

  const handlers: Handlers = {
    "server_log.switch": async (req) => ({ ok: await logs.switch(req.on) }),
    ...health.handlers,
    ...updates.handlers,
    ...setup.handlers,
    ...toolServers.handlers,
    ...releaseNotes.handlers,
    ...speech.handlers,
  }

  let forgetRemoved: (() => void) | null = null

  return {
    appFile: () => appOffers.appFile(),
    appLogRoute: appLogRoute(appLogs),
    everyAccount, updates, selfUpdate, speech, setup, toolServers, health, logs,

    async start() {
      await logs.start()
      core.serve(handlers)
      forgetRemoved = core.onDeviceRemoved((id) => {
        setup.writing.signIn.deviceRemoved(id)
        void updates.deviceRemoved(id).catch(() => log("switches_not_taken_back"))
      })
      await selfUpdate.start()
      picture.setServerUpdate(selfUpdate.view())
      picture.setServerLog(await logs.state())
      await appOffers.start()
      picture.setAppOffer(appOffers.offer())
      picture.setToolServerSignIn(null)
      updates.start()
      for (const p of PROGRAMS) tellUpdate(p)
      setup.start()
      await speech.start()
      await battery.start()
      await appLogs.start()
      looks.start()
      core.offer("agent_setup", "agent_update", "agent_upkeep", "copilot", "health", "self_update", "app_logs", "server_log")
      log("upkeep_started", { agents: AGENTS.filter((a) => updates.path(a) !== undefined).length })
    },
    stop() {
      forgetRemoved?.()
      forgetRemoved = null
      looks.stop()
      speech.stop()
      setup.writing.signIn.close()
      setup.stop()
      updates.stop()
      selfUpdate.stop()
      appOffers.stop()
      battery.stop()
      appLogs.stop()
      logs.stop()
    },
  }
}
