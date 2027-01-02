/**
 * What this part is handed. The parts of earlier waves are used by their own types, narrowed to what is needed; the others (accounts and
 * providers, the isolated sessions' runner, "always") are typed here as this part needs them. Nothing here names a path or a port of this computer.
 */
import type { WentBack } from "../../conversations/src/index.ts"
import type {
  AtStake, ModelRef, Refusal, RunsOnEntry, Schedule, SealedFinish, SealedLess, StartedBy,
} from "../../codec/src/index.ts"
import type { Found } from "../../files/src/index.ts"
import type { Clock, NewsEvent, Timer } from "../../live/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"
import type { ConversationLook, StartRequest, TerminalsServer } from "../../terminals/src/index.ts"
import type { Known, Watcher } from "../../sessions/src/index.ts"
import type { Desk } from "../../asks/src/index.ts"
import type { CodexServer } from "../../codex/src/index.ts"
import type { Timing } from "./values.ts"

/** An isolated session's record on disk (STORAGE §2.9). */
export type SealedFile = Parameters<ServerStorage["isolatedSessions"]["create"]>[0]
export type SealedCopy = NonNullable<SealedFile["copy"]>
export type { Clock, Timer, Known, SealedFinish, SealedLess, StartedBy }
export type Agent = "claude_code" | "codex"
export type Caution = "read_only" | "plan_first" | "ask" | "refuse_unasked" | "accept_edits" | "own_judgement" | "skip_asking"

// ---- From the parts of earlier waves

export type Sessions = Pick<Watcher, "detail" | "get" | "hear" | "list" | "move" | "movedTo" | "nameNow" | "onChange" | "part" | "refresh" | "startedBy" | "takeOff">
export type Storage = Pick<ServerStorage, "isolatedSessions" | "kept" | "schedules">
export type DeskHere = Pick<Desk, "claudeSettings" | "flush" | "follow">
export type Codex = Pick<CodexServer, "accountOf" | "drives" | "end" | "proceedWith" | "ready" | "setCaution" | "setModel" | "start" | "startUnattended" | "wouldAsk">

/** The files' own judge (`Judge`): the server's one copy of the closed places and names. */
export interface StartFolders {
  /** Whether a session may work in this folder, by where it really leads. */
  verdict(folder: string, use: "session_folder"): Promise<{ open: true; real: string } | { open: false; why: Found; allowIn?: "files_and_folders" | "full_disk_access" }>
  /** The same of a real path, by its name and place alone. */
  judgeReal(real: string, use: "view"): { open: true } | { open: false; why: Found }
  /** Every place closed by where it is. */
  closedPlaces(): string[]
}

// ---- Accounts and providers

/** An account is a folder of the agent's own, chosen by the one variable the agent documents for it. Nothing here opens a file in it. */
export interface AccountHere {
  agent: Agent
  accountId: string
  /** The person's own name for it. */
  name: string
  folder: string
  /** The agent's usual folder, meant by not setting the variable. */
  usual: boolean
  /** Signed out and taken away; its conversations stay readable. */
  removed: boolean
  /** Not an account: the folder of a key for Anthropic, by the provider's id. */
  runsOn?: string
}
/** An account a start is given. `env` is empty for the usual folder. */
export type AccountStart = AccountHere & { env: Record<string, string> }
export type Ready = { ready: true } | { ready: false; says: string }

export interface Accounts {
  /** The account in use at this moment, or the one named; undefined when that one was removed or was never there. No way here changes which is in use. */
  startWith(agent: Agent, accountId?: string): AccountStart | undefined
  /** Every folder, those of removed accounts too. */
  folders(agent: Agent): AccountHere[]
  inUseId(agent: Agent): string
  /** Whether it is signed in, as far as the server knows. */
  ready(agent: Agent, accountId: string, given?: Given): Promise<Ready>
  /** Whether it stands at its allowance or its money (DESIGN §10.27). Undefined: not known. */
  atLimit(agent: Agent, accountId: string): boolean | undefined
  /** Whether Claude Code with that account's folder would ask whether to trust this folder, by its own record of what was trusted. Undefined: not known. */
  wouldAskTrust(accountId: string, folder: string): Promise<boolean | undefined>
  /** Claude Code's `permissions.deny` of the usual folder and of the one in use, nothing that allows. Null: they couldn't be read. */
  neverRules(): Promise<readonly string[] | null>
  /** The look every start goes past, taken beforehand. Undefined: it may start. */
  lastLook(start: { agent: Agent; program: string; folder: string; env: Record<string, string>; baseEnv: Record<string, string | undefined> }, given?: Given): Promise<{ says: string } | undefined>
  /** What a session of Claude Code goes with: the one place for every way to start one (DESIGN §10.37). Asked anew for each start and never kept. */
  given(asked: GivenAsked): Promise<Given | { no: "account_gone" | "entry_gone" | "not_made"; says: string }>
  /** What it inherits without what isn't its own, and what is added for Claude Code here with what it goes with over it. */
  clean(given: Given, base: Record<string, string | undefined>): Record<string, string | undefined>
  over(given: Given, added: Readonly<Record<string, string>>): Record<string, string>
  /** The address and key of an isolated session's door; null: that provider is gone. */
  inside(providerId: string): Record<string, string> | null
  /** One of the list of what Claude Code runs on. Null: it isn't in it. */
  entry(entryId: string): Entry | null
  /** What a start gets that names nothing: an account's id, or a provider's. */
  forNew(): string
}

/** What a session goes with, as the accounts made it. Handed on as it is: the terminals take no other. It holds a key. */
export interface Given {
  readonly entryId: string
  readonly name: string
  readonly providerId: string | null
  readonly account: AccountStart
  readonly settings: { readonly env: Readonly<Record<string, string>>; readonly helpers: Readonly<Record<string, string>> }
}
export interface GivenAsked {
  runsOn?: string | undefined
  accountId?: string | undefined
  providerId?: string | null | undefined
}
/** An entry, and who sees what is written there. */
export type Entry = RunsOnEntry & { sees: string; isSubscription: boolean }

export interface Provider {
  id: string
  name: string
  /** A session of it is paid for; a free model is the exception. */
  charges: boolean
  isFree(model: string | undefined): boolean
  /** In dollars per million tokens; null: free, or paid by the subscription. */
  price(model: string): { in: number; out: number } | null
}
export interface Providers {
  /** Null: not set up on this server. `subscription`, which is never asked for here, isn't one. */
  get(providerId: string): Provider | null
  /** What a provider is called, also one that isn't set up here or no longer is. Undefined: nobody here knows it. */
  nameOf(providerId: string): string | undefined
  /** Which provider a session uses from now on; the subscription: null. */
  uses(sessionId: string, providerId: string | null): Promise<void>
}

export interface Models {
  /** What an agent can begin with. */
  list(agent: Agent): ModelRef[]
  /** The agent's standard model at this moment; null: not known. */
  standard(agent: Agent): Promise<ModelRef | null>
  /** The choice "always go to the newest" as it stands now. */
  newestOn(): boolean
}

// ---- The isolated sessions' runner

export type WhoStarts = { kind: "device"; deviceId: string } | { kind: "schedule"; deviceId: string; scheduleId: string } | { kind: "session"; sessionId: string }
/** What a start asks for, as the request says it. */
export interface IsolatedAsk {
  agent: Agent
  /** The real folder. */
  folder: string
  readFolders: string[]
  writeFolders: string[]
  onCopy: boolean
  network: "home_network" | "internet_only" | "less"
  less?: SealedLess
  minutes?: number
  finish?: SealedFinish
  browser: boolean
  presetId?: string
  image?: "small" | "with_tools"
  providerId?: string
  /** How much its copy may write; absent: what the computer's owner set. */
  disk?: RoomSize
  by: WhoStarts
}
export interface WriteFolder {
  asked: string
  folder: string
  dev: number
  ino: number
}
/** What it comes to, worked out once: this is what the person says yes to, what is written down, and what every start of it is given. */
export interface IsolatedFacts {
  agent: Agent
  folder: string
  readFolders: string[]
  writeFolders: WriteFolder[]
  onCopy: boolean
  network: "home_network" | "internet_only" | "less"
  less?: SealedLess
  /** Every name it may reach; there exactly when `less.network` is `places`. */
  mayReach?: string[]
  /** Those of them that stand on none of the person's lists. */
  ownNames: string[]
  minutes?: number
  finish?: SealedFinish
  browser: boolean
  /** The preset's name as it was then. */
  preset?: string
  image?: "small" | "with_tools"
  providerId?: string
  /** What was chosen for this one; absent: what the computer's owner set, whatever that is at the time. */
  disk?: RoomSize
  /** Whose sign-in the agent inside can use: one kept in the box, or a key that stays outside. */
  signIn: "box" | "key_outside"
  /** What the one who starts it is to know beside what these facts say (DESIGN §10.24): whole sentences for the yes. */
  startSays?: string
  /** For one started by a command: its task as given, kept in its record. */
  task?: string
}
/** A refusal of the runner's, whole: passed on as it is, with the sentence and the field it chose. */
export type Refused = { refused: Refusal }
/** What the agent would ask before it works in there. */
export type StillAsked = { kind: "trust"; words: string } | { kind: "own_question"; title: string }

export interface ToWait {
  type: "session.pick_up" | "session.start"
  deviceId: string
  by: StartedBy
  /** The request as it was agreed, without its `confirmed`. */
  fields: Record<string, unknown>
  /** What it is to have, or has. */
  sessionId: string
  /** What the person said yes to, each question by its digest. */
  yes: string[]
  facts: IsolatedFacts
  /** The first words of what it is to do, or what it is called. */
  name: string
}
export type WaitedRequest = Pick<ToWait, "deviceId" | "fields" | "sessionId" | "type" | "yes"> & { may(): boolean }

export interface Runner {
  /** Whether a container could start so, as things really are: folders, names, lists, presets, room for copies. Nothing is made and nobody is asked. */
  weigh(ask: IsolatedAsk): Promise<{ facts: IsolatedFacts } | Refused>
  /** Its record, judged for going back into it: the same reach, the same copy. */
  weighAgain(record: SealedFile): Promise<{ facts: IsolatedFacts } | Refused>
  /** By the real folder, also of a copy. Null: nothing. */
  stillAsked(folder: string): Promise<StillAsked | null>
  /** The person's yes to these words about this folder, for isolated sessions of this project only. `deviceId`: whose yes it is. */
  trusts(folder: string, words: string, deviceId: string): Promise<void>
  /** A copy for this session to work on, made after every yes. */
  makeCopy(o: { sessionId: string; folder: string; signal: AbortSignal; disk?: RoomSize | undefined }): Promise<{ folder: string; copy: SealedCopy } | Refused>
  /** The start came to nothing: its copy goes. */
  dropCopy(sessionId: string): Promise<void>
  /** Whether one that was to reach this far may now (DESIGN §10.32): the refusal, or null. */
  reachesNow(network: "maker_only" | "places" | "internet_only" | "home_network"): Refused | null
  /** Whether there would be memory for one more now, and nobody waits for it before. */
  hasMemory(): boolean
  /** Memory for one more, looked at and taken in one step before anything of it is made (DESIGN §10.34); null: there isn't enough now, or others wait for it already. `free`: it runs, or won't. */
  memory(sessionId: string): { free(): void } | null
  /** A device's start or picking up for which there wasn't enough: it stands in the line from now on, and begins by itself. */
  waitForMemory(w: ToWait): Promise<{ waitId: string } | Refused>
  /** Under which id a session waits in the line; undefined: it doesn't. */
  waitsAs(sessionId: string): string | undefined
  /** Makes the container ready as the record says. `folder`: where it works, the copy where there is one. */
  prepare(o: { record: SealedFile; facts: IsolatedFacts; claudeArgs: string[]; never: readonly string[]; env: Record<string, string> }): Promise<
    | { agent: "claude_code"; program: string; args: string[]; env: Record<string, string> }
    | { agent: "codex"; session: string }
    | Refused
  >
  /** The session's terminal is over, whatever ended it: its container goes. `person`: a person ended it, and it says so. */
  over(sessionId: string, person?: boolean): Promise<void>
  /** Which conversation the agent in this session's container has now: another once it was cleared. No process file of this computer says so. */
  runs(sessionId: string): Promise<string | undefined>
  /** The same container holds another conversation now (cleared, copied). */
  follow(from: string, to: string): Promise<void>
}

// ---- "Always": helpers become isolated sessions

export interface Always {
  on(): boolean
  /** What Claude Code is told of the go-between `nebrio-runner`; its one tool is this part's to give. */
  runner(): { description: string; prompt: string }
}

// ---- What the host hands in

/** Problems for the owner's log: fixed words and ids only, never what somebody wrote. */
export type Problem =
  | { kind: "start_failed"; agent: Agent; why: string }
  | { kind: "not_known"; request: string; why: string }
  | { kind: "store_failed"; what: string }
  | { kind: "schedule_failed"; why: string }

export interface SchedulesOptions {
  /** `core.picture.setSchedules`; `lost`: how many were in a list that was found damaged (0: it can't be told). */
  publish(all: Schedule[], lost?: number): void
  /** The ids of the paired devices; null while they aren't known. */
  devices(): readonly string[] | null
  /** Whether a file that goes with a message is still there. */
  fileThere(file: { kind: string; uploadId?: string; path?: string }): Promise<boolean>
}

export interface StartsOptions {
  clock: Clock
  timer: Timer
  /** They start Claude Code only with what the accounts gave for it (`given`). */
  terminals: Omit<TerminalsServer, "start"> & { start(req: StartRequest & { given?: Given; inContainer?: true }): ReturnType<TerminalsServer["start"]> }
  sessions: Sessions
  storage: Storage
  desk: DeskHere
  /** What the typist asks of the conversations before and after it types. */
  conversation: ConversationLook
  /** Where a session went back, for every reading of its file. */
  wentBack?: WentBack
  /** Codex's server, or null where Codex isn't in use. */
  codex(): Codex | null
  /** News to every connection (`core.tell`). */
  tell(news: NewsEvent): void
  claude: {
    /** The program to run. Tests run a stand-in through Node. */
    program: string
    argsBefore?: string[]
    env?: Record<string, string>
  }
  /** A folder of the server's own (0700) for what is handed to agents and for what is known of each start. */
  privateDir: string
  home: string
  computerName(): string
  folders: StartFolders
  accounts: Accounts
  providers: Providers
  models: Models
  /** Null: no isolated session can run here; `says` why. */
  isolated: { runner: Runner } | { runner: null; says: string }
  always: Always
  schedules: SchedulesOptions
  /** What a session that doesn't ask could lose or give away in this folder on this computer, found within 2 s; what wasn't is named in it. */
  atStake?(folder: string): Promise<Omit<AtStake, "safer">>
  deviceName(deviceId: string): string | undefined
  /** The agent would run with full rights over the computer. */
  asRoot(): boolean
  /** What agents inherit: the server's own environment. */
  serverEnv: Readonly<Record<string, string | undefined>>
  report?(p: Problem): void
  timing?: Partial<Timing>
}
