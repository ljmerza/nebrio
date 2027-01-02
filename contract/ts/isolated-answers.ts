/**
 * What the agent asks for itself before it works in an isolated session, and what the person answered (DESIGN.md §10.24):
 * its welcome, whether it may work without asking in there, and whether a folder is trusted. The program answers none of it on its own. The
 * app's side is `nebrio.model.sealed` (`IsolatedAnswers.kt`). Feature `isolated_answers`.
 */
import { obj, str, int, open, arr, lit, union, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAgent, readAt, type AgentKind, type At } from "./common.ts"
import { readStartedBy, type StartedBy } from "./sealed.ts"

/** `welcome`: its first page, with the look to choose and its notes on safety. `works_unasked`: that it works without asking in there. */
export const ownQuestions = ["welcome", "works_unasked"] as const
export type OwnQuestionWord = (typeof ownQuestions)[number]

export interface OwnQuestionAsked {
  question: OwnQuestionWord | Unlisted
  /** The program's sentence above it: what a yes does, and where it holds. */
  says: string
  /** The agent's own words, whole, as the version that runs in there (the computer's own) has them. */
  words: string
  /** What there is to choose, where a yes isn't all (the look). The first is the agent's own first one. */
  choices?: { id: string; label: string }[]
  /** Binds an answer to what was asked: the SHA-256 (hex) over `question`, "\n", `words`, and then for every choice "\n", id, tab, label. */
  digest: string
  /** Absent: not answered, or the words are others since then. No isolated session of this agent starts before. */
  answered?: { at: At; by: StartedBy | Unrecognised<string>; choice?: string }
}
export const readOwnQuestionAsked: Reader<OwnQuestionAsked> = obj(
  { question: open(ownQuestions), says: str({ max: 500 }), words: str({ min: 1, max: 8000 }), digest: str({ min: 64, max: 64 }) },
  {
    choices: arr(obj({ id: str({ min: 1, max: 40 }), label: str({ min: 1, max: 200 }) }), { max: 20 }),
    answered: obj({ at: readAt, by: readStartedBy }, { choice: str({ min: 1, max: 40 }) }),
  },
) as Reader<OwnQuestionAsked>

/** A project's folder the person trusts for isolated sessions, and for nothing else. */
export interface TrustedFolder {
  folder: string
  at: At
  by: StartedBy | Unrecognised<string>
}

/** One agent's questions on this server (`snapshot.isolatedAnswers`, `isolated_answers_changed`). */
export interface OwnAnswers {
  agent: AgentKind | Unlisted
  /** The version of the agent these words are from. */
  version?: string
  /** In the order they are to be shown. Empty: this version asks nothing the program knows how to answer; it asks in its terminal. */
  questions: OwnQuestionAsked[]
  /** The last answered first, at most 100; `foldersTotal` counts all. */
  folders: TrustedFolder[]
  foldersTotal: number
}
export const readOwnAnswers: Reader<OwnAnswers> = obj(
  {
    agent: readAgent,
    questions: arr(readOwnQuestionAsked, { max: 10 }),
    folders: arr(obj({ folder: str({ max: 4096 }), at: readAt, by: readStartedBy }), { max: 100 }),
    foldersTotal: int({ min: 0 }),
  },
  { version: str({ max: 40 }) },
) as Reader<OwnAnswers>

/** What `isolated_answers.take_back` takes back. Sessions that run keep what they began with. */
export type Withdraw = { kind: "question"; question: OwnQuestionWord } | { kind: "folder"; folder: string } | { kind: "all_folders" }
export const readTakeBack: Reader<Withdraw | Unrecognised<string>> = union("kind", {
  question: obj({ kind: lit("question"), question: open(ownQuestions) }),
  folder: obj({ kind: lit("folder"), folder: str({ min: 1, max: 4096 }) }),
  all_folders: obj({ kind: lit("all_folders") }),
} as never)
