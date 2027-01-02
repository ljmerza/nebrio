/**
 * The helpers of a session's workflows, and which workflow each belongs to (`HelperActivity.runId`). The conversation names a workflow, not
 * its helpers; the journal beside it does (recorded), without any time. When one was last at work is
 * the time of its own file, which isn't read. What a helper answered stands in the journal too: it is passed over and kept nowhere.
 * One that failed is told by a line `failed`; that line was recorded and never found in a file since, so where it is missing such a one counts
 * as at work until its file falls silent or the run is over. Two that have the same step are two: what the second means wasn't recorded.
 */
import { constants, type Stats } from "node:fs"
import { open, stat } from "node:fs/promises"
import { dirname, join } from "node:path"
import { journalLine, type JournalLine } from "../../conversations/src/journal.ts"
import { journalOf } from "../../conversations/src/locate.ts"
import type { ConversationAt, SaidHelper } from "./ports.ts"
import { realPlace } from "./agent-path.ts"
import { JOURNAL_BYTES_AT_ONCE, JOURNAL_LINE_MOST, LENGTHS, WORKFLOW_HELPERS_MOST, WORKFLOWS_SHOWN } from "./limits.ts"
import { helperKey } from "./tool-calls.ts"

const NEWLINE = 0x0a

interface One {
  helperId: string
  purpose: string
  state: "failed" | "running" | "succeeded"
  /** When it was first read of, and the times of its own file, where there is one. */
  seenAt: number
  startedAt?: number
  heardAt?: number
}
interface Run {
  ino?: number
  offset: number
  /** The beginning of a line whose end isn't written yet. */
  rest: Buffer[]
  restBytes: number
  skipping: boolean
  helpers: Map<string, One>
}
const newRun = (): Run => ({ offset: 0, rest: [], restBytes: 0, skipping: false, helpers: new Map() })

export class WorkflowHelpers {
  readonly at: ConversationAt
  readonly #runs = new Map<string, Run>()

  constructor(at: ConversationAt) {
    this.at = at
  }

  /** Whether one of them is still at work, so that it is worth looking again. */
  get running(): boolean {
    for (const run of this.#runs.values()) for (const h of run.helpers.values()) if (h.state === "running") return true
    return false
  }

  /** Reads on in these workflows' journals; the others are forgotten. Whether anything is different now. Never throws. */
  async look(runIds: readonly string[], now: number): Promise<boolean> {
    const before = this.#print()
    const wanted = new Set(runIds.slice(0, WORKFLOWS_SHOWN).filter((id) => typeof id === "string" && id.length <= LENGTHS.id))
    for (const id of this.#runs.keys()) if (!wanted.has(id)) this.#runs.delete(id)
    for (const id of wanted) {
      const file = journalOf(this.at, id)
      if (!file) continue
      try {
        await this.#read(id, file, now)
        await this.#times(this.#runs.get(id), dirname(file), now)
      } catch {
        /* not there (yet), or not to be opened: what was read stands */
      }
    }
    return this.#print() !== before
  }

  /** The workflow a helper belongs to; its id with or without `agent-`. */
  runOf(helperId: string): string | undefined {
    const id = helperKey(helperId)
    for (const [runId, run] of this.#runs) if (run.helpers.has(id)) return runId
    return undefined
  }

  /** Those the conversation doesn't list itself. */
  besides(listed: readonly SaidHelper[]): SaidHelper[] {
    const there = new Set(listed.map((h) => helperKey(h.helperId)))
    const out: SaidHelper[] = []
    for (const run of this.#runs.values()) {
      for (const [id, h] of run.helpers) {
        if (there.has(id)) continue
        there.add(id)
        out.push({ helperId: h.helperId, purpose: h.purpose, state: h.state, ...(h.startedAt === undefined ? {} : { startedAt: h.startedAt }), signOfLifeAt: h.heardAt ?? h.seenAt })
      }
    }
    return out
  }

  #print(): string {
    return JSON.stringify([...this.#runs].map(([id, r]) => [id, [...r.helpers.values()]]))
  }

  async #read(id: string, file: string, now: number): Promise<void> {
    // Not to wait for a pipe that somebody put there.
    const fh = await open(await realPlace(file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = await fh.stat()
      if (!info.isFile()) return
      let run = this.#runs.get(id)
      if (!run || run.ino !== info.ino || info.size < run.offset) {
        run = newRun()
        run.ino = info.ino
        this.#runs.set(id, run)
      }
      const buf = Buffer.allocUnsafe(Math.min(JOURNAL_BYTES_AT_ONCE, Math.max(1, info.size - run.offset)))
      while (run.offset < info.size) {
        const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, info.size - run.offset), run.offset)
        if (bytesRead === 0) break
        run.offset += bytesRead
        this.#take(run, buf.subarray(0, bytesRead), now)
      }
    } finally {
      await fh.close()
    }
  }

  #take(run: Run, bytes: Buffer, now: number): void {
    let from = 0
    for (let nl = bytes.indexOf(NEWLINE); nl >= 0; from = nl + 1, nl = bytes.indexOf(NEWLINE, from)) {
      if (!run.skipping && run.restBytes + nl - from <= JOURNAL_LINE_MOST) this.#line(run, Buffer.concat([...run.rest, bytes.subarray(from, nl)]).toString("utf8"), now)
      run.rest = []
      run.restBytes = 0
      run.skipping = false
    }
    if (run.skipping || from >= bytes.length) return
    run.rest.push(Buffer.from(bytes.subarray(from)))
    run.restBytes += bytes.length - from
    if (run.restBytes > JOURNAL_LINE_MOST) {
      run.rest = []
      run.restBytes = 0
      run.skipping = true
    }
  }

  #line(run: Run, line: string, now: number): void {
    let said: JournalLine | null
    try {
      said = journalLine(JSON.parse(line))
    } catch {
      return
    }
    if (!said) return
    const id = helperKey(said.helperId)
    const h = run.helpers.get(id)
    if (h) h.state = said.how === "begun" ? "running" : said.how
    else if (said.how === "begun" && run.helpers.size < WORKFLOW_HELPERS_MOST) {
      run.helpers.set(id, { helperId: said.helperId, purpose: (said.label ?? said.phase ?? "").slice(0, LENGTHS.path), state: "running", seenAt: now })
    }
  }

  /** When each was at work, by its own file; one that ended is looked at until its beginning is known. */
  async #times(run: Run | undefined, dir: string, now: number): Promise<void> {
    if (!run) return
    for (const [id, h] of run.helpers) {
      if (h.state !== "running" && h.startedAt !== undefined) continue
      let info: Stats
      try {
        info = await stat(join(dir, `agent-${id}.jsonl`))
      } catch {
        continue
      }
      h.heardAt = Math.min(info.mtimeMs, now)
      h.startedAt ??= Math.min(...[info.birthtimeMs, info.mtimeMs].filter((x) => x > 0), now)
    }
  }
}
