/**
 * Building blocks shared by every part of the protocol (PROTOCOL.md §1).
 */
import { obj, str, int, bool, open, arr, nullable, lit, union, ReadError, shaped, type Reader, type Unlisted, type Unrecognised } from "./read.ts"

// ---------------------------------------------------------------------------------------------------------------------
// Identifiers. All are opaque strings made by whoever owns the thing; never parse them.

/** A server's claimed identity (random, made at install). A claim only: proof is the pinned certificate. */
export type ServerId = string
/** A paired device as the server knows it; made by the server at pairing. Changes when the device pairs again. */
export type DeviceId = string
/** Goes along with a device's key when it pairs. Where a listed device came with the same one and another key, that entry leaves the list. Drawn by chance when the app first starts, and tells nothing of the device. */
export type AppMark = string
/** A session: equal to the agent's own conversation id (Claude Code's session id, Codex's thread id). */
export type SessionId = string
/** One showing of an ask. A new showing of "the same" ask gets a new id. */
export type AskId = string
/** One showing of a terminal menu. Two identical-looking menus in a row have different ids. */
export type ShowingId = string
/** A message the person wrote; made by the app when the message is first written; stable across retries and edits. */
export type MessageId = string
/** One request; made by the app; reused verbatim when the same request is sent again (PROTOCOL.md §4). */
export type RequestId = string
/** An uploaded file; made by the app before the upload starts, so a retried upload lands on the same id. */
export type UploadId = string
/** An entry in a chat; made by the server from the agent's own line ids; stable across restarts. */
export type EntryId = string
/** A helper agent within a session. */
export type HelperId = string
/** A provider of models for Claude Code. `subscription` is the fixed id of the Claude subscription. */
export type ProviderId = string
/** One sign-in attempt. */
export type AttemptId = string

/** Counted in milliseconds from 1970-01-01T00:00:00Z by the clock of the SERVER. A device's clock may differ: `ClockOffset`. */
export type At = number
export const readAt: Reader<At> = int({ min: 0 })

/** The agents. `claude_code` and `codex` are the only two this version knows; any other is shown by its word. */
export type AgentKind = "claude_code" | "codex"
export const readAgent = open(["claude_code", "codex"] as const)

// ---------------------------------------------------------------------------------------------------------------------
// Text that has passed the server's guards (DESIGN.md §6.3).

/**
 * Text for showing away from the decision it belongs to: on cards, notifications, the widget, activity lines, helper
 * reports, menus. The server has already, in this order: masked anything that looks like a secret, made invisible and
 * direction-changing characters visible (or removed them), and then cut it to the length the field allows.
 */
export interface ShortText {
  text: string
  /** The text was cut; show it so that it plainly looks cut (e.g. a trailing "…" and a fade). */
  cut: boolean
  /** At least one secret was masked in it. */
  covered: boolean
  /** Invisible, direction-changing or combining-over-neighbour characters were found and made visible or removed. */
  cleaned: boolean
}
export const readShortText: Reader<ShortText> = obj<ShortText>({ text: str(), cut: bool(), covered: bool(), cleaned: bool() })

/** Money, in millionths of a US dollar. Exact; rounded to the cent only when shown. */
export interface Money {
  microUsd: number
}
export const readMoney: Reader<Money> = obj<Money>({ microUsd: int() })

// ---------------------------------------------------------------------------------------------------------------------
// How an ask ended. Shared by sessions, chat and refusals.

/** Who settled an ask. `nobody` means silence decided (Codex's refusal after 3 hours) — never a yes. */
export type SettledBy = "computer" | "nobody" | "other_device" | "rule" | "this_device"
export type SettledOutcome =
  | "allowed_always" | "allowed_lookups" | "allowed_once" | "answered" | "declined" | "gone"
  | "kept_planning" | "plan_approved" | "refused" | "stopped_unanswered"

export interface AskSettlement {
  outcome: SettledOutcome | Unlisted
  by: SettledBy | Unlisted
  /** The device's own name, when `by` is a device. */
  deviceName?: string
  at: At
}
export const readAskSettlement: Reader<AskSettlement> = obj<AskSettlement, { deviceName: string }>(
  {
    outcome: open(["allowed_always", "allowed_lookups", "allowed_once", "answered", "declined", "gone", "kept_planning", "plan_approved", "refused", "stopped_unanswered"] as const),
    by: open(["computer", "nobody", "other_device", "rule", "this_device"] as const),
    at: readAt,
  },
  { deviceName: str({ max: 72 }) },
)

// ---------------------------------------------------------------------------------------------------------------------
// Explicit yes (DESIGN.md §6.2). The server refuses a guarded change with `needs_confirmation`; the app shows `says`
// (and `command`, whole) and sends the same request again, same requestId excepted, with `confirmed: [id]`.

export type ConfirmationKind =
  | "agent_update" | "allow_folder" | "bring_work" | "discard_copies" | "discard_work" | "end_job"
  | "go_back" | "hand_over" | "interrupt_work" | "isolated_always" | "isolated_signin" | "isolated_wider"
  | "other_account" | "other_entry" | "paid_model" | "paid_provider" | "push_work" | "put_back_sealed_file"
  | "remove_account" | "remove_provider" | "replace_account"
  | "reread_conversation" | "restart_outdated_jobs" | "sealed_command_on"
  | "sealed_home_network" | "sealed_no_limit" | "sealed_on" | "sealed_places" | "sealed_start" | "sealed_write_folder" | "setup_risky" | "sign_out_everywhere"
  | "skip_asking_mode" | "take_off_running_job" | "turn_off_questions" | "use_account" | "use_entry"
  // isolated sessions may reach the internet
  | "isolated_internet_on"
  // the switch that updates an agent by itself; the agent's own updater
  | "agent_own_updater" | "agent_upkeep_on"

export interface Confirmation {
  /** Token to echo in `confirmed`. Bound by the server to this device and to the exact request it was issued for. */
  id: string
  kind: ConfirmationKind | Unlisted
  /** What will happen, in the server's words. Shown whole. */
  says: string
  /** The exact command or change, where one exists. Shown whole, never shortened. */
  command?: string
  /** A warning that must be shown every time and can't be turned off (the skip-asking modes). */
  warning?: string
  /** Only with `skip_asking_mode`: what it means here, in this folder on this computer (PROTOCOL.md §4.4). */
  atStake?: AtStake
  expiresAt: At
}
/** What stands at stake in one folder when a session stops asking. Only what the server found out; what it couldn't is in `notKnown`. */
export interface AtStake {
  /** Files changed or new that no commit has. Absent: not known, or there is no repository (`noRepository`). */
  uncommittedFiles?: number
  /** Commits that are on this computer only. */
  unpushedCommits?: number
  /** Nothing here is kept in versions: what is overwritten or deleted is gone. */
  noRepository?: true
  /** Where it could send the work, as host and repository. */
  pushesTo: string[]
  /** Programs whose sign-in lies open to a session on this computer, by their names ("AWS", "GitHub"): never a path, never whose. */
  signedIn: string[]
  notKnown: ("pushes" | "repository" | "sign_ins" | Unlisted)[]
  /** How the same work could run with less at stake on this computer now. */
  safer: ("copy" | "isolated" | Unlisted)[]
}
export const readAtStake: Reader<AtStake> = obj(
  { pushesTo: arr(str({ max: 200 }), { max: 5 }), signedIn: arr(str({ max: 40 }), { max: 20 }), notKnown: arr(open(["pushes", "repository", "sign_ins"] as const), { max: 4 }), safer: arr(open(["copy", "isolated"] as const), { max: 4 }) },
  { uncommittedFiles: int({ min: 0 }), unpushedCommits: int({ min: 0 }), noRepository: lit(true) },
) as Reader<AtStake>
export const readConfirmation: Reader<Confirmation> = obj<Confirmation, { command: string; warning: string; atStake: AtStake }>(
  {
    id: str({ max: 128 }),
    kind: open(["agent_own_updater", "agent_update", "agent_upkeep_on", "allow_folder", "bring_work", "discard_copies", "discard_work", "end_job", "go_back", "hand_over", "interrupt_work", "isolated_always", "isolated_internet_on", "isolated_signin", "isolated_wider", "other_account", "other_entry", "paid_model", "paid_provider", "push_work", "put_back_sealed_file", "remove_account", "remove_provider", "replace_account", "reread_conversation", "restart_outdated_jobs", "sealed_command_on", "sealed_home_network", "sealed_no_limit", "sealed_on", "sealed_places", "sealed_start", "sealed_write_folder", "setup_risky", "sign_out_everywhere", "skip_asking_mode", "take_off_running_job", "turn_off_questions", "use_account", "use_entry"] as const),
    says: str(),
    expiresAt: readAt,
  },
  { command: str(), warning: str(), atStake: readAtStake },
)

// ---------------------------------------------------------------------------------------------------------------------
// Refusals (PROTOCOL.md §5). One shape for HTTP bodies and WebSocket answers alike.

export type RefusalCause =
  // the pairing and the credential
  | "certificate_needed" | "code_spent" | "code_wrong"
  | "device_unknown" | "no_code_showing" | "too_many_codes" | "version_mismatch"
  // the thing asked about
  | "already_settled" | "busy" | "gone" | "menu_changed" | "moved" | "stale"
  // this machine, this server
  | "feature_off" | "machine_cannot" | "not_controllable" | "server_too_old"
  // size and rate
  | "too_large" | "wait_first"
  // decisions needed first
  | "needs_confirmation" | "needs_trust" | "terminal_has_words"
  // safety rules and bad input
  | "file_refused" | "folder_gone" | "forbidden" | "invalid"
  // breakage
  | "server_broke"
  // the question shown changed before the answer went; a setting that would need the person at a time nobody is there
  | "moved_on" | "would_ask"
  // the real folder isn't as the person saw it, or can't take the work
  | "folder_changed"
  // it was to have no internet, and the server couldn't make sure that it is shut: nothing was started
  | "not_shut"
  // an isolated session's work didn't get to the place the code is kept at
  | "not_pushed"
  // isolated sessions have no internet on this server; too little room on the disk, or for this session
  | "internet_off" | "no_room"

/** Whether trying the same again could help. Only `now` and `later` show a "try again" button. */
export type RetryAdvice = "later" | "no" | "now"

export interface Refusal {
  cause: RefusalCause | Unlisted
  /** One sentence for the person, in the server's words, already masked. Shown when the app has nothing better. */
  says: string
  retry: RetryAdvice | Unlisted
  /** For `wait_first`, `too_many_codes`, `busy`: seconds until it could work. Apps show whole minutes rounded up when ≥ 60. */
  retryAfterSeconds?: number
  /** For `too_large`: the limit, in `limitUnit`. */
  limit?: number
  limitUnit?: "accounts" | "bytes" | "characters" | "files" | "per_hour" | "schedules" | "waiting" | Unlisted
  /** For `too_large`: how big the thing was, in `limitUnit`, when known. */
  size?: number
  /** For `version_mismatch` and `server_too_old`: which side must be updated. */
  update?: "app" | "server" | Unlisted
  /** For `already_settled`: how and by whom. */
  settled?: AskSettlement
  /** For `moved`: where the conversation went and how. */
  moved?: SessionMove
  /** For `needs_confirmation`. */
  confirmation?: Confirmation
  /** For `needs_trust` and no other cause: the agent's trust question, to be shown and answered (PROTOCOL.md §6.3, `session.start`). */
  trust?: TrustQuestion
  /** For `terminal_has_words`: the words someone left in the terminal's box (shown; never wiped unasked). */
  terminalWords?: TerminalWords
  /** For `not_controllable` and for things only possible at the terminal: how to do it there. */
  howAtTerminal?: string
  /** For `file_refused`. */
  file?: WontOpen
  /** For `invalid` and `forbidden` on a form: which field of the request is at fault, so the form stays open on it. Within another: with dots (`what.sealed.less`). */
  field?: string
  /**
   * For `would_ask`: what the start would have to ask the person when nobody is there. `trust`: the agent would ask
   * whether to trust the folder (start it once from the app first); `confirmation`: a yes that can't be kept for later.
   * `own_questions`: the agent's own questions for isolated sessions aren't answered yet (`isolated_answers`).
   */
  wouldAsk?: "confirmation" | "own_questions" | "trust" | Unlisted
  /**
   * For `folder_changed`: how the real folder stands now. `moved_on`: read the work again and decide; `same_files`: it
   * can only be brought as a branch. `files`: those both changed, at most 20.
   */
  realFolder?: { state: "cannot_tell" | "gone" | "moved_on" | "same_files" | Unlisted; files: string[] }
}

/** Where a conversation went (sessions: "one session becoming another"). */
export interface SessionMove {
  to: SessionId
  how: "cleared" | "copied" | "moved_account" | "moved_agent" | "moved_provider" | "went_back" | Unlisted
  /** What became of the old one. */
  old: "finished" | "gone" | "still_there" | Unlisted
  at: At
}
export const readSessionMove: Reader<SessionMove> = obj<SessionMove>({
  to: str(),
  how: open(["cleared", "copied", "moved_account", "moved_agent", "moved_provider", "went_back"] as const),
  old: open(["finished", "gone", "still_there"] as const),
  at: readAt,
})

/** The agent's question about trusting a folder, as the agent worded it. */
export interface TrustQuestion {
  /** Server-made id of this showing of the question. */
  id: string
  folder: string
  /**
   * The agent's own words, whole. Read from a screen, they are one line for each run of rows without an empty one between, a wrapped
   * row joined with one space, so that every piece makes the same `digest`. Not in it: the choices, the row that names the keys, empty lines.
   */
  words: string
  /** Binds the yes to what was read: `folder`, "\n" and `words`, hashed with SHA-256 (hex). It comes back with the answer and is compared. */
  digest: string
  /**
   * The new session that stands at this question, for a start. Its card is there and waits with the question until somebody answers;
   * a no is `session.end` for it.
   */
  sessionId?: SessionId
}
export const readTrustQuestion: Reader<TrustQuestion> = obj<TrustQuestion>({ id: str(), folder: str(), words: str(), digest: str() }, { sessionId: str() })

/** Words found in a terminal's input box. */
export interface TerminalWords {
  text: string
  /** Binds the yes to these words: `text`, hashed with SHA-256 (hex). Only words with this hash are replaced. */
  digest: string
}
export const readTerminalWords: Reader<TerminalWords> = obj<TerminalWords>({ text: str(), digest: str() })

/** Why a file or folder can't be opened or changed: a word only where the app draws something of its own for it (PROTOCOL.md §6.10). All else is in the sentence. */
export type FileWhy = "ask_first" | "kept_shut" | "in_words"
export const fileWhys = ["ask_first", "kept_shut", "in_words"] as const

export interface WontOpen {
  why: FileWhy | Unlisted
  /** For `in_words`, on a Mac that keeps Nebrio out: the page in its privacy settings where the yes is given: "Files and Folders" or "Full Disk Access". */
  allowIn?: "files_and_folders" | "full_disk_access" | Unlisted
  /** For `in_words`, where it is too big: size in bytes, and the limit that applies to what was asked. */
  size?: number
  limit?: number
  /** For `in_words`, when it was an attachment and its time was up: how many days attachments are kept. */
  keptDays?: number
}
export const readWontOpen: Reader<WontOpen> = obj<WontOpen, Omit<WontOpen, "why">>(
  {
    why: open(fileWhys),
  },
  {
    allowIn: open(["files_and_folders", "full_disk_access"] as const),
    size: int({ min: 0 }),
    limit: int({ min: 0 }),
    keptDays: int({ min: 0 }),
  },
)

export const readRefusal: Reader<Refusal> = obj<Refusal, Omit<Refusal, "cause" | "retry" | "says">>(
  {
    cause: open(["already_settled", "busy", "certificate_needed", "code_spent", "code_wrong", "device_unknown", "feature_off", "file_refused", "folder_changed", "folder_gone", "forbidden", "gone", "internet_off", "invalid", "machine_cannot", "menu_changed", "moved", "moved_on", "needs_confirmation", "needs_trust", "no_code_showing", "no_room", "not_controllable", "not_pushed", "not_shut", "server_broke", "server_too_old", "stale", "terminal_has_words", "too_large", "too_many_codes", "version_mismatch", "wait_first", "would_ask"] as const),
    says: str({ max: 2000 }),
    retry: open(["later", "no", "now"] as const),
  },
  {
    retryAfterSeconds: int({ min: 0 }),
    limit: int({ min: 0 }),
    limitUnit: open(["accounts", "bytes", "characters", "files", "per_hour", "schedules", "waiting"] as const),
    size: int({ min: 0 }),
    update: open(["app", "server"] as const),
    settled: readAskSettlement,
    moved: readSessionMove,
    confirmation: readConfirmation,
    trust: readTrustQuestion,
    terminalWords: readTerminalWords,
    howAtTerminal: str(),
    file: readWontOpen,
    field: str({ max: 80 }),
    wouldAsk: open(["confirmation", "own_questions", "trust"] as const),
    realFolder: obj({ state: open(["cannot_tell", "gone", "moved_on", "same_files"] as const), files: arr(str({ max: 4096 }), { max: 20 }) }),
  },
)

// ---------------------------------------------------------------------------------------------------------------------
// Frames on the live WebSocket (PROTOCOL.md §3).

/** Every request from an app has these two fields; its own fields sit beside them. */
export interface RequestBase {
  type: string
  requestId: RequestId
  /** Confirmation tokens the person has agreed to for this very request (DESIGN.md §6.2). */
  confirmed?: string[]
}

/**
 * The server's answer to one request. Exactly one of `ok` and `refused` is present. `repeat` is true when this is the
 * remembered answer to a request already handled (same requestId within 8 days).
 */
export interface Answer<T> {
  type: "answer"
  requestId: RequestId
  /** The request's `type`, so the answer can be read without remembering the request. */
  to: string
  /** The `seq` of the last event sent on this connection before this answer: its effects are visible at or before it, or in later events. */
  seq: number
  repeat: boolean
  ok?: T
  refused?: Refusal
}

export function answerReader<T>(to: string, result: Reader<T>): Reader<Answer<T>> {
  const base = obj<Answer<T>, { ok: T; refused: Refusal }>(
    { type: lit("answer"), requestId: str({ max: 64 }), to: lit(to), seq: int({ min: 0 }), repeat: bool() },
    { ok: result, refused: readRefusal },
  )
  return shaped({ is: "same", as: () => base }, (v, p, ctx) => {
    const a = base(v, p, ctx)
    if ((a.ok === undefined) === (a.refused === undefined)) throw new ReadError(p, `exactly one of ok and refused`, "not_both")
    return a
  })
}

export function requestReader<T extends RequestBase>(type: string, fields: Record<string, Reader<unknown>>, optional: Record<string, Reader<unknown>> = {}): Reader<T> {
  return obj({ type: lit(type), requestId: str({ max: 64 }), ...fields } as never, { confirmed: arr(str({ max: 128 }), { max: 8 }), ...optional } as never) as unknown as Reader<T>
}

/** The plain "it is done" result most changes answer with. `already` means it was already so (not an error). */
export interface Done {
  done: true
  already: boolean
}
export const readDone: Reader<Done> = obj<Done>({ done: lit(true), already: bool() })

export { nullable, union, type Unrecognised }
