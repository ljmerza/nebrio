/**
 * The repository of each listed session's folder (`SessionSummary.repo`), asked of the files piece. Nothing of a repository is read here
 * and no program is started (NS-1, NS-2).
 *
 * How often (`limits.ts`): a folder where something happens at most every `REPO_EVERY`, a quiet one every `REPO_QUIET_EVERY`, for what the
 * person does there themselves. One look at a time for the whole server, then a rest `REPO_REST_TIMES` as long as it took, so slow
 * repositories never hold up the rest (NS-3). A look that never comes back is left, and its folder is let be for as long as a quiet one.
 */
import type { RepoFacts } from "../../codec/src/index.ts"
import { shownName } from "./guard.ts"
import { LENGTHS, REPO_EVERY, REPO_GIVES_UP_AFTER, REPO_QUIET_EVERY, REPO_REST_MOST, REPO_REST_TIMES } from "./limits.ts"
import { errorName, type Clock, type RepoSource, type Report, type Timer } from "./ports.ts"

/** What may be shown of a look's answer: the contract's fields alone, names cleaned (NS-5). Undefined: not usable. */
export function repoFactsOf(v: unknown): RepoFacts | undefined {
  const f = v as Partial<RepoFacts> | null | undefined
  if (!f || typeof f.head !== "string" || typeof f.isMain !== "boolean" || typeof f.worktree !== "boolean") return undefined
  const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0
  const out: RepoFacts = { head: shownName(f.head, LENGTHS.commit), isMain: f.isMain, worktree: f.worktree }
  if (typeof f.branch === "string" && f.branch !== "") out.branch = shownName(f.branch, LENGTHS.branch)
  const u = f.upstream
  if (u && typeof u.name === "string" && count(u.ahead) && count(u.behind)) out.upstream = { name: shownName(u.name, LENGTHS.branch), ahead: u.ahead, behind: u.behind }
  const l = f.uncommittedLines
  if (l && count(l.added) && count(l.removed)) out.uncommittedLines = { added: l.added, removed: l.removed }
  return out
}

/** What the watcher says of a folder: whether an agent is at work there, and when anything last happened. */
export interface FolderUse {
  busy: boolean
  lastAt: number
}

interface Folder extends FolderUse {
  facts?: RepoFacts
  /** When it was last asked for, and what had last happened then. */
  asked?: { at: number; lastAt: number }
  stuck?: boolean
}

export interface RepoKeeperOptions {
  source: RepoSource
  clock: Clock
  timer: Timer

  report: Report
  /** What is known of a folder is another than before. */
  changed: (folder: string) => void
}

export class RepoKeeper {
  readonly #o: RepoKeeperOptions
  readonly #folders = new Map<string, Folder>()
  #looking = false
  #rest?: () => void
  #giveUp?: () => void
  #stopped = false

  constructor(o: RepoKeeperOptions) {
    this.#o = o
  }

  facts(folder: string | undefined): RepoFacts | undefined {
    return folder === undefined ? undefined : this.#folders.get(folder)?.facts
  }

  /** The folders of the sessions on the list now; the others are forgotten. */
  keep(folders: ReadonlyMap<string, FolderUse>): void {
    for (const f of this.#folders.keys()) if (!folders.has(f)) this.#folders.delete(f)
    for (const [f, use] of folders) {
      const had = this.#folders.get(f)
      if (had) Object.assign(had, use)
      else this.#folders.set(f, { ...use })
    }
    this.#next()
  }

  stop(): void {
    this.#stopped = true
    this.#rest?.()
    this.#giveUp?.()
    this.#folders.clear()
  }

  #due(f: Folder, now: number): boolean {
    if (!f.asked) return true
    const since = now - f.asked.at
    if (since < 0 || since >= REPO_QUIET_EVERY) return true // the clock went back, or it's long ago
    return since >= REPO_EVERY && !f.stuck && (f.busy || f.lastAt !== f.asked.lastAt)
  }

  /** Looks at the folder that has waited longest, if one is due. */
  #next(): void {
    if (this.#stopped || this.#looking || this.#rest) return
    const now = this.#o.clock.now()
    let pick: [string, Folder] | undefined
    for (const e of this.#folders) if (this.#due(e[1], now) && (!pick || (e[1].asked?.at ?? -Infinity) < (pick[1].asked?.at ?? -Infinity))) pick = e
    if (pick) void this.#look(pick[0], pick[1])
  }

  async #look(folder: string, f: Folder): Promise<void> {
    this.#looking = true
    const began = this.#o.clock.now()
    f.asked = { at: began, lastAt: f.lastAt }
    f.stuck = false
    const gaveUp = new Promise<undefined>((r) => {
      this.#giveUp = this.#o.timer.after(REPO_GIVES_UP_AFTER, () => {
        f.stuck = true
        this.#o.report({ kind: "repo_failed", errorName: "TimedOut" })
        r(undefined)
      })
    })
    let answer: unknown
    try {
      answer = await Promise.race([(async () => this.#o.source.repoFacts(folder))(), gaveUp])
    } catch (e) {
      this.#o.report({ kind: "repo_failed", errorName: errorName(e) })
    }
    this.#giveUp?.()
    this.#giveUp = undefined
    this.#looking = false
    if (this.#stopped) return
    // What isn't known any more isn't shown any more: the folder may have been closed or gone since.
    const facts = repoFactsOf(answer)
    const same = JSON.stringify(facts) === JSON.stringify(f.facts)
    f.facts = facts
    const took = Math.max(0, this.#o.clock.now() - began)
    if (took > 0) {
      this.#rest = this.#o.timer.after(Math.min(REPO_REST_MOST, took * REPO_REST_TIMES), () => {
        this.#rest = undefined
        this.#next()
      })
    }
    if (!same && this.#folders.get(folder) === f) this.#o.changed(folder)
    this.#next()
  }
}
