/**
 * The server: takes everything from outside, makes the pieces, joins them and runs them. It decides nothing of its own. One server for each
 * state folder. A mistake in the joining stops the start; a part that can't run (a port in use, no Claude Code, a damaged file) is
 * marked as failed and said, and the rest runs on (SAFETY CS-21).
 */
import { createHmac, randomBytes } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { createLiveCore, answersOnDisk, systemClock, systemTimer, type Clock, type DeviceEntry, type Handlers, type LiveCore, type Timer } from "../../live/src/index.ts"
import { type RequestType, type SealedStatus, type ServerNotice } from "../../codec/src/index.ts"
import { checkStateFolder, FILES, noticeWords as storageWords, openServerStorage, realDisk, type ServerStorage } from "../../storage/src/index.ts"
import { CLOSE, createWayIn, isAllowedSource, networksHere, wayInWords, type WayIn, type WayInStatus } from "../../way-in/src/index.ts"
import { openAdminSocket } from "../../way-in/src/admin.ts"
import { ensureIdentity, identityFacts } from "../../way-in/src/identity.ts"
import {
  createSignInTerminals, createTerminals, createTerminalViews, createTypist, holdCommand, berthsFolder, keepBerths, startedByOf, type Berths, type TerminalsServer,
} from "../../terminals/src/index.ts"
import {
  BoardHelpers, Chats, conversationHandlers, ConversationFiles, Finder, LastSteps, mask, type Homes, WentBack,
} from "../../conversations/src/index.ts"
import { conversationUses, knownSessions, SealedRecords, sessionRequests, sessionsInTerminals, thisComputer, turnedCalls, Watcher, type Computer } from "../../sessions/src/index.ts"
import { createDesk, OwnScreens, type DeskServer } from "../../asks/src/index.ts"
import { CodexAccounts, CodexBox, CodexServer } from "../../codex/src/index.ts"
import { createStarts, type StartsPiece } from "../../start/src/index.ts"
import { createFilesAndWeb, looksInto, type FilesAndWeb, type PushTools } from "../../files/src/index.ts"
import { AccountPlaces, agentPath, createAccounts, readAnswer, realAgentPath, settingsOf, type Accounts, type AccountsOptions } from "../../accounts/src/index.ts"
import { createUpkeep, upkeepWords, type Installation, type Upkeep, type UpkeepOptions } from "../../upkeep/src/index.ts"
import { EDITORS } from "../../upkeep/src/setup/editors.ts"
import { harmless } from "../../upkeep/src/upkeep/logs.ts"
import { createSealed, type DockerPort, type Sealed, type SealedOptions } from "../../isolated/src/index.ts"

import { AGENT_NOTE } from "./agent-note.ts"
import { internetQuestion, type Waits } from "./internet.ts"
import { typedByHand } from "./own-shell.ts"
import { claudeEnv, programFile, setOutside, settingsFileIn, type ProgramRef } from "./agent-programs.ts"
import { joinAnswerers } from "./answerers.ts"
import { HereSignIns } from "./cli-accounts.ts"
import { buildFacts, publicSettings, sealedCan, serverName } from "./facts.ts"
import { keptRow, ROW_PORTS } from "./port-row.ts"
import { hearsAsks, hearsCodex, keptWithOf, keyOfSession, toolServersOfSessions, turnedHelpers, workForFiles } from "./joins.ts"
import { strangersPid } from "./from-agent.ts"
import { pidAlive, takeLock } from "./lock.ts"
import { wayInAtFirstStart, type Machine } from "./machine.ts"
import { STATE_VARIABLE } from "./names.ts"
import { ANDROID_PACKAGE, TRIAL_PACKAGE } from "../../upkeep/src/names.ts"
import { createNotices, LateLog, reportLine, type NoticeLine, type Notices } from "./notices.ts"
import { END_MS, PORT_AGAIN_MS, SAID_BACK_CHARS } from "./numbers.ts"
import { forgetMe, settingsChange } from "./own-handlers.ts"
import { cantTakeGate, HOOKS_ARE_THE_OTHERS, OwnHooks, settingsFiles } from "./own-settings.ts"
import { openOwnerSocket } from "./owner-socket.ts"
import { standsBeside, needsNoNaming, whatToLaunch, whereabouts, below, PROGRAM_FOLDER, programVersion, type Whereabouts } from "./whereabouts.ts"
import { findProjectsFolders, takeProjectsFolder, wouldTake } from "./projects.ts"
import { talk } from "./sealed-sessions.ts"
import { setupWriting } from "./setup-writing.ts"
import { NO_PORTS, wayInOffWords } from "./server-words.ts"
import { makeStartHook } from "./session-start.ts"
import { keepSettings, shellDoor, type ShellAgent } from "./shell-start.ts"
import * as textGuard from "./text-guard.ts"
import { lastWords, PersonWords, SentMessages } from "./words-said.ts"
import { Work } from "./work.ts"

export type { ProgramRef }
export { systemClock, systemTimer }

export interface ServerOptions {
  /** The state folder. */
  state: string
  home: string
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  uid?: number
  /** Where the owner's sockets go, when not where `whereabouts.ts` says. */
  runtime?: string
  /** In place of the kept ports; 0: the system picks. `web: null`: no web links. */
  ports?: Partial<{ wayIn: number; hooks: number; web: number | null }>
  bindHost?: string
  clock?: Clock
  timer?: Timer
  machine: Machine
  interfaces?: () => NodeJS.Dict<os.NetworkInterfaceInfo[]>
  /** The agents' programs as the host found them; null: not found. Never looked for here. */
  programs: { claude: ProgramRef | null; codex: ProgramRef | null }
  claudeConfigDir: string
  codexHome: string
  /** The person's own `git`, `gh` and `glab`, by their whole paths. */
  tools: PushTools
  version: string
  install: Installation
  /** How an update's restart happens. Unless given: stop and end, and the service starts the program again. */
  restartNow?: () => void
  computer?: Computer
  docker: DockerPort
  /** What the program itself lies in: no isolated session may see it. */
  serverFolders: string[]
  /** This program's own folder, as it really is; left out: the one this file is in. */
  programFolder?: string
  /** Where new projects go on a fresh install; unless given it is chosen as `setup` does with `--yes`. */
  projectsFolder?: string
  /** Where the agents were found or looked for, for `status`. */
  agentWords?: { claude: string; codex: string }
  /** What tests stand in for. */
  test?: {
    judgeSource?: (remote: string | undefined) => boolean
    sealed?: Partial<SealedOptions>
    upkeep?: Partial<UpkeepOptions>
    /** The installed Claude Code's version, where no program of that name is there to be asked. */
    claudeVersion?: () => string | undefined
    /** So long an agent is waited for when it is asked who is signed in; milliseconds. */
    answerWait?: number
    /** Stands for a prompt in a terminal of the person's own, which a test has none of (`own-shell.ts`). */
    typedByHand?: (pid: unknown) => boolean
    /** Who answers when a key is tried: nobody out there hears of a test. */
    http?: AccountsOptions["http"]
    /** So long an MCP server's call runs before it may be believed to have gone to the background; milliseconds. */
    toolCallsMoveAfterMs?: number
    /** A computer so slow that typing takes seconds: the wait between two keys, and how late the conversation is seen to have what was typed; milliseconds. */
    slowTyping?: { betweenKeysMs: number; seenAfterMs: number }
  }
}

export const PARTS = ["accounts", "claude_code", "codex", "files", "hooks", "owner_socket", "sealed", "starts", "upkeep", "watcher", "way_in", "web"] as const
export type PartName = (typeof PARTS)[number]
export interface PartState {
  state: "failed" | "off" | "running"
  says?: string
}

export interface ServerStatus {
  version: string
  pid: number
  state: string
  startedAt: number
  name: string
  machine: string
  serverId: string
  wayIn: WayInStatus
  /** What `setup` compares with the program it belongs to. */
  programFolder: string
  hooksPort: number | null
  webPort: number | null
  parts: Record<PartName, PartState>
  agents: { claude: string | null; codex: string | null }
  agentWords?: { claude: string; codex: string }
  connections: number
  sessions: number
  terminals: number
  install: { kind: string; why?: string }
}

export interface RunningServer {
  /** What the devices call this computer. */
  readonly name: string
  readonly lies: Whereabouts
  readonly storage: ServerStorage
  readonly core: LiveCore
  readonly wayIn: WayIn
  readonly terminals: TerminalsServer
  readonly berths: Berths
  readonly watcher: Watcher
  readonly desk: DeskServer
  readonly codex: CodexServer | null
  readonly starts: StartsPiece
  readonly files: FilesAndWeb
  readonly accounts: Accounts
  readonly upkeep: Upkeep
  readonly sealed: Sealed
  readonly work: Work
  readonly hereSignIns: HereSignIns
  readonly ownHooks: OwnHooks
  readonly notices: Notices
  readonly claudeSettingsFile: string
  /** What of the server's own environment tells an agent which sign-in to use: names alone. */
  readonly outside: ReturnType<typeof setOutside>
  /** The sealed status as it was last published. */
  sealedStatus(): SealedStatus | null
  /** The installed one's, once it was asked. */
  claudeVersion(): string | undefined
  /** Every device is told of the settings as they are now. */
  settingsChanged(byDevice?: string): void
  /** Whether `nebrio sealed internet on` was typed by a person at a prompt of their own. */
  typedByHand(pid: unknown): boolean
  /** The internet of isolated sessions was turned on or off here: every device is told, and what waited for it goes on or stops. */
  internetTurned(): void
  /** Whether isolated sessions can be here at all; else why not, in words. */
  sealedPossible(): { ok: true } | { ok: false; says: string }
  waitsForInternet(): Waits
  /** Who answers each request type. */
  answerers(): Record<RequestType, string>
  status(): ServerStatus
  hookSettings(): Record<string, unknown> | null
  /**
   * Ends every connection (the apps come again by themselves), listener and timer, and lets go of the lock. Berths and the sessions in them
   * run on. Safe to call twice.
   */
  stop(code?: number): Promise<void>
  readonly stopped: Promise<void>
}

export type StartOutcome = { ok: true; server: RunningServer } | { ok: false; why: "in_use"; pid: number; says: string } | { ok: false; why: "state_folder"; says: string }

/** One after the other: a turn that takes long isn't run twice. */
function every(timer: Timer, ms: number, fn: () => void): () => void {
  let off = (): void => {}
  const again = (): void => {
    off = timer.after(ms, () => {
      again()
      fn()
    })
  }
  again()
  return () => off()
}

/** Cards that say something of the server's own beside their session: some ten times as many as anybody has open. */
const CARD_NOTICES_KEPT = 50

/** The key the hooks bring, made from the server's own private key and the name of the address it opens: the same after every restart, so that running sessions still reach the server. */
export const hookKeyFrom = (keyPem: string): string => createHmac("sha256", keyPem).update("agent-event").digest("base64url")

export async function startServer(o: ServerOptions): Promise<StartOutcome> {
  const clock = o.clock ?? systemClock
  const timer = o.timer ?? systemTimer
  const startedAt = clock.now()
  const state = path.resolve(o.state)
  const beside = standsBeside(state, o)
  const lies: Whereabouts = o.runtime ? { ...below(state, o.runtime), ...(beside ? { beside: true } : {}) } : whereabouts(state, { platform: o.platform, home: o.home, env: o.env, ...(o.uid !== undefined ? { uid: o.uid } : {}) })

  // ---- the state folder, the lock, the storage
  const check = await checkStateFolder(state, realDisk)
  if (!check.ok) return { ok: false, why: "state_folder", says: check.says }
  const locked = takeLock(state)
  if (!locked.ok) return locked.why === "in_use" ? { ok: false, why: "in_use", pid: locked.pid, says: `Another Nebrio server (process ${locked.pid}) already runs on ${state}.` } : { ok: false, why: "state_folder", says: locked.says }
  const log = new LateLog()
  const notices = createNotices({ now: () => clock.now(), log: () => log.real })
  const cleanups: (() => unknown)[] = [() => locked.lock.release()]
  const undo = async (): Promise<void> => {
    for (const c of cleanups.reverse()) await Promise.resolve().then(c).catch(() => {})
  }
  const report = (piece: string) => (p: unknown) => reportLine(log, piece, p)

  try {
    const fresh = !fs.existsSync(path.join(state, "settings.json"))
    const firstWayIn = wayInAtFirstStart(o.machine)
    const look = { home: o.home, env: o.env, claudeConfigDir: o.claudeConfigDir, now: clock.now() }
    const projectsFolder = o.projectsFolder ?? (fresh ? takeProjectsFolder(look) : wouldTake(findProjectsFolders(look)))
    let core: LiveCore | null = null
    /** What of the sessions' cards couldn't be sent: every device hears it, as long as this server runs. */
    const cardNotices: ServerNotice[] = []
    const opened = await openServerStorage({
      root: state,
      disk: realDisk,
      clock,
      notify: (n) => {
        notices.add("storage", n.kind, storageWords(n))
        core?.noticesFound()
      },
      settings: { projectsFolder, phoneWayIn: firstWayIn.on, ...(firstWayIn.on ? {} : { phoneWayInOffBecause: firstWayIn.because }), withCodex: o.programs.codex !== null },
    })
    if (!opened.ok) {
      await undo()
      return { ok: false, why: "state_folder", says: opened.check.says }
    }
    const { storage } = opened
    cleanups.push(() => storage.idle())
    // What the first start chose is kept now: chosen again on a computer that looks different by then, it would move under the person.
    if (fresh) await storage.settings.store.rewrite().catch(() => notices.add("server", "settings_not_written", "The server's settings couldn't be written, so the next start chooses the projects folder and the way in again."))
    const row = keptRow(state, beside ? null : o.claudeConfigDir)
    const ports = { wayIn: o.ports?.wayIn ?? row?.apps ?? null, hooks: o.ports?.hooks ?? row?.hooks ?? null, web: o.ports?.web === undefined ? (row?.webLinks ?? null) : o.ports.web }
    if (ports.wayIn === null || ports.hooks === null) notices.add("server", "no_ports", NO_PORTS)
    if (fresh) log.line("first_start", { wayIn: firstWayIn.on, because: harmless(firstWayIn.on ? "-" : firstWayIn.because) })

    const parts = Object.fromEntries(PARTS.map((p) => [p, { state: "off" }])) as Record<PartName, PartState>
    parts.claude_code = o.programs.claude ? { state: "running" } : { state: "failed", says: "Claude Code wasn't found on this computer." }
    parts.codex = o.programs.codex ? { state: "running" } : { state: "off", says: "Codex wasn't found on this computer." }
    const failed = (part: PartName, says: string, e?: unknown): void => {
      parts[part] = { state: "failed", says }
      notices.add("server", `${part}_failed`, says)
      log.line("part_failed", { part: harmless(part), error: harmless(e instanceof Error && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : "error") })
    }
    const begin = async (part: PartName, says: string, run: () => unknown): Promise<void> => {
      try {
        await run()
        parts[part] = { state: "running" }
      } catch (e) {
        failed(part, says, e)
      }
    }
    if (!o.programs.claude) notices.add("server", "claude_code_missing", "Claude Code wasn't found on this computer, so none of its sessions can start until it is installed. `nebrio status` says where it was looked for.")

    // ---- who the server is, the way in, the live core
    const id = await ensureIdentity(storage.identity, clock.now())
    if (id.ok) for (const what of id.made) notices.add("way_in", "identity_made", wayInWords({ kind: "identity_made", what }))
    const hookKey = id.ok ? hookKeyFrom(id.identity.current.keyPem) : randomBytes(32).toString("base64url")
    const name = serverName()
    const deviceName = (deviceId: string): string | undefined => storage.devices.get(deviceId)?.name
    const wayIn = createWayIn({
      clock, timer, storage,
      interfaces: o.interfaces ?? (() => os.networkInterfaces()),
      ...(o.interfaces ? {} : { networks: networksHere(o.platform) }),
      appFile: () => upkeep?.appFile() ?? null,
      tell: (n) => notices.add("way_in", n.kind, wayInWords(n)),
      server: { name: () => name, version: o.version, machine: o.machine.kind },
      port: ports.wayIn,
      ...(o.bindHost ? { bindHost: o.bindHost } : {}),
      adminSocketPath: lies.wayInSocket,
      openLive: (socket) => core!.openLive(socket),
      androidPackage: ANDROID_PACKAGE,
      trialPackage: TRIAL_PACKAGE,
      ...(o.test?.judgeSource ? { judgeSource: o.test.judgeSource } : {}),
    })
    let upkeep: Upkeep | null = null
    let ownHooks: OwnHooks | null = null
    let sealedStatus: SealedStatus | null = null
    const devicesNow = (): DeviceEntry[] => {
      const r = wayIn.devices.listFor(null)
      return r.kind === "ok" ? r.devices.map(({ thisDevice: _t, ...d }) => d) : []
    }
    const factsNow = (battery: Parameters<typeof buildFacts>[0]["battery"]) =>
      buildFacts({ serverId: storage.identity.serverId() ?? "unknown", name, machine: o.machine, platform: o.platform, version: o.version, wayIn: wayIn.facts(), identity: id.ok ? identityFacts(id.identity) : null, settings: storage.settings, battery, sealed: sealedStatus, startedAt })
    const live = (core = createLiveCore({
      clock, timer,
      newId: () => randomBytes(18).toString("base64url"),
      memory: answersOnDisk(storage.remembered),
      notices: () => [...storage.notices(), ...cardNotices],
      report: report("live"),
      initial: { server: factsNow(undefined), settings: publicSettings(storage.settings), devices: devicesNow(), appOffer: null },
    }))
    cleanups.push(() => live.stop())
    const publishFacts = (): void => live.picture.setServer(factsNow(live.picture.view().server.battery))
    const tellSettings = (byDevice?: string): void => {
      void ownHooks?.follow()
      live.picture.setSettings(publicSettings(storage.settings), byDevice === undefined ? undefined : deviceName(byDevice))
      publishFacts()
    }

    // ---- terminals, conversations, files
    const dir = berthsFolder(state)
    const terminals = createTerminals({ dir, mask })
    cleanups.push(() => terminals.stop())
    await terminals.ready()
    const berths = await keepBerths(terminals, storage.folder)
    cleanups.push(async () => {
      berths.stop()
      await berths.idle()
    })
    const accountPlaces = new AccountPlaces({ storage, usual: { claude_code: o.claudeConfigDir, codex: o.codexHome } })
    const homes: Homes = {
      claude: [], codex: [], accounts: accountPlaces,
      lessReach: { folder: path.join(state, "less-reach"), record: (sid) => keptWithOf(state, sid) },
    }
    const records = new SealedRecords(storage.folder, report("watcher"))
    const agentRuns = (sid: string): boolean | undefined => watcher.under(sid)?.alive
    const personWords = new PersonWords()
    const sent = new SentMessages({ store: await storage.files.open(FILES.sentMessages), now: () => clock.now(), from: (did) => (({ android: "phone", desktop: "desktop" } as const)[storage.devices.get(did)?.platform ?? "desktop"]) })
    const wentBack = new WentBack()
    const callsMove = o.test?.toolCallsMoveAfterMs !== undefined ? { toolCallsMoveAfterMs: o.test.toolCallsMoveAfterMs } : {}
    const conversations = new ConversationFiles({ ...callsMove, clock, timer, homes, agentRuns, personFacts: sent.facts, wentBack, settledBy: (askId) => desk.chat.settledBy(askId) })
    const ownFolder = path.join(state, "own")
    const judgeSource = o.test?.judgeSource ?? isAllowedSource
    /** This server's ports as they really are: what the system picked is put in once it is known. */
    const ownPorts = [ports.wayIn, ports.hooks, ports.web].filter((p) => p !== null && p > 0) as number[]
    const ownPort = (p: number): void => void (ownPorts.includes(p) || ownPorts.push(p))
    const files = createFilesAndWeb({
      home: o.home, platform: o.platform, environment: o.env, storage, clock, timer,
      conversations: workForFiles(conversations),
      computer: () => name,
      settingsChanged: tellSettings,
      guard: textGuard,
      threads: { changes: new URL("./changes-thread.ts", import.meta.url), work: new URL("./work-thread.ts", import.meta.url) },
      agents: { claude: o.claudeConfigDir, codex: o.codexHome },
      privatePlaces: [lies.runtime, dir, state],
      sessions: { get: (sid) => watcher.get(sid), movedTo: (sid) => watcher.movedTo(sid) },
      isolated: {
        get: (sid) => sealed.isolatedSessions.get(sid),
        copyLiesWith: (sid) => sealed.isolatedSessions.copyLiesWith(sid),
        copyChanged: (sid, copy) => sealed.isolatedSessions.copyChanged(sid, copy),
      },
      tools: o.tools,
      places: () => watcher.list().map((s) => ({ folder: s.summary.project.folder, latestUseAt: s.summary.stirredAt })),
      report: report("files"),
      notice: (n) => {
        notices.add("files", String(n.kind), n.says)
        live.picture.setServer(factsNow(live.picture.view().server.battery))
      },
      web: ports.web === null ? null : {
        port: ports.web,
        ...(o.bindHost ? { bindHost: o.bindHost } : {}),
        host: () => {
          const f = wayIn.facts()
          return f.statedAddress?.host ?? f.addresses[0]?.host ?? "localhost"
        },
        // Whoever else has a server of Nebrio's here: its ports are no site of this person's (PROTOCOL §6.7, SAFETY TS-147).
        ownPorts: () => [...ownPorts, ...ROW_PORTS],
        judgeSource,
      },
    })
    cleanups.push(() => files.stop())

    // ---- the sessions
    const lookUpFolders = [path.join(ownFolder, "look-up"), path.join(ownFolder, "sign-in")]
    const slow = o.test?.slowTyping
    const typist = createTypist(terminals, {
      conversation: {
        timesSaid: async (terminalId, words) => {
          if (slow) await new Promise<void>((r) => setTimeout(r, slow.seenAfterMs).unref())
          return timesSaid(terminalId, words)
        },
      },
      ...(slow ? { timing: { gapMs: slow.betweenKeysMs } } : {}),
      stillShows: (terminalId) => watcher.stillShows(terminalId) && desk.stillShows(terminalId),
    })
    const conversationOf = (terminalId: string) => watcher.list().find((k) => k.terminalId === terminalId)?.id
    const timesSaid = async (terminalId: string, words: string): Promise<number | null> => {
      const sid = conversationOf(terminalId)
      if (sid === undefined) return 0
      const at = await finder.locate(sid)
      return "at" in at ? personWords.times(at.at, words) : 0
    }
    const ownScreens = new OwnScreens({
      terminals,
      sessions: () => watcher,
    })
    const computer = o.computer ?? thisComputer()
    const line = { waiting: () => sealed.waiting() }
    const watcher: Watcher = new Watcher({
      ...callsMove,
      clock, timer, report: report("watcher"),
      computer,
      folders: { claude: [], codex: [] },
      accounts: accountPlaces,
      conversations, times: conversations, callsOut: conversations, tasks: conversations,
      steps: new LastSteps({ homes }),
      terminals: ownScreens.terminals,
      berths,
      typing: typist,
      storage,
      repo: files.changes,
      line,
      records,
      goBetweens: turnedCalls(storage.turnedCalls),
      picture: live.picture,
      hiddenFolders: lookUpFolders,
      isHidden: (s) => accounts.hidden.has(s.sessionId),
      folderAccess: (folder) => files.judge.folderAccess(folder),
      leftOut: (says) => {
        notices.add("server", "card_left_out", says)
        cardNotices.push({ kind: "not_sent", says, at: clock.now() })
        cardNotices.splice(0, cardNotices.length - CARD_NOTICES_KEPT)
        core?.noticesFound()
      },
      installedVersion: (agent) => (agent === "claude_code" || agent === "codex" ? upkeep?.updates.version(agent) : undefined),
    })
    cleanups.push(() => watcher.stop())
    const finder = new Finder({ homes, sessions: knownSessions(watcher), lookUps: { has: (sid) => accounts.hidden.has(sid) }, wentBack, clock })

    // ---- Codex
    /** What an agent's commands need to find this server: nothing with the usual state folder, else that folder, in every session's environment (TS-131). */
    const found: Record<string, string> = needsNoNaming(state, o) ? {} : { [STATE_VARIABLE]: path.resolve(state) }
    const codexProgram = o.programs.codex ? { command: o.programs.codex.command, env: found, ...(o.programs.codex.argsBefore ? { args: o.programs.codex.argsBefore } : {}) } : null
    const asRoot = (): boolean => (o.uid ?? process.getuid?.()) === 0
    let codexBox: CodexBox | null = null
    const codex = new CodexServer({
      // Never a bare name: where none was found, one that isn't there.
      program: codexProgram ?? { command: path.join(ownFolder, "no-codex-found") },
      desk: { agentAsked: (ask, answer) => desk.desk.agentAsked(ask, answer) },
      sessions: { hear: (n) => codexHears.hear(n), hearToolCall: (n) => codexHears.hearToolCall!(n), hearHelpers: (n) => codexHears.hearHelpers!(n) },
      terminals,
      texts: EDITORS,
      report: report("codex"),
      home: o.home, codexHome: o.codexHome, version: o.version,
      clock, isRoot: asRoot,
      look: async ({ folder, home }) => (codexProgram ? await accounts.lastLook.look({ agent: "codex", program: codexProgram.command, folder, env: home !== undefined ? { CODEX_HOME: home } : {}, baseEnv: o.env }) : undefined)?.says,
      box: { session: (...a) => codexBox!.session(...a) },
    })
    const codexHears = hearsCodex(watcher)
    const codexUsable = codexProgram ? codex : null
    cleanups.push(() => codex.close())

    // ---- isolated sessions
    const claudeMissingAt = path.join(ownFolder, "no-claude-code-found")
    /** This program's own command, by its whole path: what a session's folder or PATH calls `nebrio` is never run in its place (TS-132). */
    const commandHere = whatToLaunch(PROGRAM_FOLDER, programVersion())
    const managedSettings = o.platform === "darwin" ? "/Library/Application Support/ClaudeCode/managed-settings.json" : "/etc/claude-code/managed-settings.json"
    const versionOfClaude = (): string | undefined => o.test?.claudeVersion?.() ?? upkeep?.updates.version("claude_code")
    /** The line may want to start one while the server itself still starts: it waits until everything it needs is there. */
    let everythingIsThere!: () => void
    const allThere = new Promise<void>((r) => (everythingIsThere = r))
    const sealed: Sealed = await createSealed({
      clock,
      timer: { after: (ms, fn) => timer.after(ms, fn), every: (ms, fn) => every(timer, ms, fn) }, storage, report: report("sealed"),
      judge: files.judge,
      files,
      sessions: watcher,
      picture: {
        setSealedStatus: (s) => {
          sealedStatus = s
          live.picture.setSealedStatus(s)
          publishFacts()
        },
        setSealedLine: (l) => live.picture.setSealedLine(l),
        setIsolatedChoices: (c, by) => live.picture.setIsolatedChoices(c, by),
        setIsolatedAnswers: (a, by) => live.picture.setIsolatedAnswers(a, by),
      },
      talk: talk({ sessions: watcher, chats: () => chats, handlers: () => desk.handlers }),
      starts: () => ({
        startIsolated: async (s) => {
          await allThere
          return starts.startIsolated(s)
        },
        startWaited: async (w) => {
          await allThere
          return starts.startWaited(w)
        },
      }),
      claudeSettings: () => desk.desk.claudeSettings(),
      knownElsewhere: (sid) => watcher.get(sid) !== undefined && records.get(sid) === undefined,
      terminalThere: (sid) => terminals.list().some((t) => !t.ended && t.startedFor === sid),
      providerEnv: (sid) => keyOfSession(storage, state, sid),
      // What waits in the line is started only while whoever asked is there; of an agent no session is known of, its process says so.
      askerThere(sid) {
        const pid = strangersPid(sid)
        return pid !== undefined && pidAlive(pid)
      },
      settingsChanged: tellSettings,
      providerName: (pid) => storage.providers.get(pid)?.name,
      entryNamed(said) {
        const all = accounts.runsOn.list()?.entries ?? []
        const low = said.trim().toLowerCase()
        const e = all.find((x) => x.entryId === said) ?? all.find((x) => x.name.toLowerCase() === low)
        if (!e) return { cannot: `There is no "${said.slice(0, SAID_BACK_CHARS)}" in the list. nebrio accounts shows what is.` }
        if (!e.isolated.possible) return { cannot: `An isolated session can't run on "${e.name}". ${e.isolated.says ?? ""}`.trim() }
        return { providerId: e.entryId, ...(accounts.providers.charges(e.entryId) ? { costs: `It runs on "${e.name}". ${e.paid}` } : {}) }
      },
      claudeVersion: versionOfClaude,
      gateRefusal: () => beside ? Promise.resolve(HOOKS_ARE_THE_OTHERS) : cantTakeGate(path.join(o.claudeConfigDir, "settings.json"), o.home),
      deviceName,
      serverName: () => name,
      lastSaid: async (sid) => {
        const at = await finder.locate(sid)
        return "at" in at ? lastWords(at.at) : undefined
      },
      hookPort: ports.hooks ?? 0,
      tellOwner: (says) => notices.add("sealed", "sealed", says), toml: EDITORS.toml,
      serverPorts: ownPorts,
      readAnswer,
      claudeProgram: programFile(o.programs.claude),
      codexProgram: programFile(o.programs.codex),
      managedSettings,
      claudeDir: o.claudeConfigDir,
      claudeJson: path.join(o.env.CLAUDE_CONFIG_DIR ? o.claudeConfigDir : o.home, ".claude.json"),
      home: o.home,
      agentFolders: accountPlaces.folders().map((f) => f.folder),
      serverFolders: [state, lies.runtime, dir, ...o.serverFolders],
      docker: o.docker,
      platform: o.platform,
      inContainer: o.machine.kind === "container",
      pathDirs: (o.env.PATH ?? "").split(":").filter((d) => path.isAbsolute(d)),
      socketBase: lies.runtime,
      ...o.test?.sealed,
    })
    cleanups.push(() => sealed.stop())
    if (sealed.codexBox) codexBox = new CodexBox({ containers: sealed.codexBox, version: o.version, report: report("codex") })

    // ---- the asks
    const startHook = makeStartHook(ownFolder)
    if (!startHook) log.line("start_script_not_written")
    /** What agents start has none: by the switch for all isolated sessions, or by the one for theirs. */
    const agentsNoInternet = (): boolean => storage.settings.agentsNoInternet() || !storage.settings.isolatedInternet()
    const desk: DeskServer = createDesk({
      clock, timer,
      sessions: hearsAsks(watcher),
      stores: { kept: storage.kept, refusedCalls: storage.refusedCalls, remembered: storage.remembered, waiting: storage.waiting },
      tell: (news) => {
        live.tell(news)
        starts.heard(news)
      },
      // Also what a schedule sends, and a waiting one whose words were changed.
      going: (m, did) => sent.note(m, did),
      whereWords: async (sid, words, since) => {
        const at = await finder.locate(sid)
        return "at" in at ? personWords.where(at.at, words, since) : "neither"
      },
      timesSaid: async (sid, words, more) => {
        const at = await finder.locate(sid)
        return "at" in at ? personWords.times(at.at, words, more) : 0
      },
      computerName: () => name,
      deviceName: (did) => deviceName(did) ?? "this computer",
      ruleFiles: (sid) => {
        const d = watcher.detail(sid)
        const handedIn = settingsFileIn(d?.argv)
        if (records.get(sid)) return handedIn ? { handedIn } : {}
        return { ...(d?.configDir !== undefined ? { agentFolder: d.configDir } : {}), ...(d?.folder !== undefined ? { projectFolder: d.folder } : {}), ...(handedIn ? { handedIn } : {}) }
      },
      terminals,
      typist: () => typist,
      codex,
      callsOut: {
        hearToolCall: (n) => watcher.hearToolCall(n),
        toolCall: (sid, callId) => watcher.toolCall(sid, callId),
        toolCallStopAsked: (sid, callId, at) => watcher.toolCallStopAsked(sid, callId, at),
      },
      uploads: files.uploads,
      fileExists: (p) => files.fileExists(p),
      processRuns: pidAlive,
      pickUp: (sid) => starts.pickUp(sid, "this computer"),
      copy: (sid, deviceId) => starts.copy(sid, deviceId),
      hooks: {
        key: hookKey,
        claudeVersion: versionOfClaude,
        addedFolders: (sid) => starts.addedFolders(sid),
        startCommand: () => startHook?.command ?? null,
      },
      folders: { looksInto: (sid, look) => lookUpLeads(sid, look) },
      changes: files.changes,
      agentNote: {
        text: () => AGENT_NOTE,
        on: () => storage.settings.isOn("sealedCommand") && storage.settings.note() !== "not_told",
        notFor: (who) => starts.nobodyThere(who) || records.get(who.sessionId) !== undefined,
      },
      agentsNoInternet,
      turned: { port: sealed.turned, program: () => commandHere, state: found[STATE_VARIABLE] },
      log: report("asks"),
    })
    cleanups.push(() => desk.stop())
    const lookUpLeads = async (sid: string, look: { path: string; folder?: string; reads: boolean }) => {
      const own = watcher.get(sid)?.summary.project.folder
      return own === undefined ? null : looksInto(files.judge, path.resolve(look.folder ?? own, look.path), { reads: look.reads, own })
    }

    // ---- accounts, starts, upkeep, the chat
    const signIns = createSignInTerminals({ dir })
    const views = createTerminalViews({ dir, sessions: sessionsInTerminals(watcher), signIns, untilRemoved: (did, end) => live.openUntilRemoved(did, end) })
    cleanups.push(() => signIns.stop())
    cleanups.push(() => views.stop())
    const hereSignIns = new HereSignIns(signIns, () => clock.now())
    const env = claudeEnv(o)
    const codexAccounts = codexProgram ? new CodexAccounts({ program: codexProgram, home: o.home, codexHome: o.codexHome, version: o.version, texts: EDITORS, answered: (folder, as) => codex.accountAnswered(folder, as) }) : null
    const accounts: Accounts = await createAccounts({
      clock, timer, report: report("accounts"),
      core: live, storage, sessions: watcher, terminals, typist,
      signInTerminals: { get: (id) => signIns.get(id), start: hereSignIns.start },
      claude: o.programs.claude ? { program: o.programs.claude, folder: o.claudeConfigDir, env } : null,
      ...(codexUsable ? { codex: codexUsable } : {}),
      ...(codexAccounts ? { codexAccounts } : {}),
      isolatedBox: sealed.isolatedBox,
      toml: EDITORS.toml,
      ownFolder,
      machine: o.platform === "darwin" ? "mac" : "linux",
      managedSettings: [managedSettings],
      startedWith: o.env,
      ...(o.test?.http ? { http: o.test.http } : {}), ...(o.test?.answerWait !== undefined ? { waits: { answer: o.test.answerWait } } : {}),
    })
    cleanups.push(() => accounts.stop())
    codex.useAccounts(accounts.agentAccounts)
    const starts: StartsPiece = createStarts({
      clock, timer,
      terminals: accounts.givens.guard(terminals),
      sessions: watcher,
      storage,
      desk: { claudeSettings: () => upkeep!.everyAccount.startSettings(desk.desk.claudeSettings()), flush: (sid) => desk.desk.flush(sid), follow: (from, to) => desk.desk.follow(from, to) },
      conversation: { timesSaid },
      wentBack,
      codex: () => (codexUsable && storage.settings.get().withCodex ? codexUsable : null),
      tell: (news) => live.tell(news),
      claude: { program: o.programs.claude?.command ?? claudeMissingAt, ...(o.programs.claude?.argsBefore ? { argsBefore: o.programs.claude.argsBefore } : {}), env: { ...env, ...found } },
      privateDir: path.join(ownFolder, "private"),
      home: o.home,
      computerName: () => name,
      folders: files.judge,
      ...accounts.forStarts,
      isolated: { runner: sealed.runner },
      always: sealed.always,
      schedules: {
        publish: (all, lost) => live.picture.setSchedules(all, lost),
        devices: () => {
          const r = wayIn.devices.listFor(null)
          return r.kind === "ok" ? r.devices.map((d) => d.deviceId) : null
        },
        fileThere: async (f) => (f.uploadId !== undefined ? files.uploads.state(f.uploadId).kind === "complete" : f.path !== undefined && files.fileExists(f.path)),
      },
      atStake: (folder) => files.atStake(folder),
      deviceName,
      asRoot,
      serverEnv: o.env,
      report: report("starts"),
    })
    cleanups.push(() => starts.stop())

    let stopNow: (code?: number) => Promise<void> = async () => {}
    // It serves its own requests when it starts: they are put beside the others', so that each has one answerer.
    let ofUpkeep: Handlers | null = null
    const made = (upkeep = createUpkeep({
      storage, core: { ...live, serve: (table) => void (ofUpkeep = table) }, clock, timer,
      makeSetup: setupWriting({ codex, hidden: path.join(ownFolder, "hidden") }),
      serverName: () => name,
      install: o.install,
      folders: files.judge,
      paths: { path: agentPath, realPath: realAgentPath },
      accounts: () => ({ list: (agent) => accounts.agentAccounts.folders(agent).map((f) => ({ ...f, env: accountPlaces.startWith(agent, f.accountId)?.env ?? {} })), inUseId: (agent) => accountPlaces.inUseId(agent) }),
      account: (agent) => live.picture.view().accounts?.find((a) => a.agent === agent)?.accounts.find((a) => a.inUse)?.name,
      hooks: () => desk.desk.claudeSettings(),
      sessionToolServers: toolServersOfSessions(watcher, { claude_code: () => starts.toolServers, codex: () => codexUsable }),
      home: o.home,
      notify: (n) => notices.add("upkeep", n.kind, upkeepWords(n)),
      restartNow: o.restartNow ?? (() => void stopNow().finally(() => process.exit(0))),
      ...o.test?.upkeep,
    }))
    made.speech.listenOn(wayIn)
    ownHooks = new OwnHooks({ none: beside, files: () => settingsFiles(o.claudeConfigDir, state), hooks: () => desk.desk.claudeSettings(), put: () => made.everyAccount.putHooks(), log: (event) => log.line(event) })
    log.set(made.logs.own)
    cleanups.push(() => made.stop())
    const chats = new Chats({
      clock, timer, homes, agentRuns, personFacts: sent.facts, wentBack,
      locate: (sid) => finder.locate(sid),
      settledBy: (askId) => desk.chat.settledBy(askId),
      turned: turnedHelpers(storage.turnedCalls, (told) => watcher.onChange((sid) => told(sid))),
    })
    cleanups.push(() => chats.stop())

    // ---- who hears of what
    cleanups.push(wayIn.onDevicesChanged(() => live.picture.setDevices(devicesNow())))
    cleanups.push(wayIn.devices.onChange((c) => {
      if (c.kind === "paired") live.picture.setDevices(devicesNow(), devicesNow().find((d) => d.deviceId === c.deviceId))
      const ended = "ended" in c ? c.ended : undefined
      if (c.kind === "removed") live.forgetDevice(c.deviceId)
      if (!ended) return
      live.picture.setDevices(devicesNow())
      if (ended.settings.length > 0) tellSettings()
      sealed.deviceRemoved()
      starts.look()
    }))
    cleanups.push(wayIn.onFacts(publishFacts))
    cleanups.push(accounts.standing.onChange(() => starts.look()))
    cleanups.push(watcher.onChange((sid, now) => {
      if (now?.terminalId) berths.setSession(now.terminalId, sid)
    }))
    const shellTold = new Set<string>()
    const tellShell = (terminalId: string): void => {
      const by = startedByOf(berths.get(terminalId))
      if (!by || shellTold.has(terminalId)) return
      shellTold.add(terminalId)
      void watcher.startedBy({ terminalId }, by).catch(() => {})
    }
    for (const t of terminals.list()) tellShell(t.terminalId)
    cleanups.push(terminals.onChange((tid, now) => (now ? tellShell(tid) : shellTold.delete(tid))))

    // ---- everything runs
    await begin("upkeep", "The agents' setup, updates and logs aren't looked after.", async () => {
      await made.everyAccount.sync()
      await made.start()
    })

    const sealedPossible = (): { ok: true } | { ok: false; says: string } => {
      const can = sealedCan(o.platform, o.machine.kind, true, sealedStatus)
      return !can || can.possible ? { ok: true } : { ok: false, says: sealedStatus?.container.says ?? "Isolated sessions need Linux." }
    }
    const waitsForInternet = (): Waits => ({
      starts: sealed.waiting().filter((w) => "kind" in w.state && w.state.kind === "waiting" && w.state.for === "internet").length,
      schedules: (live.picture.view().schedules ?? []).filter((s) => "kind" in s.state && s.state.kind === "stopped" && s.state.why === "internet_off").length,
    })
    /** A switch was turned: the devices, the line and the schedules hear of it, whoever turned it. */
    const turned = (byDevice?: string): void => {
      tellSettings(byDevice)
      sealed.settingsChanged()
      starts.look()
    }

    // ---- every request, exactly one answerer
    const leaving = new Map<string, NonNullable<Awaited<ReturnType<ServerStorage["removeDevice"]>>>>()
    const joined = joinAnswerers({
      upkeep: ofUpkeep,
      asks: { ...desk.handlers, "message.send": sent.noting(desk.handlers["message.send"]!) },
      sessions: sessionRequests({
        watcher, clock, timer, line, report: report("watcher"),
        computerName: () => name,
        past: finder,
        helperRows: new BoardHelpers({ homes }),
        uses: conversationUses(clock),
        endJob: (jobId, at) => starts.endJob(jobId, at),
      }),
      conversations: desk.chat.withAsks(conversationHandlers({ chats, files: conversations, finder, sessions: knownSessions(watcher), clock })),
      starts: { ...starts.handlers, "session.start": sent.notingFirst(starts.handlers["session.start"]!) },
      files: files.handlers,
      accounts: accounts.handlers,
      "isolated sessions": sealed.handlers,
      program: {
        ...forgetMe({
          takeOff: async (did) => {
            if (wayIn.devices.listFor(null).kind === "broken") return "broken"
            const ended = await storage.removeDevice(did)
            if (!ended) return "gone"
            leaving.set(did, ended)
            return "removed"
          },
          close: (did) => {
            wayIn.connections.closeDevice(did, CLOSE.removed)
            const ended = leaving.get(did)
            leaving.delete(did)
            if (ended) wayIn.devices.changed({ kind: "removed", deviceId: did, by: "itself", ended })
          },
        }),
        ...settingsChange({
          settings: storage.settings,
          computer: () => name,
          selfUpdate: (on) => made.selfUpdate.setSwitch(on),
          sealedPossible,
          internetQuestion: () => internetQuestion(name, waitsForInternet(), storage.settings.isOn("sealedHomeNetwork")),
          changed: turned,
        }),
      },
    }, ofUpkeep === null)
    live.serve(joined.handlers)
    live.picture.setAccounts(accounts.agentAccounts.list())
    live.offer(...desk.features, "terminal", "after_turn_prompts", "search", "side_questions", "go_back", "move_agent", "move_provider", "allowed_folders")
    if (codexUsable) live.offer("codex")
    if (ports.web !== null) live.offer("web_pages")
    if (o.platform === "linux") live.offer("sealed", "sealed_less", "isolated_choices", "isolated_push", "isolated_kept", "isolated_by_itself", "isolated_internet", "isolated_room")

    let hooksPort: number | null = null
    const openHooks = async (port: number): Promise<void> => {
      const h = await desk.listenHooks({ port })
      hooksPort = h.port
      ownPort(h.port)
      startHook?.listening(h)
    }
    if (ports.hooks === null) parts.hooks = { state: "failed", says: NO_PORTS }
    else await begin("hooks", `The port for the agents' questions, ${ports.hooks}, couldn't be opened. Sessions here won't ask through your phone until it can; it is tried again by itself.`, () => openHooks(ports.hooks!))
    await begin("watcher", "The sessions on this computer can't be watched.", () => watcher.start())
    await begin("accounts", "The agents' accounts couldn't be read.", () => accounts.start())
    await begin("files", "Files and web links can't be opened.", () => files.start())
    const webPart = (): PartState => (files.web === null ? { state: "off" } : files.web.port !== null ? { state: "running" } : { state: "failed", says: `The port for web links, ${ports.web}, couldn't be opened; it is tried again by itself.` })
    parts.web = webPart()
    if (parts.web.state === "failed") notices.add("server", "web_failed", parts.web.says!)
    await begin("starts", "Sessions can't be started.", () => starts.start())
    parts.sealed = { state: "running" }
    await ownHooks?.follow()
    everythingIsThere()
    if (codexUsable) codexUsable.open().catch((e: unknown) => failed("codex", "Codex didn't answer. It is asked again by itself.", e))

    for (const r of [...files.routes, made.appLogRoute]) wayIn.addRoute(r)
    wayIn.openTerminal(views.find)
    const wayInPart = (s: WayInStatus): PartState =>
      s.kind === "on" ? { state: "running" }
        : s.kind === "failed" ? { state: "failed", says: s.why === "identity" ? "The way in couldn't start: the server's identity can't be read." : `The way in couldn't start on port ${s.port} (${s.why}).` }
          : s.because === "no_port" ? { state: "failed", says: NO_PORTS } : { state: "off", says: wayInOffWords(s.because === "settings" ? storage.settings.get().phoneWayInOffBecause : undefined) }
    const wayStatus = await wayIn.start()
    cleanups.push(() => wayIn.stop(CLOSE.restarting))
    if (wayStatus.kind === "on") ownPort(wayStatus.port)
    publishFacts()
    // A port that somebody else had is tried again; the way in does so itself.
    let trying = false
    cleanups.push(every(timer, PORT_AGAIN_MS, () => {
      if (trying || (ports.hooks === null || hooksPort !== null) && (files.web === null || files.web.port !== null)) return
      trying = true
      void (async () => {
        if (ports.hooks !== null && hooksPort === null) {
          await openHooks(ports.hooks).then(() => (parts.hooks = { state: "running" }), () => {})
          if (hooksPort !== null) await ownHooks?.follow()
        }
        if (files.web?.port === null) await files.web.start(true)
      })().catch(() => {}).finally(() => (trying = false))
    }))

    let stopping: Promise<void> | null = null
    const added = (agent: ShellAgent): string | undefined => {
      const a = accountPlaces.startWith(agent)
      return a && !a.usual ? a.folder : undefined
    }
    const hold = holdCommand({ dir, may: () => stopping === null, account: added, state: found[STATE_VARIABLE] })
    const door = await openAdminSocket(lies.berthSocket, shellDoor({
      hold: async (c) => await hold(c),
      may: () => stopping === null,
      settings: (over) => {
        const all = made.everyAccount.startSettings(desk.desk.claudeSettings(), accountPlaces.inUseId("claude_code"))
        const more = over && Object.keys(over).length > 0 ? over : undefined
        return keepSettings(path.join(ownFolder, "private"), more ? { ...all, ...more, env: { ...(all?.env as object | undefined), ...(more.env as object | undefined) } } : all)
      },
      newOn() {
        const id = accounts.runsOn.forNew()
        return storage.providers.get(id) ? accounts.providers.nameOf(id) : undefined
      },
      async given({ conversation, folder }) {
        const its = conversation === undefined ? undefined : watcher.accountOf(conversation)
        const paid = conversation === undefined ? undefined : accounts.providers.paidThrough(conversation)
        const g = await accounts.givens.make(its ? { accountId: its.accountId, providerId: paid ?? null } : { runsOn: accounts.runsOn.forNew() })
        if ("no" in g) return { says: g.says }
        if (g.providerId === null) return { env: { ...g.env }, settings: settingsOf(g) }
        // What a project's settings put over its key would go to its address.
        const no = folder === undefined ? undefined : await accounts.lastLook.look({ agent: "claude_code", program: "claude", folder, baseEnv: {}, env: accounts.givens.over(g, env) }, g)
        return no ?? { env: { ...g.env }, settings: settingsOf(g), on: g.name }
      },
      added: (agent) => added(agent) !== undefined,
      folderOf: (agent, sid) => {
        const its = watcher.accountOf(sid)
        const f = its && accountPlaces.folders(agent).find((x) => x.accountId === its.accountId)
        return f && (f.usual ? "usual" : f.folder)
      },
    }))
    if (door.ok) cleanups.push(() => door.close())
    else log.line("shell_door_failed")

    const work = new Work({ clock, computer, awaited: storage.awaited, watcher, terminals })
    let resolveStopped!: () => void
    const stopped = new Promise<void>((r) => (resolveStopped = r))
    const server: RunningServer = {
      name,
      typedByHand: o.test?.typedByHand ?? ((pid) => typedByHand({ pid, words: ["sealed", "internet", "on"], main: fileURLToPath(new URL("./main.ts", import.meta.url)), node: process.execPath, platform: o.platform })),
      internetTurned: () => turned(),
      sealedPossible, waitsForInternet,
      outside: setOutside(o.env, o.home),
      lies, storage, core: live, wayIn, terminals, berths, watcher, desk, codex: codexUsable, starts, files, accounts, upkeep: made, sealed, work, hereSignIns, ownHooks: ownHooks!, notices, settingsChanged: tellSettings, stopped,
      claudeSettingsFile: path.join(o.claudeConfigDir, "settings.json"),
      sealedStatus: () => sealedStatus,
      claudeVersion: versionOfClaude,
      answerers: () => ({ ...joined.answerers }),
      hookSettings: () => desk.desk.claudeSettings(),
      status: () => ({
        version: o.version,
        pid: process.pid,
        state,
        startedAt,
        name,
        machine: o.machine.kind,
        serverId: live.picture.view().server.serverId,
        wayIn: wayIn.status(),
        programFolder: o.programFolder ?? PROGRAM_FOLDER,
        hooksPort,
        webPort: files.web?.port ?? null,
        parts: structuredClone({ ...parts, way_in: wayInPart(wayIn.status()), web: webPart() }),
        agents: { claude: o.programs.claude?.command ?? null, codex: o.programs.codex?.command ?? null },
        ...(o.agentWords ? { agentWords: o.agentWords } : {}),
        connections: live.connections(),
        sessions: watcher.list().length,
        terminals: terminals.list().length,
        install: o.install.kind === "service" ? { kind: "service" } : { kind: "unavailable", why: o.install.why },
      }),
      stop: (code = CLOSE.restarting) => {
        stopping ??= (async () => {
          log.line("server_stopping", { code })
          views.stop()
          // The devices first, then every piece; a part that hangs doesn't keep the lock for ever.
          await wayIn.stop(code).catch(() => {})
          await Promise.race([undo(), new Promise<void>((r) => setTimeout(r, END_MS).unref())])
          locked.lock.release()
          resolveStopped()
        })()
        return stopping
      },
    }
    stopNow = (code) => server.stop(code)

    const owner = await openOwnerSocket(lies.commandSocket, server)
    if (owner.ok) {
      parts.owner_socket = { state: "running" }
      // The last to be opened is the first to be closed: a command never reaches a server that is half stopped.
      cleanups.push(() => owner.close())
    } else failed("owner_socket", owner.why === "in_use" ? "Another server already listens for this computer's commands." : "The commands at this computer can't reach the server.")
    log.line("server_started", { version: harmless(o.version), wayIn: harmless(wayStatus.kind), fresh })
    return { ok: true, server }
  } catch (e) {
    await undo()
    throw e
  }
}

export type { NoticeLine }
