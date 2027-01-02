/**
 * What an agent changed (PROTOCOL §10.1, DESIGN §9.1): `changes.follow`, `changes.unfollow`, `changes.diff`, and the views
 * sent while a target is followed. The looking itself is done in a thread (`pool.ts`, `look.ts`); here is what to look at,
 * when, and for whom.
 *
 * One target is looked at once however many follow it, one look at a time, at most every 2 s and never for more than a
 * fifth of the time. A look comes when the session's tools ran, when a followed folder changed, and every 10 s.
 */
import * as fs from "node:fs"
import * as path from "node:path"
import type { ChangePlace, ChangesTarget, ChangesView, Refusal, RepoFacts, Reply, RequestOf } from "../../../codec/src/index.ts"
import { refusalOf, sessionRefusal } from "../files.ts"
import type { Judge } from "../judge.ts"
import { errorWord, targetKey, type ChangesFollow, type Clock, type ConversationAt, type Conversations, type RequestContext, type SessionsView, type Timer, type WorkNews } from "../ports.ts"
import { pictureTicket, type Tickets } from "../tickets.ts"
import { FILES, LOOK, SECOND } from "../values.ts"
import { gone, invalid, serverBroke, asksTooMuch } from "../words.ts"
import { Calls } from "./calls.ts"
import { toBytes } from "./disk.ts"
import type { PlaceAsk, SessionAsk } from "./jobs.ts"
import { incomplete, shownPath } from "./look.ts"
import { Pool, type Answer } from "./pool.ts"
import type { ChangeStore } from "./store.ts"

export interface ChangesOptions {
  judge: Judge
  tickets: Tickets
  store: ChangeStore
  pool: Pool
  clock: Clock
  timer: Timer
  sessions?: SessionsView
  /** The conversations' reader; without it, what a session itself changed isn't known. */
  conversations?: Conversations
  report(why: string): void
  /** Look again when nothing told of a change (`LOOK.everyMs`). */
  everyMs?: number
  /** How long an answer waits for the conversation to be read (`LOOK.newsMs`). */
  firstNewsMs?: number
}

type Refused = { refused: Refusal }
type Shut = Extract<Awaited<ReturnType<Judge["openJudged"]>>, { ok: false }>

/** A folder of a target. */
interface Slot {
  folder: string
  shown: string
  access: "closed" | "gone" | "open"
  real?: string
  why?: Shut
}

interface Work {
  calls: Calls
  /** All but the calls, as last told; absent: not told yet. */
  last?: Omit<WorkNews, "calls" | "whole">
}

/** What there is to look at. */
interface Asked {
  slots: Slot[]
  session?: SessionAsk
  since?: number
  heads: Map<string, string>
  /** What isn't known of the session's own changes. */
  lacks?: "folders" | "helpers" | "not_read"
  helpers: number
}

interface Entry {
  key: string
  target: ChangesTarget
  follows: Set<ChangesFollow>
  /** Requests being answered. */
  holders: number
  work: Work
  first: { done: Promise<void>; tell(): void }
  at: string
  stopWork: () => void
  watchers: Map<string, fs.FSWatcher>
  /** Where each real folder's `HEAD` and index are. */
  gits: Map<string, string>
  view?: ChangesView
  viewAt: number
  running: Promise<ChangesView | null> | null
  again: boolean
  nextAt: number
  cancelNext: (() => void) | null
  cancelTick: () => void
  ended: boolean
}

const NO_CONVERSATION = "That session's conversation is gone."
const TOO_LONG = "That took too long to compare. Try again."
const nothing = (): void => {}
const mono = (): number => performance.now()

export class Changes {
  readonly #o: ChangesOptions
  readonly #entries = new Map<string, Entry>()
  readonly #facts = new Map<string, { at: number; value: Promise<RepoFacts | null | undefined> }>()
  readonly #open = new Set<fs.FSWatcher>()
  #stopped = false
  /** Looks begun (tests). */
  looks = 0

  constructor(o: ChangesOptions) {
    this.#o = o
  }

  /** Targets followed now. */
  get following(): number {
    return this.#entries.size
  }
  /** Watchers open now, by their own word. */
  get watching(): number {
    return this.#open.size
  }

  stop(): void {
    this.#stopped = true
    for (const e of [...this.#entries.values()]) this.#end(e)
    this.#facts.clear()
  }

  // ===================================================================================================================
  // The requests.

  async follow(req: RequestOf<"changes.follow">, ctx: RequestContext): Promise<Reply<"changes.follow">> {
    const target = known(req.target)
    if (!target) return { refused: invalid("That isn't something whose changes can be shown.", "target") }
    if (this.#stopped) return { refused: serverBroke() }
    const refused = await this.#refuses(target)
    if (refused) return refused as Reply<"changes.follow">
    const key = targetKey(target)
    let mine = 0
    for (const e of this.#entries.values()) if (e.key !== key && [...e.follows].some((f) => f.open && f.connectionId === ctx.connectionId)) mine++
    const full = { refused: asksTooMuch(LOOK.followedRetrySeconds, "Four pages of changes are open already; close one first.") }
    if (mine >= LOOK.followed) return full
    let e = this.#entries.get(key)
    if (!e) {
      if (this.#entries.size >= LOOK.targets) return { refused: asksTooMuch(LOOK.followedRetrySeconds, "Changes are being followed in too many places already. Close the changes on another device, and open these again.") }
      e = this.#begin(key, target)
    }
    e.holders++
    try {
      const view = e.view && !e.again && !e.cancelNext && mono() - e.viewAt < LOOK.gapMs ? e.view : await this.#look(e, true)
      if (!view) return this.#stopped ? { refused: serverBroke() } : ((await this.#refuses(target)) as Reply<"changes.follow"> | null) ?? { refused: gone("That has gone.") }
      const f = ctx.followChanges(target, view)
      if (!f) return full
      if (!e.follows.has(f)) {
        const entry = e
        e.follows.add(f)
        f.onEnd(() => {
          entry.follows.delete(f)
          this.#dropHold(entry)
        })
      }
      return { ok: view }
    } finally {
      e.holders--
      this.#dropHold(e)
    }
  }

  async unfollow(req: RequestOf<"changes.unfollow">, ctx: RequestContext): Promise<Reply<"changes.unfollow">> {
    const target = known(req.target)
    return { ok: { done: true, already: !target || !ctx.unfollowChanges(target) } }
  }

  async diff(req: RequestOf<"changes.diff">, ctx: RequestContext): Promise<Reply<"changes.diff">> {
    const target = known(req.target)
    if (!target) return { refused: invalid("That isn't something whose changes can be shown.", "target") }
    const refused = await this.#refuses(target)
    if (refused) return refused as Reply<"changes.diff">
    if (!below(req.path)) return { refused: invalid("That isn't a file below this folder.", "path") }
    const side = req.side
    if (side.kind !== "uncommitted" && side.kind !== "commit" && !(side.kind === "session" && target.kind === "session"))
      return { refused: invalid("That can't be compared here.", "side") }
    if (side.kind === "commit" && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(side.commit)) return { refused: invalid("That isn't a commit.", "side") }
    const asked = await this.#ask(target, this.#entries.get(targetKey(target)))
    if (!asked) return sessionRefusal(this.#o.sessions, (target as { sessionId: string }).sessionId, NO_CONVERSATION) as Reply<"changes.diff">
    const slot = asked.slots.find((s) => s.folder === req.folder || s.shown === req.folder) ?? (await this.#further(asked, req.folder))
    if (!slot) return { refused: invalid("That isn't one of the folders these changes are in.", "folder") }
    if (slot.access === "gone") return { refused: gone("That folder isn't there any more.") }
    if (slot.access === "closed" || slot.real === undefined) return { refused: refusalOf(slot.why!, this.#o.judge, slot.folder, { of: "folder" }) }
    const a = await this.#o.pool.ask(
      { kind: "diff", judge: this.#o.judge.facts(), ms: LOOK.lookMs, folder: slot.real, path: req.path, side: side, ...(asked.session ? { session: asked.session } : {}) },
      { urgent: true },
    )
    if (a.kind !== "done") return { refused: serverBroke(TOO_LONG) }
    const d = a.result
    switch (d.r) {
      case "view":
        return { ok: d.view }
      case "gone":
        return { refused: gone(d.what === "commit" ? "That commit isn't in this repository any more." : "The server has no copy of this file from before the session changed it.") }
      case "cant":
        return { refused: { ...serverBroke(d.why === "time" ? TOO_LONG : incomplete(d.why).says), retry: d.why === "time" ? "now" : "no" } }
      case "picture": {
        const ticket = (s: { mime: string; bytes: Uint8Array }) => pictureTicket(this.#o.tickets, ctx.deviceId, s)
        return { ok: { kind: "picture", path: d.path, how: d.how, ...(d.before ? { before: ticket(d.before) } : {}), ...(d.after ? { after: ticket(d.after) } : {}) } }
      }
    }
  }

  // ===================================================================================================================
  // For the sessions' cards.

  /**
   * The repository a folder is in, for the session's card. Null: none. Undefined: not known (closed, gone, or it couldn't
   * be read). The disk is asked at most every `LOOK.factsMs` for a folder, and after what a person waits for. A folder macOS would ask
   * its user about isn't touched for this.
   */
  repoFacts(folder: string): Promise<RepoFacts | null | undefined> {
    const now = this.#o.clock.now()
    const had = this.#facts.get(folder)
    if (had && now - had.at < LOOK.factsMs) return had.value
    const value = this.#factsOf(folder).catch(() => undefined)
    this.#facts.delete(folder)
    this.#facts.set(folder, { at: now, value })
    for (const k of this.#facts.keys()) {
      if (this.#facts.size <= LOOK.factsKept) break
      this.#facts.delete(k)
    }
    return value
  }

  async #factsOf(folder: string): Promise<RepoFacts | null | undefined> {
    if (this.#stopped || typeof folder !== "string" || !path.isAbsolute(folder)) return undefined
    const r = await this.#o.judge.resolve(folder, false)
    if (r.kind !== "ok" || !r.stat.isDirectory() || !this.#o.judge.judgeReal(r.real, "view", folder).open) return undefined
    this.looks++
    const a = await this.#o.pool.ask({ kind: "look", judge: this.#o.judge.facts(), ms: LOOK.lookMs, places: [{ folder, real: r.real, commits: null }] }, { urgent: false })
    return (a.kind === "done" ? a.result : a.kind === "over" ? a.places : undefined)?.[0]?.repo
  }

  // ===================================================================================================================
  // What there is to look at.

  async #slot(folder: string): Promise<Slot> {
    const shown = shownPath(toBytes(folder))
    const o = await this.#o.judge.openJudged(folder, "view", "folder")
    if (o.ok) {
      await o.handle.close().catch(nothing)
      return { folder, shown, access: "open", real: o.real }
    }
    return { folder, shown, access: o.why === "gone" || o.why === "not_folder" ? "gone" : "closed", why: o }
  }

  /** Why a target can't be followed, or null. */
  async #refuses(target: ChangesTarget): Promise<Refused | null> {
    if (target.kind === "session") return this.#o.sessions?.get(target.sessionId) ? null : sessionRefusal(this.#o.sessions, target.sessionId, NO_CONVERSATION)
    if (!path.isAbsolute(target.folder) || target.folder.includes("\0")) return { refused: invalid("That isn't a folder the server can use.", "target") }
    const s = await this.#slot(target.folder)
    if (s.access === "open" || (s.access === "gone" && s.why?.why === "gone")) return null
    return { refused: refusalOf(s.why!, this.#o.judge, target.folder, { of: "folder" }) }
  }

  /** The folders of a target and, for a session, what its calls say; null when the session is gone. */
  async #ask(target: ChangesTarget, e?: Entry): Promise<Asked | null> {
    if (target.kind === "folder") return { slots: [await this.#slot(target.folder)], heads: new Map(), helpers: 0 }
    const s = this.#o.sessions?.get(target.sessionId)
    if (!s) return null
    const work = await this.#work(e, s.at)
    const last = work?.last
    const { kept, heads } = await this.#o.store.of(target.sessionId).catch(() => ({ kept: [], heads: new Map<string, string>() }))
    const slots: Slot[] = []
    let more = false
    const first = { folder: s.summary.project.folder, why: "first" }
    for (const f of [first, ...(last?.folders ?? [])]) {
      if (!path.isAbsolute(f.folder) || slots.some((x) => x.folder === f.folder)) continue
      const slot = await this.#slot(f.folder)
      if (slot.real !== undefined) {
        const real = slot.real
        if (slots.some((x) => x.real === real)) continue
        // A folder below one that is shown is shown with it, unless it is a working copy of its own.
        const inside = slots.some((x) => x.real !== undefined && real.startsWith(x.real === "/" ? "/" : x.real + "/"))
        if (inside && !(await fs.promises.lstat(path.join(real, ".git")).catch(() => null))) continue
      }
      if (slots.length >= LOOK.places) {
        more = true
        break
      }
      slots.push(slot)
    }
    const lacks = work && !last ? "not_read" : last && last.helpersNotRead > 0 ? "helpers" : more ? "folders" : undefined
    return {
      slots, heads, helpers: last?.helpersNotRead ?? 0,
      ...(last ? { session: { workedOn: work!.calls.workedOn(), windows: work!.calls.windows(this.#o.clock.now()), kept } } : {}),
      ...(last?.times.startedAt !== undefined ? { since: last.times.startedAt } : {}),
      ...(lacks ? { lacks } : {}),
    }
  }

  /** The session's calls: kept up while it is followed, else read once. Undefined: nobody can say. */
  async #work(e: Entry | undefined, at: ConversationAt | null | undefined): Promise<Work | undefined> {
    const c = this.#o.conversations
    if (!c || at === undefined) return undefined
    // It has no conversation yet, so it has done nothing.
    if (at === null) return { calls: new Calls(), last: { there: false, times: { exact: true }, folders: [], helpersNotRead: 0 } }
    if (e) {
      this.#hear(e, c, at)
      if (!e.work.last) await this.#within(e.first.done)
      return e.work
    }
    const work: Work = { calls: new Calls() }
    const news = await this.#within(c.lookWork(at).catch(() => null))
    if (news) take(work, news)
    return work
  }

  /** What comes in time; undefined when it doesn't. */
  async #within<T>(p: Promise<T>): Promise<T | undefined> {
    let cancel = nothing
    const limit = new Promise<undefined>((r) => {
      cancel = this.#o.timer.after(this.#o.firstNewsMs ?? LOOK.newsMs, () => r(undefined))
    })
    const v = await Promise.race([p, limit])
    cancel()
    return v
  }

  /** A folder a tool of the session's wrote in, outside its own folders. */
  async #further(asked: Asked, folder: string): Promise<Slot | undefined> {
    const seen = new Set<string>()
    for (const t of asked.session?.workedOn ?? []) {
      const dir = path.dirname(t.path)
      if (seen.has(dir)) continue
      seen.add(dir)
      const r = await this.#o.judge.resolve(dir, false)
      if (shownPath(toBytes(r.kind === "ok" ? r.real : dir)) === folder) return this.#slot(r.kind === "ok" ? r.real : dir)
    }
    return undefined
  }

  // ===================================================================================================================
  // A followed target.

  #begin(key: string, target: ChangesTarget): Entry {
    let tell = nothing
    const done = new Promise<void>((r) => (tell = r))
    const e: Entry = {
      key, target, follows: new Set(), holders: 0, work: { calls: new Calls() }, first: { done, tell }, at: "", stopWork: nothing, watchers: new Map(), gits: new Map(),
      viewAt: 0, running: null, again: false, nextAt: 0, cancelNext: null, cancelTick: nothing, ended: false,
    }
    this.#entries.set(key, e)
    return e
  }

  #dropHold(e: Entry): void {
    if (e.holders === 0 && e.follows.size === 0) this.#end(e)
  }

  #end(e: Entry): void {
    if (e.ended) return
    e.ended = true
    this.#entries.delete(e.key)
    e.stopWork()
    e.first.tell()
    e.cancelNext?.()
    e.cancelTick()
    for (const w of e.watchers.values()) w.close()
    e.watchers.clear()
    for (const f of [...e.follows]) f.end()
  }

  #hear(e: Entry, c: NonNullable<ChangesOptions["conversations"]>, at: ConversationAt): void {
    const key = JSON.stringify([at.agent, at.sessionId, at.path])
    if (e.at === key || e.ended) return
    e.stopWork()
    e.at = key
    e.work = { calls: new Calls() }
    const work = e.work
    e.stopWork = c.watchWork(at, (news) => {
      if (e.work !== work || e.ended) return
      take(work, news)
      const sessionId = (e.target as { sessionId: string }).sessionId
      for (const x of news.calls) if (x.kind === "file" && x.state === "not_run") void this.#o.store.notEdited({ sessionId, callId: x.callId })
      e.first.tell()
      this.#soon(e)
    })
  }

  /** Looks again as soon as it may. */
  #soon(e: Entry): void {
    if (e.ended || e.cancelNext) return
    if (e.running) {
      e.again = true
      return
    }
    e.cancelNext = this.#o.timer.after(Math.max(LOOK.joinMs, e.nextAt - mono()), () => {
      e.cancelNext = null
      this.#look(e, false).catch((err: unknown) => this.#o.report(errorWord(err)))
    })
  }

  /** One look, shared by all who want one now; its view goes to everybody who follows. Null: the target is gone. */
  #look(e: Entry, urgent: boolean): Promise<ChangesView | null> {
    if (e.running) return e.running
    e.cancelNext?.()
    e.cancelNext = null
    e.cancelTick()
    e.again = false
    const began = mono()
    const run = (async () => {
      try {
        const asked = await this.#ask(e.target, e)
        if (!asked) {
          this.#end(e)
          return null
        }
        if (e.ended) return null
        const looked = mono()
        const places = await this.#places(asked, e, urgent)
        const took = mono() - looked
        if (!places || e.ended) return e.ended ? null : e.view!
        const view: ChangesView = { target: e.target, readAt: this.#o.clock.now(), places }
        e.view = view
        e.viewAt = mono()
        e.nextAt = began + Math.max(LOOK.gapMs, took * LOOK.rest)
        for (const f of e.follows) {
          try {
            f.put(view)
          } catch (err) {
            this.#o.report(errorWord(err))
          }
        }
        void this.#watch(e, asked.slots, places)
        return view
      } finally {
        e.running = null
        if (!e.ended) {
          e.nextAt = Math.max(e.nextAt, began + LOOK.gapMs)
          e.cancelTick = this.#o.timer.after(this.#o.everyMs ?? LOOK.everyMs, () => this.#soon(e))
          if (e.again) {
            e.again = false
            this.#soon(e)
          }
        }
      }
    })()
    e.running = run
    return run
  }

  /** Undefined: it never got its turn, and what was seen last still stands. */
  async #places(asked: Asked, e: Entry, urgent: boolean): Promise<ChangePlace[] | undefined> {
    const open = asked.slots.filter((s) => s.real !== undefined)
    const session = e.target.kind === "session"
    const asks = open.map((s): PlaceAsk => {
      const from = asked.heads.get(s.folder)
      const commits = !session ? { max: LOOK.projectCommits } : from === undefined && asked.since === undefined ? null
        : { max: LOOK.commits, ...(from !== undefined ? { notFrom: from } : {}), ...(asked.since !== undefined ? { since: Math.floor(asked.since / SECOND) } : {}) }
      return { folder: s.shown, real: s.real!, commits }
    })
    let found: ChangePlace[] = []
    if (asks.length > 0 || (asked.session?.workedOn.length ?? 0) > 0) {
      this.looks++
      const a = await this.#o.pool.ask({ kind: "look", judge: this.#o.judge.facts(), ms: LOOK.lookMs, places: asks, ...(asked.session ? { session: asked.session } : {}) }, { urgent })
      if (a.kind === "busy" && e.view) {
        e.again = true
        return undefined
      }
      found = seen(a, asks)
    }
    const places: ChangePlace[] = asked.slots.map((s) => (s.real === undefined ? { folder: s.shown, access: s.access } : found[open.indexOf(s)]!))
    places.push(...found.slice(open.length))
    const first = places.find((p) => p.access === "open")
    if (first && asked.lacks === "not_read") first.incomplete ??= { why: "time", says: "The conversation is still being read, so what the session itself changed isn't known yet." }
    if (first && asked.lacks === "helpers")
      first.incomplete ??= { why: "too_large", says: `What ${asked.helpers} of its sub-agents changed couldn't be read, so more may have changed than is listed as the session's.` }
    if (first && asked.lacks === "folders") first.incomplete ??= { why: "too_many_files", says: `The session worked in more than ${LOOK.places} folders; the rest aren't shown.` }
    return places.slice(0, LOOK.places)
  }

  // ---- watching ------------------------------------------------------------------------------------------------------

  /**
   * Watched: each folder itself, where its `HEAD` and index are, and the folders of files that changed already. Never
   * the whole tree (it may be enormous); the rest is found by the look every 10 s.
   */
  async #watch(e: Entry, slots: Slot[], places: ChangePlace[]): Promise<void> {
    const open = slots.filter((s) => s.real !== undefined)
    for (const s of open) {
      const p = places.find((x) => x.folder === s.shown)
      if (!p?.repo || e.gits.has(s.real!)) continue
      const a = await this.#o.pool.ask({ kind: "where", judge: this.#o.judge.facts(), ms: LOOK.lookMs, real: s.real! }, { urgent: false })
      if (a.kind === "done" && a.result !== null) e.gits.set(s.real!, a.result)
    }
    if (e.ended) return
    const want = new Set<string>()
    for (const s of open) want.add(s.real!)
    for (const s of open) if (e.gits.has(s.real!)) want.add(e.gits.get(s.real!)!)
    for (const s of open) {
      const p = places.find((x) => x.folder === s.shown)
      for (const f of [...(p?.whoChanged ?? []), ...(p?.uncommitted ?? [])]) {
        if (want.size >= LOOK.watched) break
        if (!f.closed) want.add(path.join(s.real!, path.dirname(f.path)))
      }
    }
    for (const [dir, w] of e.watchers) {
      if (want.has(dir)) continue
      w.close()
      e.watchers.delete(dir)
    }
    let anew = false
    for (const dir of want) {
      if (e.watchers.has(dir)) continue
      let w: fs.FSWatcher
      const over = (): void => {
        w.close()
        if (e.watchers.get(dir) === w) e.watchers.delete(dir)
      }
      try {
        w = fs.watch(dir, { persistent: false }, (what, name) => {
          // The folder itself went: one made anew in its place is watched anew.
          if (what === "rename" && name === path.basename(dir)) over()
          this.#soon(e)
        })
      } catch {
        continue // gone, or no watchers left: the look every 10 s finds it
      }
      w.on("error", over)
      this.#open.add(w)
      w.on("close", () => this.#open.delete(w))
      e.watchers.set(dir, w)
      anew = true
    }
    // What changed after the look and before its folder was watched was told by nobody.
    if (anew) this.#soon(e)
  }
}

function take(work: Work, news: WorkNews): void {
  work.calls.take(news)
  const { calls: _c, whole: _w, ...rest } = news
  work.last = rest
}

function known(t: RequestOf<"changes.follow">["target"]): ChangesTarget | null {
  return t.kind === "session" || t.kind === "folder" ? (t as ChangesTarget) : null
}

/** A path below a folder, as the lists give it: no step up, nothing of the repository's own. */
function below(p: string): boolean {
  return p !== "" && p.length <= FILES.path && !p.includes("\0") && p.split("/").every((x) => x !== "" && x !== "." && x !== ".." && x.toLowerCase() !== ".git")
}

/** What a look answered, whatever became of it: never less than "not known". */
function seen(a: Answer<"look">, asks: PlaceAsk[]): ChangePlace[] {
  if (a.kind === "done") return a.result
  const why = a.kind === "failed" ? (a.why === "ERR_WORKER_OUT_OF_MEMORY" ? "too_large" : "repository_unsupported") : "time"
  const told = a.kind === "over" ? (a.places ?? []) : []
  const all = asks.map((p, i): ChangePlace => (told[i]?.folder === p.folder ? told[i]! : { folder: p.folder, access: "open" }))
  return [...all, ...told.slice(asks.length)].map((p) => (p.access === "open" ? { ...p, incomplete: p.incomplete ?? incomplete(why) } : p))
}
