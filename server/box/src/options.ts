/** What the box is handed: the pieces it stands on by their own types, the rest by what it needs of them. No path or port of this computer is named here. */
import type { SealedStatus } from "../../codec/src/index.ts"
import type { WorkJobs } from "../../files/src/index.ts"
import type { Watcher } from "../../sessions/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import type { DoorNet } from "./door/door.ts"
import type { FirstQuestions } from "./first-questions.ts"
import type { FolderJudge } from "./folders.ts"
import type { AskGit } from "./git-person.ts"
import type { TomlReader } from "./leads-away.ts"
import type { LookLimits } from "./look.ts"
import type { GroupMemory, MemoryHere } from "./memory.ts"
import type { AskCounter } from "./own-count.ts"
import type { RoomNumbers, StatFs } from "./room.ts"
import type { Answer, Clock, DockerPort, Report, StartsHere, Timer } from "./ports.ts"

/** The live core's picture of everything, as far as the box writes in it. */
export interface PictureOfBox {
  setSealedStatus(status: SealedStatus): void
}
export type SessionsHere = Pick<Watcher, "get" | "part" | "startedBy" | "movedTo">
export type StorageOfBox = Pick<ServerStorage, "folder" | "files" | "settings" | "isolatedAnswers" | "isolatedSessions" | "identity">

export interface BoxHanded {
  clock: Clock
  timer: Timer
  report?: Report
  storage: StorageOfBox
  /** The files piece: its judge, its jobs on repositories, and what a project says no session may change. */
  judge: FolderJudge
  files: { work: Pick<WorkJobs, "packages" | "read"> }
  sessions: SessionsHere
  picture: PictureOfBox
  /** Words typed into a session that a command started. */
  talk: { tell(sessionId: string, words: string): Promise<{ ok: boolean }> }
  /** The starting piece's one way for a session nobody is at. It is made after this one, so it is asked for each time. */
  starts(): StartsHere
  /** The settings an ordinary session of Claude Code gets from this server, with its hooks; null while there are none. */
  claudeSettings(): Record<string, unknown> | null
  /** Whether this id is that of a session outside this server's isolated ones. */
  knownElsewhere(sessionId: string): boolean
  /** Whether the terminal of this isolated session is still there, after the server started again: without it nobody is at its agent any more. */
  terminalThere(sessionId: string): boolean
  /** The key of the person's own a session's provider has, for one that is taken up again; null: none is there. */
  providerEnv(sessionId: string): Record<string, string> | null
  /** A provider's name, for a sentence. */
  providerName?(providerId: string): string | undefined
  /** What a command's `--on` names in the list of what Claude Code runs on (PROTOCOL §11.21). `cannot`: why it is nothing for an isolated session. `costs`: what a yes is needed for. */
  entryNamed?(said: string): { providerId: string; costs?: string } | { cannot: string }
  deviceName(deviceId: string): string | undefined
  serverName(): string
  /** Words for the owner, told on every device. */
  tellOwner(says: string): void
  /** Every port the server itself listens on, tried from inside before the first word of a session. */
  serverPorts: readonly number[]

  // ---- This computer
  /** What Claude Code says of its sign-in, as the accounts read it; undefined: it can't be read. */
  readAnswer(stdout: string): Answer | undefined
  /** Claude Code's program, a real file; null: it isn't installed. */
  claudeProgram: string | null
  /** The program Codex's maker ships as one file that runs by itself; null: Codex can't be started isolated. */
  codexProgram?: string | null
  /** Where an organisation's rules for Codex lie. Left out: `/etc/codex`. */
  codexRules?: string
  /** Reads Codex's settings (`config.toml`). */
  toml: TomlReader
  /** An organisation's settings of Claude Code; what lies in `managed-settings.d` beside it holds too. */
  managedSettings?: string
  /** Claude Code's own folder and the file beside it. */
  claudeDir: string
  claudeJson: string
  home: string
  /** Folders of the agents' (each account's) and of the server's, which no isolated session may see. */
  agentFolders: readonly string[]
  serverFolders: readonly string[]
  docker: DockerPort
  /** What a session's terminal runs. */
  dockerProgram?: string

  // ---- What tests stand in for
  platform?: string
  /** The server itself runs in a container: there is none to be had beside it, so nothing of this is possible and no container program is asked. */
  inContainer?: boolean
  uid?: number
  gid?: number
  pathDirs?: string[]
  mountinfo?: () => string
  /** This computer's addresses in both families, with the networks only it has; null: they can't be read. */
  ownAddresses?: () => string[] | null
  lookupHome?: (family: 4 | 6) => Promise<string | null>
  net?: DoorNet
  git?: AskGit
  statfs?: StatFs
  room?: Partial<RoomNumbers>
  /** Asks the counter beside a session for a count. */
  askCounter?: AskCounter
  /** This computer's memory; null: it can't be read. */
  memory?: () => MemoryHere | null
  /** Where the processes of this computer are read. */
  proc?: string
  /** What the kernel's group of a container's first program says. */
  groupMemory?: (pid: number) => GroupMemory | null
  look?: Partial<LookLimits>
  keptTimes?: { locksMs?: number }
  /** Reads what the agent asks off its screen, in this image. Left out: image/ask.py does, in a container of its own. */
  readQuestions?: (image: string) => Promise<FirstQuestions | "cannot_run" | null>
  imageSource?: string
  /** Where a short folder for the sockets is made when the state folder is too deep for one. */
  socketBase?: string
  /** What the turn at the maker's sign-in goes by: a clock that only goes forward. */
  turnClock?: () => number
  /** The load others make, and the processors there are. */
  load?: () => number
  cpus?: number
  /** Whether a process of this computer still runs. */
  alive?: (pid: number) => boolean
  /** The interfaces of a process's network, as this computer's kernel lists them. */
  devOf?: (pid: number) => string | null
  /** Whether a session without the whole internet may have a browser: only once it was seen to run where no Unix socket can be made. */
  browserWhenShut?: boolean
  /** How often running sessions are gone through. */
  tickMs?: number
}
