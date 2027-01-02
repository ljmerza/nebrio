/**
 * Sessions: the list, what each is doing, its asks and menus, the messages that wait to go, and going on after a limit.
 * The app's side is `nebrio.model.sessions` and `nebrio.model.asks`.
 */
import { obj, str, int, bool, open, arr, each, lit, union, json, byFlag, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import {
  readAt, readAgent, readShortText, readSessionMove,
  type At, type AgentKind, type SessionId, type AskId, type ShowingId, type MessageId, type HelperId, type ProviderId,
  type DeviceId, type ShortText, type SessionMove,
} from "./common.ts"
import { readAccountHindrance, readModelRef, readProviderHindrance, cautionWords, type AccountHindrance, type ModelRef, type ProviderHindrance, type Caution } from "./accounts.ts"
import { readStartedBy, readSealedLook, type StartedBy, type SealedLook } from "./sealed.ts"
import { readRepoFacts, type RepoFacts } from "./changes.ts"
import { SEALED_MOST_MINUTES, readSealedLess, readSealedTried, lessSaidOnce, sealedRunMore, type SealedLess, type SealedTried, type SealedRunMore } from "./reach.ts"
import { readSealedCopy, readLeftWork, readAnsweredAlone, type SealedCopy, type LeftWork, type AnsweredAlone } from "./sealed-work.ts"
import { readAccountOfSession, type AccountOfSession } from "./agent-accounts.ts"
import { readInPlaceOf, outsideNeeds, outsideWhats, type InPlaceOf, type OutsideNeed, type OutsideWhat } from "./turned.ts"
import { readToolCallsNow, type ToolCallsNow } from "./tool-calls.ts"
import { readAwaitedNow, type AwaitedNow } from "./awaited.ts"

// ---------------------------------------------------------------------------------------------------------------------
// What a session wants from the person. Computed by the server, so every device agrees within a second.

export type SessionState =
  /** It can't go on until the person has answered. As long as that is so, this is the state, whatever else of it still runs. */
  | {
      kind: "asks_you"
      by: "ask" | "menu" | "question_in_words" | Unlisted
      /** For `question_in_words`: the question the agent ended its turn with (masked, cut for a card). */
      question?: ShortText
    }
  /**
   * At work. `main`: the agent itself. All others: its own turn is over, and something it set going still runs (`awaited` says what and how many):
   * only helpers and workflows, only isolated sessions, only things it watches, or, `set_going`, anything else and several kinds together.
   */
  | { kind: "under_way"; because: "helpers" | "isolated" | "main" | "set_going" | "watching" | Unlisted }
  | {
      kind: "at_rest"
      /** `computer_went_down` (cut off by a restart: the computer went down in the middle of its turn), `failed` and `stopped_unanswered` are marked so nobody takes them for success. The last one is read and never written: no question of ours is given up. */
      outcome: "computer_went_down" | "done" | "failed" | "stopped" | "stopped_unanswered" | Unlisted
      /** For `failed`: a short reason, when there is one. */
      failure?: ShortText
    }
export const readSessionState: Reader<SessionState | Unrecognised<string>> = union("kind", {
  asks_you: obj({ kind: lit("asks_you"), by: open(["ask", "menu", "question_in_words"] as const) }, { question: readShortText }),
  under_way: obj({ kind: lit("under_way"), because: open(["helpers", "isolated", "main", "set_going", "watching"] as const) }),
  at_rest: obj({ kind: lit("at_rest"), outcome: open(["computer_went_down", "done", "failed", "stopped", "stopped_unanswered"] as const) }, { failure: readShortText }),
} as never)

// ---------------------------------------------------------------------------------------------------------------------
// Asks.

/** Exactly what a tool would do. Shown whole in the unlocked app; `short` on the ask is for everywhere else. */
export type ToolAction =
  | { kind: "run"; command: string; folder?: string }
  | { kind: "edit"; path: string; diff: string }
  | { kind: "write"; path: string; content: string; size: number }
  | { kind: "fetch"; url: string }
  | { kind: "read"; path: string }
  | { kind: "other"; summary: string; input: unknown }
export const readToolAction: Reader<ToolAction | Unrecognised<string>> = union("kind", {
  run: obj({ kind: lit("run"), command: str() }, { folder: str() }),
  edit: obj({ kind: lit("edit"), path: str(), diff: str() }),
  write: obj({ kind: lit("write"), path: str(), content: str(), size: int({ min: 0 }) }),
  fetch: obj({ kind: lit("fetch"), url: str() }),
  read: obj({ kind: lit("read"), path: str() }),
  other: obj({ kind: lit("other"), summary: str(), input: json() }),
} as never)

/** A standing rule the person may agree to, shown as it will be written. */
export interface RuleOffer {
  /** Word for word what the agent will write down, such as `Bash(make check)`. */
  rule: string
  /** Wider and narrower forms the person can switch to. */
  wider: string[]
  narrower: string[]
  scopes: ("session" | "project" | "everywhere" | Unlisted)[]
}
export const readRuleOffer: Reader<RuleOffer> = obj({
  rule: str({ max: 2000 }),
  wider: arr(str({ max: 2000 }), { max: 5 }),
  narrower: arr(str({ max: 2000 }), { max: 5 }),
  scopes: arr(open(["session", "project", "everywhere"] as const), { max: 3 }),
}) as Reader<RuleOffer>

export interface Question {
  id: string
  header?: string
  text: string
  /** More than one choice may be picked. */
  multiple: boolean
  options: { label: string; description?: string }[]
  /** Room to answer in one's own words. */
  freeWords: boolean
  /** The agent says that the answer is a secret: its words are typed covered, never spoken, and shown and kept nowhere. */
  secret?: boolean
}
export const readQuestion: Reader<Question> = obj(
  { id: str({ max: 64 }), text: str(), multiple: bool(), options: arr(obj({ label: str() }, { description: str() }), { max: 20 }), freeWords: bool() },
  { header: str({ max: 120 }), secret: bool() },
) as Reader<Question>

/** What happens if nobody answers: nothing. The question stays open until somebody answers it or the agent's program ends (PROTOCOL §6.4). */
export type Silence =
  /** The only one that is written, of every question of every agent. */
  | { then: "waits" }
  /** Read and never written: a server that refuses at `at`. The app has to say so. */
  | { then: "refused"; at: At }
  /** The same: one that leaves the question to the terminal's screen at `at`. */
  | { then: "terminal_keeps"; at: At }
export const readSilence: Reader<Silence | Unrecognised<string>> = union("then", {
  refused: obj({ then: lit("refused"), at: readAt }),
  terminal_keeps: obj({ then: lit("terminal_keeps"), at: readAt }),
  waits: obj({ then: lit("waits") }),
} as never)

/** The kinds of answer this one ask takes. The app offers these and nothing else. */
export type AnswerKind = "allow_always" | "allow_lookups" | "allow_once" | "answer" | "approve_plan" | "decline" | "keep_planning" | "refuse"
const answerKinds = ["allow_always", "allow_lookups", "allow_once", "answer", "approve_plan", "decline", "keep_planning", "refuse"] as const

interface AskBase {
  id: AskId
  sessionId: SessionId
  /** Absent: the main agent asks. */
  helper?: { id: HelperId; purpose: ShortText }
  openedAt: At
  /** From when a device may sound for it, if it is still open: at once, or 45 seconds after the last key somebody pressed in the session's own terminal. */
  announceAt: At
  silence: Silence | Unrecognised<string>
  /** False from every server of ours: no question loses its place. True is read: the question is still open all the same. */
  leftStack: boolean
  /** One line for cards, notifications and the widget: masked, cleaned, cut — and saying so. */
  short: ShortText
  answers: (AnswerKind | Unlisted)[]
  /**
   * The hash (SHA-256, hex; PROTOCOL.md §6.4) of precisely what would be done. An answer carries it back, and one that
   * carries another is refused, so nobody says yes to something they weren't shown.
   */
  digest: string
}
export type Ask =
  /**
   * An agent wants work done on the computer itself, not shut in, while "always" is on (PROTOCOL.md §11.3). Answered `allow_once` or
   * `refuse` and nothing else, each time anew, never from a notification. Everything in it is the agent's claim but `what`.
   */
  | (AskBase & {
      kind: "outside"
      what: OutsideWhat | Unlisted
      /** What it says it needs. Absent for a workflow and for more work. */
      need?: OutsideNeed | Unlisted
      /** Why, in the agent's own line. */
      reason?: string
      /** The kind of helper that would run, by the agent's name for it. */
      helperType?: string
      /** What it would be told: the helper's task, the message, or the workflow's name and steps. */
      task: string
      /** False: `task` is only its beginning, and nothing can be allowed from here. */
      whole: boolean
      /** Hidden or direction-changing characters were found in `reason` or `task` and made visible. */
      cleaned: boolean
    })
  | (AskBase & { kind: "plan"; markdown: string })
  | (AskBase & { kind: "question"; questions: Question[] })
  | (AskBase & {
      kind: "tool"
      /** The tool's name as the agent calls it (passed on as is). */
      tool: string
      action: ToolAction | Unrecognised<string>
      /** The server has all of what would run. When false the app shows that it has only part and allows nothing. */
      whole: boolean
      /** Hidden or direction-changing characters were found: never allowed from a desktop card or with several. */
      cleaned: boolean
      /** Why the agent had to ask, when the server knows: its own explanation, or only what can be inferred. */
      why?: { text: string; source: "agent" | "inferred" | Unlisted }
      /**
       * Only looks, and this is the folder that `allow_lookups` would open to looking, with all beneath it (PROTOCOL.md §6.4, LISTS.md 4).
       * Absent: it does more than look, or there is no folder that could be opened so.
       */
      looksIn?: string
      ruleOffers: RuleOffer[]
    })
const askBase = {
  id: str({ max: 64 }),
  sessionId: str({ max: 128 }),
  openedAt: readAt,
  announceAt: readAt,
  silence: readSilence,
  leftStack: bool(),
  short: readShortText,
  answers: arr(open(answerKinds), { max: 8 }),
  digest: str({ min: 64, max: 64 }),
}
const askBaseOpt = { helper: obj({ id: str(), purpose: readShortText }) }
/** An ask only a newer server knows is `Unrecognised`: the person can look at it, and permit it at the computer. */
export const readAsk: Reader<Ask | Unrecognised<string>> = union("kind", {
  outside: obj(
    { ...askBase, kind: lit("outside"), what: open(outsideWhats), task: str({ max: 20_000 }), whole: bool(), cleaned: bool() },
    { ...askBaseOpt, need: open(outsideNeeds), reason: str({ max: 200 }), helperType: str({ max: 120 }) },
  ),
  plan: obj({ ...askBase, kind: lit("plan"), markdown: str() }, askBaseOpt),
  question: obj({ ...askBase, kind: lit("question"), questions: arr(readQuestion, { max: 10 }) }, askBaseOpt),
  tool: obj(
    { ...askBase, kind: lit("tool"), tool: str({ max: 200 }), action: readToolAction, whole: bool(), cleaned: bool(), ruleOffers: arr(readRuleOffer, { max: 5 }) },
    { ...askBaseOpt, why: obj({ text: str(), source: open(["agent", "inferred"] as const) }), looksIn: str({ max: 4096 }) },
  ),
} as never)

/** The person's answer to one ask. */
export type AskReply =
  | { kind: "allow_always"; rule: string; scope: "session" | "project" | "everywhere" }
  | { kind: "allow_lookups" }
  | { kind: "allow_once" }
  | { kind: "answer"; answers: { questionId: string; chosen: number[]; freeWords?: string }[] }
  | { kind: "approve_plan" }
  | { kind: "decline" }
  | { kind: "keep_planning"; note?: string }
  | { kind: "refuse"; note?: string }
export const readAskReply: Reader<AskReply | Unrecognised<string>> = union("kind", {
  allow_always: obj({ kind: lit("allow_always"), rule: str({ max: 2000 }), scope: open(["session", "project", "everywhere"] as const) }),
  allow_lookups: obj({ kind: lit("allow_lookups") }),
  allow_once: obj({ kind: lit("allow_once") }),
  answer: obj({ kind: lit("answer"), answers: arr(obj({ questionId: str(), chosen: arr(int({ min: 0 }), { max: 20 }) }, { freeWords: str({ max: 4000 }) }), { max: 10 }) }),
  approve_plan: obj({ kind: lit("approve_plan") }),
  decline: obj({ kind: lit("decline") }),
  keep_planning: obj({ kind: lit("keep_planning") }, { note: str({ max: 4000 }) }),
  refuse: obj({ kind: lit("refuse") }, { note: str({ max: 2000 }) }),
} as never)

// ---------------------------------------------------------------------------------------------------------------------
// Menus drawn on the terminal.

export type TerminalMenu =
  | {
      kind: "choices"
      /** This showing. A press names it; if the menu changed meanwhile nothing is pressed. */
      showingId: ShowingId
      question: ShortText
      options: { label: ShortText; description?: ShortText; current: boolean; checked?: boolean }[]
      /** Boxes to tick, then submit. */
      multiple: boolean
      /** Several questions to step between. */
      steps?: { index: number; titles: string[] }
      /** There is more than could be read. */
      more: boolean
      /**
       * A question of the agent program's own in an isolated session: if nobody answers, the server presses `index`,
       * the choice the program marks as its safe one, at `at` (two minutes after it was told).
       */
      answersItself?: { at: At; index: number }
    }
  /** The terminal waits for something the server can't read: the person is told to open the terminal. */
  | { kind: "unreadable"; showingId: ShowingId }
  /**
   * After a turn, the agent offers to allow what was blocked. Pressed with `menu.choose` `allow` and its `digest`.
   * `choices` are those the server knows how to press; `leave` is always among them.
   */
  | {
      kind: "allow_blocked"
      showingId: ShowingId
      /** What was blocked, whole: the command or the address. */
      what: string
      /** As in an ask: something in it was hidden or changes direction, and was made visible. */
      cleaned: boolean
      blockedBy: "network_rule" | "own_judgement" | Unlisted
      choices: ("always" | "leave" | "once" | "this_session" | Unlisted)[]
      /** Hash (SHA-256, hex) over `what`, "\n" and `blockedBy`. */
      digest: string
    }
export const readTerminalMenu: Reader<TerminalMenu | Unrecognised<string>> = union("kind", {
  choices: obj(
    {
      kind: lit("choices"),
      showingId: str({ max: 64 }),
      question: readShortText,
      options: arr(obj({ label: readShortText, current: bool() }, { description: readShortText, checked: bool() }), { max: 30 }),
      multiple: bool(),
      more: bool(),
    },
    { steps: obj({ index: int({ min: 0 }), titles: arr(str({ max: 80 }), { max: 10 }) }), answersItself: obj({ at: readAt, index: int({ min: 0 }) }) },
  ),
  unreadable: obj({ kind: lit("unreadable"), showingId: str({ max: 64 }) }),
  allow_blocked: obj({
    kind: lit("allow_blocked"),
    showingId: str({ max: 64 }),
    what: str({ max: 20_000 }),
    cleaned: bool(),
    blockedBy: open(["network_rule", "own_judgement"] as const),
    choices: arr(open(["always", "leave", "once", "this_session"] as const), { max: 4 }),
    digest: str({ min: 64, max: 64 }),
  }),
} as never)

// ---------------------------------------------------------------------------------------------------------------------
// Messages waiting to go.

/** A file going with a message. */
export type AttachmentRef =
  | { kind: "upload"; uploadId: string; name: string; size: number; picture: boolean }
  /** A file already on the server, mentioned by its place; nothing is copied. */
  | { kind: "server_file"; path: string; name: string }
export const readAttachmentRef: Reader<AttachmentRef | Unrecognised<string>> = union("kind", {
  upload: obj({ kind: lit("upload"), uploadId: str({ max: 64 }), name: str({ max: 72 }), size: int({ min: 1 }), picture: bool() }),
  server_file: obj({ kind: lit("server_file"), path: str(), name: str({ max: 255 }) }),
} as never)

/** When a message set for later goes. */
export type Later = { kind: "next_rest" } | { kind: "limit_lifts" } | { kind: "at"; at: At }
export const readLater: Reader<Later | Unrecognised<string>> = union("kind", {
  next_rest: obj({ kind: lit("next_rest") }),
  limit_lifts: obj({ kind: lit("limit_lifts") }),
  at: obj({ kind: lit("at"), at: readAt }),
} as never)

export interface QueuedMessage {
  messageId: MessageId
  text: string
  attachments: (AttachmentRef | Unrecognised<string>)[]
  writtenAt: At
  /** In the agent's own queue (it takes it up when it can), or kept by the server until it may be typed. */
  where: "agent_queue" | "kept_by_server" | Unlisted
  /**
   * For `kept_by_server`: why it is held. `words_in_terminal`: someone left words in the terminal's box and the
   * message can't go until the person chooses; `trust_question`: the agent asks whether to trust the folder.
   * `may_have_arrived`: the server ended while handing it over, and nobody can tell whether the agent has it. It never goes by itself, nothing waits
   * behind it, and the person sends it again (`queue.change`, with the same words or others) or takes it back (`queue.remove`).
   */
  heldBecause?: "ask_open" | "behind_held" | "later" | "may_have_arrived" | "menu_open" | "trust_question" | "turn_running" | "words_in_terminal" | Unlisted
  /** For messages set for later. */
  later?: Later | Unrecognised<string>
  /** Whether it can still be changed or taken back here. False also when not known. */
  changeable: boolean
  /** Open for changing on a device: it isn't sent, nor anything behind it, until released. */
  heldBy?: { deviceId: DeviceId; deviceName: string; since: At }
  /** Put here by a repeating message (`schedule.*`): a later time of that schedule isn't sent while this one waits. */
  scheduleId?: string
}
export const readQueuedMessage: Reader<QueuedMessage> = obj(
  { messageId: str({ max: 64 }), text: str(), attachments: arr(readAttachmentRef, { max: 12 }), writtenAt: readAt, where: open(["agent_queue", "kept_by_server"] as const), changeable: bool() },
  {
    heldBecause: open(["ask_open", "behind_held", "later", "may_have_arrived", "menu_open", "trust_question", "turn_running", "words_in_terminal"] as const),
    later: readLater,
    heldBy: obj({ deviceId: str(), deviceName: str({ max: 72 }), since: readAt }),
    scheduleId: str({ max: 64 }),
  },
) as Reader<QueuedMessage>

// ---------------------------------------------------------------------------------------------------------------------
// What a session stands still for, and whether it starts again without the person.

export type Wall =
  /** The account as a whole (the same trouble as the account card, copied so it belongs to this session). */
  | { kind: "account"; agent: AgentKind | Unlisted; trouble: AccountHindrance | Unrecognised<string>; says?: string }
  /** One model only: its week, not in the plan, or needing paid credits — three sentences, one remedy. */
  | { kind: "model"; model: ModelRef; why: "needs_credits" | "not_in_plan" | "week_used" | Unlisted; endsAt?: At }
  | { kind: "provider"; providerId: ProviderId; name: string; trouble: ProviderHindrance }
  | { kind: "provider_gone"; providerId: ProviderId; name: string }
  | { kind: "other"; says: string }
export const readWall: Reader<Wall | Unrecognised<string>> = union("kind", {
  account: obj({ kind: lit("account"), agent: readAgent, trouble: readAccountHindrance }, { says: str({ max: 500 }) }),
  model: obj({ kind: lit("model"), model: readModelRef, why: open(["needs_credits", "not_in_plan", "week_used"] as const) }, { endsAt: readAt }),
  provider: obj({ kind: lit("provider"), providerId: str(), name: str({ max: 36 }), trouble: readProviderHindrance }),
  provider_gone: obj({ kind: lit("provider_gone"), providerId: str(), name: str({ max: 36 }) }),
  other: obj({ kind: lit("other"), says: str({ max: 500 }) }),
} as never)

/**
 * Whether a stopped session goes on: **will it go on without me?** (PROTOCOL.md §6.10.) The five kinds are cut by
 * what is left for the person to do: nothing; start it; say that it shall start later; put something right first; go to the terminal it runs in. It never goes
 * on against the person's wishes, more than 8 hours after the end, over words typed and not sent, past an open question, or at
 * a cost they didn't agree to; it acts once, on a known time, and the sessions of a server one after another, 20 seconds apart.
 */
export type WhatNext =
  /** Nothing to do. `at`: from then on, never before; absent: as soon as the way is clear. */
  | { kind: "by_itself"; after: "limit" | "provider" | "sign_in" | Unlisted; at?: At }
  /** The way is clear: the person starts it, until `lapsesAt`. `says`: why it didn't start unasked, and what to look at first, in a sentence. */
  | { kind: "ready"; says: string; lapsesAt: At }
  /** The way is still shut, and nothing is planned: the person can say that it shall start once it opens. `says`: why that isn't planned already. */
  | { kind: "if_arranged"; says: string }
  /** The person's word isn't enough yet: `first` is what has to be put right before. */
  | { kind: "something_first"; first: PutRightFirst | Unlisted }
  /** It runs in a terminal that can only be watched. `agentSays`: what the agent itself intends. */
  | { kind: "not_from_here"; agentSays?: string }
export type PutRightFirst = "answer" | "sign_in" | "pay" | "key" | "address" | "hold" | "provider"
export const putRightFirsts = ["answer", "sign_in", "pay", "key", "address", "hold", "provider"] as const
export const readWhatNext: Reader<WhatNext | Unrecognised<string>> = union("kind", {
  by_itself: obj({ kind: lit("by_itself"), after: open(["limit", "provider", "sign_in"] as const) }, { at: readAt }),
  ready: obj({ kind: lit("ready"), says: str({ max: 500 }), lapsesAt: readAt }),
  if_arranged: obj({ kind: lit("if_arranged"), says: str({ max: 500 }) }),
  something_first: obj({ kind: lit("something_first"), first: open(putRightFirsts) }),
  not_from_here: obj({ kind: lit("not_from_here") }, { agentSays: str({ max: 500 }) }),
} as never)

/** Present only while the session's own turn is over and it stands still for a reason outside itself; what it set going may run on beside it. It is over as soon as the model has answered the agent again: words or a tool call that came from it, not a message the program wrote itself. */
export interface SessionStop {
  wall: Wall | Unrecognised<string>
  since: At
  whatNext: WhatNext | Unrecognised<string>
}
export const readSessionStop: Reader<SessionStop> = obj({ wall: readWall, since: readAt, whatNext: readWhatNext }) as Reader<SessionStop>

// ---------------------------------------------------------------------------------------------------------------------
// The session as the list shows it. Replaced whole on every change (`session_changed`).

/** Where the session runs, which decides what the server can do to it. */
export type Place = "background_job" | "outside_terminal" | "own_terminal" | "server"
/** Whether the server can type to it, only watches it, or runs it itself. Derived from `place`. */
export type Control = "runs" | "types" | "watches"

export interface SessionSummary {
  id: SessionId
  agent: AgentKind | Unlisted
  /** The name and where it came from: given by the person, made up by the agent, their first real message, or a bare command. */
  name: { text: ShortText; source: "agent" | "command" | "first_message" | "given" | Unlisted }
  /** A newer name asked for, to be taken up when the agent can. Only the newest is kept. */
  pendingName?: string
  project: {
    folder: string
    name: string
    /** What a press on its folder meets: `open`, `ask_first` (it lies beside the projects folder: a yes for this one folder opens it), `closed` (no yes is offered). */
    folderAccess: "ask_first" | "closed" | "open" | Unlisted
  }
  /** Short and unique among this server's sessions, to tell two of the same name apart. */
  shortId: string
  place: Place | Unlisted
  control: Control | Unlisted
  caution: Caution | Unlisted
  /** The model that really answered last; absent until known. */
  model?: ModelRef
  effort?: string
  provider: { id: ProviderId; name: string }
  sealed?: {
    network: "home_network" | "internet_only" | /** As `less` says. */ "less" | Unlisted
    setAside: SetAsideFile[]
    /** Folders it may write besides its own, each agreed to with its own yes. */
    writeFolders?: string[]
    /** Started by a command: the server ends it at this moment. Absent while it waits for the person, since its time stands still then (`minutesLeft`). */
    endsAt?: At
    /** It waits for the person: so many whole minutes are left to it, and they run on once it has its answer. Never beside `endsAt`. */
    minutesLeft?: number
    /** The look at what it left, once it ended. */
    look?: SealedLook | Unrecognised<string>
    /** What it reaches less than an ordinary one. There exactly when `network` is `"less"`; never changes. */
    less?: SealedLess
    /** What it tried to reach and couldn't, so far or, when it has ended, in all. */
    tried?: SealedTried
    /** It works on a copy of a repository. Absent: in the folder itself. */
    copy?: SealedCopy
    /** When it was told that ten minutes are left. One notification for each such moment. */
    endToldAt?: At
    /** What became of work not committed at its end. */
    leftWork?: LeftWork | Unrecognised<string>
    /** The agent program's own questions answered without the person, newest last, at most 10. */
    answeredAlone?: AnsweredAlone[]
    /** It does the work an agent asked a helper for, and hangs under that agent's session in the helper's place. Absent: it was started for itself. */
    inPlaceOf?: InPlaceOf
  } & SealedRunMore
  state: SessionState | Unrecognised<string>
  /** Open asks, most urgent first. */
  asks: (Ask | Unrecognised<string>)[]
  menu?: TerminalMenu | Unrecognised<string>
  queue: QueuedMessage[]
  /** Calls refused while nobody looked, still listed (for 7 days, at most 50). */
  refusedCalls: number
  /** Commands left running in the background: running, and those whose owner has gone ("can't tell"). */
  backgroundCommands: { running: number; cantTell: number }
  /** Pull requests of a background job that is at rest and didn't fail. Absent when none or not such a job. */
  pullRequests?: { count: number; needingYou: number; why: ("changes_asked" | "failing_check" | "review_not_given" | Unlisted)[]; tendsThemItself: boolean }
  stop?: SessionStop
  /** The last thing the agent said (masked, cut), once its own turn is over. */
  lastWords?: ShortText
  /** When the agent last said something worth reading (not tool use). Drives the unread mark. */
  lastReadableAt?: At
  /** The running turn. Absent when at rest or when its beginning isn't known (then no duration is shown). */
  turn?: {
    startedAt: At
    /** Seconds spent waiting for the person in this turn so far, finished waits only. */
    waitedSeconds: number
    /** Waiting for the person now, since then. */
    waitingSince?: At
  }
  /** The playful working word, as the terminal shows it; constant through the turn. */
  workingWord?: string
  stirredAt: At
  /**
   * Since when it stands still for the person: its oldest open question, a menu, or a question in words. The same after a restart of the server, and
   * while one question is shown first as an ask and then as the terminal's menu. There only with the state `asks_you`. Absent: the server doesn't say.
   */
  waitsSince?: At
  /**
   * It has ended, or the person took it off the list, and it stands there only for as long as what it started works or asks: that stands under it.
   * Absent: it is on the list for its own sake, or the server doesn't say.
   */
  over?: boolean
  /** Can the server change or take back a queued message for this agent here? Absent = not known = can't. */
  canEditQueued?: boolean
  /** Can the app stop this session's turn? In a terminal of the server's it can. If not, `howToStop` says how at the terminal; absent where there is none (it stood in a helper's place and has ended). */
  canStop: boolean
  howToStop?: string
  /** This background job runs an older agent version than the one installed. */
  agentBehind: boolean
  /** The newest session it became, so that a tap leads to the one that goes on; only that one is listed. */
  continuedAs?: SessionMove
  /** The one right before. */
  cameFrom?: { sessionId: SessionId; how: SessionMove["how"] }
  /** Go on by itself after a limit (the session's own switch). Absent where it can't apply. */
  goOnSwitch?: boolean
  /** Who started it, where the server knows. */
  startedBy?: StartedBy | Unrecognised<string>
  /** When the session began (its first line). */
  startedAt?: At
  /** How long its agent has worked, in seconds, waits for the person left out. */
  agentSeconds?: number
  /**
   * The repository of its first folder: branch, worktree, ahead and behind, lines not committed. Absent: not a
   * repository's or not read yet. Read and sent at most every 30 seconds, `uncommittedLines` too.
   */
  repo?: RepoFacts
  /**
   * Whether its model is the agent's standard one or was chosen by hand. Absent: can't be told, and it never moves.
   */
  modelFrom?: "by_hand" | "standard" | Unlisted
  /** The account whose folder it runs with (`accounts`). It stays with it until it is restarted with another. */
  account?: AccountOfSession
  /** Calls to MCP servers that run now (`tool_calls`). Absent: not known, and then nothing is said of them. */
  callsOut?: ToolCallsNow
  /** What it set going and waits for, by kind. While something counts the session is never `at_rest`. Absent: not known, and then nothing is said of it. */
  awaited?: AwaitedNow
}

/** A file a sealed session left that could run by itself, set aside until a person puts it back. */
export interface SetAsideFile {
  id: string
  path: string
  why: string
  at: At
}
export const readSetAsideFile: Reader<SetAsideFile> = obj({ id: str(), path: str(), why: str({ max: 300 }), at: readAt }) as Reader<SetAsideFile>

const moveHows = ["cleared", "copied", "moved_account", "moved_agent", "moved_provider", "went_back"] as const
export const readSessionSummary: Reader<SessionSummary> = obj(
  {
    id: str({ max: 128 }),
    agent: readAgent,
    name: obj({ text: readShortText, source: open(["agent", "command", "first_message", "given"] as const) }),
    project: obj({ folder: str(), name: str({ max: 200 }), folderAccess: open(["ask_first", "closed", "open"] as const) }),
    shortId: str({ max: 12 }),
    place: open(["background_job", "outside_terminal", "own_terminal", "server"] as const),
    control: open(["runs", "types", "watches"] as const),
    caution: open(cautionWords),
    provider: obj({ id: str(), name: str({ max: 36 }) }),
    state: readSessionState,
    asks: each(readAsk, { max: 100 }),
    queue: arr(readQueuedMessage, { max: 100 }),
    refusedCalls: int({ min: 0, max: 50 }),
    backgroundCommands: obj({ running: int({ min: 0 }), cantTell: int({ min: 0 }) }),
    stirredAt: readAt,
    canStop: bool(),
    agentBehind: bool(),
  },
  {
    pendingName: str({ max: 72 }),
    model: readModelRef,
    effort: str({ max: 20 }),
    sealed: lessSaidOnce(obj(
      { network: open(["home_network", "internet_only", "less"] as const), setAside: arr(readSetAsideFile, { max: 200 }) },
      { writeFolders: arr(str(), { max: 4 }), endsAt: readAt, minutesLeft: int({ min: 0, max: SEALED_MOST_MINUTES }), look: readSealedLook, copy: readSealedCopy, endToldAt: readAt, leftWork: readLeftWork, answeredAlone: arr(readAnsweredAlone, { max: 10 }), inPlaceOf: readInPlaceOf, less: readSealedLess, tried: readSealedTried, ...sealedRunMore },
    )),
    menu: readTerminalMenu,
    pullRequests: obj({ count: int({ min: 0 }), needingYou: int({ min: 0 }), why: arr(open(["changes_asked", "failing_check", "review_not_given"] as const), { max: 3 }), tendsThemItself: bool() }),
    stop: readSessionStop,
    lastWords: readShortText,
    lastReadableAt: readAt,
    turn: obj({ startedAt: readAt, waitedSeconds: int({ min: 0 }) }, { waitingSince: readAt }),
    workingWord: str({ max: 60 }),
    waitsSince: readAt,
    over: bool(),
    canEditQueued: bool(),
    howToStop: str(),
    continuedAs: readSessionMove,
    cameFrom: obj({ sessionId: str(), how: open(moveHows) }),
    goOnSwitch: bool(),
    startedBy: readStartedBy,
    startedAt: readAt,
    agentSeconds: int({ min: 0 }),
    repo: readRepoFacts,
    modelFrom: open(["by_hand", "standard"] as const),
    account: readAccountOfSession,
    callsOut: readToolCallsNow,
    awaited: readAwaitedNow,
  },
) as Reader<SessionSummary>

// ---------------------------------------------------------------------------------------------------------------------
// About once a second at most, what a working session and its helpers are doing (`session_activity`).

export type HelperState = "running" | "succeeded" | "failed" | "stopped" | "ended_unknown"

/** A helper at work. The go-between of an isolated session is left out as soon as that session, or its place in the line, is listed: the work is shown once. */
export interface HelperActivity {
  helperId: HelperId
  /** What it's for, in words a person understands. */
  purpose: ShortText
  doing?: ShortText
  /** Absent: the agent's files don't say when it began; then no duration is shown. */
  startedAt?: At
  /** An unknown word here is shown as "not known", never as done. */
  state: HelperState | Unlisted
  /** Tokens written so far, matching the terminal's count. Absent: no reading. */
  tokens?: number
  /** Nested: started by another helper. */
  parent?: HelperId
  /** The workflow it belongs to (`workflows[].runId`). Absent: none, or not known. */
  runId?: string
}
export const readHelperActivity: Reader<HelperActivity> = obj(
  { helperId: str(), purpose: readShortText, state: open(["running", "succeeded", "failed", "stopped", "ended_unknown"] as const) },
  { doing: readShortText, startedAt: readAt, tokens: int({ min: 0 }), parent: str(), runId: str({ max: 128 }) },
) as Reader<HelperActivity>

/**
 * How a workflow stands: its helpers, each counted for itself. `running` are those that were begun and of whose end nothing is written;
 * one that takes up what another failed at is one more, and the other stays in `failed`.
 */
export interface WorkflowStands {
  name: string
  stage: string
  running: number
  done: number
  failed: number
}
export const workflowStands = {
  name: str({ max: 72 }), stage: str({ max: 120 }), running: int({ min: 0 }), done: int({ min: 0 }), failed: int({ min: 0 }),
}

export interface SessionActivity {
  /** What the agent is doing now, in plain words. */
  doing?: ShortText
  /**
   * What is left of the agent's to-do list: `now` it is at (absent: it marked none), `next` is still to come, in its own order, and
   * `later` counts those not named. What was ticked off isn't told. Absent: nothing is left, there never was a list, or the turn is over.
   */
  todo?: { now?: ShortText; next: ShortText[]; later: number }
  stepStartedAt?: At
  /** A rough running count of what has been written this turn. Absent: no reading (never shown as nought). */
  tokensWritten?: number
  helpers: HelperActivity[]
  workflows: ({ runId: string } & WorkflowStands)[]
}
export const readSessionActivity: Reader<SessionActivity> = obj(
  {
    helpers: arr(readHelperActivity, { max: 200 }),
    workflows: arr(obj({ runId: str(), ...workflowStands }), { max: 20 }),
  },
  {
    doing: readShortText,
    todo: obj({ next: arr(readShortText, { max: 10 }), later: int({ min: 0 }) }, { now: readShortText }),
    stepStartedAt: readAt,
    tokensWritten: int({ min: 0 }),
  },
) as Reader<SessionActivity>

// ---------------------------------------------------------------------------------------------------------------------
// Things fetched about a session.

/** A call the agent's own judgement refused, or that Codex refused when time ran out (listed for 7 days, newest first). */
export interface RefusedCall {
  id: string
  at: At
  tool: string
  action: ToolAction | Unrecognised<string>
  reason: string
  by: "agent_judgement" | "time_ran_out" | Unlisted
}
export const readRefusedCall: Reader<RefusedCall> = obj({ id: str(), at: readAt, tool: str(), action: readToolAction, reason: str(), by: open(["agent_judgement", "time_ran_out"] as const) }) as Reader<RefusedCall>

export interface BackgroundCommand {
  id: string
  command: ShortText
  startedAt?: At
  /** `cant_tell`: the process that owned it has gone; not counted as running. */
  state: { kind: "running" } | { kind: "ended"; exitCode?: number } | { kind: "cant_tell" }
}
export const readBackgroundCommand: Reader<BackgroundCommand> = obj(
  {
    id: str(),
    command: readShortText,
    state: union("kind", {
      running: obj({ kind: lit("running") }),
      ended: obj({ kind: lit("ended") }, { exitCode: int() }),
      cant_tell: obj({ kind: lit("cant_tell") }),
    } as never),
  },
  { startedAt: readAt },
) as Reader<BackgroundCommand>

/** A permission rule in force for a session, where it comes from, and whether it wins. Secrets in rules are covered. */
export interface RuleInForce {
  list: "allow" | "ask" | "deny" | Unlisted
  rule: ShortText
  from: "managed" | "command_line" | "session" | "local" | "project" | "user" | Unlisted
  path?: string
  /** Ignored because only managed rules count, or because it's faulty. */
  ignored?: "faulty" | "managed_only" | Unlisted
}
export const readRuleInForce: Reader<RuleInForce> = obj(
  { list: open(["allow", "ask", "deny"] as const), rule: readShortText, from: open(["managed", "command_line", "session", "local", "project", "user"] as const) },
  { path: str(), ignored: open(["faulty", "managed_only"] as const) },
) as Reader<RuleInForce>
/** A settings file that is there and couldn't be read: its rules aren't in the list, and the page says so. */
export interface RulesNotRead {
  path: string
  from: "managed" | "local" | "project" | "user" | Unlisted
  says: string
}
export const readRulesNotRead: Reader<RulesNotRead> = obj({ path: str(), from: open(["managed", "local", "project", "user"] as const), says: str({ max: 300 }) }) as Reader<RulesNotRead>

/** An MCP server as it is in this session at this moment. */
export interface SessionToolServer {
  name: string
  state: "connected" | "failed" | "needs_sign_in" | "off" | "pending" | Unlisted
  tools: number
  from: "managed" | "local" | "project" | "user" | "plugin" | Unlisted
}
export const readSessionToolServer: Reader<SessionToolServer> = obj({
  name: str(),
  state: open(["connected", "failed", "needs_sign_in", "off", "pending"] as const),
  tools: int({ min: 0 }),
  from: open(["managed", "local", "project", "user", "plugin"] as const),
}) as Reader<SessionToolServer>

/** A slash command this folder has. */
export interface CommandOffer {
  name: string
  description?: string
  /** What it takes after its name, as the agent describes it. */
  takes?: string
  /** It needs more words before it can go. */
  wordsExpected: boolean
  from: "agent" | "own" | "plugin" | "project" | "tool_server" | Unlisted
  /** It only opens something on the terminal. */
  terminalOnly: boolean
  /** It sweeps away what comes before or after it (e.g. clear): waits for the turn to end. */
  sweeping: boolean
  /** It signs out every session on the computer: asks first. */
  signsOutAll: boolean
}
export const readCommandOffer: Reader<CommandOffer> = obj(
  { name: str({ max: 120 }), wordsExpected: bool(), from: open(["agent", "own", "plugin", "project", "tool_server"] as const), terminalOnly: bool(), sweeping: bool(), signsOutAll: bool() },
  { description: str({ max: 500 }), takes: str({ max: 200 }) },
) as Reader<CommandOffer>

/** A session in the history (no longer on the list). */
export interface HistoryItem {
  sessionId: SessionId
  agent: AgentKind | Unlisted
  name: ShortText
  project: { folder: string; name: string }
  endedAt: At
  lastWords?: ShortText
  outcome: "computer_went_down" | "done" | "failed" | "stopped" | "taken_off" | Unlisted
  /** The folder no longer exists: it can be read but not picked up. */
  folderAway: boolean
  /** The session that started it, which it stands under. Absent: none did, or it can't be told any more. */
  starter?: { sessionId: SessionId; name: ShortText }
}
export const readHistoryItem: Reader<HistoryItem> = obj(
  {
    sessionId: str(),
    agent: readAgent,
    name: readShortText,
    project: obj({ folder: str(), name: str() }),
    endedAt: readAt,
    outcome: open(["computer_went_down", "done", "failed", "stopped", "taken_off"] as const),
    folderAway: bool(),
  },
  { lastWords: readShortText, starter: obj({ sessionId: str(), name: readShortText }) },
) as Reader<HistoryItem>

/** A search result inside conversations: the sentence around the match, the found words marked, and who said it. */
export interface SearchHit {
  sessionId: SessionId
  name: ShortText
  project: string
  at: At
  /** Text around the match, masked: at most 160 characters. */
  extract: string
  /** [start, length] pairs in `extract`, in UTF-16 units. */
  marks: [number, number][]
  speaker: "agent" | "person" | Unlisted
}
export const readSearchHit: Reader<SearchHit> = obj({
  sessionId: str(),
  name: readShortText,
  project: str(),
  at: readAt,
  extract: str({ max: 160 }),
  marks: arr(arr(int({ min: 0 }), { max: 2 }), { max: 20 }),
  speaker: open(["agent", "person"] as const),
}) as Reader<SearchHit>

export { byFlag }
