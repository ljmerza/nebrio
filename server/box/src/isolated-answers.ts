/**
 * What the version of the agent in use asks for itself before it works in an isolated session, and what of it the person answered (DESIGN §10.24,
 * PROTOCOL §11.15, SAFETY TS-103 to TS-105, TS-114): who may start one now, what is still to be asked, and what a new folder of the agent's is
 * told. The answers are the storage's (`isolated-answers.json`), each for the very words that were seen. Only a device's own handlers put one
 * there (`give`, `trust`); nothing answers by default, by waiting or by command.
 */
import { createHash } from "node:crypto"
import type { OwnAnswers, OwnQuestionWord, TrustedFolder } from "../../../contract/ts/isolated-answers.ts"
import type { TrustQuestion } from "../../../contract/ts/common.ts"
import type { ChangeAnswer, IsolatedAnswersStore } from "../../storage/src/index.ts"
import { firstQuestionsFrom, trustWords, type FirstQuestion, type FirstQuestions } from "./first-questions.ts"
import { readJsonSmall, writePrivate } from "./util.ts"
import { SAYS } from "./words.ts"

/** The one agent that is known to ask. */
export const ASKING = "claude_code"
/** As many as the contract carries. */
const FOLDERS_SHOWN = 100
/** The kept words: two questions of at most 8,000 characters. */
const KEPT_BYTES = 1024 * 1024

export type FromDevice = { kind: "device"; deviceId: string; deviceName: string }

const sha = (t: string): string => createHash("sha256").update(t).digest("hex")
/** As the contract has it: over the question's name, its words, and each choice with its label. */
export const digestOf = (q: FirstQuestion): string => sha([q.question, q.words, ...(q.choices ?? []).map((c) => `${c.id}\t${c.label}`)].join("\n"))
export const trustDigestOf = (folder: string, words: string): string => sha(`${folder}\n${words}`)
// ---- What the version in use asks, and what of it is answered ---------------------------------------------------------------

/** Why none may start yet. */
export type StillToAsk =
  | { kind: "not_read"; says: string }
  | { kind: "own_questions"; question: OwnQuestionWord; digest: string; says: string; words: string; firstChoice?: string }
  | { kind: "trust"; trust: Omit<TrustQuestion, "id"> }
/** What one may start with. `digest`: of all that was answered, for its record; none where nothing is written for the agent. */
export type Given = { asksItself: true } | { asksItself: false; look: string; digest: string }

export interface FirstAnswersOptions {
  file: Pick<IsolatedAnswersStore, "get" | "answer" | "trusted" | "give" | "trust">
  now: () => number
  /** Where the words are kept, beside the image they were read in. */
  kept: string
  /** Which agent and which way of reading it is; another one is read anew. Null: there is none. */
  version: () => string | null
  /** Reads them now. Null: it couldn't be done. */
  read: () => Promise<FirstQuestions | "cannot_run" | null>
  /** They are others than before, known for the first time, or no more. */
  changed: () => void
}

/** After a failed reading, so long until the next. */
const AGAIN_MS = 60_000 // it takes some seconds of the computer each time, and what failed (a full disk, a busy Docker) is over in minutes

export class FirstAnswers {
  readonly #o: FirstAnswersOptions
  #known: { version: string; asks: FirstQuestions } | null = null
  #reading: Promise<void> | null = null
  #failedAt: { version: string; at: number; cannotRun: boolean } | null = null

  constructor(o: FirstAnswersOptions) {
    this.#o = o
    const v = readJsonSmall(o.kept, KEPT_BYTES)
    const asks = firstQuestionsFrom(v?.asks)
    if (v?.format === 1 && typeof v.version === "string" && asks) this.#known = { version: v.version, asks }
  }

  /** What the version in use asks; null: it isn't known yet. */
  #asks(): FirstQuestions | null {
    const version = this.#o.version()
    return version !== null && this.#known?.version === version ? this.#known.asks : null
  }

  /** Reads the words if they aren't known, once at a time. */
  know(): Promise<void> {
    const version = this.#o.version()
    if (version === null || this.#asks() || (this.#failedAt?.version === version && this.#o.now() - this.#failedAt.at < AGAIN_MS)) return this.#reading ?? Promise.resolve()
    this.#reading ??= (async () => {
      try {
        const asks = await this.#o.read().catch(() => null)
        // Another one was put there while this was read: the next look reads that.
        if (this.#o.version() !== version) return
        if (!asks || asks === "cannot_run") {
          this.#failedAt = { version, at: this.#o.now(), cannotRun: asks !== null }
          return this.#o.changed()
        }
        this.#failedAt = null
        this.#known = { version, asks }
        try {
          writePrivate(this.#o.kept, `${JSON.stringify({ format: 1, version, asks })}\n`)
        } catch {
          /* read again after the next start */
        }
        this.#o.changed()
      } finally {
        this.#reading = null
      }
    })()
    return this.#reading
  }

  /** Why nothing of what it asks can be shown: this version asks what nobody here knows, reading it came to nothing, or it doesn't run inside. */
  trouble(): { kind: "unknown"; version?: string } | { kind: "failed" } | { kind: "cannot_run" } | null {
    const asks = this.#asks()
    if (asks) return asks.questions.length > 0 ? null : { kind: "unknown", ...(asks.version !== undefined ? { version: asks.version } : {}) }
    return this.#failedAt !== null && this.#failedAt.version === this.#o.version() ? { kind: this.#failedAt.cannotRun ? "cannot_run" : "failed" } : null
  }

  /** As devices see them. An agent whose questions aren't known yet isn't among them. */
  view(): OwnAnswers[] {
    const asks = this.#asks()
    if (!asks) return []
    const all = this.#o.file.get().folders.filter((f) => f.agent === ASKING && this.#holds(asks, f)).sort((a, b) => b.at - a.at)
    return [{
      agent: ASKING, ...(asks.version !== undefined ? { version: asks.version } : {}),
      questions: asks.questions.map((q) => {
        const digest = digestOf(q)
        const a = this.#o.file.answer(ASKING, q.question, digest)
        return {
          question: q.question, says: SAYS.answers.says[q.question], words: q.words, ...(q.choices ? { choices: q.choices } : {}), digest,
          ...(a ? { answered: { at: a.at, by: a.by, ...(a.choice !== undefined ? { choice: a.choice } : {}) } } : {}),
        }
      }),
      folders: all.slice(0, FOLDERS_SHOWN).map((f): TrustedFolder => ({ folder: f.folder, at: f.at, by: f.by })), foldersTotal: all.length,
    }]
  }
  /** With other words about trust, a folder is asked again as well. */
  #holds(asks: FirstQuestions, f: { folder: string; digest: string }): boolean {
    const words = trustWords(asks, f.folder)
    return words !== null && trustDigestOf(f.folder, words) === f.digest
  }

  /** What has to be asked before one may start in this folder, by its real path; null: nothing. The first of them. */
  toAsk(folder: string | null): StillToAsk | null {
    const asks = this.#asks()
    if (!asks) return { kind: "not_read", says: SAYS.answers.notRead }
    for (const q of asks.questions) {
      const digest = digestOf(q)
      if (!this.#o.file.answer(ASKING, q.question, digest)) return { kind: "own_questions", question: q.question, digest, says: SAYS.answers.says[q.question], words: q.words, ...(q.choices ? { firstChoice: q.choices[0]!.id } : {}) }
    }
    const words = folder === null ? null : trustWords(asks, folder)
    if (words === null) return null
    const digest = trustDigestOf(folder!, words)
    return this.#o.file.trusted(ASKING, folder!, digest) ? null : { kind: "trust", trust: { folder: folder!, words, digest } }
  }
  /** What the agent is told in its new folder. Only when `toAsk` has nothing. */
  given(folder: string): Given {
    const asks = this.#asks()
    if (!asks || asks.questions.length === 0) return { asksItself: true }
    const digests = asks.questions.map(digestOf)
    const welcome = asks.questions.findIndex((q) => q.question === "welcome")
    const look = this.#o.file.answer(ASKING, "welcome", digests[welcome]!)?.choice ?? asks.questions[welcome]!.choices![0]!.id
    return { asksItself: false, look, digest: sha([...digests, look, trustDigestOf(folder, trustWords(asks, folder)!)].join("\n")) }
  }

  /** A device's yes to one question, to the very words it saw. */
  async give(a: { agent: string; question: string; digest: string; choice?: string }, by: FromDevice): Promise<ChangeAnswer | { ok: false; why: "stale" | "gone" }> {
    const asks = this.#asks()
    // Not read yet, or another one by now: whatever was seen, it isn't what is asked.
    if (!asks && a.agent === ASKING) return { ok: false, why: "stale" }
    const q = a.agent === ASKING ? asks!.questions.find((x) => x.question === a.question) : undefined
    if (!q) return { ok: false, why: "gone" }
    if (digestOf(q) !== a.digest) return { ok: false, why: "stale" }
    if (q.choices ? !q.choices.some((c) => c.id === a.choice) : a.choice !== undefined) return { ok: false, why: "invalid" }
    return this.#o.file.give({ agent: ASKING, question: q.question, digest: a.digest, ...(a.choice !== undefined ? { choice: a.choice } : {}) }, by)
  }
  /** A device's yes to a folder, for the words it saw. False: they are others. */
  async trust(folder: string, digest: string, by: FromDevice): Promise<boolean> {
    const asks = this.#asks()
    const words = asks && trustWords(asks, folder)
    if (!words || trustDigestOf(folder, words) !== digest) return false
    return (await this.#o.file.trust({ agent: ASKING, folder, digest }, by)).ok
  }
}
