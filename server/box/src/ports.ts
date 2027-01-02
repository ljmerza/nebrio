/**
 * What the box needs of the others, each as narrow as its use, and what it reaches the computer through: every call to Docker, the clock and timer, the owner's log (fixed words only), and the one
 * service that says the home's public address. Nothing is decided here.
 */
import { execFile, spawn } from "node:child_process"
import { request as httpsRequest } from "node:https"
import { isIP } from "node:net"
import type { LeftWork, Refusal, refuse, SealedCopy, SealedFinish, SealedLess, SessionSummary, StartedBy } from "../../codec/src/index.ts"
import type { SealedImageWord } from "../../../contract/ts/reach.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"
import type { LockedPackage } from "../../files/src/work/types.ts"
import type { SealedFile } from "../../../contract/ts/storage.ts"
import type { Json } from "./util.ts"
import type { Rule } from "./door/maker.ts"
import type { ProjectCode } from "./door/registries.ts"
import type { From } from "./package-fetch.ts"
import type { Refused } from "./refused.ts"
import { HOME_ADDRESS_MS } from "./values.ts"

// ---------------------------------------------------------------------------------------------------------------------
// Docker

export interface DockerResult {
  code: number
  stdout: string
  stderr: string
  /** The docker program itself isn't there. */
  missing?: boolean
  /** It took longer than it was given, and was ended. */
  late?: boolean
}

/**
 * Every call this server makes to Docker. Never through a shell; the arguments are the whole command after `docker`.
 * Values that must stay secret are never in `args` (they go by name, from the environment of the terminal's own
 * `docker exec`, which the terminal runs, not this port).
 */
/** `signal` ends a call that goes on by itself, as `docker events` does. */
export type DockerPort = (args: string[], o?: { timeoutMs?: number; onLine?: (line: string) => void; signal?: AbortSignal }) => Promise<DockerResult>

/** Whether this is no answer of Docker's at all: its command waited in vain, or couldn't reach it. What Docker itself refuses is an answer. */
export const noAnswer = (r: DockerResult): boolean =>
  r.late === true || (r.code !== 0 && /cannot connect to the docker daemon|is the docker daemon running|error during connect|context deadline exceeded/i.test(r.stderr))

/** The real Docker command line. Never used by the tests; Docker isn't looked for here. */
export function realDocker(program = "docker"): DockerPort {
  return (args, o = {}) =>
    new Promise((resolve) => {
      // Only what Docker's command line needs to find its daemon: never the server's whole environment.
      const env: Record<string, string> = {}
      for (const k of ["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONFIG", "DOCKER_CONTEXT", "XDG_RUNTIME_DIR"]) {
        const v = process.env[k]
        if (typeof v === "string") env[k] = v
      }
      if (o.onLine) {
        // The new builder prints its steps as lines only when asked to.
        runLines(program, args, { ...env, BUILDKIT_PROGRESS: "plain" }, o.timeoutMs ?? 60_000, o.onLine, resolve, o.signal)
        return
      }
      execFile(program, args, { timeout: o.timeoutMs ?? 60_000, maxBuffer: PRINTED_MAX, env }, (err, stdout, stderr) => {
        const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0
        resolve({ code, stdout: String(stdout), stderr: String(stderr), ...((err as { code?: unknown } | null)?.code === "ENOENT" ? { missing: true } : {}), ...((err as { killed?: boolean } | null)?.killed === true ? { late: true } : {}) })
      })
    })
}

/** Of what a program prints: a line, and the end of it all, where its reason stands. */
const LINE_MAX = 4096
const TAIL_MAX = 64 * 1024
/** Everything Docker says of all its containers and images is a few MB on a busy computer. */
const PRINTED_MAX = 16 * 1024 * 1024

/** Runs a program and passes on each line it prints as it comes; the last of what it printed is in the answer. */
function runLines(program: string, args: string[], env: Record<string, string>, timeoutMs: number, onLine: (l: string) => void, done: (r: DockerResult) => void, signal?: AbortSignal): void {
  const child = spawn(program, args, { env, stdio: ["ignore", "pipe", "pipe"] })
  const tails = { stdout: "", stderr: "" }
  const line = (l: string) => {
    try {
      onLine(l)
    } catch {
      /* the listener's own trouble */
    }
  }
  for (const k of ["stdout", "stderr"] as const) {
    let rest = ""
    child[k].setEncoding("utf8")
    child[k].on("data", (d: string) => {
      tails[k] = (tails[k] + d).slice(-TAIL_MAX)
      const parts = (rest + d).split(/\r?\n/)
      rest = parts.pop()!.slice(0, LINE_MAX)
      for (const p of parts) line(p.slice(0, LINE_MAX))
    })
    child[k].on("end", () => {
      if (rest) line(rest)
    })
  }
  const late = setTimeout(() => child.kill("SIGTERM"), timeoutMs)
  const stop = () => void child.kill("SIGTERM")
  if (signal?.aborted) stop()
  signal?.addEventListener("abort", stop, { once: true })
  let answered = false
  const end = (r: DockerResult) => {
    clearTimeout(late)
    signal?.removeEventListener("abort", stop)
    if (!answered) done(r)
    answered = true
  }
  child.on("error", (e) => end({ code: 1, stdout: "", stderr: "", ...((e as { code?: unknown }).code === "ENOENT" ? { missing: true } : {}) }))
  child.on("close", (code) => end({ code: code ?? 1, ...tails }))
}

// ---------------------------------------------------------------------------------------------------------------------
// Time

export interface Clock {
  now(): number
}
export interface Timer {
  /** Runs `fn` once, `ms` from now; what comes back calls it off. The process may end before. */
  after(ms: number, fn: () => void): () => void
  /** Runs `fn` again and again, `ms` apart, until what comes back is called. The process may end before. */
  every(ms: number, fn: () => void): () => void
}
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------------------------------------------------------------
// The owner's log: fixed words, kinds and counts. Never a path, a value, a key or anything Docker or the session said.

type Cause = Parameters<typeof refuse>[0]
export type SealedProblem =
  | { kind: "docker_failed"; step: DockerStep }
  | { kind: "start_refused"; why: Cause }
  | { kind: "hook_refused"; why: "path" | "key" | "size" | "json" | "session" | "asks" | "forward" }
  | { kind: "end_check"; setAside: number; stripped: number }
  | { kind: "end_check_failed"; step: "stop" | "patch" | "check" | "look" | "record" | "remove" }
  /** The look at what a session left: how many findings, and whether it saw everything. */
  | { kind: "end_look"; findings: number; ended: "whole" | "time" | "too_many_files" | "unreadable" }
  | { kind: "swept"; containers: number; runs: number; volumes: number }
  | { kind: "taken_back"; runs: number }
  | { kind: "image_built"; bytes?: number }
  /** What this version of the agent asks at its first start isn't known here. */
  | { kind: "first_questions_unknown"; version?: string }
  /** Something about a copy that is tried again: making its record, taking it away. */
  | { kind: "copy_failed"; step: "record" | "remove" }
  /** The daily look at old copies: how many were looked at, how many went, and what that freed. */
  | { kind: "old_copies"; looked: number; went: number; bytes: number }
  /** Copies a person threw away together: how many went, and how many stayed as their work wasn't back. */
  | { kind: "copies_thrown_away"; went: number; left: number; bytes: number }
  /** Unpacked packages taken out of an ended copy (`node_modules` and the like). */
  | { kind: "tool_folders"; went: number }
  /** Packages fetched for one session: how many are kept now, and how many didn't come as asked for. */
  | { kind: "packages_fetched"; kept: number; failed: number }
  /** A kept package wasn't what its name says; it was deleted. Or the list of them was, and was made anew. */
  | { kind: "package_damaged" }
  | { kind: "packages_list_remade" }
  /** A start whose network wasn't as it must be, and what was wrong. */
  | { kind: "not_shut"; wrong: "network" | "rights" | "folders" | "image" | "way_out" | "sockets" | "door" | "no_answer" | "address" | "not_counted" }
  /** One that ran was ended, as its network or its container wasn't what was checked any more. */
  | { kind: "isolated_broke" }
  /** The door refused a request of an isolated session to its maker: the rule, never what was in it. Told at the first,
   *  the tenth, the hundredth time of a session. */
  | { kind: "maker_refused"; rule: Rule; times: number }
  | { kind: "room"; why: "room_used_up" | "computer_full" | "not_counted" | "sign_in_large" }
  /** A program of a session's was ended for want of memory; which one is the session's own affair. */
  | { kind: "memory_stop"; times: number }
  /** The disk refused what had to be kept; what was asked wasn't done, or is told again. */
  | { kind: "not_written"; what: "turned_calls" | "sealed_line" | "record" }

export type DockerStep =
  | "info" | "image" | "build" | "run" | "ready" | "inspect" | "remove" | "kill" | "list" | "volumes"

export type Report = (p: SealedProblem) => void

// ---------------------------------------------------------------------------------------------------------------------
// The home's public address

/** The one service asked: its documented and only purpose is to answer this. A name for each family. */
export const ADDRESS_SERVICE = { 4: "https://api.ipify.org/", 6: "https://api6.ipify.org/" } as const
/** An address has 39 letters at most. */
const ANSWER_MAX = 64

/** What the service answers in this family: one plain request that carries no header but the host. Null: no answer, or not an address. */
export function lookupPublicAddress(family: 4 | 6, o: { url?: string; timeoutMs?: number; ca?: string } = {}): Promise<string | null> {
  return new Promise((resolve) => {
    // The whole of it is limited, not only a silence in it.
    const late = setTimeout(() => end(null), o.timeoutMs ?? HOME_ADDRESS_MS)
    const end = (v: string | null): void => {
      clearTimeout(late)
      resolve(v)
      req.destroy()
    }
    const req = httpsRequest(o.url ?? ADDRESS_SERVICE[family], { method: "GET", family, agent: false, ...(o.ca !== undefined ? { ca: o.ca } : {}) }, (res) => {
      let body = ""
      res.setEncoding("utf8")
      res.on("data", (d: string) => {
        body += d
        if (body.length > ANSWER_MAX) end(null)
      })
      res.on("end", () => end(res.statusCode === 200 && isIP(body.trim()) === family ? body.trim() : null))
      res.on("error", () => end(null))
    })
    // Node adds this one by itself.
    req.removeHeader("connection")
    req.on("error", () => end(null))
    req.end()
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// The accounts: a program as the host names it, and whose sign-in a folder holds

export type AgentName = "claude_code" | "codex"
export interface Program {
  command: string
  argsBefore?: string[]
}
/** The variables that say with which of an agent's folders its program runs. */
export type FolderEnv = Record<string, string>
/** What an agent answers when it is asked whose account it has. `whose` is covered in half already. */
export type Answer =
  | { kind: "signed_in"; whose?: string; plan?: string; endsAt?: number }
  | { kind: "signed_out" }
  | { kind: "not_known"; says: string }

// ---------------------------------------------------------------------------------------------------------------------
// The starting piece: what a start asks for and comes to, and what it calls the box with (`Runner`)

export type WhoStarts = { kind: "device"; deviceId: string } | { kind: "schedule"; deviceId: string; scheduleId: string } | { kind: "session"; sessionId: string }
/** What a start asks for, as the request says it. */
export interface IsolatedAsk {
  agent: AgentName
  /** The real folder. */
  folder: string
  readFolders: string[]
  writeFolders: string[]
  onCopy: boolean
  network: "internet_only" | "home_network" | "less"
  less?: SealedLess
  minutes?: number
  finish?: SealedFinish
  browser: boolean
  presetId?: string
  image?: "with_tools" | "small"
  /** What this one may write to the disk; left out: as all of them. */
  disk?: RoomSize
  providerId?: string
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
  agent: AgentName
  folder: string
  readFolders: string[]
  writeFolders: WriteFolder[]
  onCopy: boolean
  network: "internet_only" | "home_network" | "less"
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
  image?: "with_tools" | "small"
  disk?: RoomSize
  /** The project's settings it runs without, by name. */
  heldOff?: string[]
  providerId?: string
  /** Whose sign-in the agent inside can use: one kept in the box, or a key that stays outside. */
  signIn: "box" | "key_outside"
  /** What is to be said in the yes beside what these facts say (DESIGN §10.24). */
  startSays?: string
  /** For one started by a command: its task as given, kept in its record. */
  task?: string
}
/** What the agent would ask before it works in there. */
export type StillAsked = { kind: "trust"; words: string } | { kind: "own_question"; title: string }

export interface ToWait {
  type: "session.start" | "session.pick_up"
  deviceId: string
  by: StartedBy
  fields: Record<string, unknown>
  sessionId: string
  yes: string[]
  facts: IsolatedFacts
  /** The first words of what it is to do, or what it is called. */
  name: string
}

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
  reachesNow(network: Reach): Refused | null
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

/** A request of a device's that waited in the line for memory, as it was agreed. */
export interface WaitedRequest {
  type: "session.start" | "session.pick_up"
  deviceId: string
  fields: Record<string, unknown>
  /** What it is to have, or has. */
  sessionId: string
  /** What the person said yes to, as `yesTo` makes it of each question. */
  yes: string[]
  may(): boolean
}
export type WaitedEnd = { ok: true; sessionId: string } | { ok: false; refused: Refusal; withdrawn?: boolean }

export interface StartsHere {
  /** One that waited begins, judged by what is so now. A question that wasn't agreed to then ends it. */
  startWaited(w: WaitedRequest): Promise<WaitedEnd>
  /** The one way for a session nobody is at. */
  startIsolated(s: {
    facts: IsolatedFacts
    model?: string
    effort?: string
    helperType?: string
    deviceId: string
    by: StartedBy
    first: { messageId: string; text: string; attachments: [] }
    may(): boolean
  }): Promise<{ ok: true; sessionId: string } | { ok: false; reply: { refused: Refusal }; withdrawn?: boolean }>
}

// ---------------------------------------------------------------------------------------------------------------------
// What stands above the box (`server/isolated`): who may choose what, copies, packages, when one is done

export type Reach = "maker_only" | "places" | "internet_only" | "home_network"
/** A choice that isn't theirs, or can't be. */
export interface ChoiceRefused {
  ok: false
  cause: "internet_off" | "not_yours_to_choose" | "invalid" | "forbidden"
  says: string
  field?: "noInternet" | "sealed.network" | "sealed.disk" | "sealed.less" | "sealed.less.places" | "sealed.presetId" | "sealed.minutes" | "sealed.browser" | "sealed.image" | "providerId"
}
/** What a start may do, judged: as it is asked for, or as a preset has it. */
export interface Allowed {
  ok: true
  reach: Reach
  /** There when it takes something away, as `sealed.less` says it. */
  less?: SealedLess
  /** With `places`: every name it may reach, and those of them from a list. */
  mayReach?: string[]
  onLists?: string[]
  readFolders: string[]
  onCopy: boolean
  /** Left out: a device's start without an end by time. */
  minutes?: number
  finish: SealedFinish
  browser: boolean
  /** Left out: nothing was said, and it is `with_tools`. */
  image?: SealedImageWord
  disk?: RoomSize
  preset?: { id: string; name: string }
  /** What it runs on, when that isn't the isolated sessions' own sign-in. */
  providerId?: string
}
export interface ChoosingHere {
  /** Whether a session may reach this far now, whatever it was given when it began: the one place that decides that (SAFETY TS-153). Null: it may. */
  reachesNow(reach: Reach): ChoiceRefused | null
  /** The one judge of who may choose what. */
  mayAsk(ask: IsolatedAsk): Promise<Allowed | ChoiceRefused>
  /** Where the project's code is kept, when that place is among these. */
  codeAmong(folder: string, names: readonly string[]): Promise<ProjectCode | null>
  /** The first of these places that leads into the home network, another private one or to this computer. */
  atHome(names: readonly string[]): Promise<string | undefined>
}

/** The copies sessions work on. `keep`: the id of the session one was made for. */
export interface CopiesHere {
  /** Why no copy can be made of this folder; null: one could be. */
  wouldRefuse(folder: string): Promise<{ refused: Refusal } | null>
  /** Whose copy this record's session works on; undefined: on none. */
  keepOf(rec: Pick<Readonly<SealedFile>, "copy" | "writeFolder"> | undefined): string | undefined
  rootOf(keep: string): string
  drop(sessionId: string): Promise<void>
  held(keep: string): boolean
  under(keep: string): "brought" | "pushed" | null
  noted(sessionId: string): Promise<void>
  began(sessionId: string, keep: string): Promise<void>
  left(sessionId: string): Promise<{ leftWork: LeftWork; patchSha256?: string } | null>
  ended(keep: string): Promise<void>
  settle(): Promise<void>
}

type LockedFile = LockedPackage["files"][number]
/** One session's packages, of those kept. */
export interface SessionPackagesHere {
  readonly locked: readonly LockedPackage[]
  /** Told after each that came into its folder. */
  given: ((from: From, count: number, bytes: number) => void) | null
  /** Which of a package's files can be given now. */
  files(p: LockedPackage): LockedFile[]
  fileName(f: LockedFile): string | undefined
  /** One of its own files to be handed out, its sum looked at once more. */
  open(p: LockedPackage, f: LockedFile): Promise<{ handle: import("node:fs").promises.FileHandle; bytes: number } | null>
  /** Everything its list names goes in, fetched where it may be. */
  fill(): Promise<void>
  stop(): void
}
export interface PackagesHere {
  session(id: string, locked: readonly LockedPackage[], reaches: readonly string[]): SessionPackagesHere
  viewOf(id: string): string
  over(id: string): void
  keepOnly(ids: Iterable<string>): void
}

/** When a session is done: some minutes after its last word, when nothing is open. */
export interface FinishHere {
  /** When it ends by itself, unless something begins again. */
  readonly at: number | undefined
  /** Since when nothing of it is open; undefined: something is. */
  readonly restsSince: number | undefined
  /** Whether that is so long by now, looked at in this moment. */
  restsFor(ms: number): boolean
  /** A hook of the session or of a helper in it. */
  hook(ev: Json): void
  /** Words are about to be handed to it; and: they didn't get there. */
  coming(): void
  notComing(): void
  /** Its last words were read; something of it was seen to go on. */
  spoke(): void
  works(): void
  look(): void
  stop(): void
}
export type MakeFinish = (o: {
  clock: Clock
  timer: Timer
  finish: SealedFinish
  /** What the server knows to be open that isn't on its card. */
  alsoOpen(): boolean
  card(): SessionSummary | undefined
  /** `at` changed. */
  changed(): void
  /** It is done: it is ended now. */
  over(): void
}) => FinishHere
