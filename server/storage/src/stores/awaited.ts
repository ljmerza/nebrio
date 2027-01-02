/**
 * `awaited.json` (0600: it holds words; STORAGE §2.9, DESIGN §10.31): what must outlive the server of what sessions set going. The work
 * scripts announced (`nebrio work`), the agent programs seen below a session, and what the person said doesn't count, or counts
 * after all, for everything like it in a project.
 *
 * A piece is on disk before anybody hears of its id (`begin`). What a script says of it holds at once for whoever reads and is
 * written at most every `SAID_WRITTEN_EVERY` (`say`): it goes with the next change of the file, with `flush`, and with `idle`.
 *
 * Missing or damaged → nothing is announced and everything counts.
 *
 * How many: `ANNOUNCED_MOST` running of a session, then no more is taken; of the ended ones the newest `ANNOUNCED_ENDED_MOST` of a
 * session, for `ANNOUNCED_ENDED_FOR`; `COUNT_WORDS_MOST` of the person's words, and the one not met for longest goes first.
 * No session's room is another's (SAFETY TS-140).
 */
import type { AwaitedKind } from "../../../../contract/ts/awaited.ts"
import type { At, ShortText } from "../../../../contract/ts/common.ts"
import type { ProcessMark } from "../../../../contract/ts/server-model.ts"
import type { AwaitedFile } from "../../../../contract/ts/storage.ts"
import { JsonStore, keepNewest, keepWhere, OverFile } from "../json-store.ts"
import type { StateFolder } from "../state-folder.ts"
import { ANNOUNCED_ENDED_FOR, ANNOUNCED_ENDED_MOST, ANNOUNCED_MOST, COUNT_WORDS_MOST, SAID_WRITTEN_EVERY } from "../limits.ts"
import { awaitedShape } from "../shapes.ts"

export const AWAITED = "awaited.json"

export type AnnouncedWork = AwaitedFile["announced"][number]
export type SeenProgram = AwaitedFile["programs"][number]
export type CountWord = AwaitedFile["said"][number]
export type WorkEnd = NonNullable<AnnouncedWork["ended"]>["how"]
/** What a script says of its work, masked, cleaned and cut by whoever took it. */
export type WorkWord = Pick<AnnouncedWork, "last" | "progress">

/** `over`: it has ended, and stays as it ended. `not_found`: no such piece in this session, whether or not another has it (TS-139). */
export type WorkAnswer = "not_found" | "over" | "taken"

const same = (a: ProcessMark, b: ProcessMark): boolean => a.pid === b.pid && a.began === b.began
const stands = (w: AnnouncedWork, now: At): boolean => w.ended === undefined || now - w.ended.at < ANNOUNCED_ENDED_FOR

function limitAwaited(d: AwaitedFile, now: At): void {
  keepWhere(d.announced, (w) => stands(w, now))
  keepNewest(d.announced, ANNOUNCED_ENDED_MOST, (w) => w.ended?.at, (w) => w.sessionId)
  keepNewest(d.said, COUNT_WORDS_MOST, (s) => s.metAt)
}

export class AwaitedStore extends OverFile<JsonStore<AwaitedFile>> {
  /** Words that aren't on disk yet, by the piece they are of. */
  readonly #held = new Map<string, WorkWord & { saidAt: At }>()
  /** When words alone last made a write, also one the disk refused. */
  #wordsAt = -Infinity

  static async open(folder: StateFolder): Promise<AwaitedStore> {
    return new AwaitedStore(
      await JsonStore.open<AwaitedFile>(folder, {
        file: AWAITED,
        mode: 0o600,
        shape: awaitedShape,
        empty: () => ({ format: 1, announced: [], programs: [], said: [] }),
        limit: limitAwaited,
      }),
    )
  }

  #now(): At {
    return this.store.folder.clock.now()
  }

  /** Every change takes the words along that wait to be written. */
  async #change<R>(fn: (d: AwaitedFile) => R): Promise<R> {
    let taken: [string, WorkWord & { saidAt: At }][] = []
    const r = await this.store.update((d) => {
      taken = [...this.#held]
      for (const [id, word] of taken) {
        const w = d.announced.find((x) => x.workId === id)
        if (w && !w.ended) Object.assign(w, structuredClone(word))
      }
      return fn(d)
    })
    for (const [id, word] of taken) if (this.#held.get(id) === word) this.#held.delete(id)
    return r
  }

  // ---- what scripts announced

  /** Every piece, with its newest word: those that run, and those that ended within the day. */
  announced(): readonly Readonly<AnnouncedWork>[] {
    const now = this.#now()
    return this.store
      .get()
      .announced.filter((w) => stands(w, now))
      .map((w) => (this.#held.has(w.workId) && !w.ended ? { ...w, ...this.#held.get(w.workId) } : w))
  }

  /** On disk when this resolves with `true`: only then may its id be told. `false`: this session has as much running as it may have. */
  begin(w: Pick<AnnouncedWork, "name" | "process" | "sessionId" | "workId">): Promise<boolean> {
    return this.#change((d) => {
      if (d.announced.some((x) => x.workId === w.workId)) throw new Error("this id is taken: draw another")
      if (d.announced.filter((x) => x.sessionId === w.sessionId && !x.ended).length >= ANNOUNCED_MOST) return false
      const now = this.#now()
      d.announced.push({ ...structuredClone(w), beganAt: now, saidAt: now })
      return true
    })
  }

  /** A word of the script's, or only a sign. What it leaves out stays as it was. Never waits for the disk; one the disk refuses goes with the next write. */
  say(workId: string, sessionId: string, word: WorkWord): WorkAnswer {
    const w = this.announced().find((x) => x.workId === workId && x.sessionId === sessionId)
    if (!w) return "not_found"
    if (w.ended) return "over"
    this.#held.set(workId, { ...this.#held.get(workId), ...structuredClone(word), saidAt: this.#now() })
    void this.flush()
    return "taken"
  }

  /** Writes the words that wait, if the last such write is long enough ago. For whoever looks at the processes every ten seconds, so that a script's last word doesn't wait for another. */
  async flush(): Promise<void> {
    if (this.#held.size > 0 && this.#now() - this.#wordsAt >= SAID_WRITTEN_EVERY) await this.#writeWords()
  }

  async #writeWords(): Promise<void> {
    this.#wordsAt = this.#now()
    // What the disk refuses stays held.
    await this.#change(() => {}).catch(() => {})
  }

  /** It is over. `last`: what the script said with it. A second end changes nothing. */
  end(workId: string, sessionId: string, how: WorkEnd, last?: ShortText): Promise<WorkAnswer> {
    return this.#change((d): WorkAnswer => {
      const now = this.#now()
      const w = d.announced.find((x) => x.workId === workId && x.sessionId === sessionId && stands(x, now))
      if (!w) return "not_found"
      if (w.ended) return "over"
      if (last) w.last = structuredClone(last)
      // Where nobody said how it ended, its end is no word of it.
      if (how !== "ended_unknown") w.saidAt = now
      w.ended = { how, at: now }
      return "taken"
    })
  }

  // ---- agent programs

  /** Where a program was first seen: below which session, and since when. A number the system gave out again is another process. */
  program(process: ProcessMark): Readonly<SeenProgram> | undefined {
    return this.store.get().programs.find((p) => same(p.process, process))
  }

  programs(): readonly Readonly<SeenProgram>[] {
    return this.store.get().programs
  }

  /** What a look found: `seen` below sessions, and `living`, every process there is. One known keeps its first place; one that is gone goes. */
  looked(seen: readonly Pick<SeenProgram, "process" | "sessionId">[], living: readonly ProcessMark[]): Promise<void> {
    const mark = (p: ProcessMark): string => `${p.pid} ${p.began}`
    const there = new Set([...living, ...seen.map((s) => s.process)].map(mark))
    return this.#change((d) => {
      keepWhere(d.programs, (p) => there.has(mark(p.process)))
      const known = new Set(d.programs.map((p) => mark(p.process)))
      for (const { sessionId, process } of seen) {
        if (known.has(mark(process))) continue
        known.add(mark(process))
        d.programs.push({ sessionId, process: { ...process }, firstSeenAt: this.#now() })
      }
    })
  }

  /** The conversation goes on under a new id, and what still runs with it. What has ended stays where it ended. */
  moved(from: string, to: string): Promise<void> {
    return this.#change((d) => {
      for (const w of d.announced) if (w.sessionId === from && !w.ended) w.sessionId = to
      for (const p of d.programs) if (p.sessionId === from) p.sessionId = to
    })
  }

  // ---- what the person said

  /** Whether one like this counts, as the person said. `undefined`: they said nothing of it. */
  counts(folder: string, kind: AwaitedKind, like: string): boolean | undefined {
    return this.store.get().said.find((s) => s.folder === folder && s.kind === kind && s.like === like)?.counts
  }

  /** `true`: it was said already, and nothing changed but that it was met now. */
  sayCounts(w: Omit<CountWord, "at" | "metAt">): Promise<boolean> {
    return this.#change((d) => {
      const now = this.#now()
      const old = d.said.find((s) => s.folder === w.folder && s.kind === w.kind && s.like === w.like)
      if (old?.counts === w.counts) {
        old.metAt = now
        return true
      }
      keepWhere(d.said, (s) => s !== old)
      d.said.push({ ...w, at: now, metAt: now })
      return false
    })
  }

  /** Something like it runs again. Once for each thing, when it first stands in the list. */
  met(folder: string, kind: AwaitedKind, like: string): Promise<void> {
    return this.#change((d) => {
      const s = d.said.find((x) => x.folder === folder && x.kind === kind && x.like === like)
      if (s) s.metAt = this.#now()
    })
  }

  /** Waits for what is being written, words that were held among it. */
  override async idle(): Promise<void> {
    await super.idle()
    if (this.#held.size > 0) await this.#writeWords()
    await super.idle()
  }
}
