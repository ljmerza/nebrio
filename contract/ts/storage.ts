/**
 * What the server keeps on disk: one type per file. STORAGE.md says where each lives, how long, how it is written and
 * what a missing or damaged one means. Every JSON file starts with `format` (this design: 1). A reader meeting a higher
 * format it doesn't know sets the file aside as damaged would be, except `devices.json` (see STORAGE.md §2.3).
 */
import type { At, AgentKind, ShortText, DeviceId, AppMark, SessionId, HelperId, MessageId, ProviderId, RequestId, Refusal, SessionMove } from "./common.ts"
import type { Address, AllowedFolder, Platform, AppOffer } from "./connection.ts"
import type { Ask, AttachmentRef, QueuedMessage, WhatNext, Wall, ToolAction } from "./sessions.ts"
import type { AccountHindrance, ProviderPicks, ProviderHindrance, TokenSplit, StepKind, PastUpdate } from "./accounts.ts"

/** `devices.json` (0600). The list of paired devices. Previous generation kept as `devices.json.prev`. */
export interface DevicesFile {
  format: 1
  devices: {
    deviceId: DeviceId
    /** What a connection is judged by: whose it is by the key, whether it may come in by the certificate. */
    certificate: { fingerprint: string; serial: string; notAfter: At }
    /** SHA-256 of the device's public key (SubjectPublicKeyInfo, DER), in hex. */
    keySha256: string
    /** The app it is in: by this a pairing with another key finds the entry of the lost one. */
    appMark: AppMark
    platform: Platform
    /** What its person reads. */
    name: string
    model: string
    lastConnectedAt?: At
    pairedAt: At
  }[]
  /** Increases by one on every write; a `.prev` with a higher generation than the main file means the main file is stale. */
  generation: number
}

/** `settings.json`. */
export interface SettingsFile {
  format: 1
  projectsFolder: string
  /** Each with a yes of its own (PROTOCOL.md §6.7), by the alphabet. Missing: none. */
  allowedFolders?: AllowedFolder[]
  selfUpdate: boolean
  phoneWayIn: boolean
  /** Why the way in started off, if it did (cloud machine, container, Linux under Windows, public address). */
  phoneWayInOffBecause?: string
  statedAddress?: Address
  continueAfterSignIn: boolean
  withCodex: boolean
  /** The server's debug log: when it ends by itself, if on. */
  debugLogEndsAt?: At
  // The guarded switches, each with the device that turned it on and when; off has no device.
  sealed: { on: boolean; byDevice?: DeviceId; at?: At }
  sealedHomeNetwork: { on: boolean; byDevice?: DeviceId; at?: At }
  sealedCommand: { on: boolean; byDevice?: DeviceId; at?: At }
  sealedLimit: { limit: SealedLimit; byDevice?: DeviceId; at?: At }
  isolatedNote: { note: IsolatedNote; /** Only with `always`, and gone with it. Absent: `ask`. `byDevice` stays the one that said `always`. */ workflows?: IsolatedWorkflows; byDevice?: DeviceId; at?: At }
  newestModel: { on: boolean; byDevice?: DeviceId; at?: At }
  /**
   * The switch that keeps each program current. Read as off when the seal is wrong. A removed device's switch goes off (SAFETY TS-6).
   */
  upkeep?: { program: KeptCurrent; on: boolean; byDevice?: DeviceId; at?: At }[]
  /** Absent in a file with a good seal: off. In one that is damaged or wrongly sealed: on, the narrower. */
  agentsNoInternet?: { on: boolean; byDevice?: DeviceId; at?: At }
  /** Absent, also in a file from before there was such a switch, damaged or wrongly sealed: off. Without `byDevice` and on: turned on in the owner's own shell. */
  isolatedInternet?: { on: boolean; byDevice?: DeviceId; at?: At }
  /** Not a guarded switch: it widens nothing, as the room the computer keeps holds beside it. Absent or not to be read: the first sizes, reckoned anew from the computer's memory. */
  isolatedRoom?: { disk: RoomSize; memory: RoomSize }
  /**
   * HMAC-SHA-256 over this file's guarded switches as the server last wrote them, under `identity/settings.key` (0600), which is kept for
   * good; what exactly it is over: STORAGE.md §2.4. Changed by anything else: every guarded switch is read as off or the narrower, and the owner told.
   */
  seal: string
}

/** `kept-messages.json`: messages held until an ask is settled or a turn ends, names waiting to be given, messages for later. */
export interface KeptMessagesFile {
  format: 1
  messages: { sessionId: SessionId; deviceId: DeviceId; ordinal: number; queued: QueuedMessage; returnAt?: At; onItsWay?: OnItsWay }[]
  pendingNames: { sessionId: SessionId; name: string; askedAt: At }[]
  /** Short record of messages set for later that went (kept 7 days). */
  laterSent: { sessionId: SessionId; messageId: MessageId; sentAt: At; heldBecause: string }[]
}

/**
 * How far a message got on its way to the agent (PROTOCOL §6.3). Written before the first key and again before the Enter, and gone with the message, so
 * that a server which finds one knows: with `keys` no Enter was pressed, with `enter` it may have been.
 */
export interface OnItsWay {
  at: At
  /** For Codex, whose server takes a message in one piece, always `enter`. */
  step: "enter" | "keys"
  /** How often the conversation, or the agent's queue, had just these words then. Once more: it has arrived. Null: that couldn't be read. */
  before: number | null
  /** The places of the files as they were typed with it, or handed to Codex. */
  files?: string[]
  /** The conversation it was typed in, where the message has moved to another since. */
  in?: SessionId
  /** Looked for and not found, and it can't be told: it isn't typed again by itself. */
  unsure?: true
}

/**
 * `sent-messages.json` (0600): which message the server typed for whom, so that the line the agent then writes is known as that message, and it goes once
 * also over a restart (PROTOCOL §4.2, §6.3). By a digest of its words, never the words.
 */
export interface SentMessagesFile {
  format: 1
  sent: { digest: string; length: number; at: At; messageId: MessageId; from?: "desktop" | "phone"; dictated?: boolean; attachments?: AttachmentRef[] }[]
}

/**
 * `remembered.json`: answers to requests already handled, so a repeat within 8 days is recognised even across a restart. Older entries are dropped on every write.
 */
export interface RememberedFile {
  format: 1
  answers: { deviceId: DeviceId; requestId: RequestId; type: string; requestSha256: string; answeredAt: At; ok?: unknown; refused?: Refusal }[]
}

/** `redirects.json`: where conversations went (kept 90 days). */
export interface RedirectsFile {
  format: 1
  redirects: { from: SessionId; move: SessionMove; followUntil?: At }[]
}

/** `sessions-state.json`: per-session facts the server owns. */
export interface SessionsStateFile {
  format: 1
  /** Taken off the list (kept until the conversation's file is gone). */
  takenOff: { sessionId: SessionId; at: At }[]
  /** Conversations open at any time, to tell a computer restart from quitting (used in the last 3 hours). */
  open: { sessionId: SessionId; agent: AgentKind; folder: string; latestUseAt: At; bootId: string }[]
  /** Those the computer's own restart put an end to: listed for 14 days, 30 at most. */
  computerWentDown: { sessionId: SessionId; at: At }[]
  /** Outcomes already reported (failures, finishes), so a restart doesn't report old news as new. 7 days. */
  reported: { sessionId: SessionId; outcome: string; at: At }[]
  /** Sessions' own go-on switches. */
  goOnSwitch: { sessionId: SessionId; on: boolean }[]
  /** Who started each session, following moves. */
  startedBy: { sessionId: SessionId; by: StartedBy; at: At; /** When it left the list: 7 days later the entry goes. Absent: it is listed. */ leftAt?: At }[]
}

/** `refused-calls.json`: calls refused while nobody looked: 50 per session, listed for 7 days; dismissed and let-through kept as long. */
export interface RefusedCallsFile {
  format: 1
  calls: { sessionId: SessionId; id: string; at: At; tool: string; action: ToolAction; reason: string; by: string; dismissed?: At; letThrough?: At }[]
}

/**
 * `waiting.json` (0600: it holds words): what waits for the person, so that a restart or an update of the server loses none of it. There until it is
 * settled or its session is over; no time takes an entry out. Missing or damaged: a question that still stands is asked anew by its terminal's screen,
 * as one of that moment.
 */
export interface WaitingFile {
  format: 1
  /** Since when each session stands still for the person, whatever for. */
  since: { sessionId: SessionId; at: At }[]
  /** The open questions, whole, with how each is known again: the call it is about, and the words its dialog has. */
  asks: { ask: Ask; agent: AgentKind; from: "codex" | "gate" | "hook"; callId?: string; match?: { tool: string; inputKey: string; helperId?: HelperId; words?: string } }[]
}

/** `continuations.json`: every arrangement to go on or not, kept until it is over (`keepUntil`; an offer 2 days). */
export interface ContinuationsFile {
  format: 1
  arrangements: { sessionId: SessionId; stopId: string; wall: Wall; whatNext: WhatNext; /** The agent has promised this going on itself: the server never does it too. */ agentDoes?: true; continuedAt: At[]; keepUntil: At; /** When this stop was acted on: written before the session is sent on, so that one without a time never goes twice. */ claimedAt?: At }[]
  /** Sign-in occurrences after which sessions were already sent on, so one sign-in never continues a session twice. */
  signInRounds: { occurrence: string; continued: SessionId[]; at: At }[]
}

/** `accounts.json`: account standing per agent, until it ends; occurrences and since-times survive restarts. */
export interface AccountsFile {
  format: 1
  agents: {
    agent: AgentKind
    trouble?: { trouble: AccountHindrance; since: At; occurrence: string; says?: string }
    lastAutoVersionCheckDay?: string
  }[]
}

/** `providers.json` (0600): providers with their keys, until removed; removed ones stay as tombstones for their sessions. */
export interface ProvidersFile {
  format: 1
  providers: {
    /** First what an agent is started with, by which its replies come from here and not from its maker. */
    address: string
    key?: string
    models: ProviderPicks
    /** Then what the person tells it by. */
    name: string
    kind: "anthropic_compatible" | "anthropic_key" | "openrouter"
    /** The one of the services' list the form was filled in from. */
    serviceId?: string
    /** Last what only this program goes by; `revision`: on which state of it a change was based. */
    id: ProviderId
    removedAt?: At
    revision: string
    trouble?: ProviderHindrance
  }[]
}

/** `activity/<YYYY>.json`: what each server-calendar day held, for good. A day already counted never shrinks. */
export interface ActivityYearFile {
  format: 1
  year: number
  /** This year was made anew from the agents' files that were still there, so it may hold less than there was. Absent: it holds all that was counted. */
  partial?: true
  /** One entry for each day on which anything happened: enough to answer every question of the report for any period. */
  days: {
    day: string
    /** Those begun on it. */
    sessions: number
    seconds: number
    projects: { folder: string; name: string; seconds: number }[]
    kinds: { kind: StepKind; steps: number }[]
    helperSteps: number
    agents: { agent: AgentKind; seconds: number; limitTimes: number; limitSeconds: number }[]
    tokens: { read: number; written: number }
    you: { messages: number; waits: number; waitedSeconds: number }
  }[]
}

/** `setup-history/<agent>.json` (0600): the last twenty changes per agent, with the file as it was before each. */
export interface SetupHistoryFile {
  format: 1
  /** `before` holds covers where secrets stood (SAFETY NS-24): an undo takes those from the file as it is now, and isn't offered where one has changed. */
  changes: { at: At; deviceId: DeviceId; path: string; before: string; afterSha256: string; summary: string }[]
}

/** `session-use.json`: the latest use figures of each session, for a week after it was last seen. */
export interface SessionUseFile {
  format: 1
  sessions: { sessionId: SessionId; lastSeenAt: At; tokens: TokenSplit; costMicroUsd?: number; saidByAgent: boolean; memoryPercent?: number }[]
}

/** `self-update.json`: what the last self-update did, so the new version can say so when it starts. */
export interface SelfUpdateFile {
  format: 1
  last?: { from: string; to: string; at: At }
  /** An update in flight: the new version must answer within 2 minutes or the old one is put back. */
  inFlight?: { from: string; to: string; startedAt: At; previousInstall: string }
  /** `release` is absent where it failed before a release was known: GitHub couldn't be reached, or its answer couldn't be read. */
  failure?: { release?: string; why: string; says: string; at: At; attempts: number; nextTryAt: At | null }
  lastLookedAt?: At
  /** GitHub ETag for If-None-Match. */
  etag?: string
}

/** `app/offer.json`: the app file on offer and where it came from. The file itself is `app/nebrio-phone-<version>.apk`. */
export interface AppOfferFile {
  format: 1
  offer: AppOffer | null
  file?: string
}

/** `attachments/<uploadId>/meta.json`; the bytes are `attachments/<uploadId>/data`. */
export interface AttachmentMeta {
  format: 1
  uploadId: string
  deviceId: DeviceId
  name: string
  size: number
  picture: boolean
  receivedAt: At
  /** 90 days after `receivedAt`, extended while a waiting message needs it. */
  keepUntil: At
  /** Bytes received so far, for a resumed upload. Equal to `size` when complete. */
  received: number
}

/** `sealed/<sessionId>.json`: what a sealed session was allowed and what it set aside; the files are in `sealed/<sessionId>/`. */
export interface SealedFile {
  format: 1
  sessionId: SessionId
  network: "home_network" | "internet_only" | /** With `less`. */ "less"
  writeFolder: string
  readFolders: string[]
  setAside: { id: string; originalPath: string; storedAs: string; why: string; at: At; putBackAt?: At }[]
  writeFolders?: string[]
  endsAt?: At
  /** It waits for the person since then, and its time stands still: once it has its answer `endsAt` moves on by as long as it waited. */
  waitsSince?: At
  /** All it has waited so far, in milliseconds; none of it counts as time it has had. */
  waitedMs?: number
  look?: SealedLook
  /** For a session started by a command: the task as given. */
  task?: string
  copy?: SealedCopy
  /** The project's list as it was when the session began: its lines, or why it couldn't be read. Never read again later. */
  protectedList?: { kind: "read"; lines: string[] } | { kind: "none" } | { kind: "unreadable"; says: string }
  endToldAt?: At
  leftWork?: LeftWork
  /** What `sealed/<sessionId>.patch` must hash to (SHA-256, hex), or it isn't handed out. */
  patchSha256?: string
  answeredAlone?: AnsweredAlone[]
  /** Written before anything is started and never changed after. `network` is "less" and this is missing: it is never started again. */
  less?: SealedLess
  tried?: SealedTried
  /** Written before anything is started and never changed after, but for `endsAt` when more time is given. */
  finish?: SealedFinish
  browser?: boolean
  preset?: string
  /** The names it may reach, as the lists were then. `less.network` is "places" and this is missing: it is never started again. */
  mayReach?: string[]
  reached?: SealedReached
  overBecause?: "broke" | "computer_full" | "finished" | "gave_way" | "memory_used_up" | "nobody_waited" | "room_used_up" | "stopped" | "time_up"
  /** With "broke": the sentence for what broke, as it was found. Missing beside it: the server was gone while it ran, and that is said. */
  endedSays?: string
  /** It stands in for a helper: the ticket of `turned-calls.json`. */
  turnedTicket?: string
  /** Where the real folder said its code is kept when the session began, to be compared with what it says at a push. */
  pushPlaceThen?: { host: string; path: string }
  /** As `SealedRunMore.signIn`. Missing: "may be able to use it" is said. */
  signIn?: "box" | "key_outside"
  image?: "small" | "with_tools"
  /** The provider's id where it isn't the subscription, so that a server started anew puts the same key on. Never the key. */
  providerId?: string
  /** After `/clear` typed inside: the session whose folder this one's conversation lies in. */
  keptWith?: SessionId
  /** Hash (SHA-256, hex) of our own part of its folder: what tells it the person's answers. What the agent writes there doesn't count. */
  answersDigest?: string
  /** What it may write, as it was set at its start or given since. Absent: no such limit held when it began; at a pick-up it gets the server's. */
  disk?: RoomSize
  /** What lay in the folders it may change before its first start, by folder: it doesn't count. Never written again. */
  before?: { folder: string; bytes: number; files: number }[]
  /** As last counted, over all its runs. */
  written?: { bytes: number; files: number; at: At }
  /** It has been told that it nears its limit, at 75 % and at 90 %: the higher one said. */
  roomToldAt?: 75 | 90
  /** Settings of the project's it runs without, by name. */
  heldOff?: string[]
  /** What the look at the end couldn't move, read or put right. It outlives the look; an entry goes a day after it was dealt with. */
  left?: { id: string; folder: string; rel: string; why: string; how: string; says: string; at: At; dealtAt?: At }[]
}

/** `app-logs/<deviceId>/index.json`: logs sent by apps; the newest 10 of each device, for 14 days. Never served. */
export interface AppLogsIndex {
  format: 1
  logs: { file: string; size: number; receivedAt: At }[]
  /** Recent arrival times, for the limit 6 in an hour. */
  recent: At[]
}

export type { MessageId }

// =====================================================================================================================
// Schedules, installing, changes, berths (STORAGE.md §2.8).

import type { Schedule } from "./schedules.ts"
import type { StartedBy, SealedLook } from "./sealed.ts"

/** `schedules.json` (0600: it holds words): repeating messages and later starts, until removed, or ended for longer than 14 days. */
export interface SchedulesFile {
  format: 1
  schedules: {
    schedule: Schedule
    agreed: { kind: string; deviceId: DeviceId; at: At }[]
    pendingMessageId?: MessageId
    /** Its moments up to here have been seen to: run, or skipped and said. Absent: `lastTickAt` counts. */
    doneUntil?: At
    /** A run that was begun and hasn't been told as ended: written before anything is done, so a stop in between can't send twice. `messageId` is added right before the message is handed over or the session is started: a run found without one did nothing and is done now, one found with it is never done again. */
    run?: { moment: At; begunAt: At; messageId?: MessageId; sessionId?: SessionId }
    /**
     * What exactly `agreed` was for: one sentence of the server's for each thing (SAFETY NS-16, TS-65). A start that needs a yes and has none here
     * doesn't start. They go with the yeses: when a yes is taken out of `agreed` because its device was removed, all of `facts` is
     * taken out too, so its next start needs a yes again. A schedule that loses no yes keeps its facts.
     */
    facts?: string[]
  }[]
  /** When the server last looked at the clock for schedules: missed times are found from here after the computer was off, for an entry without `doneUntil`. */
  lastTickAt: At
}

/** `installed.json`: a diary of each change `setup` made outside the state folder. `uninstall` undoes the changes in it, `doctor` looks whether they still stand. */
export interface InstalledFile {
  format: 1
  items: {
    kind: "file" | "folder" | "hook" | "path_link" | "service" | "shell_line"
    /** Where it is. */
    path: string
    /** For `shell_line`: the exact line between the marks, so exactly that is taken out again. */
    line?: string
    /** For `hook`: the settings file and the hook's own command, matched exactly on removal. */
    hookCommand?: string
    at: At
  }[]
}

/** A program Nebrio can keep current. */
export type KeptCurrent = AgentKind | "copilot"

/**
 * `upkeep.json`: what is known of each program that is kept current. Missing or damaged: looked up anew, the history begins
 * again, and nothing is updated by itself before the next look. The switches are in `settings.json`, under its seal.
 */
export interface UpkeepFile {
  format: 1
  programs: {
    program: KeptCurrent
    newest?: string
    checkedAt?: At
    waiting?: { since: At; toldAt?: At }
    /** Written before the updater is started, so that a server that begins anew goes on listening to it. `outputPath` 0600. */
    running?: { from: string; startedAt: At; pid?: number; outputPath: string; how: "switch" | "tap" }
    /** The last 20, newest first. */
    history: PastUpdate[]
    gaveUpOn?: string
    /** The version seen last, so that one that came another way is noticed. */
    seen?: string
  }[]
}

/** `release-notes/<of>.json`: notes fetched with the releases, so they can be read offline. */
export interface ReleaseNotesFile {
  format: 1
  of: "app" | "server"
  notes: { version: string; at?: At; markdown: string }[]
  fetchedAt: At
}

/**
 * `changes/<sessionId>/index.json` (0600) with `changes/<sessionId>/<n>` blobs (0600): each file as it was before the
 * session's own tools first changed it, for the `session` comparison. At most 2 MB a file and 200 MB a session (beyond:
 * `added`/`removed` not known for that file); kept while the session is in the list and 7 days after; a closed file is
 * never copied (only that it changed is noted). Missing or damaged: the `session` side answers `gone`.
 */
export interface ChangeStoreIndex {
  format: 1
  sessionId: SessionId
  /** Where `HEAD` was when the session started, per folder: commits since are those not reachable from it. */
  startHeads: { folder: string; head: string }[]
  files: { folder: string; path: string; blob?: number; size: number; closed: boolean; firstAt: At }[]
  /** Bytes of blobs kept; nothing more is copied past 200 MB. */
  bytes: number
}

/**
 * `berths.json`: the terminals the server's own berths keep (no tmux), so a restarted server finds them again.
 * Each berth's socket is `berths/<id>.sock` (0600, in a folder 0700 of the same user; both are looked at before each connection, SAFETY NS-6). Missing: the server lists the sockets and asks
 * each berth; damaged: the same.
 */
export interface BerthsFile {
  format: 1
  berths: { id: string; pid: number; agent: "claude_code" | "codex"; folder: string; startedAt: At; fromOwnerShell: boolean; sessionId?: SessionId }[]
}

// =====================================================================================================================
// Isolated sessions, accounts, speech (STORAGE.md §2.9).

import type { SealedFinish, SealedLess, SealedReached, SealedStartMore, SealedTried } from "./reach.ts"
import type { OwnQuestionWord } from "./isolated-answers.ts"
import type { IsolatedWorkflows, TurnedOutcome } from "./turned.ts"
import type { IsolatedChoices } from "./isolated.ts"
import type { SealedLimit, SealedWaiting, SealedCopy, LeftWork, AnsweredAlone, IsolatedNote } from "./sealed-work.ts"
import type { RoomSize } from "./room.ts"
import type { AwaitedKind } from "./awaited.ts"
import type { ProcessMark } from "./server-model.ts"

/** `sealed-line.json` (0600): starts that wait for a place, in order. An entry is marked `starting` before anything is started, so a crash can't start it twice. */
export interface SealedLineFile {
  format: 1
  waiting: { waiting: SealedWaiting; task: string; readFolders: string[]; /** Set with `starting`: the id the session was given. */ sessionId?: SessionId; /** What else was agreed: the whole of what was said at the start. */ more?: SealedStartMore; mayReach?: string[]; /** Of a start from a device, or a picking up, that waits for memory: the request as it was agreed, without its `confirmed`. */ request?: { type: "session.pick_up" | "session.start"; deviceId: DeviceId; fields: Record<string, unknown> } }[]
}

/**
 * `turned-calls.json` (0600: it holds tasks): calls for a helper that were turned into isolated sessions (DESIGN.md §10.30), and the helpers a person
 * let run on the computer. A call is written before the agent hears of its ticket. Missing or damaged: no ticket is good, what runs is followed by nobody and ends.
 */
export interface TurnedCallsFile {
  format: 1
  calls: {
    ticket: string
    /** The agent's own id of the call: the same call asked twice gets the same ticket. */
    toolUseId: string
    askedIn: SessionId
    askedBy?: string
    askedAs: string
    helperType?: string
    model?: string
    task: string
    madeAt: At
    /** The one go-between that may use it, by the agent's id of it, bound at its first step. */
    goBetween?: string
    usedAt?: At
    waitId?: string
    sessionId?: SessionId
    /** When somebody last followed it. After a start of the server the time without a follower begins anew. */
    followedAt?: At
    /** The go-between was sent back to its command so often: one after the other without any step of the session between, and in all. */
    sentBack: { inARow: number; inAll: number }
    record?: { outcome: TurnedOutcome; says: string; at: At }
    given?: { how: "beside" | "in_place"; at: At }
    /** When its session ended: 7 days later the entry goes. Absent: the moment of its record counts, unless that is `asks` or `still_runs`. */
    endedAt?: At
  }[]
  /** Helpers let through with a person's yes: another message to one asks again. */
  outside: { askedIn: SessionId; helper: string; name?: string; at: At }[]
}

/**
 * `awaited.json` (0600: it holds words): what must outlive the server of what sessions set going (DESIGN.md §10.31). Everything else is made
 * anew from the agents' files and the processes. Missing or damaged: no announced work is known, and a script that speaks of one hears
 * `not_found`; what the person said doesn't count has to be said again, and until then counts.
 */
export interface AwaitedFile {
  format: 1
  /** At most 50 running and 50 ended of a session. An ended one goes after a day. */
  announced: {
    workId: string
    sessionId: SessionId
    name: ShortText
    process: ProcessMark
    beganAt: At
    /** Its last word, `begin` among them. */
    saidAt: At
    last?: ShortText
    progress?: { done: number; of: number }
    ended?: { how: "succeeded" | "failed" | "stopped" | "ended_unknown"; at: At }
  }[]
  /** Agent programs seen below a session, so that one whose parent is gone keeps its place. Gone with the process. */
  programs: { sessionId: SessionId; process: ProcessMark; firstSeenAt: At }[]
  /** What the person said counts or doesn't, for its like in one project. At most 200; the one not met for longest goes first. */
  said: { folder: string; kind: AwaitedKind; like: string; counts: boolean; deviceId: DeviceId; at: At; metAt: At }[]
}

/** `isolated-choices.json` (0600), sealed as `settings.json` is. Damaged or wrongly sealed: the lists as the program brings them, no presets, nothing for agents, 30 minutes at most for them, no copy thrown away by itself. */
export interface IsolatedChoicesFile {
  format: 1
  choices: IsolatedChoices
  /** Whose word each of these is: a removed device's no longer counts for agents (TS-6). */
  by?: { what: "agents_most_minutes" | "old_copies"; deviceId: DeviceId; at: At }[]
  seal: string
}

/**
 * `isolated-answers.json` (0600), sealed as `settings.json` is: what the person answered the agents' own questions for isolated
 * sessions. Missing, damaged or wrongly sealed: nothing is answered, and the app asks again. Never made from an agent's own files.
 */
export interface IsolatedAnswersFile {
  format: 1
  answers: { agent: "claude_code" | "codex"; question: OwnQuestionWord; digest: string; choice?: string; by: StartedBy; at: At }[]
  /** `digest`: of the trust question's words. The real folder, also for a copy of it. */
  folders: { agent: "claude_code" | "codex"; folder: string; digest: string; by: StartedBy; at: At }[]
  seal: string
}

/** `session-providers.json` (0600): which provider each session runs with, ids only. Missing: asked of the agent's own record, else not known. */
export interface SessionProvidersFile {
  format: 1
  sessions: { sessionId: SessionId; providerId: string; at: At }[]
}

/** `outgoing/<sessionId>/pushing.json` (0600, folder 0700): a push under way, written before anything leaves. The repository made for it is beside it. */
export interface PushingFile {
  format: 1
  host: string
  path: string
  branch: string
  commit: string
  step: "opening_pull_request" | "pushed" | "pushing"
  startedAt: At
}

/** `packages/index.json` (0600, folder 0700): what is kept, by the sum it was asked for with. The files are `packages/<algorithm>/<sum>`; a session's own view of them is `packages/views/<sessionId>/`. */
export interface PackagesFile {
  format: 1
  kept: { algorithm: "sha256" | "sha512"; sum: string; bytes: number; latestUseAt: At; /** The name PyPI has it under; the sum alone doesn't give it. */ file?: string }[]
}

/**
 * `agent-folders/index.json` (0600, folder 0700): the accounts' names and which is in use, sealed under `identity/settings.key` as the
 * settings are, so that no session can choose an account for the others. Each added account's folder is
 * `agent-folders/<agent>/<accountId>/` (0700). What the agent keeps there is the agent's: this program opens its conversations and
 * setup, and never what it signs in with. Whose an account is stands nowhere on disk.
 */
export interface AgentFoldersFile {
  format: 1
  agents: {
    agent: "claude_code" | "codex"
    mainId: string
    inUseId: string
    /** The usual folder's id and the name the person gave it. */
    usual: { accountId: string; name: string }
    added: {
      accountId: string
      name: string
      shares: { part: "instructions" | "settings" | "skills" | "tool_servers"; how: "copied_once" | "follows"; leftOut?: string[] }[]
      addedAt: At
      latestUseAt?: At
      /** Taken off the list. The folder stays: conversations are in it. */
      removedAt?: At
      /**
       * Not an account: the folder in which the sessions run that go to Anthropic with a key of the person's, by the id that has it in `providers.json`.
       * Nobody is ever signed in there, so whatever Claude Code is answered about the key, it has nothing else to go by.
       */
      runsOn?: string
    }[]
    /** What new sessions start on where that isn't the account in use: an id of `providers.json`. */
    newOn?: string
    /**
     * The isolated sessions' sign-in: the volume of the container tool's that holds the one file they share, and when the person said
     * yes to it. Each session's own folder isn't here but in its own volume, named after the session.
     */
    box?: { volume: string; madeAt: At; saidYesAt: At }
  }[]
  /** Over everything above. Wrong or missing: the usual folder is in use, and the owner is told. */
  seal: string
}

// The small files of STORAGE.md §2.9. The pieces that fill them may add fields; what one doesn't know it keeps (STORAGE.md §1).

/** `setup-notes.json` (0600): what `nebrio setup` left behind, and which links the older commands had, so they can be put back. */
export interface SetupNotesFile {
  format: 1
  leftBehind: { path: string; why: string; at: At }[]
  olderLinks: { path: string; to: string }[]
}

/** `sealed/.commands.json` (0600): the sessions a command started: those that run, and the newest 50 that have ended. */
export interface SealedCommandsFile {
  format: 1
  sessions: { sessionId: SessionId; by: StartedBy; startedAt: At; endsAt?: At; ended?: { how: string; exitCode: number; at: At } }[]
}

/** `sealed/image.json`, `image.small.json`, `image.browser.json` (0600): an image as it was built. Another sum of the recipe now: it is built anew. */
export interface SealedImageFile {
  format: 1
  imageId: string
  recipeSha256: string
  builtAt: At
}

/** `copies/looked.json` (0600): when the copies were last looked at by the day. */
export interface CopiesLookedFile {
  format: 1
  lookedAt: At
}

/** `copies/<sessionId>/about.json` (0600). Without `endedAt` its session runs, or its end isn't known: then nothing is thrown away by age. */
export interface CopyAboutFile {
  format: 1
  sessionId: SessionId
  endedAt?: At
}

/**
 * `copies/<sessionId>/bringing.json` (0600): work being laid on top of the real folder, written before the first file is touched. There at a
 * start without `overAt`: `steps` is gone back over from its end, and the folder is as it was.
 */
export interface BringingFile {
  format: 1
  /** The real folder. */
  folder: string
  digest: string
  begunAt: At
  /** How many files the work has, for the sentence that says what was put back. Absent: the `steps` are counted. */
  files?: number
  /** Each file touched, in order: `before` is the number of the old one in `before/` (absent: there was none), with its mode, or where the link led. */
  steps: { path: string; before?: number; mode?: string; link?: string; afterSha256?: string }[]
  /** Folders made for it, the outermost first: taken away again if they are empty. */
  dirs: string[]
  /** When all of it was in place. Such a one is never put back; the file only waits to be deleted. */
  overAt?: At
  /** What the person is told if it had to be put back. */
  tells?: string
}

/** `copies/<sessionId>/brought.json` (0600): each time its work was brought. */
export interface BroughtFile {
  format: 1
  times: { how: "branch" | "on_top"; branch?: string; digest: string; files: number; at: At }[]
}

/** `outgoing/<sessionId>/asked.json` (0600), beside `pushing.json`: written for every push before it goes out, with or without a pull request, so that neither is done twice. */
export interface PullAskedFile {
  format: 1
  /** The address pushed to, without a name or secret in it; not the pull request's. */
  url: string
  requestSha256: string
  /** Which program opens the pull request. `none`: a push alone. */
  with: "gh" | "glab" | "none"
  at: At
}

/** `speech/own.json` (0644): the recogniser fetched, each file with its size and SHA-256. The files are under `speech/files/`; what is being fetched under `speech/part/`, never used from there. */
export interface OwnSpeechFile {
  format: 1
  version: string
  files: { path: string; bytes: number; sha256: string }[]
  fetchedAt: At
}

/** `program.json` (0600): where this server listens. Written by `nebrio setup` alone; the three stand in a row (PROTOCOL.md §11.10). */
export interface ProgramFile {
  format: 1
  /** `apps`: the way in; `webLinks`: links of `web.open`; `hooks`: loopback only. */
  ports: { apps: number; webLinks: number; hooks: number }
  chosenAt: At
}

/** `older-program.json` (0600): what was taken out of the older program's places when this one was installed over it, whole, so it can be put back by hand. */
export interface OlderProgramFile {
  format: 1
  version?: string
  at: At
  dataFolder?: string
  /** `command`: the older `nebrio` found on the search path; `text` is where its link led, or the small file whole. */
  tookOut: { kind: "command" | "hook" | "service" | "shell_line"; path: string; text: string }[]
  /** Sessions left behind in its terminals, as named to the person before their yes. */
  leftBehind: { name: string; folder: string }[]
}
