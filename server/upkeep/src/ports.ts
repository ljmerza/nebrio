/**
 * What this part needs of the others, each as narrow as its use, in this one file. The host hands them in; the tests have a stand-in for each.
 * What the given pieces offer already is taken from them directly (the live core, the storage).
 */
import type { CauseOf, RefusalOf, Reply, RequestOf, SessionMove, SetupChange, SetupFile, SharedPart, ToolServerItem, ToolServerSignIn } from "../../codec/src/index.ts"
import type { RefusalCause } from "../../../contract/ts/common.ts"
import type { Found } from "../../files/src/index.ts"
import type { Picture } from "../../live/src/index.ts"
import { CLOSE, type UseSpeechPass } from "../../way-in/src/index.ts"

// ---- time ----

export interface Clock {
  now(): number
}
/** Calls `fn` once after `ms`; the returned function cancels it. */
export interface Timer {
  after(ms: number, fn: () => void): () => void
}
export { systemClock, systemTimer } from "../../live/src/index.ts"

/** The owner's log: an event's name, numbers and our own words. Any other text is written as its length. */
export type Log = (event: string, fields?: Record<string, string | number | boolean>) => void

// ---- the agents ----

export type AgentKind = "claude_code" | "codex"
export const AGENTS: readonly AgentKind[] = ["claude_code", "codex"]
export const AGENT_NAMES: Record<AgentKind, string> = { claude_code: "Claude Code", codex: "Codex" }

/** What is kept current: the two agents, and Copilot, which is no agent here (PROTOCOL §6.11). */
export type Program = "claude_code" | "codex" | "copilot"
export const PROGRAMS: readonly Program[] = ["claude_code", "codex", "copilot"]
export const PROGRAM_NAMES: Record<Program, string> = { ...AGENT_NAMES, copilot: "Copilot" }

// ---- from the sessions: whether anybody works ----

export interface SessionsAtWork {
  /** How many sessions of this agent run now. */
  running(agent: AgentKind): number
  /** None of its sessions is at work or waits for the person, and none runs in a terminal the server only watches. */
  quiet(agent: AgentKind): boolean
}

/** Read from the picture the sessions are published in: the one the devices see. */
export function sessionsIn(picture: Pick<Picture, "view">): SessionsAtWork {
  const of = (agent: AgentKind) => picture.view().sessions.filter((s) => s.agent === agent)
  return {
    running: (agent) => of(agent).length,
    quiet: (agent) =>
      of(agent).every((s) => {
        const kind = (s.state as { kind?: unknown }).kind
        // A state this version doesn't know is no rest.
        return kind === "at_rest" && s.control !== "watches"
      }),
  }
}

// ---- from files and web: the one judge of paths ----

export type PathVerdict = { open: true; real: string } | { open: false; why: Found }
export interface FolderJudge {
  /** Judges a path after resolving links and `..` (DESIGN §6.5). Never asks the computer's own privacy question. */
  verdict(path: string, use: "session_folder"): Promise<PathVerdict>
}

// ---- from the accounts ----

export interface AccountFolder {
  accountId: string
  /** As the person named it. */
  name: string
  /** Absolute. */
  folder: string
  usual: boolean
  /** Taken off the list: its folder is still there, and nothing is put into it any more. */
  removed: boolean
  /** What it reads from the usual folder, and is changed there. Empty for the usual one. */
  follows: SharedPart[]
  /** What names the folder to the agent: one variable for an added one, nothing for the usual one. */
  env: Record<string, string>
}
/** The accounts of each agent, and which one is in use. */
export interface AccountFolders {
  /** Every account, the usual one first; removed ones too, marked. */
  list(agent: AgentKind): AccountFolder[]
  /** The one new sessions begin with now. */
  inUseId(agent: AgentKind): string
}
/** The one function that gives out paths in an agent's folder. Each throws for a path that leads to a sign-in. */
export interface AccountPaths {
  path(agent: AgentKind, folder: string, rel: string, o?: { for: "tool_servers" }): string
  /** The same after every link; rejects with `ENOENT` where nothing is. */
  realPath(agent: AgentKind, folder: string, rel: string, o?: { for: "tool_servers" }): Promise<string>
}

// ---- from the way in: the speech channel ----

/** The way in's close code for a device that was removed. */
export const REMOVED_DEVICE = CLOSE.removed
/** How long a pass is good: one time for every channel, the way in's. */
export { PASS_LIFE_MS, type UseSpeechPass } from "../../way-in/src/index.ts"
export interface SpeechDoor {
  /** Opens `/v1/take`, once: `use` says of each pass that is brought whether it is good, and how its take is opened. */
  openSpeech(use: UseSpeechPass): void
  connections: {
    /** The certificate a connection came with; null when nobody is left on it. */
    openOn(connectionId: string): { fingerprint: string } | null
  }
}

// ---- from the terminals, the sessions and Codex's own server: a running session's MCP servers ----

export type ServerState = Exclude<ToolServerItem["state"], symbol>
export interface RunningSession {
  id: string
  agent: AgentKind
  folder: string
  /** The account it began with, where there are several. Absent: the usual one. */
  accountId?: string
}
/** An MCP server as a running session knows it. Texts are the MCP server's own, unguarded: whoever shows them guards them. */
export interface ToolServerReading {
  state: "connected" | "failed" | "needs_sign_in" | "not_approved" | "off" | "pending"
  tools: { name: string; description?: string; takes?: string; readOnly?: boolean; destructive?: boolean }[]
  prompts: { name: string; description?: string }[]
  resources: { name: string; uri?: string; description?: string }[]
  instructions?: string
  /** Whether the agent is signed in to it, where that is known. */
  signedIn?: boolean
}
export type Where =
  /** It runs, and this server can ask it. */
  | ({ kind: "here" } & RunningSession)
  /** It runs somewhere this server can only watch, or has ended. */
  | { kind: "watched"; agent: AgentKind; folder?: string; accountId?: string; says?: string }
  | { kind: "moved"; move: SessionMove }
  | { kind: "gone" }
export type Switched =
  | { done: true; already: boolean }
  | { gone: true }
  /** It wasn't switched; `later`: it may work in a moment (a question is open, somebody is typing). */
  | { not: string; later: boolean; howAtTerminal?: string }
/** Asking running sessions about their MCP servers. Nothing here ever starts a session or an MCP server (NS-23). */
export interface SessionToolServers {
  where(sessionId: string): Where
  /** Sessions that can be asked, the newest first. */
  running(agent: AgentKind): RunningSession[]
  /** What the session knows of it; `null`: it doesn't know such a server, or couldn't be asked now. */
  read(sessionId: string, name: string): Promise<ToolServerReading | null>
  /** For this session only, as its own switch would. */
  switch(sessionId: string, name: string, on: boolean): Promise<Switched>
}
/** Codex's own server. Rejects when it isn't there or refuses. */
export interface CodexAsks {
  request(method: string, params: unknown, o: { timeoutMs: number }): Promise<unknown>
}

// ---- from Codex: the one writer of both agents' settings, and signing in to MCP servers ----
// This part reads and judges; that one writes. What each needs of the other goes through `MakeSetup`.

export type Path = readonly (string | number)[]
export interface Edit {
  /** A place in a list that is as long as the list: at its end. */
  path: Path
  /** Absent: it is taken out. */
  value?: unknown
}
/** One piece of a text put in the place of another. */
export interface Span {
  from: number
  to: number
  put: string
}
/** Reads one kind of settings text, and says which pieces of it change. */
export interface TextEditor {
  /** What it means. Throws when it can't be read whole. An empty text is an empty table. */
  read(text: string): Record<string, unknown>
  spans(text: string, edits: readonly Edit[]): Span[]
}
export interface TextEditors {
  json: TextEditor
  toml: TextEditor
}
/** A cover as the page showed it, and what it stands for. */
export interface Cover {
  cover: string
  /** Where the text with the cover in it stands. */
  path: Path
  /** The piece of that text the cover took the place of. */
  hides: string
}
export type PlaceOf =
  | { what: "rule"; id: string }
  | { what: "skill"; name: string }
  | { what: "plugin_option"; id: string; key: string }
  | { what: "everyday"; key: string; model?: string }
export interface SetupReading {
  /** Every cover of this file, numbered as when it was read for the page. */
  covers(agent: AgentKind, level: SetupFile["level"], file: string, text: string): Cover[]
  /** Where the thing a change speaks of stands, or would stand; undefined: that isn't known. */
  place(agent: AgentKind, level: SetupFile["level"], of: PlaceOf, text: string): Path | undefined
}
/** What a change comes to, so that it can be judged whole. */
export interface Judged {
  agent: AgentKind
  level: SetupFile["level"]
  /** Absent: an undo. */
  change?: SetupChange
  folder?: string
  /** The settings file before and after; absent where the agent's own command makes the change. */
  file?: { path: string; before: Record<string, unknown>; after: Record<string, unknown> }
}
export type Verdict =
  | { kind: "fine" }
  /** Never from a device, whatever was agreed to. */
  | { kind: "forbidden"; says: string; field?: string }
  /** Only with a yes to exactly this. */
  | { kind: "ask"; says: string; confirmation: { says: string; command?: string } }
/** Asked for every change and every undo, on what would really be written. */
export type Judge = (j: Judged) => Verdict
export interface PastChange {
  at: number
  deviceId: string
  path: string
  /** The file as it was, every secret covered. */
  before: string
  afterSha256: string
  summary: string
}
/** The last changes of an agent's settings, newest last. */
export interface SetupHistory {
  last(agent: AgentKind): Promise<PastChange | undefined>
  add(agent: AgentKind, c: PastChange): Promise<void>
  dropLast(agent: AgentKind): Promise<void>
  clear(agent: AgentKind): Promise<void>
}
/** Claude Code's own program. `run` is for its commands that change its setup; what they print isn't given back, because some print values. */
export interface ClaudeProgram {
  /** Undefined: it isn't installed here. */
  program(): Promise<{ command: string; argsBefore?: string[]; env?: Record<string, string> } | undefined>
  run(words: readonly string[], o: { folder: string; timeoutMs: number }): Promise<{ code: number | null }>
}

/** `yes`: the person agreed to exactly the question this very change was answered with, on the same revision. */
export interface By {
  deviceId: string
  yes: boolean
}
type NotChanged<C extends RefusalCause> =
  | { outcome: "needs_yes"; says: string; confirmation: { says: string; command?: string } }
  | { outcome: "refused"; refusal: RefusalOf<C> }
type ChangeCause = "feature_off" | "file_refused" | "folder_gone" | "forbidden" | "invalid" | "server_broke" | "stale"
export type ChangeOutcome = { outcome: "done"; revision: string; counts: "new_sessions" | "next_update"; undoPossible: boolean } | NotChanged<ChangeCause>
export type UndoOutcome = ChangeOutcome | NotChanged<ChangeCause | "gone">

/** How one MCP server of Claude Code's stands in a folder. `own`: the person's, on. */
export type Standing = "approved" | "none" | "not_approved" | "not_known" | "off" | "own" | "refused"
export interface SwitchAsked {
  agent: AgentKind
  folder: string
  name: string
  on: boolean
  keepForNewSessions: boolean
}
/** A sign-in under way, with only the steps this server knows. */
export type SignInNow = Omit<ToolServerSignIn, "step"> & { step: Extract<ToolServerSignIn["step"], { kind: string }> }
type SignInReply<K extends "toolserver.signin.finish" | "toolserver.signin.start"> = { ok: SignInNow; refused?: never } | { ok?: never; refused: RefusalOf<CauseOf<K>> }

/** What this part hands to the writers. */
export interface SetupHanded {
  /** Claude Code's folder and state file now. */
  claudePlaces: () => { folder: string; state: string }
  claude: ClaudeProgram
  texts: TextEditors
  reading: SetupReading
  judge: Judge
  history: SetupHistory
  /** For `toolserver_signin_changed`, to every device. */
  changed: (s: SignInNow | null) => void
  report: (p: { kind: string }) => void
  home?: string
  timer: Timer
  now: () => number
}
/** What it gets: joined to the Codex this server drives. */
export interface SetupWriting {
  writers: {
    cannot(agent: AgentKind): { change: string; says: string }[]
    /** Undefined where there is no such level. */
    revision(agent: AgentKind, level: SetupFile["level"], folder?: string): string | undefined
    change(r: Pick<RequestOf<"setup.change">, "agent" | "basedOn" | "change" | "folder" | "level">, by: By): Promise<ChangeOutcome>
    undo(r: Pick<RequestOf<"setup.undo">, "agent" | "basedOn" | "folder">, by: By): Promise<UndoOutcome>
    undoable(agent: AgentKind): Promise<{ possible: true; says: string } | { possible: false }>
  }
  signIn: {
    start(r: Pick<RequestOf<"toolserver.signin.start">, "agent" | "folder" | "name">, by: { deviceId: string }): Promise<SignInReply<"toolserver.signin.start">>
    finish(r: Pick<RequestOf<"toolserver.signin.finish">, "address" | "attemptId">): Promise<SignInReply<"toolserver.signin.finish">>
    cancel(r: Pick<RequestOf<"toolserver.signin.cancel">, "attemptId">): Promise<Reply<"toolserver.signin.cancel">>
    deviceRemoved(deviceId: string): void
    close(): void
  }
  servers: {
    standing(folder: string, name: string): Standing
    /** What has to be agreed to before it is turned on. Null: nothing. */
    switchNeeds(r: SwitchAsked): { says: string; confirmation: { says: string; command?: string } } | null
    keep(r: SwitchAsked, by: By): Promise<ChangeOutcome>
  }
  /** Whether an MCP server can be signed in to from here at all. */
  canSignIn: boolean
  codex: {
    /** The folder Codex runs with now. */
    home(): string
    request(method: string, params: Record<string, unknown>): Promise<unknown>
    webSearch: { choices: readonly string[]; off: string }
  }
}
export type MakeSetup = (o: SetupHanded) => SetupWriting

export type { SetupChange }
