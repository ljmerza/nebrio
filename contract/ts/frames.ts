/**
 * Every message of protocol version 1, with its reader: HTTP bodies, the live WebSocket's events and requests (each
 * with its answer), and the terminal channel. PROTOCOL.md describes each under a heading with the same name.
 *
 * `registry` maps a message name to how to read it:
 * - `http` and `terminal` and `event` and `app` names: one JSON shape each.
 * - `request` names: a request frame, read by `request`, and the answer to it, read by `answer`.
 */
import { obj, str, int, bool, open, arr, each, lit, nullable, union, dict, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import {
  readAt, readAgent, readRefusal, readAskSettlement, readSessionMove, readDone, answerReader, requestReader,
  type At, type Answer, type RequestBase, type Done, type SessionId, type MessageId, type AskSettlement, type SessionMove,
} from "./common.ts"
import {
  readHelloAnswer, readPairRequest, readPairAnswer, readCertificateAnswer, readUploadAnswer, readAppLogAnswer,
  readServerFacts, readServerSettings, readDeviceListing, readAppOffer, readServerUpdate, readServerLogState, readServerNotice,
  type ServerFacts, type ServerSettings, type DeviceListing, type AppOffer, type ServerUpdate, type ServerLogState, type ServerNotice,
} from "./connection.ts"
import {
  readSessionSummary, readSessionActivity, readAttachmentRef, readAskReply, readLater, readWhatNext, readRefusedCall, readRuleInForce, readRulesNotRead,
  readSessionToolServer, readBackgroundCommand, readCommandOffer, readHistoryItem, readSearchHit,
  type SessionSummary, type SessionActivity, type AttachmentRef, type AskReply, type Later, type WhatNext, type RefusedCall,
  type RuleInForce, type RulesNotRead, type SessionToolServer, type BackgroundCommand, type CommandOffer, type HistoryItem, type SearchHit,
} from "./sessions.ts"
import { readChatEntry, readAppend, readChatCursor, readConversationRef, type ChatEntry, type Append, type ChatCursor, type ConversationRef } from "./chat.ts"
import { readFolderListing, readFileView, readFolderToStartIn, type FolderListing, type FileView, type FolderToStartIn } from "./files.ts"
import {
  readAgentOnServer, readProvider, readSignIn, readCodeOutcome, readAllowance, readKeyCheck, readCredit, readModelChoice, readModelRef,
  readSessionUse, readActivityReport, readHealthReport, readAgentUpdateState, readProviderPicks, readCompanionStatus, reportPeriods, cautionWords,
  type AgentOnServer, type Provider, type SignIn, type CodeOutcome, type Allowance, type KeyCheck, type Credit, type ModelChoice,
  type ModelRef, type SessionUse, type ActivityReport, type HealthReport, type AgentUpdateState, type ProviderPicks, type CompanionStatus,
} from "./accounts.ts"
import { readSetupView, readSetupChange, readSetupChanged, readSetupText, readSetupFile, type SetupView, type SetupChange, type SetupChanged, type SetupText, type SetupFile } from "./setup.ts"
import { readChangesTarget, readChangesView, readDiffSide, readDiffView, type ChangesTarget, type ChangesView, type DiffSide, type DiffView } from "./changes.ts"
import { readSchedule, readScheduleWhat, readScheduleWhen, readScheduleRun, type Schedule, type ScheduleWhat, type ScheduleWhen, type ScheduleRun } from "./schedules.ts"
import { readSealedStatus, type SealedStatus } from "./sealed.ts"
import { readToolServerDetails, readToolServerSignIn, type ToolServerDetails, type ToolServerSignIn } from "./setup.ts"
import { readReleaseNote, type ReleaseNote } from "./connection.ts"
import { readDoctorReport, readSealedLine, readSealedStarted, type DoctorReport, type SealedLine, type SealedStarted } from "./cli.ts"
import { isolatedWorkflows, readTurnedRecord } from "./turned.ts"
import { readSealedLimit, readSealedLineState, readSealedWork, readBringHow, readBrought, isolatedNotes, type SealedLineState } from "./sealed-work.ts"
import { readSealedLess, lessSaidOnce, sealedImages, sealedStartMore } from "./reach.ts"
import { readChoicesChange, readIsolatedChoices, readKeptDiscard, readKeptDiscarded, readKeptRoom, readMoreTime, readPushProposal, readPushed, pushCommits, type IsolatedChoices } from "./isolated.ts"
import { readIsolatedRoom, readRoomChange, readRoomSize, readStartWaits } from "./room.ts"
import { ownQuestions, readOwnAnswers, readTakeBack, type OwnAnswers } from "./isolated-answers.ts"
import { readToolCallsList } from "./tool-calls.ts"
import { readAwaitedList, readWorkBegun } from "./awaited.ts"
import { readRunsOn, readService, type RunsOn } from "./runs-on.ts"
import { readAccountsOfAgent, readSignInPlace, sharedParts, type AccountsOfAgent } from "./agent-accounts.ts"
import { readSpeechStatus, speechFrames, type SpeechStatus } from "./speech.ts"
import { readBoard } from "./board.ts"
import { readAccountsReport, readChoicesReport, readOlderFound, readSealedQueued, readRefusedLine, readInstallFound, readReleaseManifest, readRoomReport, readLeftReport } from "./cli.ts"

// =====================================================================================================================
// Live WebSocket: frames from the app that aren't requests.

/** The app's first frame on `/v1/live`. Nothing else is accepted before it. */
export interface HelloFrame {
  type: "hello"
  protocol: 1
  app: { version: string; versionCode: number; platform: "android" | "desktop" | Unlisted }
}
export const readHelloFrame: Reader<HelloFrame> = obj({
  type: lit("hello"),
  protocol: lit(1),
  app: obj({ version: str({ max: 40 }), versionCode: int({ min: 1 }), platform: open(["android", "desktop"] as const) }),
}) as Reader<HelloFrame>

/** Sent by either side when it has sent nothing else for 40 seconds. The server's carries its clock. */
export interface TickFrame {
  type: "tick"
  at: At
}
export const readTickFrame: Reader<TickFrame> = obj({ type: lit("tick"), at: readAt }) as Reader<TickFrame>

// =====================================================================================================================
// Live WebSocket: events from the server. Every event has `seq`, counting up from the snapshot's on this connection.

interface EventBase {
  type: string
  /** Position on this connection: the snapshot has 1; each later event one more. A gap means frames were lost: reconnect. */
  seq: number
}
const ev = (type: string, fields: Record<string, Reader<unknown>>, optional: Record<string, Reader<unknown>> = {}) =>
  obj({ type: lit(type), seq: int({ min: 1 }), ...fields } as never, optional as never)

/** The whole present picture, at one moment. Replaces everything the app held for this server. */
export interface SnapshotEvent extends EventBase {
  type: "snapshot"
  /** Server clock now; the app's clock offset is measured from it. */
  serverTime: At
  /** Changes each time the server program starts. */
  bootId: string
  /** This device's id, as the server knows it. */
  deviceId: string
  server: ServerFacts
  settings: ServerSettings
  devices: DeviceListing[]
  appOffer: AppOffer | null
  /** Absent on servers without the feature. */
  serverUpdate?: ServerUpdate
  serverLog?: ServerLogState
  /** Every session on the list (not the history). */
  sessions: SessionSummary[]
  /** Latest activity of the sessions at work, keyed by session id. */
  activity: Record<SessionId, SessionActivity>
  /** One per agent this server knows of. An agent not installed and never used isn't listed (it leaves no trace). */
  agents: AgentOnServer[]
  /** Claude Code's providers, the subscription first. Absent on servers without the feature. */
  providers?: Provider[]
  /** The sign-in under way on this server, or null. */
  signIn: SignIn | null
  /** Everything set to go later, in the order it will go. */
  schedules?: Schedule[]
  /** What sealed sessions need here and its state. */
  sealedStatus?: SealedStatus
  /** An MCP server's sign-in under way, or null. */
  toolServerSignIn?: ToolServerSignIn | null
  /** Isolated sessions that wait for a place. */
  sealedLine?: SealedLineState
  /** The accounts, one entry per agent. */
  accounts?: AccountsOfAgent[]
  /** What Claude Code runs on, one list (`runs_on`). Absent where Claude Code isn't installed. */
  runsOn?: RunsOn
  /** Whether this server can listen. */
  speech?: SpeechStatus
  /** Presets, lists of places and what goes with them. Absent on servers without `isolated_choices`. */
  isolatedChoices?: IsolatedChoices
  /** The agents' own questions for isolated sessions, one entry per agent. */
  isolatedAnswers?: OwnAnswers[]
  /** Programs that are only kept current (`copilot`). Empty: none is installed. Absent on servers without the feature. */
  companions?: CompanionStatus[]
}
const readSnapshot = ev(
  "snapshot",
  {
    serverTime: readAt,
    bootId: str({ max: 64 }),
    deviceId: str({ max: 64 }),
    server: readServerFacts,
    settings: readServerSettings,
    devices: each(readDeviceListing, { max: 100 }),
    appOffer: nullable(readAppOffer),
    sessions: each(readSessionSummary, { max: 2000 }),
    activity: dict(readSessionActivity),
    agents: arr(readAgentOnServer, { max: 8 }),
    signIn: nullable(readSignIn),
  },
  {
    serverUpdate: readServerUpdate,
    serverLog: readServerLogState,
    providers: each(readProvider, { max: 50 }),
    schedules: each(readSchedule, { max: 200 }),
    sealedStatus: readSealedStatus,
    toolServerSignIn: nullable(readToolServerSignIn),
    sealedLine: readSealedLineState,
    accounts: arr(readAccountsOfAgent, { max: 8 }),
    runsOn: readRunsOn,
    speech: readSpeechStatus,
    isolatedChoices: readIsolatedChoices,
    isolatedAnswers: arr(readOwnAnswers, { max: 8 }),
    companions: arr(readCompanionStatus, { max: 8 }),
  },
)

/** `notices`: what the server found in its own files, told to each device once, right after its snapshot. The facts beside it may be the same. */
export interface ServerChangedEvent extends EventBase { type: "server_changed"; server: ServerFacts; notices?: ServerNotice[] }
export interface SettingsChangedEvent extends EventBase { type: "settings_changed"; settings: ServerSettings; changedBy?: string }
/** `paired` names a device paired just now, so other devices can show a safety notice. */
export interface DevicesChangedEvent extends EventBase { type: "devices_changed"; devices: DeviceListing[]; paired?: DeviceListing }
export interface AppOfferChangedEvent extends EventBase { type: "app_offer_changed"; appOffer: AppOffer | null }
export interface ServerUpdateChangedEvent extends EventBase { type: "server_update_changed"; serverUpdate: ServerUpdate }
export interface ServerLogChangedEvent extends EventBase { type: "server_log_changed"; serverLog: ServerLogState }
/** A session began or changed: the whole summary, replacing the app's copy. */
export interface SessionChangedEvent extends EventBase { type: "session_changed"; session: SessionSummary }
/** A session left the list. `moved` when it became another one (follow it); `deleted` when its file is gone. */
export interface SessionGoneEvent extends EventBase {
  type: "session_gone"
  sessionId: SessionId
  why: "deleted" | "ended" | "moved" | "taken_off" | Unlisted
  moved?: SessionMove
}
/** About once a second at most per working session. Not kept in order with other events beyond `seq`; a newer one replaces an older. */
export interface SessionActivityEvent extends EventBase { type: "session_activity"; sessionId: SessionId; activity: SessionActivity }
/** An ask was settled, by whom and how. Clears its notification everywhere. */
export interface AskSettledEvent extends EventBase { type: "ask_settled"; sessionId: SessionId; askId: string; settled: AskSettlement }
/** A message the server or the agent held can't go: its words and files come back to that session's box. */
export interface MessageReturnedEvent extends EventBase {
  type: "message_returned"
  sessionId: SessionId
  messageId: MessageId
  text: string
  attachments: (AttachmentRef | Unrecognised<string>)[]
  why: "copy_unwanted" | "may_have_arrived" | "queue_emptied_by_stop" | "refused_by_agent" | "rename_not_taken" | "session_ended" | Unlisted
  says: string
}
export interface AgentChangedEvent extends EventBase { type: "agent_changed"; agent: AgentOnServer }
export interface ProvidersChangedEvent extends EventBase { type: "providers_changed"; providers: Provider[] }
export interface SignInChangedEvent extends EventBase { type: "signin_changed"; signIn: SignIn | null }
/** A side question's answer, apart from the conversation. */
export interface SideAnswerEvent extends EventBase {
  type: "side_answer"
  sessionId: SessionId
  questionId: string
  state: "answered" | "answered_elsewhere" | "answering" | "failed" | Unlisted
  text?: string
  /** The answer might be cut short. */
  maybeCut: boolean
}
/** Changes to a followed conversation. `revision` counts up by one per event for that conversation. */
export interface ChatUpdateEvent extends EventBase {
  type: "chat_update"
  conversation: ConversationRef
  epoch: string
  revision: number
  upserts: (ChatEntry | Unrecognised<string>)[]
  removed: string[]
  appends: Append[]
}
/** An agent's setup files changed on disk: an open setup page reads again. */
export interface SetupFilesChangedEvent extends EventBase { type: "setup_files_changed"; agent: string; files: SetupFile[] }
/** What changed for a target this connection follows (`changes.follow`): the whole view, at most every two seconds. */
export interface ChangesChangedEvent extends EventBase { type: "changes_changed"; target: ChangesTarget; view: ChangesView }
/** The whole list of schedules, after any change to one (set, run, paused, stopped, ended). */
export interface SchedulesChangedEvent extends EventBase { type: "schedules_changed"; schedules: Schedule[]; /** The list was damaged when the server began: so many are gone, 0 when it can't tell. Said once. */ lost?: number }
/** What sealed sessions need, after it changed (including the image's progress, at most once a second). */
export interface SealedStatusChangedEvent extends EventBase { type: "sealed_status_changed"; status: SealedStatus }
/** An MCP server's sign-in changed or ended (`null` a minute after it ended, or when cancelled). Every device sees it. */
export interface ToolServerSignInChangedEvent extends EventBase { type: "toolserver_signin_changed"; signIn: ToolServerSignIn | null }

/** The whole line of isolated sessions that wait, and how many run, after any change to it. */
export interface SealedLineChangedEvent extends EventBase { type: "sealed_line_changed"; line: SealedLineState }
/** Every agent's accounts, how each stands and which is in use, after any change (also one made at the computer). */
export interface AccountsChangedEvent extends EventBase { type: "accounts_changed"; accounts: AccountsOfAgent[]; /** The device whose person did it, by its name; absent when nobody's did. */ changedBy?: string }
/** What Claude Code runs on, the whole list, after any change to it (`runs_on`), also one made at the computer. */
export interface RunsOnChangedEvent extends EventBase { type: "runs_on_changed"; runsOn: RunsOn; /** As in `accounts_changed`. */ changedBy?: string }
/** Whether the server can listen; while fetching, at most once a second. */
export interface SpeechChangedEvent extends EventBase { type: "speech_changed"; speech: SpeechStatus }
/** Presets, lists of places, what agents may at most and what becomes of old copies: whole, after any change. */
export interface IsolatedChoicesChangedEvent extends EventBase { type: "isolated_choices_changed"; choices: IsolatedChoices; changedBy?: string }
/** The agents' own questions for isolated sessions, whole, after an answer, one taken back, or other words in a new version. */
export interface IsolatedAnswersChangedEvent extends EventBase { type: "isolated_answers_changed"; answers: OwnAnswers[]; changedBy?: string }

/** Every program that is only kept current, whole, after any change to one. */
export interface CompanionsChangedEvent extends EventBase { type: "companions_changed"; companions: CompanionStatus[] }

export const readEvents: Record<string, Reader<unknown>> = {
  snapshot: readSnapshot,
  server_changed: ev("server_changed", { server: readServerFacts }, { notices: arr(readServerNotice, { max: 10 }) }),
  settings_changed: ev("settings_changed", { settings: readServerSettings }, { changedBy: str({ max: 72 }) }),
  devices_changed: ev("devices_changed", { devices: each(readDeviceListing, { max: 100 }) }, { paired: readDeviceListing }),
  app_offer_changed: ev("app_offer_changed", { appOffer: nullable(readAppOffer) }),
  server_update_changed: ev("server_update_changed", { serverUpdate: readServerUpdate }),
  server_log_changed: ev("server_log_changed", { serverLog: readServerLogState }),
  session_changed: ev("session_changed", { session: readSessionSummary }),
  session_gone: ev("session_gone", { sessionId: str(), why: open(["deleted", "ended", "moved", "taken_off"] as const) }, { moved: readSessionMove }),
  session_activity: ev("session_activity", { sessionId: str(), activity: readSessionActivity }),
  ask_settled: ev("ask_settled", { sessionId: str(), askId: str(), settled: readAskSettlement }),
  message_returned: ev("message_returned", {
    sessionId: str(),
    messageId: str(),
    text: str(),
    attachments: arr(readAttachmentRef, { max: 12 }),
    why: open(["copy_unwanted", "may_have_arrived", "queue_emptied_by_stop", "refused_by_agent", "rename_not_taken", "session_ended"] as const),
    says: str(),
  }),
  agent_changed: ev("agent_changed", { agent: readAgentOnServer }),
  providers_changed: ev("providers_changed", { providers: each(readProvider, { max: 50 }) }),
  signin_changed: ev("signin_changed", { signIn: nullable(readSignIn) }),
  side_answer: ev("side_answer", { sessionId: str(), questionId: str(), state: open(["answered", "answered_elsewhere", "answering", "failed"] as const), maybeCut: bool() }, { text: str() }),
  chat_update: ev("chat_update", {
    conversation: readConversationRef,
    epoch: str(),
    revision: int({ min: 1 }),
    upserts: each(readChatEntry, { max: 500 }),
    removed: arr(str(), { max: 500 }),
    appends: arr(readAppend, { max: 500 }),
  }),
  setup_files_changed: ev("setup_files_changed", { agent: readAgent, files: arr(readSetupFile, { max: 10 }) }),
  changes_changed: ev("changes_changed", { target: readChangesTarget, view: readChangesView }),
  schedules_changed: ev("schedules_changed", { schedules: each(readSchedule, { max: 200 }) }, { lost: int({ min: 0 }) }),
  sealed_status_changed: ev("sealed_status_changed", { status: readSealedStatus }),
  toolserver_signin_changed: ev("toolserver_signin_changed", { signIn: nullable(readToolServerSignIn) }),
  sealed_line_changed: ev("sealed_line_changed", { line: readSealedLineState }),
  accounts_changed: ev("accounts_changed", { accounts: arr(readAccountsOfAgent, { max: 8 }) }, { changedBy: str({ max: 72 }) }),
  runs_on_changed: ev("runs_on_changed", { runsOn: readRunsOn }, { changedBy: str({ max: 72 }) }),
  speech_changed: ev("speech_changed", { speech: readSpeechStatus }),
  isolated_choices_changed: ev("isolated_choices_changed", { choices: readIsolatedChoices }, { changedBy: str({ max: 72 }) }),
  isolated_answers_changed: ev("isolated_answers_changed", { answers: arr(readOwnAnswers, { max: 8 }) }, { changedBy: str({ max: 72 }) }),
  companions_changed: ev("companions_changed", { companions: arr(readCompanionStatus, { max: 8 }) }),
}

// =====================================================================================================================
// Requests and their results. Each request is `{type, requestId, confirmed?, ...fields}`; each answer is an `Answer`.

/** The field readers are kept beside the composed reader, so that a server can tell a request's required fields from its optional ones. */
export type R<T> = { request: Reader<unknown>; result: Reader<T>; fields: Record<string, Reader<unknown>>; optional: Record<string, Reader<unknown>> }
const rq = <T>(type: string, fields: Record<string, Reader<unknown>>, optional: Record<string, Reader<unknown>>, result: Reader<T>): [string, R<T>] =>
  [type, { request: requestReader(type, fields, optional), result, fields, optional }]

const sid = str({ max: 128 })
const agent = readAgent
/** What can be kept current: the agents, and Copilot, which is no agent here (PROTOCOL.md §6.11). */
export const keptCurrent = ["claude_code", "codex", "copilot"] as const
const kept = open(keptCurrent)
const accountId = str({ min: 1, max: 64 })
/** An account's or a provider's id (§11.21), or `isolated`. */
const entryId = str({ min: 1, max: 64 })
const attemptId = str({ min: 1, max: 64 })
const day = str({ min: 10, max: 10 })

// ---- results that aren't `Done` ----

/**
 * What a change of model or of caution does to the turn that runs now. `follows`: it goes on with the new choice, or none runs, so
 * everything from here on has it. `keeps_old`: this turn ends as it began, and the next has it.
 */
export interface ChangeTaken { turnUnderway: "follows" | "keeps_old" | Unlisted }
const readChangeTaken: Reader<ChangeTaken> = obj({ turnUnderway: open(["follows", "keeps_old"] as const) }) as Reader<ChangeTaken>

/**
 * How much of a conversation the other agent may read (`session.move_agent`): all that was said, what was said from one of the person's own messages on, or
 * nothing. No text goes with the request: what is told is what was said, and nobody writes it anew on a phone.
 */
export type Tell = { what: "all" } | { what: "from"; entryId: string } | { what: "nothing" }
const readTell: Reader<Tell | Unrecognised<string>> = union("what", {
  all: obj({ what: lit("all") }),
  from: obj({ what: lit("from"), entryId: str({ min: 1 }) }),
  nothing: obj({ what: lit("nothing") }),
} as never)

/** `session.lookup`: where a session is now. */
export type LookupResult =
  | { kind: "listed"; session: SessionSummary }
  | { kind: "history"; item: HistoryItem }
  | { kind: "moved"; moved: SessionMove }
  | { kind: "gone" }
const readLookup = union("kind", {
  listed: obj({ kind: lit("listed"), session: readSessionSummary }),
  history: obj({ kind: lit("history"), item: readHistoryItem }),
  moved: obj({ kind: lit("moved"), moved: readSessionMove }),
  gone: obj({ kind: lit("gone") }),
} as never)

/** `message.send`: what became of the message. `sessionId` is where it went (a cleared session's successor within 2 minutes). */
export interface SendResult {
  delivered: "agent_queue" | "copied" | "kept" | "later" | "typed" | Unlisted
  sessionId: SessionId
  /** For `copied`: the session was open where the server can't type, so it went on in a copy. */
  copy?: SessionId
  /** Attached files no longer on the computer: the words went without them. */
  missing: string[]
}
const readSendResult = obj(
  { delivered: open(["agent_queue", "copied", "kept", "later", "typed"] as const), sessionId: sid, missing: arr(str(), { max: 12 }) },
  { copy: sid },
)

const press = union("kind", {
  pick: obj({ kind: lit("pick"), index: int({ min: 0 }) }),
  toggle: obj({ kind: lit("toggle"), index: int({ min: 0 }) }),
  submit: obj({ kind: lit("submit") }),
  step: obj({ kind: lit("step"), index: int({ min: 0 }) }),
  // Only for a menu of kind `allow_blocked`, which only servers with `after_turn_prompts` send.
  allow: obj({ kind: lit("allow"), choice: open(["always", "leave", "once", "this_session"] as const), digest: str({ min: 64, max: 64 }) }),
} as never)

const target = union("kind", {
  folder: obj({ kind: lit("folder"), path: str() }),
  site: obj({ kind: lit("site"), port: int({ min: 1, max: 65535 }) }),
} as never)

/** `session.restart`: `modelNow` when it was on the standard model and that is another one now; `sessionId` when it goes on with another account, as a new session. */
/** The agent's trust question answered with yes: the showing and the words the person saw. */
const trust = obj({ questionId: str(), digest: str({ min: 64, max: 64 }) })
/** `handedOver`: it goes on from a text of what was said, not from the conversation itself. */
const readRestarted = obj({ done: lit(true), already: bool() }, { modelNow: readModelRef, sessionId: sid, handedOver: bool() })

const keyInput = union("kind", {
  set: obj({ kind: lit("set"), key: str({ max: 4096 }) }),
  keep: obj({ kind: lit("keep") }),
  none: obj({ kind: lit("none") }),
} as never)

export const requestList: [string, R<unknown>][] = [
  // ---- the server and its switches
  rq("server.forget_me", {}, {}, readDone),
  rq("settings.change", { setting: open(["agents_no_internet", "continue_after_signin", "isolated_internet", "newest_model", "sealed", "sealed_command", "sealed_home_network", "self_update", "with_codex"] as const), on: bool() }, {}, readDone),
  rq("server_log.switch", { on: bool() }, {}, readServerLogState),

  // ---- finding sessions
  rq("session.lookup", { sessionId: sid }, {}, readLookup),
  rq("history.page", { days: int({ min: 1, max: 31 }) }, { beforeDay: day }, obj({ days: arr(obj({ day, items: each(readHistoryItem, { max: 500 }) }, { more: int({ min: 1 }) }), { max: 31 }), reachedStart: bool() })),
  rq("search.history", { query: str({ min: 3, max: 200 }) }, {}, obj({ hits: each(readSearchHit, { max: 40 }), incomplete: bool() })),

  // ---- starting and writing
  rq(
    "session.start",
    { folder: str(), agent, caution: open(cautionWords) },
    {
      providerId: str(),
      // The entry it runs on (`runs_on`), never beside `providerId`. An isolated one may name `isolated`: the isolated sessions' own sign-in.
      runsOn: entryId,
      model: str({ max: 200 }),
      effort: str({ max: 20 }),
      firstMessage: obj({ messageId: str({ max: 64 }), text: str({ max: 100_000 }), attachments: arr(readAttachmentRef, { max: 12 }) }, { dictated: bool() }),
      trust: trust,
      // `onCopy`: on a copy of the repository the folder is in (`sealed_work`), never with `writeFolders`.
      // `writeFolders`: each needs its own `sealed_write_folder` yes.
      // `network: "less"` with `less`: no internet, a clean start, or both (`sealed_less`); only the places named, only
      // some tools, and beside it how long, its end when finished and the preset (`isolated_choices`), a browser (`isolated_browser`),
      // how much it may write (`isolated_room`).
      sealed: lessSaidOnce(obj({ network: open(["home_network", "internet_only", "less"] as const), readFolders: arr(str(), { max: 8 }) }, { writeFolders: arr(str(), { max: 4 }), onCopy: bool(), less: readSealedLess, ...sealedStartMore })),
    },
    // `waits`: it hasn't begun; it stands in the line (`snapshot.sealedLine`) under `waitId` and will have this `sessionId`.
    obj({ sessionId: sid }, { waits: readStartWaits }),
  ),
  rq(
    "message.send",
    { sessionId: sid, messageId: str({ max: 64 }), text: str({ max: 100_000 }), attachments: arr(readAttachmentRef, { max: 12 }) },
    {
      dictated: bool(),
      later: readLater,
      terminalWords: union("kind", {
        replace: obj({ kind: lit("replace"), digest: str({ min: 64, max: 64 }) }),
      } as never),
      allowCopy: bool(),
      // Where the person wrote it, and, from a notification's Reply, the moment the notification showed: if the
      // agent has said anything since, nothing is sent (`moved_on`) and the words stay in the session's box.
      via: open(["app", "desktop", "notification", "widget"] as const),
      ifStill: obj({ lastReadableAt: readAt }),
    },
    readSendResult,
  ),
  rq("queue.hold", { sessionId: sid, messageId: str() }, { takeOver: bool() }, readDone),
  rq("queue.change", { sessionId: sid, messageId: str(), text: str({ max: 100_000 }) }, {}, readDone),
  rq("queue.remove", { sessionId: sid, messageId: str() }, {}, obj({ text: str(), attachments: arr(readAttachmentRef, { max: 12 }) })),
  rq("queue.release", { sessionId: sid, messageId: str() }, {}, readDone),

  // ---- answering
  rq(
    "ask.answer",
    { sessionId: sid, askId: str(), digest: str({ min: 64, max: 64 }), reply: readAskReply, via: open(["app", "desktop", "notification", "widget"] as const) },
    {},
    obj({ settled: readAskSettlement }),
  ),
  rq(
    "ask.allow_many",
    { items: arr(obj({ sessionId: sid, askId: str(), digest: str({ min: 64, max: 64 }) }), { max: 50 }) },
    {},
    obj({ results: arr(obj({ askId: str(), result: open(["allowed", "already_settled", "gone", "not_eligible"] as const) }, { settled: readAskSettlement }), { max: 50 }) }),
  ),
  rq("menu.choose", { sessionId: sid, showingId: str(), press }, {}, readDone),

  // ---- changing a session
  rq("session.stop", { sessionId: sid }, {}, readDone),
  rq("session.end", { sessionId: sid }, {}, readDone),
  // `runsOn` (`runs_on`), here and below: go on with this entry, not the one it had; never beside `accountId`.
  rq("session.restart", { sessionId: sid }, { accountId, runsOn: entryId, trust }, readRestarted),
  rq("session.clear", { sessionId: sid }, {}, obj({ sessionId: sid })),
  rq("session.rename", { sessionId: sid, name: str({ min: 1, max: 72 }) }, {}, obj({ taken: open(["later", "now"] as const) })),
  rq("session.go_back.preview", { sessionId: sid, entryId: str() }, {}, obj({ willStop: arr(str(), { max: 50 }), filesKeepChanges: lit(true) })),
  rq(
    "session.go_back",
    { sessionId: sid, entryId: str() },
    {},
    obj({ sessionId: sid, text: str(), attachments: arr(readAttachmentRef, { max: 12 }), bothRemain: bool() }),
  ),
  rq("session.take_off", { sessionId: sid }, {}, obj({ stillRunsInTerminal: bool() })),
  // `accountId`: go on with this account, not the one it had (`accounts`; its own yes).
  rq("session.pick_up", { sessionId: sid }, { caution: open(cautionWords), accountId, runsOn: entryId, trust, /** From now on without the internet, for good (`isolated_internet`). */ noInternet: lit(true) }, obj({ sessionId: sid }, { waits: readStartWaits })),
  rq("session.set_model", { sessionId: sid }, { model: nullable(str({ max: 200 })), effort: nullable(str({ max: 20 })) }, readChangeTaken),
  rq("session.set_caution", { sessionId: sid, caution: open(cautionWords) }, {}, readChangeTaken),
  rq("session.move_agent", { sessionId: sid, tell: readTell }, { model: str(), caution: open(cautionWords), /** To Claude Code only. */ runsOn: entryId }, obj({ sessionId: sid })),
  rq("session.move_provider", { sessionId: sid, providerId: str() }, {}, obj({ sessionId: sid, copied: bool() })),
  // To another entry, whichever of the two sets it is of (`runs_on`). `handedOver`: from a text of what was said, not from the conversation itself.
  rq("session.move_to", { sessionId: sid, runsOn: entryId }, { trust }, obj({ sessionId: sid }, { handedOver: lit(true) })),
  rq("session.go_on", { sessionId: sid, action: open(["leave_it", "now", "when_clear"] as const) }, {}, obj({ whatNext: readWhatNext })),
  rq("session.side_question", { sessionId: sid, questionId: str({ max: 64 }), text: str({ min: 1, max: 4000 }) }, {}, readDone),
  rq("refused.list", { sessionId: sid }, {}, obj({ calls: arr(readRefusedCall, { max: 50 }) })),
  rq("refused.dismiss", { sessionId: sid, callId: str() }, {}, readDone),
  rq("refused.let_through", { sessionId: sid, callId: str() }, {}, readDone),
  rq("session.rules", { sessionId: sid }, {}, obj({ rules: arr(readRuleInForce, { max: 2000 }), managedOnly: bool(), looksAllowedIn: arr(str({ max: 4096 }), { max: 50 }) }, { notRead: arr(readRulesNotRead, { max: 20 }) })),
  rq("session.tool_servers", { sessionId: sid }, {}, obj({ servers: arr(readSessionToolServer, { max: 200 }) })),
  rq("session.tool_server.reconnect", { sessionId: sid, name: str() }, {}, readDone),
  rq("session.use", { sessionId: sid }, {}, readSessionUse),
  rq("session.background_commands", { sessionId: sid }, {}, obj({ commands: arr(readBackgroundCommand, { max: 100 }) })),
  rq("jobs.restart_behind", { agent }, {}, obj({ restarted: int({ min: 0 }) })),
  rq("sealed.put_back", { sessionId: sid, fileId: str() }, {}, readDone),
  rq("commands.list", { agent }, { sessionId: sid, folder: str() }, obj({ supported: bool(), commands: arr(readCommandOffer, { max: 1000 }) })),

  // ---- the chat
  rq(
    "chat.follow",
    { conversation: readConversationRef },
    { cursor: readChatCursor },
    obj({ epoch: str(), revision: int({ min: 0 }), reset: bool(), entries: each(readChatEntry, { max: 1000 }), removed: arr(str(), { max: 1000 }), reachedStart: bool() }),
  ),
  rq("chat.unfollow", { conversation: readConversationRef }, {}, readDone),
  rq("chat.page", { conversation: readConversationRef, before: int({ min: 0 }), limit: int({ min: 1, max: 60 }) }, {}, obj({ entries: each(readChatEntry, { max: 60 }), reachedStart: bool() })),

  // ---- files and folders
  rq("files.list", { hidden: bool(), foldersOnly: bool() }, { path: str(), root: open(["home", "projects"] as const), sessionId: sid }, readFolderListing),
  rq("files.open", { path: str() }, { sessionId: sid }, readFileView),
  rq(
    "files.view_private",
    { kind: open(["plan", "scratch_picture"] as const), agent, name: str({ max: 255 }) },
    { sessionId: sid },
    obj({ view: readFileView }, { ticket: str({ min: 32, max: 128 }) }),
  ),
  rq(
    "folders.suggest",
    {},
    { query: str({ max: 200 }), near: str(), hidden: bool() },
    obj({ recent: arr(readFolderToStartIn, { max: 10 }), projects: arr(readFolderToStartIn, { max: 500 }), elsewhere: arr(readFolderToStartIn, { max: 200 }) }, { computerAsking: str() }),
  ),
  rq("folders.allow", { path: str() }, { sessionId: sid }, obj({ folder: str(), already: bool() })),
  rq("folders.take_back", { folder: str() }, {}, readDone),
  rq("folders.create_project", { name: str({ min: 1, max: 72 }) }, {}, obj({ path: str() })),
  rq("web.open", { target }, {}, obj({ url: str(), expiresAt: readAt })),

  // ---- accounts and sign-in
  rq("signin.start", { kind: open(["api_billing", "plan"] as const) }, {}, readSignIn),
  rq("signin.code", { attemptId: str(), code: str({ max: 2000 }) }, {}, readCodeOutcome),
  rq("signin.cancel", { attemptId: str() }, {}, readDone),
  rq("signin.on_computer", { attemptId: str() }, {}, readDone),
  rq("agent.sign_out", { agent }, {}, readDone),
  rq("account.check", { agent }, {}, readAgentOnServer),
  rq("allowance.refresh", { agent }, {}, readAllowance),

  // ---- providers and models
  rq("provider.check", { kind: open(["anthropic_compatible", "anthropic_key", "openrouter"] as const), key: keyInput }, { providerId: str(), address: str({ max: 2000 }) }, readKeyCheck),
  rq(
    "provider.save",
    { kind: open(["anthropic_compatible", "anthropic_key", "openrouter"] as const), name: str({ min: 1, max: 36 }), key: keyInput, models: readProviderPicks },
    { providerId: str(), basedOn: str(), address: str({ max: 2000 }), serviceId: str({ min: 1, max: 40 }) },
    obj({ provider: readProvider, check: readKeyCheck }),
  ),
  rq("provider.remove", { providerId: str() }, {}, readDone),
  rq("provider.credit", { providerId: str() }, {}, readCredit),
  rq(
    "models.list",
    { agent },
    { providerId: str(), query: str({ max: 100 }) },
    obj({ usual: readModelRef, models: arr(readModelChoice, { max: 2000 }), efforts: arr(str({ max: 20 }), { max: 10 }), readAt }, { usualEffort: str({ max: 20 }), gap: str({ max: 200 }) }),
  ),
  rq("activity.report", { period: open(reportPeriods) }, {}, readActivityReport),

  // ---- the agent's own setup
  rq("setup.read", { agent }, { folder: str() }, readSetupView),
  rq("setup.text", { agent, level: open(["local", "project", "user"] as const) }, { folder: str() }, readSetupText),
  rq("setup.change", { agent, level: str(), basedOn: str(), change: readSetupChange }, { folder: str() }, readSetupChanged),
  rq("setup.undo", { agent, basedOn: str() }, { folder: str() }, readSetupChanged),
  rq("setup.find_plugins", { agent, query: str({ max: 100 }) }, {}, obj({ plugins: arr(obj({ id: str(), name: str(), marketplace: str() }, { description: str() }), { max: 100 }) })),
  rq("agent.update.check", { agent: kept }, {}, readAgentUpdateState),
  rq("agent.update.start", { agent: kept }, {}, readDone),
  rq("agent.update.switch", { agent: kept, on: bool() }, {}, readDone),
  rq("agent.update.own", { agent: kept, on: bool() }, {}, readDone),
  rq("agent.update.output", { agent: kept }, {}, obj({ lines: arr(str(), { max: 2000 }), ended: bool() })),
  rq("health.read", { agent, refresh: bool() }, {}, readHealthReport),

  // =================================================================================================================
  // Changes, later, sealed sessions, setup.

  // ---- what changed (`changes`)
  rq("changes.follow", { target: readChangesTarget }, {}, readChangesView),
  rq("changes.unfollow", { target: readChangesTarget }, {}, readDone),
  rq("changes.diff", { target: readChangesTarget, folder: str({ max: 4096 }), path: str({ max: 4096 }), side: readDiffSide }, {}, readDiffView),

  // ---- later (`repeating`)
  rq(
    "schedule.put",
    { scheduleId: str({ min: 8, max: 64 }), what: readScheduleWhat, when: readScheduleWhen },
    { basedOn: str({ max: 64 }), paused: bool() },
    obj({ schedule: readSchedule }),
  ),
  rq("schedule.pause", { scheduleId: str({ max: 64 }), paused: bool() }, {}, readDone),
  rq("schedule.remove", { scheduleId: str({ max: 64 }) }, {}, readDone),
  rq("schedule.run_now", { scheduleId: str({ max: 64 }) }, {}, obj({ run: readScheduleRun })),

  // ---- sealed sessions (`sealed_switch`)
  rq("sealed.status", { refresh: bool() }, {}, readSealedStatus),
  // `image`: which of the two (`isolated_images`); without it, the one a start takes when it names none.
  rq("sealed.image.build", {}, { image: open(sealedImages) }, readDone),

  // ---- MCP servers, all of it (`setup_all`)
  rq("toolserver.details", { agent, name: str({ max: 200 }) }, { folder: str(), sessionId: sid }, readToolServerDetails),
  rq("toolserver.signin.start", { agent, name: str({ max: 200 }) }, { folder: str() }, readToolServerSignIn),
  rq("toolserver.signin.finish", { attemptId: str({ max: 64 }), address: str({ min: 1, max: 8000 }) }, {}, readToolServerSignIn),
  rq("toolserver.signin.cancel", { attemptId: str({ max: 64 }) }, {}, readDone),
  rq("session.tool_server.switch", { sessionId: sid, name: str({ max: 200 }), on: bool(), keepForNewSessions: bool() }, {}, readDone),

  // ---- what's new (`release_notes`)
  rq("release.notes", { of: open(["app", "server"] as const) }, { since: str({ max: 40 }) }, obj({ notes: arr(readReleaseNote, { max: 20 }), readAt }, { unavailable: str({ max: 500 }) })),

  // =================================================================================================================
  // Isolated sessions, accounts, speech.

  // ---- isolated sessions, more of them (`sealed_many`)
  rq("sealed.limit.set", { limit: readSealedLimit }, {}, readDone),
  rq("sealed.line.remove", { waitId: str({ min: 1, max: 64 }) }, {}, readDone),
  rq("sealed.patch.open", { sessionId: sid }, {}, obj({ ticket: str({ min: 32, max: 128 }), name: str({ max: 255 }), bytes: int({ min: 1 }), sha256: str({ min: 64, max: 64 }) })),

  // ---- what one on a copy did (`sealed_work`)
  rq("sealed.work.read", { sessionId: sid }, {}, readSealedWork),
  rq("sealed.work.diff", { sessionId: sid, digest: str({ min: 64, max: 64 }), path: str({ min: 1, max: 4096 }) }, { commit: str({ min: 40, max: 64 }) }, readDiffView),
  rq("sealed.work.bring", { sessionId: sid, digest: str({ min: 64, max: 64 }), realMark: str({ min: 1, max: 128 }), how: readBringHow }, {}, readBrought),
  rq("sealed.work.discard", { sessionId: sid }, {}, readDone),

  // ---- easier to live with (`isolated_choices`)
  // `endsAt`: the end the person saw, so that two presses don't give twice.
  rq("sealed.more_time", { sessionId: sid, endsAt: readAt }, { via: open(["app", "desktop", "notification"] as const) }, readMoreTime),
  rq("isolated_choices.change", { basedOn: str({ min: 1, max: 64 }), change: readChoicesChange }, {}, readDone),

  // ---- calls to MCP servers that run now (`tool_calls`)
  rq("session.tool_calls", { sessionId: sid }, {}, readToolCallsList),
  rq("session.tool_call.stop", { sessionId: sid, callId: str({ min: 1, max: 64 }) }, {}, readDone),

  // ---- what a session set going and waits for
  rq("session.awaited", { sessionId: sid }, {}, readAwaitedList),
  // `alike`: for others like it in this project too, now and later; only where the thing has an `alike`.
  rq("session.awaited.count", { sessionId: sid, thingId: str({ min: 1, max: 64 }), counts: bool(), alike: bool() }, {}, readDone),

  // ---- the agent's own questions for isolated sessions (`isolated_answers`)
  // `digest`: of the words the person saw. There is no answer "no": then nothing is sent, and none starts.
  rq("isolated_answers.give", { agent, question: open(ownQuestions), digest: str({ min: 64, max: 64 }) }, { choice: str({ min: 1, max: 40 }) }, readDone),
  rq("isolated_answers.take_back", { agent, what: readTakeBack }, {}, readDone),

  // ---- pushing its work (`isolated_push`)
  rq("sealed.work.proposal", { sessionId: sid }, {}, readPushProposal),
  rq(
    "sealed.work.push",
    { sessionId: sid, digest: str({ min: 64, max: 64 }), placeMark: str({ min: 1, max: 128 }), branch: str({ min: 1, max: 200 }), commits: open(pushCommits), title: str({ min: 1, max: 256 }), text: str({ max: 60_000 }), leaveOut: arr(str({ max: 4096 }), { max: 2000 }) },
    { pull: obj({ base: str({ min: 1, max: 255 }), draft: bool() }) },
    readPushed,
  ),

  // ---- old copies and packages (`isolated_kept`)
  rq("sealed.kept.read", {}, {}, readKeptRoom),
  rq("sealed.kept.discard", { basedOn: str({ min: 1, max: 64 }), what: readKeptDiscard }, {}, readKeptDiscarded),

  // ---- how much disk and memory one may take (`isolated_room`)
  rq("isolated_room.read", {}, {}, readIsolatedRoom),
  rq("isolated_room.set", { change: readRoomChange }, {}, readDone),
  // Running or ended. What it was given then holds in place of the server's size; an ended one is picked up by `session.pick_up`.
  rq("sealed.more_room", { sessionId: sid, disk: readRoomSize }, {}, readDone),

  // ---- what new sessions are told (`sealed_always`)
  rq("isolated_note.set", { note: open(isolatedNotes) }, { workflows: open(isolatedWorkflows) }, readDone),

  // ---- the board (`session_board`)
  rq("session.board", { sessionId: sid }, {}, readBoard),

  // ---- accounts (`accounts`)
  // `shares`: what of the usual folder's setup it takes, each said and chosen; none is a choice too.
  rq("accounts.add", { agent, name: str({ min: 1, max: 36 }), shares: arr(open(sharedParts), { max: 10 }) }, {}, obj({ accountId, attemptId })),
  rq("accounts.signin", { agent, where: readSignInPlace }, {}, obj({ attemptId })),
  rq("accounts.signin.stop", { attemptId }, {}, readDone),
  rq("accounts.use", { agent, accountId, basedOn: str({ min: 1, max: 64 }) }, {}, obj({ done: lit(true), already: bool(), running: int({ min: 0 }) })),
  rq("accounts.rename", { agent, accountId, name: str({ min: 1, max: 36 }) }, {}, readDone),
  rq("accounts.set_main", { agent, accountId }, {}, readDone),
  rq("accounts.remove", { agent, accountId }, {}, readDone),

  // ---- what Claude Code runs on (`runs_on`)
  rq("runs_on.services", {}, {}, obj({ services: arr(readService, { max: 50 }) })),
  rq("runs_on.use", { entryId, basedOn: str({ min: 1, max: 64 }) }, {}, obj({ done: lit(true), already: bool(), running: int({ min: 0 }) })),

  // ---- speaking (`speech`)
  rq("speech.check", {}, {}, readSpeechStatus),
  rq("speech.fetch", { bytes: int({ min: 1 }) }, {}, readDone),
  rq("speech.fetch.stop", {}, {}, readDone),
  rq("speech.remove", {}, {}, readDone),
  rq("speech.pass", {}, {}, obj({ pass: str({ min: 32, max: 128 }), expiresAt: readAt })),
]

// =====================================================================================================================
// The terminal channel: wss://…/v1/terminal?session=<sessionId>&earlier=<lines>, or ?signin=<attemptId>.

export const terminalFrames: Record<string, Reader<unknown>> = {
  /** The whole current screen. Sent first, and again instead of a backlog when the phone fell behind. */
  "terminal.screen": obj({
    type: lit("terminal.screen"),
    cols: int({ min: 1, max: 1000 }),
    rows: int({ min: 1, max: 1000 }),
    lines: arr(str(), { max: 1000 }),
    cursor: obj({ row: int({ min: 0 }), col: int({ min: 0 }) }),
    sizeFrom: open(["computer", "other_device", "this_device"] as const),
  }, {
    // What the program in it has switched on, which a whole screen alone doesn't say (`terminal_modes`).
    modes: obj({ bracketedPaste: bool(), mouse: open(["all", "drag", "off", "press"] as const), mouseSgr: bool(), cursorKeysApp: bool(), otherScreen: bool(), cursorShown: bool() }),
    // Earlier lines, oldest first, as many as `earlier` in the address wanted.
    before: arr(str(), { max: 500 }),
  }),
  /** Output since the last frame, as the terminal wrote it (UTF-8 text with escape sequences). */
  "terminal.output": obj({ type: lit("terminal.output"), data: str({ max: 1_000_000 }) }),
  /** Whose terminal it is from here on: the agent goes on in it under a new id. */
  "terminal.session": obj({ type: lit("terminal.session"), sessionId: sid }),
  "terminal.ended": obj({ type: lit("terminal.ended"), why: open(["closed_unwatched", "device_removed", "server_stopping", "session_ended"] as const) }),
  /** Keys typed on the phone. */
  "terminal.input": obj({ type: lit("terminal.input"), data: str({ max: 10_000 }) }),
  /** The phone's size; sent only when the person types or asks to take the size over, never just by watching or scrolling. */
  "terminal.resize": obj({ type: lit("terminal.resize"), cols: int({ min: 26, max: 400 }), rows: int({ min: 7, max: 200 }) }),
}

// =====================================================================================================================
// HTTP bodies.

// =====================================================================================================================
// What the server's own commands print with `--json` (PROTOCOL.md §10). Not sent to devices.

export const cliRecords: Record<string, Reader<unknown>> = {
  "cli.doctor": readDoctorReport,
  "cli.sealed.started": readSealedStarted,
  "cli.sealed.line": readSealedLine,
  "cli.sealed.queued": readSealedQueued,
  "cli.isolated.record": readTurnedRecord,
  "cli.refused": readRefusedLine,
  "cli.work.begun": readWorkBegun,
  "cli.sealed.choices": readChoicesReport,
  "cli.sealed.room": readRoomReport,
  "cli.sealed.left": readLeftReport,
  "cli.accounts": readAccountsReport,
  "cli.setup.older": readOlderFound,
  "cli.install.found": readInstallFound,
  "release.manifest": readReleaseManifest,
}

export const httpBodies: Record<string, Reader<unknown>> = {
  "http.hello.answer": readHelloAnswer,
  "http.pair.request": readPairRequest,
  "http.pair.answer": readPairAnswer,
  "http.certificate.answer": readCertificateAnswer,
  "http.upload.answer": readUploadAnswer,
  "http.app_log.answer": readAppLogAnswer,
  "http.refusal": readRefusal,
}

// =====================================================================================================================

export type MessageKind = "app" | "cli" | "event" | "http" | "request" | "speech" | "terminal"
export interface Entry {
  kind: MessageKind
  read?: Reader<unknown>
  request?: Reader<unknown>
  answer?: Reader<unknown>
}

export const registry: Record<string, Entry> = {}
for (const [n, r] of Object.entries(httpBodies)) registry[n] = { kind: "http", read: r }
for (const [n, r] of Object.entries(readEvents)) registry[n] = { kind: "event", read: r }
registry["hello"] = { kind: "app", read: readHelloFrame }
registry["tick"] = { kind: "app", read: readTickFrame }
for (const [n, r] of Object.entries(terminalFrames)) registry[n] = { kind: "terminal", read: r }
for (const [n, r] of Object.entries(speechFrames)) registry[n] = { kind: "speech", read: r }
for (const [n, r] of requestList) registry[n] = { kind: "request", request: r.request, answer: answerReader(n, r.result) }
for (const [n, r] of Object.entries(cliRecords)) registry[n] = { kind: "cli", read: r }

export type {
  Answer, RequestBase, Done, AskReply, Later, WhatNext, RefusedCall, RuleInForce, RulesNotRead, SessionToolServer, BackgroundCommand, CommandOffer,
  HistoryItem, SearchHit, ChatEntry, Append, ChatCursor, ConversationRef, FolderListing, FileView, FolderToStartIn, AgentOnServer, Provider,
  SignIn, CodeOutcome, Allowance, KeyCheck, Credit, ModelChoice, ModelRef, SessionUse, ActivityReport, HealthReport, AgentUpdateState,
  ProviderPicks, SetupView, SetupChange, SetupChanged, SetupText,
  ChangesTarget, ChangesView, DiffSide, DiffView, Schedule, ScheduleWhat, ScheduleWhen, ScheduleRun, SealedStatus, ToolServerDetails,
  ToolServerSignIn, ReleaseNote, DoctorReport, SealedLine, SealedStarted,
}
