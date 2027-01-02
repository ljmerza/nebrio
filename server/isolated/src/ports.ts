/** What the isolated sessions are handed: the pieces they stand on by their own types, the rest by what is needed of them. No path or port of this computer is named here. */
import type { Ask, AskReply, IsolatedChoices, OwnAnswers, SealedLineState } from "../../codec/src/index.ts"
import type { WorkJobs, ProtectedAtStart } from "../../files/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import type { BoxHanded, PictureOfBox, StorageOfBox } from "../../box/src/options.ts"
import type { FetchTimes } from "../../box/src/package-fetch.ts"
import type { CopyLimits } from "./copies.ts"
import type { KeptTimes } from "./kept.ts"

/** What a session does, as the watcher and the asks tell it. Its text is the agent's own and is guarded here. */
export type CommandNews =
  | { kind: "step"; text: string }
  | { kind: "waiting"; for: "agent" | "answer" | "limit" | "container" | "own_question" }
  /** An ask opened, of any kind; only a question can be answered by a command. */
  | { kind: "question"; ask: Ask }
  | { kind: "settled"; askId: string }
  /** Its turn is done, with the whole of what it said last. */
  | { kind: "said"; text: string }
  /** The agent ended with an error, or someone stopped it from a device. */
  | { kind: "failed" }
  | { kind: "stopped" }
export type Did = { ok: true } | { ok: false; says: string }
/** What a session a command started says and asks, and the answers to it: the host joins this to its own asks and watcher. */
export interface Talk {
  watch(sessionId: string, on: (n: CommandNews) => void): () => void
  tell(sessionId: string, words: string): Promise<Did>
  /** Answers the open question `askId` of this session, as the owner's own answer. */
  answer(sessionId: string, askId: string, reply: Extract<AskReply, { kind: "answer" }>): Promise<Did>
}

/** The live core's picture of everything, as far as the two halves write in it. */
export interface PictureHere extends PictureOfBox {
  setSealedLine(line: SealedLineState): void
  setIsolatedChoices(choices: IsolatedChoices, changedBy?: string): void
  setIsolatedAnswers(answers: OwnAnswers[], changedBy?: string): void
}
export type StorageHere = StorageOfBox & Pick<ServerStorage, "isolatedChoices" | "sealedLine" | "turnedCalls">

export interface SealedOptions extends BoxHanded {
  storage: StorageHere
  files: { work: WorkJobs; protectedListOf(repository: string): Promise<ProtectedAtStart> }
  picture: PictureHere
  talk: Talk
  /** Whether an agent that asked is still there though no session of that id is known: one that runs outside any session here. */
  askerThere(sessionId: string): boolean
  /** A setting was changed by a message or a command of this part: every device is told of the settings as they are now. */
  settingsChanged(byDevice?: string): void
  /** The version of Claude Code on this computer; undefined: it isn't known. */
  claudeVersion?(): string | undefined
  /** Why the person's settings of Claude Code can't take the gate of "always" now, in a sentence that names the file; null: they can. */
  gateRefusal?(): Promise<string | null>
  /** The whole of what a session said last, from its conversation; undefined: it said nothing, or that can't be read. */
  lastSaid(sessionId: string): Promise<string | undefined>
  /** The port of this computer on which the agents' hooks are heard, for the sentence that says what is written into the person's settings. */
  hookPort: number

  // ---- What tests stand in for
  copyLimits?: Partial<CopyLimits>
  keptTimes?: Partial<KeptTimes & FetchTimes & { locksMs: number }>
  mostPackageBytes?: number
}
