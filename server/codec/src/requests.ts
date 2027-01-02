/**
 * Every request of the protocol as the server sees it once read: its fields, its result, and the refusals
 * PROTOCOL.md lets it answer with. The readers are the contract's (`contract/frames.ts`, read in `request` mode); these
 * types say what a handler receives and may send back.
 *
 * Read in `request` mode, a request holds no word this version doesn't know and no variant it doesn't know (those are
 * refused `invalid`, or for an optional field that doesn't change what is started, left out), so the words here are closed sets.
 */
import type { At, AgentKind, AskSettlement, Done, MessageId, ProviderId, Refusal, RefusalCause, RequestId, SessionId, SessionMove } from "../../../contract/ts/common.ts"
import type { ServerLogState } from "../../../contract/ts/connection.ts"
import type {
  AskReply, AttachmentRef, BackgroundCommand, WhatNext, CommandOffer, HistoryItem, Later, RefusedCall, RuleInForce, SearchHit,
  RulesNotRead, SessionSummary, SessionToolServer,
} from "../../../contract/ts/sessions.ts"
import type { Tell, ChangeTaken, keptCurrent } from "../../../contract/ts/frames.ts"
import type { IsolatedWorkflows } from "../../../contract/ts/turned.ts"
import type { ChatCursor, ChatEntry, ConversationRef } from "../../../contract/ts/chat.ts"
import type { FileView, FolderListing, FolderToStartIn } from "../../../contract/ts/files.ts"
import type {
  ActivityReport, AgentOnServer, AgentUpdateState, Allowance, Caution, CodeOutcome, Credit, HealthReport, KeyCheck, ModelChoice,
  ModelRef, Provider, ProviderPicks, ReportPeriod, SessionUse, SignIn,
} from "../../../contract/ts/accounts.ts"
import type { SetupChange, SetupChanged, SetupText, SetupView, ToolServerDetails, ToolServerSignIn } from "../../../contract/ts/setup.ts"
import type { Unlisted, Unrecognised } from "../../../contract/ts/read.ts"
import type { ChangesTarget, ChangesView, DiffSide, DiffView } from "../../../contract/ts/changes.ts"
import type { Schedule, ScheduleRun, ScheduleWhat, ScheduleWhen } from "../../../contract/ts/schedules.ts"
import type { SealedStatus } from "../../../contract/ts/sealed.ts"
import type { ReleaseNote } from "../../../contract/ts/connection.ts"
import type { ConfirmationKind } from "../../../contract/ts/common.ts"
import type { BringHow, Brought, IsolatedNote, SealedLimit, SealedWork } from "../../../contract/ts/sealed-work.ts"
import type { SpeechStatus } from "../../../contract/ts/speech.ts"
import type { Board } from "../../../contract/ts/board.ts"
import type { SealedFinish, SealedImageWord, SealedPlaces } from "../../../contract/ts/reach.ts"
import type { OwnQuestionWord, Withdraw } from "../../../contract/ts/isolated-answers.ts"
import type { ToolCallsList } from "../../../contract/ts/tool-calls.ts"
import type { AwaitedList } from "../../../contract/ts/awaited.ts"
import type { SharedPart, SignInPlace } from "../../../contract/ts/agent-accounts.ts"
import type { Service } from "../../../contract/ts/runs-on.ts"
import type { IsolatedRoom, RoomChange, RoomSize, StartWaits } from "../../../contract/ts/room.ts"
import type { ChoicesChange, KeptDiscard, KeptDiscarded, KeptRoom, MoreTime, PushProposal, Pushed } from "../../../contract/ts/isolated.ts"

// ---------------------------------------------------------------------------------------------------------------------
// Shapes used by several requests.

/** A press in a terminal menu (`menu.choose`). */
export type MenuPress =
  | { kind: "pick"; index: number } | { kind: "toggle"; index: number } | { kind: "submit" } | { kind: "step"; index: number }
  /** For a menu of kind `allow_blocked`; `digest` is the one shown (SAFETY.md TS-25). */
  | { kind: "allow"; choice: "always" | "leave" | "once" | "this_session"; digest: string }
/** The agent's trust question answered with yes: the showing and the words the person saw. */
export type TrustGiven = { questionId: string; digest: string }
/** What `web.open` links to. */
export type WebTarget = { kind: "folder"; path: string } | { kind: "site"; port: number }
/** A provider's key in a form: typed once (`set`), left as stored (`keep`), or none needed. */
export type KeyInput = { kind: "set"; key: string } | { kind: "keep" } | { kind: "none" }
export type ProviderFormKind = "anthropic_compatible" | "anthropic_key" | "openrouter"
/** What can be kept current: the agents, and Copilot, which is no agent here (PROTOCOL.md §6.11). */
export type KeptCurrent = (typeof keptCurrent)[number]
/** What a change of model or of caution does to the turn that runs now. */
export type TurnUnderway = { turnUnderway: Known<ChangeTaken["turnUnderway"], Unlisted> }
export type SessionIdResult = { sessionId: SessionId }

/** What is left to a start that reaches less (`SealedLess` as read: only words this version knows; PROTOCOL.md §11.12). */
export type StartReach = {
  clean: "no" | "own_left_out" | "project_left_out_too"
  /** Only these of the person's connected tools, by name; empty: none. */
  tools?: string[]
} & (
  /** `maker_only`: no internet, nothing but the agent's own maker. */
  | { network: "maker_only" | "internet_only" | "home_network"; places?: never }
  /** The maker and the places named, at least one list or name (§11.13). */
  | { network: "places"; places: SealedPlaces }
)

/** What a start may say beside its reach (`SealedStartMore` as read; §11.13). */
export interface StartMore {
  /** Minutes in all, 1 to 240. Absent: no end by time. */
  minutes?: number
  /** Absent: ten minutes after its last word. */
  finish?: SealedFinish
  /** Its own browser; never beside `network: "maker_only"` or places that shut it out (§11.17). */
  browser?: boolean
  /** For the preset's name only: what holds is what the start itself says. */
  presetId?: string
  /** What stands ready inside. Absent: `with_tools`. */
  image?: SealedImageWord
  /** How much this one may write (`isolated_room`). Absent: the server's size. */
  disk?: Known<RoomSize>
}
/**
 * How far an isolated start reaches, said in one way: an ordinary network, or `less` with what is left. Told apart here so that a handler can't start one with `less` as an ordinary one without noticing.
 */
export type SealedReach = { network: "internet_only" | "home_network"; less?: never } | { network: "less"; less: StartReach }

/** `session.lookup`: where a session is now. */
export type LookupResult =
  | { kind: "listed"; session: SessionSummary }
  | { kind: "history"; item: HistoryItem }
  | { kind: "moved"; moved: SessionMove }
  | { kind: "gone" }

/** `message.send`: what became of the message. */
export interface SendResult {
  delivered: "agent_queue" | "copied" | "kept" | "later" | "typed"
  /** Where it went (a cleared session's successor within 2 minutes). */
  sessionId: SessionId
  /** For `copied`. */
  copy?: SessionId
  /** Attached files no longer on the computer: the words went without them. */
  missing: string[]
}

/** A chat entry or attachment as a server sends it: never `Unrecognised` (the writer refuses that). */
type Known<T, Out = Unrecognised<string>> = Exclude<T, Out>

// ---------------------------------------------------------------------------------------------------------------------
// The table: request type → fields, result, and refusals beyond the general ones.

interface Spec<F, Res, C extends RefusalCause> {
  fields: F
  result: Res
  causes: C
}

/** Refused `gone` or `moved` when the session named has gone or became another (DESIGN.md §4.3, PROTOCOL.md §3.5). */
type SessionCauses = "gone" | "moved"

export interface Requests {
  // ---- the server and its switches (PROTOCOL.md §6.1)
  "server.forget_me": Spec<{}, Done, never>
  "settings.change": Spec<
    {
      setting: "agents_no_internet" | "continue_after_signin" | "isolated_internet" | "newest_model" | "sealed" | "sealed_command" | "sealed_home_network" | "self_update" | "with_codex"
      on: boolean
    },
    Done,
    "feature_off" | "machine_cannot" | "needs_confirmation"
  >
  "server_log.switch": Spec<{ on: boolean }, ServerLogState, never>

  // ---- finding sessions (§6.2)
  "session.lookup": Spec<{ sessionId: SessionId }, LookupResult, never>
  "history.page": Spec<{ days: number; beforeDay?: string }, { days: { day: string; items: HistoryItem[]; /** Others of that day, beyond the newest 500. */ more?: number }[]; reachedStart: boolean }, "feature_off">
  "search.history": Spec<{ query: string }, { hits: SearchHit[]; incomplete: boolean }, "feature_off">

  // ---- starting and writing (§6.3)
  "session.start": Spec<
    {
      folder: string
      agent: AgentKind
      caution: Caution
      providerId?: ProviderId
      /** The entry it runs on (§11.21), never beside `providerId`. */
      runsOn?: string
      model?: string
      effort?: string
      firstMessage?: { messageId: MessageId; text: string; attachments: AttachmentRef[]; dictated?: boolean }
      trust?: TrustGiven
      /**
       * `writeFolders`: each needs its own `sealed_write_folder` yes. `onCopy`: on a copy of the folder's repository,
       * never with write folders. `network` and `less`: see `SealedReach`.
       */
      sealed?: SealedReach & StartMore & { readFolders: string[]; writeFolders?: string[]; onCopy?: boolean }
    },
    // `waits`: it hasn't begun, but stands in the line, and will have this id.
    SessionIdResult & { waits?: StartWaits },
    // `stale`: a write folder changed since its yes (SAFETY.md NS-19).
    // `not_shut`: only for an isolated one (`MAY_BE_NOT_SHUT`).
    "busy" | "feature_off" | "file_refused" | "folder_gone" | "forbidden" | "gone" | "internet_off" | "machine_cannot" | "needs_confirmation" | "needs_trust" | "no_room" | "not_shut" | "stale" | "too_large"
  >
  "message.send": Spec<
    {
      sessionId: SessionId
      messageId: MessageId
      text: string
      attachments: AttachmentRef[]
      dictated?: boolean
      later?: Later
      terminalWords?: { kind: "replace"; digest: string }
      allowCopy?: boolean
      /** Where the person wrote it. From a notification or widget, `ifStill` is required (SAFETY.md NS-13). */
      via?: "app" | "desktop" | "notification" | "widget"
      /** Sent only if the agent has said nothing since this moment; else `moved_on`. */
      ifStill?: { lastReadableAt: At }
    },
    SendResult,
    // `moved_on`: only for a message that carried `ifStill` (the dispatcher holds it to that).
    SessionCauses | "busy" | "feature_off" | "folder_gone" | "internet_off" | "moved_on" | "no_room" | "not_controllable" | "not_shut" | "terminal_has_words" | "too_large"
  >
  "queue.hold": Spec<{ sessionId: SessionId; messageId: MessageId; takeOver?: boolean }, Done, SessionCauses | "busy">
  "queue.change": Spec<{ sessionId: SessionId; messageId: MessageId; text: string }, Done, SessionCauses | "busy" | "machine_cannot" | "too_large">
  "queue.remove": Spec<{ sessionId: SessionId; messageId: MessageId }, { text: string; attachments: Known<AttachmentRef>[] }, SessionCauses | "busy" | "machine_cannot">
  "queue.release": Spec<{ sessionId: SessionId; messageId: MessageId }, Done, SessionCauses>

  // ---- answering (§6.4)
  "ask.answer": Spec<
    { sessionId: SessionId; askId: string; digest: string; reply: AskReply; via: "app" | "desktop" | "notification" | "widget" },
    { settled: AskSettlement },
    SessionCauses | "already_settled" | "forbidden" | "not_controllable"
  >
  "ask.allow_many": Spec<
    { items: { sessionId: SessionId; askId: string; digest: string }[] },
    { results: { askId: string; result: "allowed" | "already_settled" | "gone" | "not_eligible"; settled?: AskSettlement }[] },
    never
  >
  "menu.choose": Spec<{ sessionId: SessionId; showingId: string; press: MenuPress }, Done, SessionCauses | "menu_changed" | "not_controllable">

  // ---- changing a session (§6.5)
  "session.stop": Spec<{ sessionId: SessionId }, Done, SessionCauses | "not_controllable">
  // `busy` (`retry: "no"`): it couldn't be seen whether it ended (§11.17).
  "session.end": Spec<{ sessionId: SessionId }, Done, SessionCauses | "busy" | "machine_cannot" | "needs_confirmation" | "not_controllable">
  // `movedTo`: it ran on the standard model and that is another one now (§11.7).
  // `accountId`: go on with this account, not the one it had (§11.5); then `sessionId`, as a new
  // session, or `forbidden` while it stands at an account's limit (SAFETY.md TS-94), or `handedOver`: from a text of what was
  // said, not from the conversation itself. The dispatcher holds all three to it.
  // `trust`: the answer to `needs_trust`, as at a start (§6.5).
  "session.restart": Spec<
    { sessionId: SessionId; accountId?: string; /** Go on with this entry (§11.21), never beside `accountId`. */ runsOn?: string; trust?: TrustGiven },
    Done & { movedTo?: ModelRef; sessionId?: SessionId; handedOver?: boolean },
    SessionCauses | "busy" | "feature_off" | "folder_gone" | "forbidden" | "internet_off" | "machine_cannot" | "needs_confirmation" | "needs_trust" | "no_room" | "not_controllable" | "not_shut"
  >
  // `machine_cannot`: an isolated Codex session (§6.5).
  "session.clear": Spec<{ sessionId: SessionId }, SessionIdResult, SessionCauses | "busy" | "internet_off" | "machine_cannot" | "not_controllable" | "not_shut">
  "session.rename": Spec<{ sessionId: SessionId; name: string }, { taken: "later" | "now" }, SessionCauses | "not_controllable" | "too_large">
  "session.go_back.preview": Spec<
    { sessionId: SessionId; entryId: string },
    { willStop: string[]; filesKeepChanges: true },
    SessionCauses | "busy" | "machine_cannot"
  >
  "session.go_back": Spec<
    { sessionId: SessionId; entryId: string },
    { sessionId: SessionId; text: string; attachments: Known<AttachmentRef>[]; bothRemain: boolean },
    SessionCauses | "busy" | "internet_off" | "machine_cannot" | "needs_confirmation" | "no_room" | "not_controllable" | "not_shut"
  >
  "session.take_off": Spec<{ sessionId: SessionId }, { stillRunsInTerminal: boolean }, SessionCauses | "needs_confirmation">
  // `accountId`, `trust`: as for `session.restart`.
  "session.pick_up": Spec<
    { sessionId: SessionId; caution?: Caution; accountId?: string; /** As for `session.restart`. */ runsOn?: string; trust?: TrustGiven; /** From now on without the internet, for good. */ noInternet?: true },
    SessionIdResult & { waits?: StartWaits },
    SessionCauses | "busy" | "feature_off" | "folder_gone" | "forbidden" | "internet_off" | "machine_cannot" | "needs_confirmation" | "needs_trust" | "no_room" | "not_shut"
  >
  "session.set_model": Spec<
    { sessionId: SessionId; model?: string | null; effort?: string | null },
    TurnUnderway,
    SessionCauses | "busy" | "machine_cannot" | "needs_confirmation" | "not_controllable"
  >
  "session.set_caution": Spec<{ sessionId: SessionId; caution: Caution }, TurnUnderway, SessionCauses | "busy" | "forbidden" | "needs_confirmation" | "not_controllable">
  "session.move_agent": Spec<
    { sessionId: SessionId; tell: Tell; model?: string; caution?: Caution; /** To Claude Code only (§11.21). */ runsOn?: string },
    SessionIdResult,
    SessionCauses | "busy" | "feature_off" | "forbidden" | "machine_cannot" | "needs_confirmation"
  >
  // Any session of Claude Code to any other entry (§11.21). `forbidden`: as at a restart, and from an isolated one to a subscription.
  "session.move_to": Spec<
    { sessionId: SessionId; runsOn: string; trust?: TrustGiven },
    { sessionId: SessionId; handedOver?: true },
    SessionCauses | "busy" | "feature_off" | "folder_gone" | "forbidden" | "internet_off" | "machine_cannot" | "needs_confirmation" | "needs_trust" | "no_room" | "not_controllable" | "not_shut"
  >
  // `forbidden`: a session without internet, or held to places, reaches no other provider (§11.12, §11.13).
  "session.move_provider": Spec<{ sessionId: SessionId; providerId: ProviderId }, { sessionId: SessionId; copied: boolean }, SessionCauses | "busy" | "feature_off" | "forbidden" | "needs_confirmation">
  "session.go_on": Spec<{ sessionId: SessionId; action: "leave_it" | "now" | "when_clear" }, { whatNext: Known<WhatNext> }, SessionCauses | "busy" | "internet_off" | "no_room" | "not_controllable" | "not_shut">
  "session.side_question": Spec<{ sessionId: SessionId; questionId: string; text: string }, Done, SessionCauses | "busy" | "feature_off" | "not_controllable" | "too_large">
  "refused.list": Spec<{ sessionId: SessionId }, { calls: RefusedCall[] }, SessionCauses | "feature_off">
  "refused.dismiss": Spec<{ sessionId: SessionId; callId: string }, Done, SessionCauses>
  "refused.let_through": Spec<{ sessionId: SessionId; callId: string }, Done, SessionCauses>
  "session.rules": Spec<{ sessionId: SessionId }, { rules: RuleInForce[]; managedOnly: boolean; /** The folders one yes to looking covers (§6.4). */ looksAllowedIn: string[]; /** Settings files that are there and couldn't be read. */ notRead?: RulesNotRead[] }, SessionCauses>
  "session.tool_servers": Spec<{ sessionId: SessionId }, { servers: SessionToolServer[] }, SessionCauses | "busy" | "not_controllable">
  "session.tool_server.reconnect": Spec<{ sessionId: SessionId; name: string }, Done, SessionCauses | "busy" | "not_controllable">
  "session.use": Spec<{ sessionId: SessionId }, SessionUse, SessionCauses>
  "session.background_commands": Spec<{ sessionId: SessionId }, { commands: BackgroundCommand[] }, SessionCauses>
  "jobs.restart_behind": Spec<{ agent: AgentKind }, { restarted: number }, "feature_off" | "needs_confirmation">
  "sealed.put_back": Spec<{ sessionId: SessionId; fileId: string }, Done, SessionCauses | "busy" | "file_refused" | "forbidden" | "needs_confirmation">
  "commands.list": Spec<{ agent: AgentKind; sessionId?: SessionId; folder?: string }, { supported: boolean; commands: CommandOffer[] }, SessionCauses | "feature_off" | "folder_gone">

  // ---- the chat (§6.6)
  "chat.follow": Spec<
    { conversation: ConversationRef; cursor?: ChatCursor },
    { epoch: string; revision: number; reset: boolean; entries: Known<ChatEntry>[]; removed: string[]; reachedStart: boolean },
    SessionCauses
  >
  "chat.unfollow": Spec<{ conversation: ConversationRef }, Done, never>
  "chat.page": Spec<{ conversation: ConversationRef; before: number; limit: number }, { entries: Known<ChatEntry>[]; reachedStart: boolean }, SessionCauses>

  // ---- files and folders (§6.7)
  "files.list": Spec<
    { hidden: boolean; foldersOnly: boolean; path?: string; root?: "home" | "projects"; sessionId?: SessionId },
    FolderListing,
    SessionCauses | "file_refused" | "folder_gone"
  >
  "files.open": Spec<{ path: string; sessionId?: SessionId }, Known<FileView>, SessionCauses | "file_refused">
  "files.view_private": Spec<
    { kind: "plan" | "scratch_picture"; agent: AgentKind; name: string; sessionId?: SessionId },
    { view: Known<FileView>; ticket?: string },
    SessionCauses | "feature_off" | "file_refused" | "machine_cannot"
  >
  "folders.suggest": Spec<
    { query?: string; near?: string; hidden?: boolean },
    { recent: FolderToStartIn[]; projects: FolderToStartIn[]; elsewhere: FolderToStartIn[]; computerAsking?: string },
    never
  >
  "folders.allow": Spec<{ path: string; sessionId?: string }, { folder: string; already: boolean }, "feature_off" | "file_refused" | "forbidden" | "gone" | "moved" | "needs_confirmation">
  "folders.take_back": Spec<{ folder: string }, Done, "feature_off">
  "folders.create_project": Spec<{ name: string }, { path: string }, "file_refused" | "forbidden">
  "web.open": Spec<{ target: WebTarget }, { url: string; expiresAt: At }, "feature_off" | "file_refused" | "forbidden">

  // ---- accounts and sign-in (§6.8)
  "signin.start": Spec<{ kind: "api_billing" | "plan" }, SignIn, "busy" | "feature_off" | "machine_cannot" | "needs_confirmation">
  "signin.code": Spec<{ attemptId: string; code: string }, Known<CodeOutcome>, "busy" | "gone">
  "signin.cancel": Spec<{ attemptId: string }, Done, never>
  "signin.on_computer": Spec<{ attemptId: string }, Done, "gone" | "machine_cannot">
  "agent.sign_out": Spec<{ agent: AgentKind }, Done, "feature_off" | "machine_cannot" | "needs_confirmation">
  "account.check": Spec<{ agent: AgentKind }, AgentOnServer, "feature_off">
  "allowance.refresh": Spec<{ agent: AgentKind }, Known<Allowance>, "busy" | "feature_off" | "machine_cannot">

  // ---- providers and models
  "provider.check": Spec<
    { kind: ProviderFormKind; key: KeyInput; providerId?: ProviderId; address?: string },
    Known<KeyCheck>,
    "feature_off" | "forbidden" | "gone"
  >
  "provider.save": Spec<
    { kind: ProviderFormKind; name: string; key: KeyInput; models: ProviderPicks; providerId?: ProviderId; basedOn?: string; address?: string; /** The one of the list it was filled in from (§11.21). */ serviceId?: string },
    { provider: Provider; check: Known<KeyCheck> },
    "feature_off" | "forbidden" | "gone" | "stale"
  >
  // `busy` (`retry: "no"`): new sessions start on it; another one first (§11.21).
  "provider.remove": Spec<{ providerId: ProviderId }, Done, "busy" | "feature_off" | "gone" | "needs_confirmation">
  "provider.credit": Spec<{ providerId: ProviderId }, Credit, "feature_off" | "gone" | "machine_cannot">
  "models.list": Spec<
    { agent: AgentKind; providerId?: ProviderId; query?: string },
    { usual: ModelRef; usualEffort?: string; models: ModelChoice[]; efforts: string[]; gap?: string; readAt: At },
    "feature_off" | "gone"
  >
  "activity.report": Spec<{ period: ReportPeriod }, ActivityReport, "feature_off">

  // ---- the agent's own setup
  "setup.read": Spec<{ agent: AgentKind; folder?: string }, SetupView, "feature_off" | "file_refused" | "folder_gone">
  "setup.text": Spec<{ agent: AgentKind; level: "local" | "project" | "user"; folder?: string }, SetupText, "feature_off" | "file_refused" | "folder_gone">
  "setup.change": Spec<
    { agent: AgentKind; level: string; basedOn: string; change: SetupChange; folder?: string },
    SetupChanged,
    "feature_off" | "file_refused" | "folder_gone" | "forbidden" | "needs_confirmation" | "stale"
  >
  "setup.undo": Spec<{ agent: AgentKind; basedOn: string; folder?: string }, SetupChanged, "feature_off" | "file_refused" | "forbidden" | "gone" | "needs_confirmation" | "stale">
  "setup.find_plugins": Spec<{ agent: AgentKind; query: string }, { plugins: { id: string; name: string; marketplace: string; description?: string }[] }, "feature_off" | "machine_cannot">
  "agent.update.check": Spec<{ agent: KeptCurrent }, AgentUpdateState, "feature_off" | "machine_cannot">
  "agent.update.start": Spec<{ agent: KeptCurrent }, Done, "busy" | "feature_off" | "machine_cannot" | "needs_confirmation">
  /** The switch that keeps it current. On asks once; off never. */
  "agent.update.switch": Spec<{ agent: KeptCurrent; on: boolean }, Done, "feature_off" | "gone" | "machine_cannot" | "needs_confirmation">
  /** Whether it updates itself, by its own setting: always after a yes that shows the exact change. */
  "agent.update.own": Spec<{ agent: KeptCurrent; on: boolean }, Done, "feature_off" | "gone" | "machine_cannot" | "needs_confirmation" | "stale">
  "agent.update.output": Spec<{ agent: KeptCurrent }, { lines: string[]; ended: boolean }, "feature_off" | "gone">
  "health.read": Spec<{ agent: AgentKind; refresh: boolean }, HealthReport, "feature_off" | "machine_cannot">

  // ---- what changed (§10.1)
  "changes.follow": Spec<{ target: ChangesTarget }, Known<ChangesView>, SessionCauses | "file_refused">
  "changes.unfollow": Spec<{ target: ChangesTarget }, Done, never>
  "changes.diff": Spec<{ target: ChangesTarget; folder: string; path: string; side: DiffSide }, Known<DiffView>, SessionCauses | "file_refused">

  // ---- later (§10.2)
  "schedule.put": Spec<
    { scheduleId: string; what: Known<ScheduleWhat>; when: Known<ScheduleWhen>; basedOn?: string; paused?: boolean },
    { schedule: Schedule },
    SessionCauses | "busy" | "feature_off" | "file_refused" | "folder_gone" | "forbidden" | "internet_off" | "machine_cannot" | "needs_confirmation" | "stale" | "too_large" | "would_ask"
  >
  // Started again: refused as `schedule.put` would be. `needs_confirmation`: an isolated one whose yeses went with the device that gave them (§10.2).
  "schedule.pause": Spec<
    { scheduleId: string; paused: boolean },
    Done,
    "busy" | "feature_off" | "folder_gone" | "forbidden" | "gone" | "internet_off" | "machine_cannot" | "needs_confirmation" | "would_ask"
  >
  "schedule.remove": Spec<{ scheduleId: string }, Done, never>
  "schedule.run_now": Spec<{ scheduleId: string }, { run: ScheduleRun }, "busy" | "gone">

  // ---- sealed sessions (§10.3)
  "sealed.status": Spec<{ refresh: boolean }, SealedStatus, "machine_cannot">
  /** `image`: which of the two; left out, `with_tools`. */
  "sealed.image.build": Spec<{ image?: SealedImageWord }, Done, "feature_off" | "machine_cannot">

  // ---- an agent's setup, all of it (§10.4)
  "toolserver.details": Spec<
    { agent: AgentKind; name: string; folder?: string; sessionId?: SessionId },
    Known<ToolServerDetails>,
    SessionCauses | "feature_off" | "file_refused" | "folder_gone"
  >
  "toolserver.signin.start": Spec<{ agent: AgentKind; name: string; folder?: string }, ToolServerSignIn, "feature_off" | "file_refused" | "folder_gone" | "gone" | "machine_cannot">
  "toolserver.signin.finish": Spec<{ attemptId: string; address: string }, ToolServerSignIn, "gone">
  "toolserver.signin.cancel": Spec<{ attemptId: string }, Done, never>
  "session.tool_server.switch": Spec<{ sessionId: SessionId; name: string; on: boolean; keepForNewSessions: boolean }, Done, SessionCauses | "needs_confirmation" | "not_controllable">

  // ---- what's new (§10.6)
  "release.notes": Spec<{ of: "app" | "server"; since?: string }, { notes: ReleaseNote[]; readAt: At; unavailable?: string }, never>

  // ---- isolated sessions, more of them (§11.1)
  "sealed.limit.set": Spec<{ limit: Known<SealedLimit> }, Done, "needs_confirmation">
  "sealed.line.remove": Spec<{ waitId: string }, Done, "busy" | "gone">
  "sealed.patch.open": Spec<{ sessionId: SessionId }, { ticket: string; name: string; bytes: number; sha256: string }, SessionCauses>

  // ---- what one on a copy did (§11.2)
  "sealed.work.read": Spec<{ sessionId: SessionId }, SealedWork, SessionCauses | "busy">
  "sealed.work.diff": Spec<{ sessionId: SessionId; digest: string; path: string; commit?: string }, Known<DiffView>, SessionCauses | "stale">
  "sealed.work.bring": Spec<
    { sessionId: SessionId; digest: string; realMark: string; how: Known<BringHow> },
    Brought,
    // `too_large`: more files than can be compared, with their number (§11.17); a branch may still go.
    SessionCauses | "busy" | "folder_changed" | "needs_confirmation" | "stale" | "too_large"
  >
  "sealed.work.discard": Spec<{ sessionId: SessionId }, Done, SessionCauses | "busy" | "needs_confirmation">

  // ---- easier to live with (§11.13)
  /** `endsAt`: the end the person saw, so that it is given once. */
  "sealed.more_time": Spec<{ sessionId: SessionId; endsAt: At; via?: "app" | "desktop" | "notification" }, MoreTime, SessionCauses | "forbidden" | "stale">
  "isolated_choices.change": Spec<{ basedOn: string; change: Known<ChoicesChange> }, Done, "forbidden" | "needs_confirmation" | "stale" | "too_large">

  // ---- calls to MCP servers that run now (§11.14)
  "session.tool_calls": Spec<{ sessionId: SessionId }, ToolCallsList, SessionCauses>
  /** Asks the agent; `ok` says that it was asked, not that the call stopped. `callId`: of the list, never the agent's own number. */
  "session.tool_call.stop": Spec<{ sessionId: SessionId; callId: string }, Done, SessionCauses | "busy" | "not_controllable" | "terminal_has_words">

  // ---- what a session set going and waits for (§11.18)
  "session.awaited": Spec<{ sessionId: SessionId }, AwaitedList, SessionCauses>
  /**
   * `alike`: also for others like it in the project, now and later. `forbidden`: its `canSay` is false. `invalid`, `field: "alike"`: it has no
   * `alike`. It never asks for a yes.
   */
  "session.awaited.count": Spec<{ sessionId: SessionId; thingId: string; counts: boolean; alike: boolean }, Done, SessionCauses | "forbidden">

  // ---- the agent's own questions for isolated sessions (§11.15)
  /** The person's yes to one question in the words of `digest`. `invalid`, `field: "choice"`: not one of them, or none where one is needed. */
  "isolated_answers.give": Spec<{ agent: AgentKind; question: OwnQuestionWord; digest: string; choice?: string }, Done, "feature_off" | "gone" | "stale">
  "isolated_answers.take_back": Spec<{ agent: AgentKind; what: Withdraw }, Done, "feature_off">

  // ---- pushing its work (§11.13)
  "sealed.work.proposal": Spec<{ sessionId: SessionId }, PushProposal, SessionCauses | "busy">
  "sealed.work.push": Spec<
    {
      sessionId: SessionId
      /** Of the proposal the person saw, as is `placeMark`. */
      digest: string
      placeMark: string
      branch: string
      commits: "as_they_are" | "one"
      title: string
      text: string
      /** Empty with `as_they_are`. */
      leaveOut: string[]
      pull?: { base: string; draft: boolean }
    },
    Pushed,
    SessionCauses | "busy" | "forbidden" | "needs_confirmation" | "not_pushed" | "stale"
  >

  // ---- old copies and packages (§11.13)
  "sealed.kept.read": Spec<{}, KeptRoom, never>
  "sealed.kept.discard": Spec<{ basedOn: string; what: Known<KeptDiscard> }, KeptDiscarded, "busy" | "forbidden" | "needs_confirmation" | "stale">

  // ---- how much disk and memory one may take (§11.20)
  "isolated_room.read": Spec<{}, IsolatedRoom, never>
  "isolated_room.set": Spec<{ change: Known<RoomChange> }, Done, never>
  /** `invalid`, `field: "disk"`: not more than it has written. */
  "sealed.more_room": Spec<{ sessionId: SessionId; disk: Known<RoomSize> }, Done, "gone" | "no_room">

  // ---- what new sessions are told (§11.3), and the board (§11.4)
  "isolated_note.set": Spec<{ note: IsolatedNote; /** Only beside `always`. Left out, it stays as it is, as long as `always` does; it begins at `ask`. */ workflows?: IsolatedWorkflows }, Done, "feature_off" | "machine_cannot" | "needs_confirmation">
  "session.board": Spec<{ sessionId: SessionId }, Board, SessionCauses>

  // ---- accounts (§11.5): folders of the agent's own, which it signs in to itself. No field here for a sign-in.
  "accounts.add": Spec<{ agent: AgentKind; name: string; /** None is a choice too. */ shares: SharedPart[] }, { accountId: string; attemptId: string }, "busy" | "feature_off" | "machine_cannot" | "too_large">
  "accounts.signin": Spec<{ agent: AgentKind; where: SignInPlace }, { attemptId: string }, "busy" | "feature_off" | "gone" | "machine_cannot" | "needs_confirmation">
  "accounts.signin.stop": Spec<{ attemptId: string }, Done, never>
  /** `basedOn`: the `revision` the person saw. `running`: how many ran with others at that moment, and stay there. */
  "accounts.use": Spec<{ agent: AgentKind; accountId: string; basedOn: string }, Done & { running: number }, "feature_off" | "gone" | "machine_cannot" | "needs_confirmation" | "stale">
  "accounts.rename": Spec<{ agent: AgentKind; accountId: string; name: string }, Done, "feature_off" | "gone">
  "accounts.set_main": Spec<{ agent: AgentKind; accountId: string }, Done, "feature_off" | "gone">
  /** `forbidden`: the usual folder. `server_broke`: the agent didn't sign out, and nothing is changed. */
  "accounts.remove": Spec<{ agent: AgentKind; accountId: string }, Done, "busy" | "feature_off" | "forbidden" | "needs_confirmation">

  // ---- what Claude Code runs on (§11.21)
  "runs_on.services": Spec<{}, { services: Service[] }, never>
  /** `basedOn`, `running`: as for `accounts.use`. */
  "runs_on.use": Spec<{ entryId: string; basedOn: string }, Done & { running: number }, "busy" | "feature_off" | "gone" | "machine_cannot" | "needs_confirmation" | "stale">

  // ---- speaking (§11.6)
  "speech.check": Spec<{}, SpeechStatus, never>
  "speech.fetch": Spec<{ bytes: number }, Done, "machine_cannot" | "stale">
  "speech.fetch.stop": Spec<{}, Done, never>
  "speech.remove": Spec<{}, Done, "busy">
  "speech.pass": Spec<{}, { pass: string; expiresAt: At }, "busy" | "feature_off">
}

export type RequestType = keyof Requests

/** Every request type, by the alphabet. Kept equal to `Requests` (compile time) and to PROTOCOL.md §6 (tests). */
export const REQUEST_TYPES = [
  "account.check", "accounts.add", "accounts.remove", "accounts.rename", "accounts.set_main", "accounts.signin", "accounts.signin.stop",
  "accounts.use", "activity.report", "agent.sign_out", "agent.update.check", "agent.update.output", "agent.update.own",
  "agent.update.start", "agent.update.switch", "allowance.refresh", "ask.allow_many", "ask.answer", "changes.diff", "changes.follow",
  "changes.unfollow", "chat.follow", "chat.page", "chat.unfollow", "commands.list", "files.list", "files.open", "files.view_private",
  "folders.allow", "folders.create_project", "folders.suggest", "folders.take_back", "health.read", "history.page", "isolated_answers.give", "isolated_answers.take_back",
  "isolated_choices.change", "isolated_note.set", "isolated_room.read", "isolated_room.set", "jobs.restart_behind", "menu.choose", "message.send",
  "models.list", "provider.check", "provider.credit", "provider.remove", "provider.save", "queue.change", "queue.hold", "queue.release",
  "queue.remove", "refused.dismiss", "refused.let_through", "refused.list", "release.notes", "runs_on.services", "runs_on.use", "schedule.pause", "schedule.put", "schedule.remove",
  "schedule.run_now", "sealed.image.build", "sealed.kept.discard", "sealed.kept.read", "sealed.limit.set", "sealed.line.remove", "sealed.more_room",
  "sealed.more_time", "sealed.patch.open", "sealed.put_back", "sealed.status", "sealed.work.bring", "sealed.work.diff", "sealed.work.discard",
  "sealed.work.proposal", "sealed.work.push", "sealed.work.read", "search.history", "server.forget_me", "server_log.switch", "session.awaited",
  "session.awaited.count", "session.background_commands", "session.board", "session.clear", "session.end", "session.go_back",
  "session.go_back.preview", "session.go_on", "session.lookup", "session.move_agent", "session.move_provider", "session.move_to", "session.pick_up",
  "session.rename", "session.restart", "session.rules", "session.set_caution", "session.set_model", "session.side_question", "session.start",
  "session.stop", "session.take_off", "session.tool_call.stop", "session.tool_calls", "session.tool_server.reconnect", "session.tool_server.switch",
  "session.tool_servers", "session.use", "settings.change", "setup.change", "setup.find_plugins", "setup.read", "setup.text", "setup.undo",
  "signin.cancel", "signin.code", "signin.on_computer", "signin.start", "speech.check", "speech.fetch", "speech.fetch.stop", "speech.pass",
  "speech.remove", "toolserver.details", "toolserver.signin.cancel", "toolserver.signin.finish", "toolserver.signin.start",
  "web.open",
] as const satisfies readonly RequestType[]

// Compile-time proof that the list has every request type of the table (the `satisfies` above proves the converse).
type Missing = Exclude<RequestType, (typeof REQUEST_TYPES)[number]>
const _everyTypeListed: [Missing] extends [never] ? true : Missing = true
void _everyTypeListed

/** Causes every request may be refused with (PROTOCOL.md §6: "beyond the general ones"). */
export type GeneralCause = "invalid" | "server_broke" | "server_too_old" | "wait_first"
export const GENERAL_CAUSES: readonly GeneralCause[] = ["invalid", "server_broke", "server_too_old", "wait_first"]

/** A request as read: `{type, requestId, confirmed?, …fields}`. */
export type RequestOf<K extends RequestType> = { type: K; requestId: RequestId; confirmed?: string[] } & Requests[K]["fields"]
/** Any request, told apart by `type`. */
export type AnyRequest = { [K in RequestType]: RequestOf<K> }[RequestType]
/** What `ok` holds in the answer to `K`. */
export type ResultOf<K extends RequestType> = Requests[K]["result"]
/** The causes a refusal of `K` may have. */
export type CauseOf<K extends RequestType> = GeneralCause | Requests[K]["causes"]
/** A refusal whose cause is `C`. */
export type RefusalOf<C extends RefusalCause> = Omit<Refusal, "cause"> & { cause: C }
/** What a handler of `K` answers: its result, or a refusal PROTOCOL.md lists for it. */
export type Reply<K extends RequestType> = { ok: ResultOf<K>; refused?: never } | { refused: RefusalOf<CauseOf<K>>; ok?: never }

/**
 * The causes each request may be refused with beyond the general ones, as values (the dispatcher checks them at run
 * time too, since a handler written in plain JavaScript could answer anything). Kept equal to `Requests` at compile time.
 * All but `not_shut`, which only an isolated session can bring about: `MAY_BE_NOT_SHUT`.
 */
export const REQUEST_CAUSES = {
  "account.check": ["feature_off"],
  "accounts.add": ["busy", "feature_off", "machine_cannot", "too_large"],
  "accounts.remove": ["busy", "feature_off", "forbidden", "needs_confirmation"],
  "accounts.rename": ["feature_off", "gone"],
  "accounts.set_main": ["feature_off", "gone"],
  "accounts.signin": ["busy", "feature_off", "gone", "machine_cannot", "needs_confirmation"],
  "accounts.signin.stop": [],
  "accounts.use": ["feature_off", "gone", "machine_cannot", "needs_confirmation", "stale"],
  "activity.report": ["feature_off"],
  "agent.sign_out": ["feature_off", "machine_cannot", "needs_confirmation"],
  "agent.update.check": ["feature_off", "machine_cannot"],
  "agent.update.output": ["feature_off", "gone"],
  "agent.update.own": ["feature_off", "gone", "machine_cannot", "needs_confirmation", "stale"],
  "agent.update.start": ["busy", "feature_off", "machine_cannot", "needs_confirmation"],
  "agent.update.switch": ["feature_off", "gone", "machine_cannot", "needs_confirmation"],
  "allowance.refresh": ["busy", "feature_off", "machine_cannot"],
  "ask.allow_many": [],
  "ask.answer": ["already_settled", "forbidden", "gone", "moved", "not_controllable"],
  "changes.diff": ["file_refused", "gone", "moved"],
  "changes.follow": ["file_refused", "gone", "moved"],
  "changes.unfollow": [],
  "chat.follow": ["gone", "moved"],
  "chat.page": ["gone", "moved"],
  "chat.unfollow": [],
  "commands.list": ["feature_off", "folder_gone", "gone", "moved"],
  "files.list": ["file_refused", "folder_gone", "gone", "moved"],
  "files.open": ["file_refused", "gone", "moved"],
  "files.view_private": ["feature_off", "file_refused", "gone", "machine_cannot", "moved"],
  "folders.allow": ["feature_off", "file_refused", "forbidden", "gone", "moved", "needs_confirmation"],
  "folders.create_project": ["file_refused", "forbidden"],
  "folders.suggest": [],
  "folders.take_back": ["feature_off"],
  "health.read": ["feature_off", "machine_cannot"],
  "history.page": ["feature_off"],
  "isolated_answers.give": ["feature_off", "gone", "stale"],
  "isolated_answers.take_back": ["feature_off"],
  "isolated_choices.change": ["forbidden", "needs_confirmation", "stale", "too_large"],
  "isolated_note.set": ["feature_off", "machine_cannot", "needs_confirmation"],
  "isolated_room.read": [],
  "isolated_room.set": [],
  "jobs.restart_behind": ["feature_off", "needs_confirmation"],
  "menu.choose": ["gone", "menu_changed", "moved", "not_controllable"],
  "message.send": ["busy", "feature_off", "folder_gone", "gone", "internet_off", "moved", "moved_on", "no_room", "not_controllable", "terminal_has_words", "too_large"],
  "models.list": ["feature_off", "gone"],
  "provider.check": ["feature_off", "forbidden", "gone"],
  "provider.credit": ["feature_off", "gone", "machine_cannot"],
  "provider.remove": ["busy", "feature_off", "gone", "needs_confirmation"],
  "provider.save": ["feature_off", "forbidden", "gone", "stale"],
  "queue.change": ["busy", "gone", "machine_cannot", "moved", "too_large"],
  "queue.hold": ["busy", "gone", "moved"],
  "queue.release": ["gone", "moved"],
  "queue.remove": ["busy", "gone", "machine_cannot", "moved"],
  "refused.dismiss": ["gone", "moved"],
  "refused.let_through": ["gone", "moved"],
  "refused.list": ["feature_off", "gone", "moved"],
  "release.notes": [],
  "runs_on.services": [],
  "runs_on.use": ["busy", "feature_off", "gone", "machine_cannot", "needs_confirmation", "stale"],
  "schedule.pause": ["busy", "feature_off", "folder_gone", "forbidden", "gone", "internet_off", "machine_cannot", "needs_confirmation", "would_ask"],
  "schedule.put": ["busy", "feature_off", "file_refused", "folder_gone", "forbidden", "gone", "internet_off", "machine_cannot", "moved", "needs_confirmation", "stale", "too_large", "would_ask"],
  "schedule.remove": [],
  "schedule.run_now": ["busy", "gone"],
  "sealed.image.build": ["feature_off", "machine_cannot"],
  "sealed.kept.discard": ["busy", "forbidden", "needs_confirmation", "stale"],
  "sealed.kept.read": [],
  "sealed.limit.set": ["needs_confirmation"],
  "sealed.line.remove": ["busy", "gone"],
  "sealed.more_room": ["gone", "no_room"],
  "sealed.more_time": ["forbidden", "gone", "moved", "stale"],
  "sealed.patch.open": ["gone", "moved"],
  "sealed.put_back": ["busy", "file_refused", "forbidden", "gone", "moved", "needs_confirmation"],
  "sealed.status": ["machine_cannot"],
  "sealed.work.bring": ["busy", "folder_changed", "gone", "moved", "needs_confirmation", "stale", "too_large"],
  "sealed.work.diff": ["gone", "moved", "stale"],
  "sealed.work.discard": ["busy", "gone", "moved", "needs_confirmation"],
  "sealed.work.proposal": ["busy", "gone", "moved"],
  "sealed.work.push": ["busy", "forbidden", "gone", "moved", "needs_confirmation", "not_pushed", "stale"],
  "sealed.work.read": ["busy", "gone", "moved"],
  "search.history": ["feature_off"],
  "server.forget_me": [],
  "server_log.switch": [],
  "session.awaited": ["gone", "moved"],
  "session.awaited.count": ["forbidden", "gone", "moved"],
  "session.background_commands": ["gone", "moved"],
  "session.board": ["gone", "moved"],
  "session.clear": ["busy", "gone", "internet_off", "machine_cannot", "moved", "not_controllable"],
  "session.end": ["busy", "gone", "machine_cannot", "moved", "needs_confirmation", "not_controllable"],
  "session.go_back": ["busy", "gone", "internet_off", "machine_cannot", "moved", "needs_confirmation", "no_room", "not_controllable"],
  "session.go_back.preview": ["busy", "gone", "machine_cannot", "moved"],
  "session.go_on": ["busy", "gone", "internet_off", "moved", "no_room", "not_controllable"],
  "session.lookup": [],
  "session.move_agent": ["busy", "feature_off", "forbidden", "gone", "machine_cannot", "moved", "needs_confirmation"],
  "session.move_provider": ["busy", "feature_off", "forbidden", "gone", "moved", "needs_confirmation"],
  "session.move_to": ["busy", "feature_off", "folder_gone", "forbidden", "gone", "internet_off", "machine_cannot", "moved", "needs_confirmation", "needs_trust", "no_room", "not_controllable"],
  "session.pick_up": ["busy", "feature_off", "folder_gone", "forbidden", "gone", "internet_off", "machine_cannot", "moved", "needs_confirmation", "needs_trust", "no_room"],
  "session.rename": ["gone", "moved", "not_controllable", "too_large"],
  "session.restart": ["busy", "feature_off", "folder_gone", "forbidden", "gone", "internet_off", "machine_cannot", "moved", "needs_confirmation", "needs_trust", "no_room", "not_controllable"],
  "session.rules": ["gone", "moved"],
  "session.set_caution": ["busy", "forbidden", "gone", "moved", "needs_confirmation", "not_controllable"],
  "session.set_model": ["busy", "gone", "machine_cannot", "moved", "needs_confirmation", "not_controllable"],
  "session.side_question": ["busy", "feature_off", "gone", "moved", "not_controllable", "too_large"],
  "session.start": ["busy", "feature_off", "file_refused", "folder_gone", "forbidden", "gone", "internet_off", "machine_cannot", "needs_confirmation", "needs_trust", "no_room", "stale", "too_large"],
  "session.stop": ["gone", "moved", "not_controllable"],
  "session.take_off": ["gone", "moved", "needs_confirmation"],
  "session.tool_call.stop": ["busy", "gone", "moved", "not_controllable", "terminal_has_words"],
  "session.tool_calls": ["gone", "moved"],
  "session.tool_server.reconnect": ["busy", "gone", "moved", "not_controllable"],
  "session.tool_server.switch": ["gone", "moved", "needs_confirmation", "not_controllable"],
  "session.tool_servers": ["busy", "gone", "moved", "not_controllable"],
  "session.use": ["gone", "moved"],
  "settings.change": ["feature_off", "machine_cannot", "needs_confirmation"],
  "setup.change": ["feature_off", "file_refused", "folder_gone", "forbidden", "needs_confirmation", "stale"],
  "setup.find_plugins": ["feature_off", "machine_cannot"],
  "setup.read": ["feature_off", "file_refused", "folder_gone"],
  "setup.text": ["feature_off", "file_refused", "folder_gone"],
  "setup.undo": ["feature_off", "file_refused", "forbidden", "gone", "needs_confirmation", "stale"],
  "signin.cancel": [],
  "signin.code": ["busy", "gone"],
  "signin.on_computer": ["gone", "machine_cannot"],
  "signin.start": ["busy", "feature_off", "machine_cannot", "needs_confirmation"],
  "speech.check": [],
  "speech.fetch": ["machine_cannot", "stale"],
  "speech.fetch.stop": [],
  "speech.pass": ["busy", "feature_off"],
  "speech.remove": ["busy"],
  "toolserver.details": ["feature_off", "file_refused", "folder_gone", "gone", "moved"],
  "toolserver.signin.cancel": [],
  "toolserver.signin.finish": ["gone"],
  "toolserver.signin.start": ["feature_off", "file_refused", "folder_gone", "gone", "machine_cannot"],
  "web.open": ["feature_off", "file_refused", "forbidden"],
} as const satisfies { [K in RequestType]: readonly Requests[K]["causes"][] }

/**
 * The requests that may be refused `not_shut` (PROTOCOL.md §5, §11.12): those that start an agent, now or anew, in an
 * isolated session: one that is to have no internet, and (§11.13) any that the door can't serve, whatever it may reach. Apart
 * from `REQUEST_CAUSES` because it depends on more than the request's type: a handler gives it only for an isolated session.
 */
export const MAY_BE_NOT_SHUT = ["message.send", "session.clear", "session.go_back", "session.go_on", "session.move_to", "session.pick_up", "session.restart", "session.start"] as const satisfies readonly NotShutType[]
type NotShutType = { [K in RequestType]: "not_shut" extends Requests[K]["causes"] ? K : never }[RequestType]
type NotShutMissing = Exclude<NotShutType, (typeof MAY_BE_NOT_SHUT)[number]>
const _everyNotShutListed: [NotShutMissing] extends [never] ? true : NotShutMissing = true
void _everyNotShutListed

// Compile-time proof that every cause in the type table is also in the value table.
type CausesMissing = { [K in RequestType]: Exclude<Requests[K]["causes"], (typeof REQUEST_CAUSES)[K][number] | "not_shut"> }[RequestType]
const _everyCauseListed: [CausesMissing] extends [never] ? true : CausesMissing = true
void _everyCauseListed

/**
 * The one yes each of these requests asks for with `needs_confirmation`. The writer lets no other kind be asked for by
 * them, and none of these kinds by any other request: a yes says what it is for, and the person would be shown another thing.
 */
export const REQUEST_CONFIRMATION = {
  "accounts.remove": "remove_account",
  "accounts.use": "use_account",
  "agent.update.own": "agent_own_updater",
  "agent.update.switch": "agent_upkeep_on",
  "folders.allow": "allow_folder",
  "isolated_note.set": "isolated_always",
  "runs_on.use": "use_entry",
  "sealed.kept.discard": "discard_copies",
  "sealed.limit.set": "sealed_no_limit",
  "sealed.work.bring": "bring_work",
  "sealed.work.discard": "discard_work",
  "sealed.work.push": "push_work",
} as const satisfies Partial<Record<RequestType, ConfirmationKind>>

/**
 * The yes `isolated_choices.change` asks for, by the kind of change (§11.13). `undefined`: it never asks, since agents get
 * nothing by it and no copy goes. That one asks at all depends on what is there: the choices' owner knows.
 */
export const CHANGE_CONFIRMATION = {
  agents_most_minutes: "isolated_wider",
  old_copies: "discard_copies",
  put_list: "isolated_wider",
  put_preset: "isolated_wider",
  // Back as the program brought it, a list may have names again that a preset for agents then gives them.
  remove_list: "isolated_wider",
  remove_preset: undefined,
} as const satisfies Record<ChoicesChange["kind"], ConfirmationKind | undefined>

/**
 * The yes `accounts.signin` asks for, by where (§11.5): to sign in anew where somebody is signed in; for the isolated sessions always, and with what it means as its `warning` (SAFETY.md TS-88).
 */
export const SIGNIN_CONFIRMATION = { account: "replace_account", isolated: "isolated_signin" } as const satisfies Record<SignInPlace["kind"], ConfirmationKind>

/** Only the move to the other agent tells one maker what was said to another, so only it asks with `hand_over`. */
const TELLS_ANOTHER_MAKER: RequestType = "session.move_agent"

/** The requests that may name another account to go on with: only they ask with `other_account`. */
export const MAY_ASK_OTHER_ACCOUNT = ["session.pick_up", "session.restart"] as const satisfies readonly RequestType[]

/** The requests that may name another entry for a session that is there: only they ask with `other_entry` (§11.21). */
export const MAY_ASK_OTHER_ENTRY = ["session.move_to", "session.pick_up", "session.restart"] as const satisfies readonly RequestType[]

/** The requests that start one, now, later or later again: they may also ask with `sealed_places`, for a place on none of the person's lists. */
export const MAY_ASK_PLACES = ["schedule.pause", "schedule.put", "session.start"] as const satisfies readonly RequestType[]

/** The kinds of yes that belong to certain requests, and to no other. */
const KINDS_OF_FEW: readonly ConfirmationKind[] = [...Object.values(REQUEST_CONFIRMATION), "hand_over", "isolated_internet_on", "isolated_signin", "isolated_wider", "other_account", "other_entry", "sealed_places"]

/**
 * Whether a request of this type may ask for a yes of `kind`: the ones with a kind of their own with that only, and no
 * other request with one of those.
 */
export function mayAskFor(type: string, kind: string): boolean {
  if (type === "isolated_choices.change") return kind === "isolated_wider" || kind === "discard_copies"
  if (Object.prototype.hasOwnProperty.call(REQUEST_CONFIRMATION, type)) return kind === (REQUEST_CONFIRMATION as Record<string, string>)[type]
  if (type === "accounts.signin") return kind === SIGNIN_CONFIRMATION.account || kind === SIGNIN_CONFIRMATION.isolated
  if (kind === "hand_over") return type === TELLS_ANOTHER_MAKER
  if (kind === "isolated_internet_on") return type === "settings.change"
  if (kind === "other_account") return (MAY_ASK_OTHER_ACCOUNT as readonly string[]).includes(type)
  if (kind === "other_entry") return (MAY_ASK_OTHER_ENTRY as readonly string[]).includes(type)
  if (kind === "sealed_places") return (MAY_ASK_PLACES as readonly string[]).includes(type)
  return !(KINDS_OF_FEW as readonly string[]).includes(kind)
}

/**
 * Whether this very request may ask for a yes of `kind`: as `mayAskFor`, and only for what is in it. Places only when it
 * names one by itself, a wider choice only for a change that can give agents more, copies only when copies would go
 * (making things stricter never asks, §4.4; packages need no yes), another account only when it names one, signing in for
 * the isolated sessions only with the yes that says what it means, and a switch or a schedule only when it is turned on. For whoever
 * makes the yes and binds it to the request: the writer sees only the type. The dispatcher holds the yeses about accounts to
 * this too.
 */
export function requestMayAskFor(request: AnyRequest, kind: string): boolean {
  if (!mayAskFor(request.type, kind)) return false
  switch (request.type) {
    case "session.start":
      return kind !== "sealed_places" || namesPlaces(request.sealed)
    case "schedule.put":
      return kind !== "sealed_places" || (request.what.kind === "start" && namesPlaces(request.what.sealed))
    case "schedule.pause":
      // What it starts isn't in the request: whether it names a place, the schedules' owner knows.
      return !request.paused
    case "isolated_choices.change": {
      const c = request.change
      if (c.kind === "put_preset" && !c.agentsMay) return false
      if (c.kind === "old_copies" && c.days === undefined) return false
      return kind === CHANGE_CONFIRMATION[c.kind]
    }
    case "settings.change":
      return (kind === "isolated_internet_on") === (request.setting === "isolated_internet") && request.on
    case "sealed.kept.discard":
      return request.what.kind === "copies"
    case "accounts.signin":
      return kind === SIGNIN_CONFIRMATION[request.where.kind]
    case "agent.update.switch":
      return request.on
    case "isolated_note.set":
      return request.note === "always"
    case "session.restart":
    case "session.pick_up":
      return (kind !== "other_account" || request.accountId !== undefined) && (kind !== "other_entry" || request.runsOn !== undefined)
    default:
      return true
  }
}

const namesPlaces = (sealed: { less?: { places?: { names: string[] } } } | undefined): boolean => (sealed?.less?.places?.names.length ?? 0) > 0

/** Whether `cause` is one a refusal of `type` may have. */
export function causeAllowed(type: RequestType, cause: string): boolean {
  if (cause === "not_shut") return (MAY_BE_NOT_SHUT as readonly string[]).includes(type)
  return (GENERAL_CAUSES as readonly string[]).includes(cause) || (REQUEST_CAUSES[type] as readonly string[]).includes(cause)
}

export function isRequestType(type: string): type is RequestType {
  return Object.prototype.hasOwnProperty.call(REQUEST_CAUSES, type)
}
