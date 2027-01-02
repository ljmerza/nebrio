/**
 * Claude Code's background jobs (`jobs/<id>/state.json`) and how their pull requests stand (`gh-pr-status-cache.json`), as Claude Code
 * writes both. Read only; nothing here ends or starts a job.
 */
import { jobFiles, readPrCache, type JobFile, type PullRequestState } from "../agent-files.ts"
import type { Claim } from "../decide.ts"
import { PULL_REQUESTS_EVERY } from "../limits.ts"
import { errorName, type Report } from "../ports.ts"
import { SAYS } from "../says.ts"
import type { SessionSummary } from "../../../codec/src/index.ts"

export type PullRequests = NonNullable<SessionSummary["pullRequests"]>
type Waits = PullRequests["why"][number]

export class Jobs {
  readonly #reader = jobFiles()
  readonly #report: Report
  #requests = new Map<string, PullRequestState>()
  #requestsAt = -Infinity
  /** As last read. */
  all: readonly JobFile[] = []

  constructor(report: Report) {
    this.#report = report
  }

  async read(claudeHomes: string[], now: number): Promise<void> {
    try {
      this.all = await this.#reader.read(claudeHomes)
    } catch (e) {
      this.#report({ kind: "scan_failed", what: "jobs", errorName: errorName(e) })
    }
    if (now - this.#requestsAt < PULL_REQUESTS_EVERY && now >= this.#requestsAt) return
    this.#requestsAt = now
    this.#requests = await readPrCache(claudeHomes)
  }

  /** The pull requests of a job, open ones counted, and what of them waits for the person. Undefined: none is open. */
  pullRequestsOf(j: JobFile): PullRequests | undefined {
    let count = 0
    let needing = 0
    const why = new Set<Waits>()
    for (const url of new Set(j.pullRequests)) {
      const p = this.#requests.get(url)
      if (p?.state === "CLOSED" || p?.state === "MERGED") continue
      count++
      if (!p) continue
      const waits: Waits[] = []
      if (p.failedChecks) waits.push("failing_check")
      if (p.review === "CHANGES_REQUESTED") waits.push("changes_asked")
      else if (p.review === "REVIEW_REQUIRED") waits.push("review_not_given")
      for (const w of waits) why.add(w)
      if (waits.length > 0) needing++
    }
    return count === 0 ? undefined : { count, needingYou: needing, why: [...why], tendsThemItself: j.wakesItself }
  }
}

export const jobFailed = (j: JobFile | undefined): string | undefined => (j?.state === "failed" || j?.state === "crashed" ? (j.detail ?? SAYS.jobFailed) : undefined)
export const jobRuns = (j: JobFile | undefined): boolean => j?.state === "working" || j?.state === "blocked"

/**
 * What a blocked job says it needs (`facts/claude-code.md` §15.2), where that is nobody's answer. The first is one gone back to without a
 * prompt: nothing is wrong with it, and it takes one whenever somebody has it. The second stays there after the person has signed in, so it
 * says nothing of now: whether an account is signed in is read from the account.
 */
const ONLY_A_PROMPT = /^\s*send a prompt to start\b/i
const SIGN_IN = /^\s*login required\b/i

/** What a job's own state says of its turn. Undefined: a word nobody knows says nothing. */
export function jobSays(j: JobFile): Pick<Claim, "failure" | "how" | "kind"> | undefined {
  switch (j.state) {
    case "working":
      return { kind: "open" }
    case "blocked":
      if (j.needs !== undefined && ONLY_A_PROMPT.test(j.needs)) return { kind: "rest" }
      if (j.needs !== undefined && SIGN_IN.test(j.needs)) return undefined
      // Whatever else it needs, or doesn't say: a question too many is looked at and gone, one too few keeps it waiting.
      return { kind: "waiting" }
    case "done":
    case "stopped":
      return { kind: "rest", how: j.state }
    case "failed":
    case "crashed":
      return { kind: "rest", how: "failed", failure: jobFailed(j) }
    default:
      return undefined
  }
}
