/**
 * The server's own model: what it holds in memory while running. Types only; no behaviour.
 * What of this is written to disk, and how, is in `storage.ts` and STORAGE.md. What is sent is in the wire files.
 *
 * Ownership (DESIGN.md §3): the agents own conversations, settings files and sign-ins; the server owns pairing,
 * devices, kept messages, redirects, arrangements to go on, providers' keys, activity and everything listed here.
 * The server derives session state from the agents' files, hooks and terminals; it never keeps a second copy of a
 * conversation.
 */
import type { At, AgentKind, DeviceId, AppMark, SessionId, AskId, ShowingId, MessageId, RequestId, ProviderId, AttemptId, HelperId, Refusal, AskSettlement, SessionMove, ConfirmationKind } from "./common.ts"
import type { Address, ServerFacts, ServerSettings, ServerUpdate, AppOffer, Platform } from "./connection.ts"
import type { SessionSummary, SessionActivity, Ask, AskReply, TerminalMenu, QueuedMessage, WhatNext, Wall, Place, RefusedCall } from "./sessions.ts"
import type { AccountStanding, Allowance, ModelOut, Provider, SignInStep, AgentUpdateState, Caution } from "./accounts.ts"
import type { ChatEntry, ConversationRef } from "./chat.ts"

// ---------------------------------------------------------------------------------------------------------------------
// Identity, devices, pairing.

/** The server's key and certificate. The key never leaves `identity/` (mode 0600). */
export interface Identity {
  serverId: string
  /** The server's EC P-256 key as PEM. With it the server proves itself in TLS and vouches for its devices. */
  keyPem: string
  certDer: Uint8Array
  fingerprint: string
  notAfter: At
  /** The next certificate, made ahead of `notAfter`, announced to connected devices and switched to before the end (made 2 years ahead, switched to 30 days ahead). */
  successor?: { certDer: Uint8Array; fingerprint: string; notBefore: At; notAfter: At }
}

export interface DeviceRecord {
  deviceId: DeviceId
  /** Compared when somebody pairs: a new key that brings this very mark puts its own record where this one was. */
  appMark: AppMark
  name: string
  model: string
  platform: Platform
  pairedAt: At
  lastConnectedAt?: At
  /** SHA-256 of the device's public key. It is what makes it this device: the same key is the same record, however often it pairs. */
  keySha256: string
  /** The one current certificate: its fingerprint and end. A new one replaces it at once and closes connections made with the old. */
  certificate: { fingerprint: string; serial: string; notAfter: At }
}

/** The code on display. Memory only, never on disk, never logged. */
export interface PairingDisplay {
  /** SHA-256 of the code; the code itself is only on the display. */
  codeSha256: string
  shownAt: At
  /** After `shownAt` by 12 minutes. */
  expiresAt: At
  /** Set atomically by the first request that presents the right code; any other request then sees `code_spent`. */
  usedAt?: At
}

/** Memory only. Hashes of codes that ran out or were used, kept for 3 hours, so a late scan hears `code_spent`, not `code_wrong`. */
export type SpentCodes = Map<string, At>

/**
 * Who guessed wrongly at the code now on display, by address; a new code clears it. The eighth wrong one closes the
 * door to that address for as long as the code is shown, though the next guess be right. Of more than 256 addresses the
 * one heard from longest ago goes. In memory only.
 */
export type WrongCodes = Map<string, { wrong: number; lastAt: At }>

/** So that a flood of refusals doesn't become a flood of lines: an address gets one a minute, with how many it stands for. In memory only. */
export interface RefusalNoteThrottle {
  lastNotedAt: Map<string, At>
  suppressed: Map<string, number>
}

// ---------------------------------------------------------------------------------------------------------------------
// Connections.

export interface LiveConnection {
  connectionId: string
  deviceId: DeviceId
  /** The certificate fingerprint it was made with: closed when that certificate is replaced. */
  certificateFingerprint: string
  remote: Address
  openedAt: At
  signOfLifeAt: At
  /** Next `seq` to send. */
  nextSeq: number
  /** Conversations this connection follows. */
  following: Set<string>
  /** Bytes queued and not yet sent; above 6 MiB the connection is closed (see `CloseCode`) and the app reconnects with a fresh snapshot. */
  unsentBytes: number
}

/**
 * Close codes on the live and terminal WebSockets (PROTOCOL.md §3.6). The second digit says who acts: 1 the app comes
 * again by itself, 2 the app does something first, 3 the person does.
 * 4110 server restarting or updating; 4120 fell too far behind; 4130 silent too long; 4210 certificate replaced; 4220 certificate
 * needed; 4230 too many connections; 4310 the way in was turned off; 4320 versions don't fit; 4330 this device was removed (final).
 * 1009: a frame over its limit. 1011: the server broke.
 */
export type CloseCode = 4110 | 4120 | 4130 | 4210 | 4220 | 4230 | 4310 | 4320 | 4330 | 1009 | 1011
export const closeCodes = [4110, 4120, 4130, 4210, 4220, 4230, 4310, 4320, 4330, 1009, 1011] as const

/** Requests already handled, per device: the same requestId within 8 days gets the same answer and does nothing. */
export interface RememberedAnswer {
  deviceId: DeviceId
  requestId: RequestId
  type: string
  /** SHA-256 of the request's fields, so a different request reusing an id is refused as `invalid`. */
  requestSha256: string
  answeredAt: At
  ok?: unknown
  refused?: Refusal
}

/** A confirmation offered: bound to one device and one request's fields; valid for 5 minutes; used once. */
export interface ConfirmationRecord {
  id: string
  deviceId: DeviceId
  kind: ConfirmationKind
  requestType: string
  requestSha256: string
  expiresAt: At
}

/** A link to a web page or development site: one folder or one port, good for 3 hours. */
export interface OpenedPage {
  tokenSha256: string
  deviceId: DeviceId
  target: { kind: "folder"; path: string } | { kind: "site"; port: number }
  expiresAt: At
}

// ---------------------------------------------------------------------------------------------------------------------
// Sessions.

/** What the server knows about one session it lists. `summary` is what it last sent. */
export interface SessionKept {
  id: SessionId
  agent: AgentKind
  place: Place
  /** For `own_terminal`: the terminal the server holds (the id of the server's own berth process keeping that terminal; there is no tmux — recorded, DESIGN §9.2), used to type and to read menus. */
  terminal?: { paneId: string; pid?: number; cols: number; rows: number; sizeOwner?: DeviceId | "computer" }
  /** For `background_job`: the agent's job id. */
  jobId?: string
  /** The agent's conversation file(s). */
  transcriptPath: string
  folder: string
  summary: SessionSummary
  activity?: SessionActivity
  /** The turn as the server measures it, including while no device watches. */
  turn?: { startedAt: At; waitedMs: number; waitingSince?: At }
  /** The agent's version this process runs. */
  agentVersion?: string
  /** Helpers with when each was last heard from; silent for 10 minutes and the process gone: shown `ended_unknown`. */
  helpers: Map<HelperId, { signOfLifeAt: At; state: string }>
  sealed?: SealedRecord
}

export interface AskRecord {
  ask: Ask
  /** How to deliver the answer: a hook waiting on a socket, the agent's own server request, or keys for a terminal dialog. */
  via: { kind: "hook"; replyTo: string } | { kind: "codex_request"; requestKey: string } | { kind: "terminal_dialog"; showingId: ShowingId }
  /** Set once; every later answer is refused `already_settled` with this. */
  settled?: AskSettlement
}

export interface MenuRecord {
  sessionId: SessionId
  menu: TerminalMenu
  /** Hash of the screen region the menu was read from; a press is made only if it still matches. */
  screenSha256: string
}

/** A message kept by the server until it may be typed (on disk: see storage.ts). */
export interface KeptMessage {
  queued: QueuedMessage
  sessionId: SessionId
  deviceId: DeviceId
  /** Order in which it was written (messages go in this order). */
  ordinal: number
  /** When the session ended and wasn't picked up: hand back after 1 hour. */
  returnAt?: At
}

/** Names asked for while the agent couldn't take one; only the newest is kept. */
export interface PendingName {
  sessionId: SessionId
  name: string
  askedAt: At
}

/** Where a conversation went. Kept as long as a link to the old one may be followed (90 days). */
export interface Redirect {
  from: SessionId
  move: SessionMove
  /** For `cleared`: until then, a message sent to the old id goes to the new one (2 minutes). */
  followUntil?: At
}

export interface SealedRecord {
  network: "home_network" | "internet_only" | "less"
  writeFolder: string
  readFolders: string[]
  containerId?: string
  setAside: { id: string; path: string; storedAt: string; why: string; at: At }[]
}

/** A side question in flight. Memory only; its answer may be forgotten on restart. */
export interface SideQuestion {
  sessionId: SessionId
  questionId: string
  deviceId: DeviceId
  state: "answered" | "answered_elsewhere" | "answering" | "failed"
  text?: string
}

/** A conversation being followed: what the server sends as `chat_update`. */
export interface ChatView {
  ref: ConversationRef
  /** Changes when the server restarts or re-reads the file from scratch. */
  epoch: string
  revision: number
  /** Entries changed per revision, for catching up a cursor within this epoch (last 1,000 revisions). */
  changes: { revision: number; upserts: string[]; removed: string[] }[]
  /** Derived entries, keyed by id. Built from the agent's file; never stored. */
  entries: Map<string, ChatEntry>
}

// ---------------------------------------------------------------------------------------------------------------------
// Accounts, providers, going on.

export interface AgentRecord {
  agent: AgentKind
  version?: string
  standing: AccountStanding
  modelsOut: ModelOut[]
  allowance: Allowance
  usualCaution: Caution
  update: AgentUpdateState
  lastAccountCheckAt?: At
  nextAllowanceReadAt?: At
  allowanceFailures: number
}

export interface ProviderKept {
  provider: Provider
  /** The key, only here and in providers.json (0600). Sent only to `provider.address`'s host, never along a redirect. */
  key?: string
  removedAt?: At
}

/** The arrangement to go on, per stopped session. */
export interface ContinuationRecord {
  sessionId: SessionId
  wall: Wall
  whatNext: WhatNext
  /** The stop this arrangement is for: at most one continuation per stop. */
  stopId: string
  /** Continuations already made within the current run of stops (looping guard: 3 within 1 hour). */
  continuedAt: At[]
  /** The person's own switch for this session. */
  switchOn?: boolean
  arrangedInTerminal?: boolean
}

export interface SignInRecord {
  attemptId: AttemptId
  kind: "api_billing" | "plan"
  startedAt: At
  endsAt: At
  replacing: boolean
  step: SignInStep
  /** The `state` part of the page's code, to refuse a code from an earlier page without trying it. Memory only. */
  pageState?: string
  /** The process running `claude auth login`. */
  pid?: number
}

// ---------------------------------------------------------------------------------------------------------------------
// The whole.

export interface ServerState {
  bootId: string
  startedAt: At
  identity: Identity
  facts: ServerFacts
  settings: ServerSettings & { phoneWayIn: boolean; selfUpdate: boolean; statedAddress?: Address }
  devices: Map<DeviceId, DeviceRecord>
  pairing: PairingDisplay | null
  spentCodes: SpentCodes
  wrongCodes: WrongCodes
  refusalNotes: RefusalNoteThrottle
  connections: Map<string, LiveConnection>
  remembered: Map<string, RememberedAnswer>
  confirmations: Map<string, ConfirmationRecord>
  webLinks: Map<string, OpenedPage>
  sessions: Map<SessionId, SessionKept>
  asks: Map<AskId, AskRecord>
  menus: Map<SessionId, MenuRecord>
  kept: KeptMessage[]
  pendingNames: Map<SessionId, PendingName>
  redirects: Map<SessionId, Redirect>
  sideQuestions: Map<string, SideQuestion>
  chats: Map<string, ChatView>
  refusedCalls: Map<SessionId, RefusedCall[]>
  agents: Map<AgentKind, AgentRecord>
  providers: Map<ProviderId, ProviderKept>
  signIn: SignInRecord | null
  continuations: Map<SessionId, ContinuationRecord>
  appOffer: AppOffer | null
  serverUpdate: ServerUpdate
  /** Messages already taken, by device and message id, for 8 days; also on disk (see storage.ts). */
  takenMessages: Map<string, { sessionId: SessionId; at: At }>
}

export type { MessageId, AskReply }

// =====================================================================================================================
// Changes, later, sealed sessions, setup. Types only.

import type { ChangesTarget, ChangesView } from "./changes.ts"
import type { Schedule, ScheduleWhat, ScheduleWhen } from "./schedules.ts"
import type { SealedStatus, SealedLook, StartedBy } from "./sealed.ts"
import type { ToolServerSignIn } from "./setup.ts"

/** A target some connection follows (`changes.follow`). Memory only; at most 4 per connection, 16 in all. */
export interface ChangesFollow {
  target: ChangesTarget
  /** Connections following it; the look stops when the last one stops. */
  connections: Set<string>
  /** The last view sent; a new one goes only if it differs, and at most every two seconds. */
  last?: ChangesView
  /** A look under way runs in a worker, never on the live core's thread; one per repository at a time. */
  looking: boolean
}

/** A repeating message or later start (on disk: `schedules.json`). */
export interface ScheduleRecord {
  schedule: Schedule
  /** For a start: the yeses given when it was set (`sealed_start`, `sealed_home_network`, `sealed_write_folder`, `paid_provider`), bound to its revision. */
  agreed: { kind: ConfirmationKind; deviceId: DeviceId; at: At }[]
  /** The kept message the last time put in its session's queue, so the next time isn't doubled while it waits. */
  pendingMessageId?: MessageId
}

/** A terminal held by the server's own berth: one the app started, or `claude`/`codex` typed in the owner's shell. */
export interface BerthRecord {
  berthId: string
  sessionId?: SessionId
  /** Who asked for it: the app, or the owner's shell through the line `nebrio shell install` added. */
  origin: "app" | "owner_shell"
  /** Screens on the computer attached to it now (a closed terminal window leaves it running with none). */
  localAttachments: number
  /** Whose size is in force: the last to type. */
  sizeOwner: DeviceId | "computer"
  cols: number
  rows: number
  /** The agent's exit code once it ended; handed back to the shell that started it. */
  exitCode?: number
}

/** A sealed session started by a command on the computer. How many at once: `sealedLimit`. */
export interface SealedCommandRun {
  sessionId: SessionId
  task: string
  folder: string
  readFolders: string[]
  /** 1 to 240 minutes after starting, 30 when not said: the server ends it then whatever happens. */
  endsAt: At
  startedBy: StartedBy
  /** Followers of `nebrio sealed follow` now. */
  followers: number
  look?: SealedLook
}

/** An MCP server's sign-in under way (memory only, like `SignInRecord`). The address it ends on is used once and never kept or logged. */
export interface ToolServerSignInRecord {
  signIn: ToolServerSignIn
  /** The `state` the page was given; an address coming back with another is refused (`wrong_address`). Memory only. */
  pageState: string
  pid?: number
}

/** More of the server's state. */
export interface ServerState {
  changes: Map<string, ChangesFollow>
  schedules: Map<string, ScheduleRecord>
  berths: Map<string, BerthRecord>
  sealedCommand: SealedCommandRun | null
  sealedStatus: SealedStatus
  toolServerSignIn: ToolServerSignInRecord | null
  /** Who started each session the server knows of, following moves. */
  startedBy: Map<SessionId, StartedBy>
}

export type { ScheduleWhat, ScheduleWhen }

// =====================================================================================================================
// Isolated sessions, accounts, speech. Types only.

import type { SealedLimit, SealedLineState, SealedWork } from "./sealed-work.ts"
import type { SealedLess, SealedReached, SealedSignInPlace, SealedTried } from "./reach.ts"
import type { IsolatedChoices, PushProposal } from "./isolated.ts"
import type { OwnAnswers } from "./isolated-answers.ts"
import type { AccountsOfAgent, SignInPlace } from "./agent-accounts.ts"
import type { SpeechStatus } from "./speech.ts"
import type { AwaitedThing } from "./awaited.ts"

/** Places are given out by one owner in one step (count, then take): two starts at once get two places, or one is told to try again. */
export interface SealedPlaces {
  limit: SealedLimit
  /** Runs holding a place, by session. More than the limit after it was lowered: nothing is ended. */
  runs: Map<SessionId, SealedCommandRun>
  /** A place taken for a session still being made; given back if it can't be. */
  taking: Set<string>
  line: SealedLineState
}

/** The last work read of each copy, so that `digest` and `realMark` are compared with what a person saw. Memory only, ten minutes. */
export interface SealedWorkRead {
  work: SealedWork
  readAt: At
  /** One bringing at a time per real folder. */
  bringing: boolean
}

/** A question of the agent program's own open in an isolated session. */
export interface OwnQuestion {
  sessionId: SessionId
  showingId: string
  toldAt: At
  /** Two minutes after `toldAt`; absent when no choice is marked as the safe one (then nothing is pressed). */
  answersAt?: At
  safeIndex?: number
}

/** One take being listened to. Sound and words are nowhere else, and dropped when it ends. */
export interface SpeechTake {
  takeId: string
  deviceId: DeviceId
  startedAt: At
  /** Bytes of sound held (at most `SPEECH_MAX_SECONDS`). */
  bytes: number
  settled: string
  changing: string
}

/**
 * One isolated session that reaches less, while it runs. The choice itself is on disk (`SealedFile.less`); this is the door of
 * one without internet and the watch over it (DESIGN.md §10.13). No door: it reaches nothing at all.
 */
export interface LessReachRun {
  sessionId: SessionId
  less: SealedLess
  /** Absent for one that has the internet. */
  door?: {
    /** The container that holds the network both share: loopback and nothing else. */
    networkContainerId: string
    /** When the check before the first word passed; nothing is let through before. */
    checkedAt?: At
    tried: SealedTried
  }
}

/** One isolated session while it runs, whatever it may reach: the one way out of it and what is counted there (DESIGN.md §10.15). */
export interface IsolatedRun {
  sessionId: SessionId
  networkContainerId: string
  /** Before this nothing is let through. */
  checkedAt?: At
  /** What the door lets through beside the maker: names, or everything of a kind. Fixed when it began. */
  lets: { kind: "nothing" } | { kind: "names"; names: string[] } | { kind: "internet" } | { kind: "internet_and_home" }
  /** `box`: a subscription; its sign-in is inside, the agent's own, and the door neither has nor looks for one. */
  signIn: SealedSignInPlace
  /**
   * Only with `key_outside`: a word made for this session that stands inside in the API key's place. The door puts the person's
   * key where that word is, and changes nothing else. Never logged.
   */
  keyWord?: string
  reached: SealedReached
  /** Its turn is over and nothing is open or under way since then. */
  idleSince?: At
}

/**
 * The agent's own sign-in, run by the server in a terminal (memory only). What the terminal shows goes to the device that has it open and
 * is kept nowhere: not in the berth's lines, not in a log. The server looks in it for one thing, the page the agent asks to open.
 */
export interface SigningInRun {
  attemptId: string
  agent: AgentKind
  where: SignInPlace
  startedAt: At
  endsAt: At
  page?: string
}

/**
 * One call to an MCP server that runs (DESIGN.md §10.23). Kept in a map by the agent's own id of the call, never as a number that is
 * counted up and down. What it was given isn't here.
 */
export interface ToolCallRun {
  /** `tool_use_id`. */
  agentCallId: string
  callId: string
  server: string
  tool: string
  startedAt: At
  /** It counts from then on: three seconds after `startedAt`. */
  countsFrom: At
  helperId?: string
  /** An ask for this very call is open: it doesn't run yet. */
  waitsForYes: boolean
  /** Set when the agent said that it moved it to the background: the id its end comes with. */
  taskId?: string
  stopAskedAt?: At
}
/** `known: false`: being read anew, or an agent that doesn't tell; the summary then has no `callsOut`. */
export interface ToolCallsOfSession {
  known: boolean
  calls: Map<string, ToolCallRun>
}

/** A process, told from a later one with the same number by when it began, as the system says. */
export interface ProcessMark {
  pid: number
  began: string
}
/**
 * One thing a session set going (DESIGN.md §10.31). Kept in a map by its own mark: the agent's id of a task or helper, an isolated session's id, a
 * process, a `workId`. Never a number counted up and down. A command's words and its `like` hold no more than a `ShortText` does.
 */
export interface AwaitedRun {
  thing: AwaitedThing
  /** The agent's id of the task, for whatever has one: an end that is known by it is never taken back by an older list. */
  taskId?: string
  /** For `agent_program`, `announced`, and what a command left behind. */
  process?: ProcessMark
  /** The process it runs under, that is in the list too. */
  under?: ProcessMark
  /** What the time after which it no longer counts is reckoned from: the last sign that it gets somewhere, else its beginning. */
  signAt: At
  /** What it is compared by, whole. Never sent, never logged. */
  like?: string
}
/** `known: false`: being read anew; the summary then has no `awaited`. */
export interface AwaitedOfSession {
  known: boolean
  things: Map<string, AwaitedRun>
  /** When the last one that counted ended: until ten seconds later the agent may begin a turn because of it, and the session isn't at rest. */
  lastEndedAt?: At
}

/**
 * The one turn at the maker's sign-in for all isolated sessions of an agent (DESIGN.md §10.22). While one session's connection to it is
 * open and said something in the last 15 seconds, and for 3 seconds after it closed, another's is refused.
 */
export interface SignInDoorTurn {
  agent: AgentKind
  sessionId?: SessionId
  signOfLifeAt?: At
  closedAt?: At
}

/**
 * One turned call while its session runs or waits for a place (DESIGN.md §10.30). What must outlive the server is in `turned-calls.json`; here is
 * who follows it now.
 */
export interface TurnedCallRun {
  ticket: string
  askedIn: SessionId
  /** Open connections of `nebrio isolated run` and `watch` that the server knows to be its go-between's. */
  followers: number
  /** When the last one left. The session is ended `nobody_waited` five minutes later, or at once if whoever asked was stopped or is gone. */
  aloneSince?: At
  /** The person holds it: a question of its own is theirs, or they wrote to it. */
  personSince?: At
  /** Since when a question is open. After fifteen minutes the go-between is let go and the record `asks` is handed back. */
  questionSince?: At
}

/** What one isolated session writes, while it runs (DESIGN.md §10.33). What must outlive the server is in `SealedFile`. */
export interface RoomWatch {
  sessionId: SessionId
  /** The container beside it that counts: no network, the folders read-only, nothing of its own the session can reach. */
  counterContainerId: string
  /** The last whole count: what lies there, without what was there before. */
  counted?: { bytes: number; files: number; at: At; tookMs: number }
  /** Free on each disk it writes to when that count ended: what has gone since is the most it can have written. */
  freeThen: { place: string; bytes: number }[]
  nextCountAt: At
  /** Held still because the disk had too little left. */
  heldAt?: At
}

/** How the computer stands, looked at anew before each start (DESIGN.md §10.34). One owner, the one that gives out places. */
export interface MemoryNow {
  at: At
  /** Of the computer; where Docker has a machine of its own, of that machine. */
  totalBytes: number
  freeBytes: number
  ownMachine: boolean
  /** With `ownMachine`: the computer around it is short of memory by its own word. */
  computerShort?: boolean
  /** What each running or starting isolated session takes, the containers beside it too. */
  taken: Map<SessionId, number>
}

/** The last proposal shown for each session, ten minutes. */
export interface PushShown {
  proposal: PushProposal
  shownAt: At
  /** One push at a time per session. */
  pushing: boolean
}

/** More of the server's state. */
export interface ServerState {
  places: SealedPlaces
  roomWatches: Map<SessionId, RoomWatch>
  /** Absent: not looked at yet. */
  memoryNow?: MemoryNow
  workReads: Map<SessionId, SealedWorkRead>
  ownQuestions: Map<SessionId, OwnQuestion>
  accounts: Map<AgentKind, AccountsOfAgent>
  /** At most one per agent, whichever folder it is for. */
  signingIn: Map<AgentKind, SigningInRun>
  speech: SpeechStatus
  /** At most four at once. */
  takes: Map<string, SpeechTake>
  speechPasses: Map<string, { deviceId: DeviceId; expiresAt: At }>
  lessReach: Map<SessionId, LessReachRun>
  isolatedRuns: Map<SessionId, IsolatedRun>
  isolatedChoices: IsolatedChoices
  pushesShown: Map<SessionId, PushShown>
  turnedCalls: Map<string, TurnedCallRun>
  callsOut: Map<SessionId, ToolCallsOfSession>
  awaited: Map<SessionId, AwaitedOfSession>
  /** The key each berth put in the environment of its session (`NEBRIO_SESSION_KEY`), by the berth's id. */
  sessionKeys: Map<string, string>
  signInDoor: Map<AgentKind, SignInDoorTurn>
  isolatedAnswers: Map<AgentKind, OwnAnswers>
}
