/**
 * What this part asks of others, typed by it: the clock and the disk, the way in (HTTP), the live core (requests and followed
 * views), the conversations' reader, the sessions, the isolated sessions, the one cleaner of outside text, and the programs a push
 * is made with. And what it tells the owner's log. The tests have a fake for each.
 */
import * as fsp from "node:fs/promises"
import { constants, type BigIntStats, type Stats } from "node:fs"
import type { AgentKind, ChangesTarget, ChangesView, HandlerTable, Refusal, SealedCopy, SessionMove, ShortText } from "../../codec/src/index.ts"

// ---- time ------------------------------------------------------------------------------------------------------------

export interface Clock {
  now(): number
}
export interface Timer {
  /** Calls `fn` once after `ms`; the function returned cancels it. */
  after(ms: number, fn: () => void): () => void
}

export const systemClock: Clock = { now: () => Date.now() }
export const systemTimer: Timer = {
  after(ms, fn) {
    const t = setTimeout(fn, ms)
    t.unref()
    return () => clearTimeout(t)
  },
}

// ---- the disk --------------------------------------------------------------------------------------------------------

/** The file operations of the judge and the folder lists. Handed in, so that a test can play a Mac whose folders hang or refuse. */
export interface Fsx {
  lstat(path: string): Promise<Stats>
  readlink(path: string): Promise<string>
  open(path: string, flags: number, mode?: number): Promise<fsp.FileHandle>
  readdir(path: string): Promise<string[]>
  mkdir(path: string, mode?: number): Promise<string | undefined | void>
  /** Whether the server's user may read it; asked without opening it. */
  mayRead(path: string): Promise<boolean>
}

export const realFs: Fsx = {
  lstat: (p) => fsp.lstat(p),
  readlink: (p) => fsp.readlink(p),
  open: (p, f, m) => fsp.open(p, f, m),
  readdir: (p) => fsp.readdir(p),
  mkdir: (p, m) => fsp.mkdir(p, m),
  mayRead: (p) => fsp.access(p, constants.R_OK).then(() => true, () => false),
}

export type { BigIntStats }

// ---- the way in ------------------------------------------------------------------------------------------------------

/** One route of the first port. The way in has checked the credential, the method and the length before `handle` runs. */
export interface HttpRoute {
  method: "GET" | "HEAD" | "PUT"
  /** Whole, or up to a `/` at its end: what follows is `param`. */
  path: string
  credential: "device"
  takes: { body: "none" } | { body: "stream"; max: number }
  handle(req: JudgedRequest, reply: HttpReply): Promise<void> | void
}

export interface JudgedRequest {
  device: { deviceId: string }
  /** Null: the route is the whole path. */
  param: string | null
  query: URLSearchParams
  header(name: string): string | undefined
  /** Its body; null: it has none. Throws an error named `BodyTooLarge` past the route's `max`, and any other when the connection was cut. */
  stream: AsyncIterable<Uint8Array> | null
}

export interface HttpReply {
  readonly sent: boolean
  send(status: number, headers: Record<string, string | number>, body?: Uint8Array | string | AsyncIterable<Uint8Array>): Promise<void>
  json(status: number, body: string): Promise<void> | void
  /** `http.refusal`, with the status PROTOCOL has for its cause unless another is named. */
  refuse(refusal: Refusal, status?: number): Promise<void> | void
}

export const bodyOverMost = (e: unknown): boolean => e instanceof Error && e.name === "BodyTooLarge"

// ---- the live core ---------------------------------------------------------------------------------------------------

export interface RequestContext {
  deviceId: string
  connectionId: string
  /** Puts a target under this connection's followed ones; null: it has as many as it may have, or is closed. The same target again gives the same. */
  followChanges(target: ChangesTarget, view: ChangesView): ChangesFollow | null
  /** False: it wasn't followed. */
  unfollowChanges(target: ChangesTarget): boolean
}

export interface ChangesFollow {
  readonly connectionId: string
  readonly open: boolean
  /** Sends `changes_changed`, unless this view was sent already. */
  put(view: ChangesView): void
  onEnd(fn: () => void): void
  end(): void
}

/** The requests this part serves. */
export type Handlers = Partial<HandlerTable<RequestContext>>

/** One word for one target, whoever asks. */
export const targetKey = (t: ChangesTarget): string => JSON.stringify(t.kind === "session" ? ["session", t.sessionId] : ["folder", t.folder])

// ---- the sessions ----------------------------------------------------------------------------------------------------

export interface ConversationAt {
  agent: AgentKind
  sessionId: string
  path: string
}

export interface SessionsView {
  /** `at`: where its conversation is kept; null: it has none yet. Without it, what the session itself changed isn't known. */
  get(sessionId: string): { summary: { project: { folder: string } }; jobId?: string; at?: ConversationAt | null } | undefined
  /** Where a session went, or null. */
  movedTo(sessionId: string): SessionMove | null
}

/** What the isolated sessions say of one, beside its record in the state folder. */
export interface IsolatedSessions {
  /** Undefined: none of that id is known here. */
  get(sessionId: string): IsolatedSession | undefined
  /**
   * The session whose folder under `copies/` holds this one's copy: itself, or after `/clear` the first (STORAGE §2.10). By the records
   * alone, so it is answered from the server's start on, for one that ended, went on under another id, or whose copy was thrown away
   * too. Undefined: it isn't known; the copy counts as gone then, and nothing is looked for under the session's own id.
   */
  copyLiesWith(sessionId: string): Promise<string | undefined>
  /** Its copy was brought, pushed or thrown away: the session's card says it from now on. */
  copyChanged(sessionId: string, copy: SealedCopy): void
}
export interface IsolatedSession {
  /** As the list shows it. The session's words: guarded here before they are shown. */
  name: string
  /** `working`: something is still under way in it. */
  state: "ended" | "waiting" | "working"
  /** What it said last, the draft of a pull request's text. */
  lastWords?: string
}

// ---- the conversations' reader ---------------------------------------------------------------------------------------

export interface Conversations {
  /** Tells at once, whole, then each time what is new. Returns how to stop. */
  watchWork(at: ConversationAt, told: (news: WorkNews) => void): () => void
  lookWork(at: ConversationAt): Promise<WorkNews | null>
}

/** What a session's own calls did, as the agent's files say it. */
export interface WorkNews {
  /** All there is; else only what is new or changed. */
  whole: boolean
  /** There is such a conversation. */
  there: boolean
  calls: WorkCall[]
  times: { exact: boolean; startedAt?: number }
  /** Further folders it worked in. */
  folders: { folder: string; why: string }[]
  helpersNotRead: number
}

interface CallAlways {
  callId: string
  helperId?: string
  startedAt?: number
  endedAt?: number
  /** `not_run`: refused before it ran. `not_known`: nothing says how it ended. */
  state: "done" | "failed" | "not_known" | "not_run" | "running"
  /** It stands here because the conversation was copied: another session did it. */
  copied?: boolean
}
export interface FileCall extends CallAlways {
  kind: "file"
  tool: string
  certain: boolean
  files: { path: string; how: "changed" | "made" | "moved" | "removed"; from?: string }[]
}
export interface CommandCall extends CallAlways {
  kind: "command"
  command: string
}
export type WorkCall = FileCall | CommandCall

// ---- outside text ----------------------------------------------------------------------------------------------------

/** The program's one cleaner and masker of text that comes from outside (DESIGN §6.3). */
export interface TextGuard {
  /**
   * Hidden, control and direction-changing characters as marks that can be seen. `line`: ends of lines are among them; `text`: ends of
   * lines and tabs stay.
   */
  clean(text: string, as: "line" | "text"): { text: string; cleaned: boolean }
  /** What looks like a secret, covered. */
  mask(text: string): string
  /** Masked, then cleaned, then cut to `max` characters. */
  shortText(text: string, max: number): ShortText
}

// ---- programs of the person's ----------------------------------------------------------------------------------------

/** The person's own tools, each by the full path found when the server was set up. Missing: it isn't on this computer. */
export interface PushTools {
  git?: string
  gh?: string
  glab?: string
}

/** Starts one program, without a shell or a terminal, and waits for its end. */
export interface Runner {
  run(o: RunAsk): Promise<Ran>
}
export interface RunAsk {
  /** A full path. */
  program: string
  args: readonly string[]
  /** Its whole environment. */
  env: Readonly<Record<string, string>>
  folder: string
  /** Given to its input, which is then closed. */
  input?: string
  /** It is ended after so many ms, with all it started. */
  ms: number
}
export type Ran =
  | { kind: "ended"; code: number; out: string; err: string }
  | { kind: "over_time"; out: string; err: string }
  | { kind: "not_started"; why: string }

// ---- the owner's log -------------------------------------------------------------------------------------------------

/** Fixed words, kinds and counts (DESIGN §6.6): never a path, a name, a file's bytes, a link's token or anything a device sent. */
export type FilesProblem =
  | { kind: "sweep_failed"; what: "attachments"; why: string }
  | { kind: "upload_store_failed"; why: string }
  | { kind: "web_listen_failed"; why: string }
  | { kind: "web_proxy_failed"; why: string }
  | { kind: "handler_failed"; request: string; why: string }
  | { kind: "changes_store_damaged"; why: string }
  | { kind: "changes_store_failed"; why: string }
  | { kind: "changes_look_failed"; why: string }
  | { kind: "patch_damaged"; sessionId: string }
  | { kind: "work_failed"; what: "back" | "bring" | "copy" | "leaving" | "outgoing" | "packages" | "patch" | "place" | "read" | "remove" | "settle" | "undo" | "work_diff"; why: string }
  | { kind: "work_not_put_back"; files: number }
  | { kind: "push_not_told"; sessionId: string; step: string }
  | { kind: "program_failed"; program: "gh" | "git" | "glab"; what: string; code: number | null; bytes: number }

/** The name of an error's class or its code, never its message (which can hold a path). */
export function errorWord(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code
  if (typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code)) return code
  const name = (e as { name?: unknown } | null)?.name
  if (typeof name === "string" && /^[A-Za-z0-9_]{1,40}$/.test(name)) return name
  return "error"
}

export function errnoOf(e: unknown): string | undefined {
  const c = (e as { code?: unknown } | null)?.code
  return typeof c === "string" ? c : undefined
}
