/**
 * A session's helpers with who really started each. The session's own file names only those the session
 * started; a helper's helper is told in its parent's file alone.
 *
 * - **Claude Code** keeps every helper's file in one folder, with a note beside it. A file the session's own lines don't
 *   account for is a helper's helper (or one in the foreground, not answered yet). Its parent is the one its note names,
 *   or the one whose file holds the call that started it. Only then is any helper's file opened: the parent's, for how
 *   its helper stands, and, where the note names nobody, those that may hold the call.
 * - **Codex** keeps no such folder: a thread's own first line names its parent, and a thread that isn't open can't be
 *   known to have started any. So the helpers' rollouts are read, one after the other.
 *
 * Ids out of files are only ever compared, or looked for by `findHelper`, which takes no path. What isn't known isn't
 * said: no `parent`, and the state `ended_unknown`.
 */
import * as path from "node:path"
import type { Timer } from "./ports.ts"
import { NAMELESS_HELPER, type Deriver } from "./derive.ts"
import { isObj, str } from "./happen.ts"
import { claudeHelperFiles, findHelper, helperMeta, helpersOf, type HelperMeta, type Homes } from "./locate.ts"
import { TREE_LIMITS, WORDS_LINE_BYTES } from "./limits.ts"
import { ConversationReader, parseLine } from "./reader.ts"
import type { ConversationAt, SaidHelper } from "./said.ts"
import { FileTail, folderWatches } from "./tail.ts"

/** The helpers a file's lines started: their calls, and the ids the answers gave. Only new lines are read each time. */
class Starts {
  calls = new Set<string>()
  helpers = new Set<string>()
  readonly #tail: FileTail
  constructor(file: string) {
    const forget = (): void => {
      this.calls.clear()
      this.helpers.clear()
    }
    this.#tail = new FileTail(file, {
      pollMs: 0,
      maxLineBytes: WORDS_LINE_BYTES,
      reset: forget,
      gone: forget,
      lines: (batch) => {
        for (const l of batch) {
          if (l.text.includes('"Agent"') || l.text.includes('"Task"') || l.text.includes('"toolUseResult"')) this.#line(parseLine(l.text))
        }
      },
    })
  }
  #line(o: unknown): void {
    if (!isObj(o)) return
    if (o.type === "user" && isObj(o.toolUseResult)) {
      const id = str(o.toolUseResult.agentId)
      if (id) this.helpers.add(id)
    }
    if (o.type !== "assistant" || !isObj(o.message) || !Array.isArray(o.message.content)) return
    for (const b of o.message.content) {
      if (isObj(b) && b.type === "tool_use" && (b.name === "Agent" || b.name === "Task") && typeof b.id === "string") this.calls.add(b.id)
    }
  }
  read(): Promise<void> {
    return this.#tail.readOnce()
  }
}

/** A helper's file of Claude Code's that the session's own lines may not account for. */
interface Found {
  id: string
  file: string
  workflow: boolean
  meta: HelperMeta | null
  /** The session itself started it. */
  direct: boolean
  parent?: string
}

export interface HelperTreeOptions {
  at: ConversationAt
  /** The session's own conversation, read by somebody else; another one after every reading from the start. */
  main: () => Deriver
  timer: Timer
  homes?: Homes
  /** What `helpers` gives may have changed. */
  changed?: () => void
  /** Read once, keep nothing up. */
  once?: boolean
}

export class HelperTree {
  readonly #o: HelperTreeOptions
  #found = new Map<string, Found>()
  #starts = new Map<string, Starts>()
  #readers = new Map<string, ConversationReader>()
  #watches = new Map<string, () => void>()
  /** Claude Code: helpers whose parent wasn't found, and how often it was looked for. Codex: whose thread wasn't. */
  #tries = new Map<string, number>()
  #started: Promise<void> | null = null
  #looking: Promise<void> | null = null
  #again = false
  #seen = ""
  #retriesLeft = 0
  #cancel: (() => void) | null = null
  #stopped = false

  constructor(o: HelperTreeOptions) {
    this.#o = o
  }

  get started(): boolean {
    return this.#started !== null
  }

  /** Looks for the first time; the session's own file has been read by then. */
  start(): Promise<void> {
    this.#retriesLeft = TREE_LIMITS.retries
    return (this.#started ??= this.#look())
  }

  /** The session's own file has new lines. */
  update(): void {
    if (!this.#started || this.#looking || this.#mark() === this.#seen) return
    this.#tries.clear()
    this.#retriesLeft = TREE_LIMITS.retries
    this.#lookThenTell()
  }

  stop(): void {
    this.#stopped = true
    this.#cancel?.()
    this.#cancel = null
    for (const stop of this.#watches.values()) stop()
    this.#watches.clear()
    for (const r of this.#readers.values()) r.stop()
    this.#readers.clear()
  }

  // ---------------------------------------------------------------- looking

  /** Who the files read so far say was started, and how they stand: when it changes there may be more to find. */
  #mark(): string {
    let m = this.#o.main().helperMark()
    for (const [id, r] of this.#readers) m += `|${id}:${r.deriver.helperMark()}`
    return m
  }

  #lookThenTell(): void {
    void this.#look().then(() => {
      if (!this.#stopped) this.#o.changed?.()
    })
  }

  #look(): Promise<void> {
    if (this.#looking) {
      this.#again = true
      return this.#looking
    }
    this.#looking = (async () => {
      do {
        this.#again = false
        this.#seen = this.#mark()
        try {
          await (this.#o.at.agent === "codex" ? this.#lookCodex() : this.#lookClaude())
        } catch {
          // What couldn't be read stays not known; nothing read is reported anywhere.
        }
      } while (!this.#stopped && (this.#again || (this.#o.once !== true && this.#mark() !== this.#seen)))
    })().finally(() => {
      this.#looking = null
      this.#plan()
    })
    return this.#looking
  }

  /** Looks once more after `ms`; what is told meanwhile is joined to it. */
  #later(ms: number): void {
    if (this.#stopped || this.#cancel || this.#o.once) return
    this.#cancel = this.#o.timer.after(ms, () => {
      this.#cancel = null
      this.#lookThenTell()
    })
  }

  /** Files may come a little later than the line that tells of them, with nobody saying so: looked for a while. */
  #plan(): void {
    if (this.#stopped || this.#o.once || this.#cancel || this.#retriesLeft <= 0) return
    const missing =
      this.#o.at.agent === "codex"
        ? [...this.#tries.keys()].some((id) => !this.#readers.has(id))
        : [...this.#tries.keys()].some((id) => this.#found.get(id)?.parent === undefined) || (this.#watches.size === 0 && this.#o.main().helperAtWork())
    if (!missing) return
    this.#retriesLeft--
    this.#later(TREE_LIMITS.retryMs)
  }

  async #open(at: ConversationAt): Promise<void> {
    if (this.#stopped || this.#readers.has(at.sessionId) || this.#readers.size >= TREE_LIMITS.files) return
    const r = new ConversationReader(at, {
      keepEntries: false,
      helper: true,
      caughtUp: () => this.#read(),
      reset: () => this.#read(),
      ...(this.#o.once ? { tail: { pollMs: 0 } } : {}),
    })
    this.#readers.set(at.sessionId, r)
    await (this.#o.once ? r.readOnce() : r.start())
  }

  /** A helper's file has new lines. */
  #read(): void {
    if (this.#stopped || this.#looking || this.#o.once) return
    this.update()
    this.#o.changed?.()
  }

  // ---------------------------------------------------------------- Claude Code

  async #lookClaude(): Promise<void> {
    const { at } = this.#o
    const files = (await claudeHelperFiles(at)).slice(0, TREE_LIMITS.files)
    if (this.#stopped) return
    if (!this.#o.once) this.#watch(files)
    const main = this.#o.main()
    const own = new Set(main.helperIds())
    const found = new Map<string, Found>()
    for (const file of files) {
      const id = path.basename(file, ".jsonl").replace(/^agent-/, "")
      if (found.has(id)) continue
      const workflow = path.relative(path.dirname(at.path), file).split(path.sep).includes("workflows")
      const f: Found = { id, file, workflow, meta: this.#found.get(id)?.meta ?? null, direct: own.has(id) }
      found.set(id, f)
      if (f.direct || workflow) continue
      f.meta ??= await helperMeta(file)
      if (this.#stopped) return
      f.direct = f.meta?.spawnDepth === 1 || (f.meta?.toolUseId !== undefined && main.startedHelper(f.meta.toolUseId))
    }
    const rest = [...found.values()].filter((f) => !f.direct && !f.workflow)
    for (const f of rest) {
      const named = f.meta?.parentAgentId?.replace(/^agent-/, "")
      if (named !== undefined && named !== f.id && found.has(named)) f.parent = named
      else {
        const before = this.#found.get(f.id)?.parent
        const known = before !== undefined ? found.get(before) : undefined
        f.parent = known?.id
        // Found without both notes, or in a fork's file, it may have been a copied line: looked at again while there is news.
        if (known) known.meta ??= await helperMeta(known.file)
        if (!known || !f.meta || !known.meta || known.meta.isFork) await this.#search(f, found)
      }
      if (this.#stopped) return
    }
    // Notes can name each other in a circle: then nobody is known to have started them.
    const circle = rest.filter((f) => {
      const way = new Set<string>()
      for (let up = f.parent; up !== undefined && !way.has(up); up = found.get(up)?.parent) way.add(up)
      return way.has(f.id)
    })
    for (const f of circle) f.parent = undefined
    this.#found = found
    for (const f of rest) if (f.parent !== undefined) await this.#open({ agent: at.agent, sessionId: f.parent, path: found.get(f.parent)!.file })
  }

  /** Whose file holds the call that started it? */
  async #search(f: Found, found: Map<string, Found>): Promise<void> {
    const tries = this.#tries.get(f.id) ?? 0
    if (tries >= TREE_LIMITS.retries) return
    this.#tries.set(f.id, tries + 1)
    const depth = f.meta?.spawnDepth
    const callId = f.meta?.toolUseId
    const may: Found[] = []
    for (const c of found.values()) {
      if (c === f) continue
      c.meta ??= await helperMeta(c.file)
      if (this.#stopped) return
      const d = c.meta?.spawnDepth
      if (depth === undefined || d === undefined || d === depth - 1) may.push(c)
    }
    // A forked helper's file begins with its parent's lines, calls and all: it is asked last.
    may.sort((a, b) => Number(a.meta?.isFork === true) - Number(b.meta?.isFork === true))
    for (const c of may) {
      let s = this.#starts.get(c.id)
      if (!s) this.#starts.set(c.id, (s = new Starts(c.file)))
      await s.read()
      if (this.#stopped) return
      if (callId !== undefined ? s.calls.has(callId) : s.helpers.has(f.id)) {
        f.parent = c.id
        return
      }
    }
  }

  /** Every folder that holds helpers' files: a new one there is a new helper, whoever started it. */
  #watch(files: string[]): void {
    for (const dir of new Set([helpersOf(this.#o.at), ...files.map((f) => path.dirname(f))])) {
      if (this.#watches.has(dir)) continue
      const w = folderWatches.addFolder(dir, (name) => this.#heard(name), () => {
        this.#watches.get(dir)?.()
        this.#watches.delete(dir)
      })
      if (w.watched) this.#watches.set(dir, w.stop)
      else w.stop()
    }
  }

  /** A helper known already that only writes on tells nothing new, unless somebody's parent is still looked for. */
  #heard(name: string | undefined): void {
    const id = /^agent-(.+)\.jsonl$/.exec(name ?? "")?.[1]
    const looking = [...this.#found.values()].some((f) => !f.direct && !f.workflow && f.parent === undefined && (this.#tries.get(f.id) ?? 0) < TREE_LIMITS.retries)
    if (id === undefined || looking || !this.#found.has(id)) this.#later(TREE_LIMITS.lookMs)
  }

  // ---------------------------------------------------------------- Codex

  async #lookCodex(): Promise<void> {
    const { at } = this.#o
    const asked = new Set<string>([at.sessionId])
    const next = this.#o.main().helperIds()
    for (let id = next.shift(); id !== undefined; id = next.shift()) {
      if (asked.has(id)) continue
      asked.add(id)
      const tries = this.#tries.get(id) ?? 0
      if (!this.#readers.has(id) && tries < TREE_LIMITS.retries) {
        this.#tries.set(id, tries + 1)
        const file = await findHelper(at, id, this.#o.homes)
        if (file) await this.#open(file)
        if (this.#stopped) return
      }
      next.push(...(this.#readers.get(id)?.deriver.helperIds() ?? []))
    }
  }

  // ---------------------------------------------------------------- telling

  /** `own`: what the session's own file says of its helpers. All of them, each with the one who started it. */
  helpers(own: SaidHelper[]): SaidHelper[] {
    return this.#o.at.agent === "codex" ? this.#codexHelpers(own) : this.#claudeHelpers(own)
  }

  #claudeHelpers(own: SaidHelper[]): SaidHelper[] {
    const all = new Map(own.map((h) => [h.helperId, h]))
    const more: SaidHelper[] = []
    const add = (f: Found): void => {
      if (all.has(f.id) || f.workflow) return
      const parent = f.direct ? this.#o.at.sessionId : f.parent
      // Nothing says that somebody but the session started it: it isn't told of.
      if (parent === undefined && !((f.meta?.spawnDepth ?? 0) > 1) && f.meta?.parentAgentId === undefined) return
      if (!f.direct && f.parent !== undefined) {
        // Whoever started it is told of too, though its own call may not be answered yet.
        const up = this.#found.get(f.parent)
        if (up) add(up)
      }
      const from = f.direct ? this.#o.main() : f.parent !== undefined ? this.#readers.get(f.parent)?.deriver : undefined
      const h: SaidHelper = { ...(from?.helperSaid(f.id) ?? this.#fromCall(f, from, parent === undefined ? undefined : all.get(parent))), parent }
      if (parent === undefined) delete h.parent
      all.set(f.id, h)
      more.push(h)
    }
    for (const f of this.#found.values()) if (!f.direct) add(f)
    more.sort((a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity) || (a.helperId < b.helperId ? -1 : 1))
    return [...own, ...more]
  }

  /** One whose call has no answer yet: at work as long as the call is open and whoever made it is at work. */
  #fromCall(f: Found, from: Deriver | undefined, parent: SaidHelper | undefined): SaidHelper {
    const call = f.meta?.toolUseId !== undefined ? from?.openCall(f.meta.toolUseId) : undefined
    const works = call !== undefined && (parent === undefined || parent.state === "running")
    return {
      helperId: f.id,
      purpose: f.meta?.description ?? NAMELESS_HELPER,
      ...(call?.at !== undefined ? { startedAt: call.at } : {}),
      state: works ? "running" : "ended_unknown",
    }
  }

  #codexHelpers(own: SaidHelper[]): SaidHelper[] {
    const all = new Map(own.map((h) => [h.helperId, { ...h }]))
    for (const id of all.keys()) {
      // The map grows while it is walked: a helper's helpers come after it.
      const r = this.#readers.get(id)
      if (!r) continue
      for (const h of r.said().helpers) {
        if (h.helperId === this.#o.at.sessionId) continue
        const had = all.get(h.helperId)
        if (!had) all.set(h.helperId, { ...h })
        // Told of in two files: the one that knows its end is right.
        else if (had.state === "running" && h.state !== "running" && h.parent === id && had.parent !== this.#o.at.sessionId) all.set(h.helperId, { ...h })
      }
    }
    for (const [id, h] of all) {
      const parent = this.#readers.get(id)?.deriver.helperOf
      if (parent !== undefined && parent !== id) h.parent = parent
    }
    return [...all.values()]
  }
}
