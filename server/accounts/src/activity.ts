/**
 * `activity.report` (PROTOCOL §6.8, §6.10): what the agents did, day by day, in each of their folders.
 *
 * It is counted from the conversations the agents keep themselves, however a session began, and written down for good in `activity/<year>.json`,
 * since the agents delete their records after some weeks: no figure of a day ever shrinks. A year that was damaged is counted anew from what is
 * left of them, and its file says so for good (`partial`). What no file says, that an agent waited for a yes, is what the server saw itself.
 *
 * Work is the time between two lines of a turn, of a silence only so much as is likely to have been work (`SILENCE`). Not work: what lies between
 * two turns, and a wait for the person. A session and its helpers are one worker: what they do at once counts once. The hidden look-ups are never
 * counted (AS-34).
 */
import fs from "node:fs/promises"
import path from "node:path"
import type { ActivityReport, ReportPeriod, StepKind } from "../../codec/src/index.ts"
import { eachLine, isGoingOn, lineReaderFor, parseLine, threadOf } from "../../conversations/src/index.ts"
import type { AccountFolder } from "../../conversations/src/index.ts"
import { FILES } from "../../storage/src/index.ts"
import type { AgentName, Clock, Report, Sessions, Storage, Timer } from "./ports.ts"
import { projectDirName } from "./claude/lookup.ts"
import { addDays, dayInZone, momentIn, whenDayBegins } from "./when.ts"
import { CONVERSATION_DEPTH, COUNTED_AT_LEAST, COUNTED_AT_REST, PROJECTS_SHOWN, SECOND, SILENCE, WEEKS_BEFORE } from "./limits.ts"
import { says, Shared } from "./util.ts"
import { CONVERSATION_FOLDERS, agentPath } from "./agent-accounts/paths.ts"

/** LISTS 13 (2026-12-14), by the makers' own documentation: tools whose work is to change a file named in the call. */
export const WRITES_INTO_FILES: Record<AgentName, readonly string[]> = {
  claude_code: ["Edit", "NotebookEdit", "Write"],
  codex: ["apply_patch"],
}
const KINDS: readonly StepKind[] = ["changes", "commands", "reading", "web", "other"]
/** Each period as so many stretches of so many days. */
const PERIODS: Record<ReportPeriod, { stretches: number; days: number }> = { fortnight: { stretches: 14, days: 1 }, year: { stretches: 52, days: 7 } }
/** What the contract holds of a name and of a path. */
const NAME = 200
const FOLDER = 4_096
/** A conversation says within its first lines which one it is. */
const FIRST_LINES = 20

type YearFile = Awaited<ReturnType<typeof openYear>> extends { get(): infer T } ? T : never
type Day = YearFile["days"][number]
type Span = [from: number, to: number]

const openYear = (files: Storage["files"], year: string) => files.open(FILES.activityYear, year)

/** As the agents write them down: what was new, what was put into the makers' short memory or read from it, and what came out. */
interface Tokens { fresh: number; written: number; reread: number; output: number }

/** What one conversation comes to. Moments, not days: the waits the server saw are taken out later. */
interface Counted {
  agent: AgentName
  file: string
  helper: boolean
  /** Its own name among the conversations of its agent, and for a helper that of whoever called it. */
  name: string
  calledBy?: string
  folder?: string
  begunAt?: number
  work: Span[]
  waits: Span[]
  stops: Span[]
  days: Map<string, { tokens: Tokens; kinds: Partial<Record<StepKind, number>>; messages: number }>
}

/** A conversation's file. */
interface Found {
  agent: AgentName
  path: string
  helper: boolean
  size: number
  mtimeMs: number
}

export interface ActivityOptions {
  clock: Clock
  timer: Timer
  report: Report
  files: Storage["files"]
  sessions: Pick<Sessions, "list" | "onChange">
  /** Every folder of every agent, those of removed accounts too. */
  folders(): readonly AccountFolder[]
  /** Where the server's own look-ups run. */
  hiddenFolders: readonly string[]
  zone?: string
}

export class Activity {
  readonly o: ActivityOptions
  readonly #counted = new Map<string, { of: string; out: Counted[] }>()
  readonly #firstIds = new Map<string, { size: number; id: string }>()
  /** Waits for the person as the server saw them, by the conversation's file. */
  readonly #waits = new Map<string, { from: number; to?: number }[]>()
  /** The first day of the latest year that was made anew: what lies before it may not have been counted. */
  #anewFrom: string | undefined
  readonly #update = new Shared<Map<string, Day>>()
  #unhear: (() => void) | undefined
  #next: (() => void) | undefined
  /** One writing after the other: each begins with what the one before it left. */
  #writing: Promise<unknown> = Promise.resolve()

  constructor(o: ActivityOptions) {
    this.o = o
  }

  start(): void {
    this.#unhear = this.o.sessions.onChange((_id, now) => {
      this.#seen(now)
      this.#atRest()
    })
    for (const k of this.o.sessions.list()) this.#seen(k)
    // The start is a rest like any other: what was written while the server didn't run is counted, once the computer has settled.
    this.#countedAt = this.o.clock.now()
    this.#countIn(COUNTED_AT_REST)
  }
  #countIn(ms: number): void {
    this.#next?.()
    const latest = this.#countedAt + COUNTED_AT_LEAST - this.o.clock.now()
    this.#next = this.o.timer.after(Math.max(0, Math.min(ms, latest)), () => {
      this.#uncounted = this.#busy
      this.#countedAt = this.o.clock.now()
      void this.update().catch(() => {})
      this.#countIn(COUNTED_AT_LEAST)
    })
  }
  #countedAt = 0
  /** Something worked, or waited, since the last counting. */
  #uncounted = false
  #atRest(): void {
    const busy = this.o.sessions.list().some((k) => "kind" in k.summary.state && (k.summary.state.kind === "under_way" || k.summary.state.kind === "asks_you"))
    if (busy === this.#busy) return
    this.#busy = busy
    if (busy) this.#uncounted = true
    if (this.#uncounted) this.#countIn(busy ? COUNTED_AT_LEAST : COUNTED_AT_REST)
  }
  #busy = false
  async stop(): Promise<void> {
    this.#unhear?.()
    this.#next?.()
    await this.#writing
  }

  // ---- What no file says

  #seen(now: ReturnType<Sessions["list"]>[number] | null): void {
    const file = now?.at?.path
    if (!file) return
    const waits = this.#waits.get(file) ?? []
    const open = waits.at(-1)
    const asks = "kind" in now.summary.state && now.summary.state.kind === "asks_you"
    if (asks && (!open || open.to !== undefined)) this.#waits.set(file, [...waits, { from: this.o.clock.now() }])
    else if (!asks && open && open.to === undefined) open.to = this.o.clock.now()
  }

  // ---- Counting the conversations

  async #files(): Promise<Found[]> {
    const hidden = new Set(this.o.hiddenFolders.map(projectDirName))
    const out: Found[] = []
    const seen = new Set<string>()
    const walk = async (at: AccountFolder, rel: string, depth: number): Promise<void> => {
      let entries
      try {
        entries = await fs.readdir(agentPath(at.agent, at.folder, rel), { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (at.agent === "claude_code" && rel === "projects" && hidden.has(e.name)) continue
        const next = `${rel}/${e.name}`
        if (e.isDirectory()) {
          if (depth < CONVERSATION_DEPTH) await walk(at, next, depth + 1)
        } else if (e.isFile() && e.name.endsWith(".jsonl")) {
          try {
            const file = agentPath(at.agent, at.folder, next)
            const st = await fs.stat(file)
            const one = `${st.dev}:${st.ino}`
            if (!seen.has(one)) out.push({ agent: at.agent, path: file, helper: next.includes("/subagents/"), size: st.size, mtimeMs: st.mtimeMs })
            seen.add(one)
          } catch {
            /* gone meanwhile, or not one of ours */
          }
        }
      }
    }
    for (const at of this.o.folders()) for (const top of CONVERSATION_FOLDERS[at.agent]) await walk(at, top, 0)
    return out
  }

  /** Copies begin with the lines they were copied from: those with the same first line are counted together, each line once. */
  async #firstId(f: { path: string; size: number }): Promise<string> {
    const kept = this.#firstIds.get(f.path)
    if (kept && kept.size <= f.size) return kept.id
    let id = ""
    let left = FIRST_LINES
    await eachLine(f.path, (l) => {
      const o = parseLine(l.text) as { uuid?: unknown } | null
      if (typeof o?.uuid === "string") id = o.uuid
      return id === "" && --left > 0
    }).catch(() => {})
    this.#firstIds.set(f.path, { size: f.size, id: id || f.path })
    return id || f.path
  }

  async #count(): Promise<Counted[]> {
    const groups = new Map<string, Found[]>()
    for (const f of await this.#files()) {
      const id = f.agent === "codex" ? f.path : await this.#firstId(f)
      groups.set(id, [...(groups.get(id) ?? []), f])
    }
    for (const id of this.#counted.keys()) if (!groups.has(id)) this.#counted.delete(id)
    const out: Counted[] = []
    for (const [id, files] of groups) {
      files.sort((a, b) => a.mtimeMs - b.mtimeMs)
      const of = files.map((f) => `${f.path}\0${f.size}\0${f.mtimeMs}`).join("\0")
      let had = this.#counted.get(id)
      if (had?.of !== of) {
        const seen = new Set<string>()
        had = { of, out: [] }
        for (const f of files) had.out.push(await this.#countFile(f, seen))
        this.#counted.set(id, had)
      }
      out.push(...had.out)
    }
    const hidden = new Set(this.o.hiddenFolders)
    return out.filter((c) => c.folder === undefined || !hidden.has(c.folder))
  }

  async #countFile(f: Found, seen: Set<string>): Promise<Counted> {
    const c: Counted = { agent: f.agent, file: f.path, helper: f.helper, ...namesOf(f), work: [], waits: [], stops: [], days: new Map() }
    const reader = lineReaderFor(f.agent, f.helper, true)
    const dayAt = (at: number) => {
      const day = dayInZone(at, this.o.zone)
      let d = c.days.get(day)
      if (!d) c.days.set(day, (d = { tokens: noTokens(), kinds: {}, messages: 0 }))
      return d
    }
    /** Between two turns. */
    let rest = true
    let last: number | undefined
    const tools = new Set<string>()
    const waiting = new Set<string>()
    /** A reply is written in several lines, each with the count so far; Codex counts the whole conversation again and again. */
    const replies = new Map<string, Tokens>()
    let whole: Tokens | undefined
    await eachLine(f.path, (l) => {
      const o = parseLine(l.text) as { uuid?: unknown } | null
      if (o === null) return
      const r = reader.read(o, l.no)
      const uuid = typeof o.uuid === "string" ? o.uuid : undefined
      const again = r.copied === true || (uuid !== undefined && seen.has(uuid))
      // A copy says so of each line it began with. It may be read before what it was copied from, which counts them then.
      if (uuid && r.copied !== true) seen.add(uuid)
      const at = r.at ?? last
      if (at === undefined) return
      if (!again && r.activity && last !== undefined && at > last && !rest) {
        if (waiting.size > 0) push(c.waits, [last, at])
        else push(c.work, [last, Math.min(at, last + (tools.size > 0 ? SILENCE.step : SILENCE.answer))])
      }
      for (const w of r.work ?? []) {
        if (w.f === "waits") waiting.add(w.callId)
        else if (w.f === "waited") {
          waiting.delete(w.callId)
          if (w.from !== undefined && at > w.from && !again) push(c.waits, [w.from, at])
        }
      }
      const begins = (): void => {
        if (again) return
        c.begunAt ??= at
        if (rest) {
          const stop = c.stops.at(-1)
          if (stop && stop[1] > at) stop[1] = at
        }
        rest = false
      }
      const stopped = (words: string): void => {
        rest = true
        if (!again && c.stops.at(-1)?.[0] !== at) c.stops.push([at, Math.max(at, momentIn(words, at) ?? at)])
      }
      for (const h of r.happenings) {
        switch (h.k) {
          case "meta":
            c.folder ??= h.folder
            if (h.helperOf !== undefined) {
              c.helper = true
              c.calledBy = h.helperOf
            }
            break
          case "turn_start": case "task": case "thinking":
            begins()
            break
          case "reply":
            begins()
            if (h.finished) rest = true
            break
          case "person":
            begins()
            if (!again && !c.helper && h.scheduled !== true && !isGoingOn(h.text)) dayAt(at).messages++
            break
          case "command":
            if (h.startsTurn !== true) break
            begins()
            if (!again && !c.helper) dayAt(at).messages++
            break
          case "call": {
            begins()
            tools.add(h.callId)
            if (again || seen.has(h.callId)) break
            seen.add(h.callId)
            const { kinds } = dayAt(at)
            const kind = stepFor(f.agent, h.tool, h.input.work)
            kinds[kind] = (kinds[kind] ?? 0) + 1
            break
          }
          case "result":
            tools.delete(h.callId)
            break
          case "usage": {
            if (again) break
            const now = { fresh: h.input, written: h.cacheWrite, reread: h.cacheRead, output: h.output }
            const before = replies.get(h.msgKey)
            // Copies keep the reply's own id, so the same spending is in several files.
            if (!before && seen.has(h.msgKey)) break
            seen.add(h.msgKey)
            replies.set(h.msgKey, now)
            if (whole === undefined) grow(dayAt(at).tokens, now, before)
            break
          }
          case "totals": {
            const now = { fresh: h.input, written: 0, reread: h.cacheRead, output: h.output }
            if (!again) grow(dayAt(at).tokens, now, whole ?? sumOf(replies))
            whole = now
            break
          }
          case "api_error":
            if (h.what === "limit") stopped(h.text)
            rest = true
            tools.clear()
            break
          case "turn_end":
            if (h.wall && /limit/i.test(h.wall.code ?? "")) stopped(h.wall.says)
            rest = true
            tools.clear()
            break
          case "interrupted":
            rest = true
            tools.clear()
            break
        }
      }
      if (again) rest = true
      if (r.activity && (last === undefined || at > last)) last = at
    }).catch(() => {})
    return c
  }

  /** Every day as the conversations and what the server saw tell it. */
  #days(all: Counted[]): Map<string, Day> {
    const now = this.o.clock.now()
    const zone = this.o.zone
    const days = new Map<string, Day>()
    const dayFor = (day: string): Day => {
      let d = days.get(day)
      if (!d) days.set(day, (d = nothingOn(day)))
      return d
    }
    const add = (spans: Span[], fn: (d: Day, seconds: number) => void): void => {
      for (const s of spans) for (const [day, [from, to]] of cutAtMidnight(s, zone)) fn(dayFor(day), (to - from) / SECOND)
    }
    const stops = new Map<AgentName, Span[]>()
    for (const { of, files } of workers(all)) {
      const folder = says(of.folder ?? path.dirname(of.file), FOLDER)
      const waits: Span[] = []
      const work: Span[] = []
      for (const c of files) {
        const own = joined([...c.waits, ...(this.#waits.get(c.file) ?? []).map((w): Span => [w.from, w.to ?? now])])
        waits.push(...own)
        work.push(...without(joined(c.work), own))
      }
      add(joined(work), (d, seconds) => {
        d.seconds += seconds
        entry(d.projects, (p) => p.folder === folder, () => ({ folder, name: says(path.basename(folder) || folder, NAME), seconds: 0 })).seconds += seconds
        itsShare(d, of.agent).seconds += seconds
      })
      for (const [from] of joined(waits)) dayFor(dayInZone(from, zone)).you.waits++
      add(joined(waits), (d, seconds) => {
        d.you.waitedSeconds += seconds
      })
      for (const c of files) {
        if (c.begunAt !== undefined && !c.helper) dayFor(dayInZone(c.begunAt, zone)).sessions++
        for (const [day, x] of c.days) {
          const d = dayFor(day)
          d.tokens.read += x.tokens.fresh + x.tokens.written + x.tokens.reread
          d.tokens.written += x.tokens.output
          for (const [kind, steps] of Object.entries(x.kinds)) {
            entry(d.kinds, (k) => k.kind === kind, () => ({ kind: kind as StepKind, steps: 0 })).steps += steps
            if (c.helper) d.helperSteps += steps
          }
          d.you.messages += x.messages
        }
        stops.set(c.agent, [...(stops.get(c.agent) ?? []), ...c.stops.map(([from, to]): Span => [from, Math.min(to, Math.max(from, now))])])
      }
    }
    // Many sessions that meet one limit are stopped by it once: the others run into it within minutes of the first.
    for (const [name, spans] of stops) {
      for (const s of joined(spans, SILENCE.answer)) itsShare(dayFor(dayInZone(s[0], zone)), name).limitTimes++
      add(joined(spans, SILENCE.answer), (d, seconds) => {
        itsShare(d, name).limitSeconds += seconds
      })
    }
    for (const d of days.values()) whole(d)
    return days
  }

  // ---- Keeping it

  /** Counts, writes down what grew, and gives every day there is. One run for everybody who asks meanwhile. */
  update(): Promise<Map<string, Day>> {
    return this.#update.run(async () => this.#write(this.#days(await this.#count())))
  }

  #write(fresh: Map<string, Day>): Promise<Map<string, Day>> {
    const run = this.#writing.then(() => this.#writeNow(fresh))
    this.#writing = run.catch(() => {})
    return run
  }

  async #writeNow(fresh: Map<string, Day>): Promise<Map<string, Day>> {
    const today = dayInZone(this.o.clock.now(), this.o.zone)
    const names = await this.o.files.folder.list("activity").catch(() => [] as string[])
    const years = new Set([...names.flatMap((n) => /^(\d{4})\.json$/.exec(n)?.[1] ?? []), ...[...fresh.keys(), today].map((d) => d.slice(0, 4))])
    const all = new Map<string, Day>()
    let anewFrom: string | undefined
    for (const y of [...years].sort()) {
      const next = new Map<string, Day>()
      const mine = <T>(m: Map<string, T>) => [...m].filter(([d]) => d.startsWith(`${y}-`))
      let store: Awaited<ReturnType<typeof openYear>> | undefined
      let anew = false
      let marked = false
      try {
        store = await openYear(this.o.files, y)
        for (const d of store.get().days) next.set(d.day, structuredClone(d) as Day)
        marked = store.get().partial === true
        anew = marked || store.setAsideAs !== undefined
        if (anew && !marked) this.o.report({ kind: "activity", what: "set_aside" })
      } catch {
        this.o.report({ kind: "activity", what: "write_failed" })
      }
      const before = JSON.stringify([...next.values()])
      for (const [d, f] of mine(fresh)) next.set(d, grown(next.get(d), f))
      // The first day it counts is known from then on, also when nothing happened on it.
      if (today.startsWith(y) && next.size === 0 && (anew || fresh.size + all.size === 0)) next.set(today, nothingOn(today))
      const days = [...next.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
      for (const d of days) all.set(d.day, d)
      // Of a year gone by nothing may be left: then it is whole from the next on.
      if (anew) anewFrom = days[0]?.day ?? `${Number(y) + 1}-01-01`
      if (JSON.stringify([...next.values()]) === before && anew === marked) continue
      try {
        if (!store) throw new Error("not open")
        await store.update((d) => {
          d.days = days
          if (anew) d.partial = true
        })
        this.o.report({ kind: "activity", what: "counted" })
      } catch {
        this.o.report({ kind: "activity", what: "write_failed" })
      }
    }
    this.#anewFrom = anewFrom
    return all
  }

  // ---- The report

  async report(period: ReportPeriod): Promise<ActivityReport> {
    const all = await this.update()
    const readAt = this.o.clock.now()
    const to = dayInZone(readAt, this.o.zone)
    const { stretches, days } = PERIODS[period]
    const from = addDays(to, 1 - stretches * days)
    const first = this.#anewFrom ?? [...all.keys()].sort()[0] ?? to
    const countedFrom = first < to ? first : to
    const within = (a: string, b: string) => [...all.values()].filter((d) => d.day >= a && d.day <= b)
    const workOf = (a: string, b: string) => within(a, b).reduce((n, d) => n + d.seconds, 0)
    const when: ActivityReport["when"] = []
    for (let i = 0; i < stretches; i++) {
      const a = addDays(from, i * days)
      const b = addDays(a, days - 1)
      if (b >= countedFrom) when.push({ from: a > countedFrom ? a : countedFrom, seconds: workOf(a, b) })
    }
    const weeksBefore: number[] = []
    for (let i = 1; days === 1 && i <= WEEKS_BEFORE && addDays(from, -7 * i) >= countedFrom; i++) weeksBefore.push(workOf(addDays(from, -7 * i), addDays(from, 6 - 7 * i)))
    const sum = nothingOn(to)
    for (const d of within(from, to)) {
      sum.sessions += d.sessions
      sum.seconds += d.seconds
      sum.helperSteps += d.helperSteps
      for (const p of d.projects) entry(sum.projects, (q) => q.folder === p.folder, () => ({ ...p, seconds: 0 })).seconds += p.seconds
      for (const k of d.kinds) entry(sum.kinds, (x) => x.kind === k.kind, () => ({ kind: k.kind, steps: 0 })).steps += k.steps
      for (const a of d.agents) {
        const x = itsShare(sum, a.agent)
        for (const f of ["limitSeconds", "limitTimes", "seconds"] as const) x[f] += a[f]
      }
      for (const k of ["read", "written"] as const) sum.tokens[k] += d.tokens[k]
      for (const k of ["messages", "waitedSeconds", "waits"] as const) sum.you[k] += d.you[k]
    }
    sum.projects.sort((a, b) => b.seconds - a.seconds || (a.folder < b.folder ? -1 : 1))
    sum.agents.sort((a, b) => (a.agent < b.agent ? -1 : 1))
    const others = sum.projects.slice(PROJECTS_SHOWN)
    return {
      period,
      readAt,
      timeZone: this.o.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      from,
      to,
      countedFrom,
      worked: { sessions: sum.sessions, seconds: sum.seconds },
      when,
      weeksBefore,
      where: {
        projects: sum.projects.slice(0, PROJECTS_SHOWN).map(({ name, folder, seconds }) => ({ name, folder, seconds })),
        ...(others.length > 0 ? { otherProjects: { count: others.length, seconds: others.reduce((n, p) => n + p.seconds, 0) } } : {}),
        kinds: KINDS.flatMap((kind) => sum.kinds.find((k) => k.kind === kind) ?? []),
        helperSteps: sum.helperSteps,
      },
      agents: sum.agents,
      tokens: sum.tokens,
      you: sum.you,
    }
  }
}

function stepFor(agent: AgentName, tool: string, work: string): StepKind {
  if (WRITES_INTO_FILES[agent].includes(tool)) return "changes"
  if (work === "fetch" || /^web_?search/i.test(tool)) return "web"
  if (work === "run") return "commands"
  return work === "read" || work === "search" ? "reading" : "other"
}

/**
 * What a conversation goes by among its agent's: Claude Code's helpers lie in a folder named for the session that called them (`<id>/subagents/`),
 * beside its own `<id>.jsonl`; a helper of Codex is a thread like any, and says at its head who called it.
 */
function namesOf(f: Found): { name: string; calledBy?: string } {
  if (f.agent === "codex") return { name: threadOf(path.basename(f.path)) ?? f.path }
  const name = f.path.replace(/\.jsonl$/, "")
  const above = name.lastIndexOf("/subagents/")
  return above < 0 ? { name } : { name, calledBy: name.slice(0, above) }
}

/** The conversations by whoever began the work: a session with its helpers, and theirs. A helper whose session is gone stands for itself. */
function workers(all: Counted[]): { of: Counted; files: Counted[] }[] {
  const named = new Map(all.map((c) => [c.name, c]))
  const out = new Map<Counted, Counted[]>()
  for (const c of all) {
    let top = c
    const passed = new Set([c])
    for (let up; top.calledBy !== undefined && (up = named.get(top.calledBy)) && !passed.has(up); passed.add(up)) top = up
    out.set(top, [...(out.get(top) ?? []), c])
  }
  return [...out].map(([of, files]) => ({ of, files }))
}

const noTokens = (): Tokens => ({ fresh: 0, written: 0, reread: 0, output: 0 })
const nothingOn = (day: string): Day => ({
  day, sessions: 0, seconds: 0, projects: [], kinds: [], helperSteps: 0, agents: [], tokens: { read: 0, written: 0 }, you: { messages: 0, waits: 0, waitedSeconds: 0 },
})
const itsShare = (d: Day, agent: AgentName) => entry(d.agents, (a) => a.agent === agent, () => ({ agent, seconds: 0, limitTimes: 0, limitSeconds: 0 }))
/** The entry of a list, made where there is none. */
function entry<T>(list: T[], is: (x: T) => boolean, make: () => T): T {
  let x = list.find(is)
  if (x === undefined) list.push((x = make()))
  return x
}

/** Adds what a count grew by since `before`. */
function grow(to: Tokens, now: Tokens, before: Tokens = noTokens()): void {
  for (const k of ["fresh", "output", "reread", "written"] as const) to[k] += Math.max(0, now[k] - before[k])
}
function sumOf(replies: Map<string, Tokens>): Tokens {
  const sum = noTokens()
  for (const r of replies.values()) grow(sum, r)
  return sum
}

/** Whole seconds, as the contract has them. */
function whole(d: Day): void {
  for (const x of [d, ...d.projects, ...d.agents]) x.seconds = Math.round(x.seconds)
  for (const a of d.agents) a.limitSeconds = Math.round(a.limitSeconds)
  d.you.waitedSeconds = Math.round(d.you.waitedSeconds)
}

const amountOf = (d: Day): number => d.kinds.reduce((n, k) => n + k.steps, 0) + d.you.messages + d.tokens.written

/**
 * A day as it was written down and as it is counted now. Nothing shrinks. The times grow only with the lines: counted after a restart, the
 * waits the server saw before it would be taken for work.
 */
export function grown(kept: Day | undefined, now: Day): Day {
  if (!kept) return now
  const more = amountOf(now) > amountOf(kept)
  const larger = <T extends object>(a: T, b: T | undefined, times = more): T => {
    const out = { ...a }
    for (const [k, v] of Object.entries(b ?? {})) {
      const had = (a as Record<string, unknown>)[k]
      if (typeof v === "number" && typeof had === "number" && (times || k !== "seconds")) (out as Record<string, unknown>)[k] = Math.max(had, v)
    }
    return out
  }
  const lists = <T extends object>(a: T[], b: T[], key: keyof T): T[] => [
    ...a.map((x) => larger(x, b.find((y) => y[key] === x[key]))),
    ...b.filter((y) => !a.some((x) => x[key] === y[key])),
  ]
  return {
    ...larger(kept, now),
    tokens: larger(kept.tokens, now.tokens),
    projects: lists(kept.projects, now.projects, "folder"),
    kinds: lists(kept.kinds, now.kinds, "kind"),
    agents: lists(kept.agents, now.agents, "agent"),
    you: larger(kept.you, now.you),
  }
}

// ---- Stretches of time

function push(list: Span[], s: Span): void {
  const last = list.at(-1)
  if (last && last[1] === s[0]) last[1] = s[1]
  else list.push(s)
}
/** In order, those that touch made one; `apart`: also those with no more than that between them. */
export function joined(list: Span[], apart = 0): Span[] {
  const out: Span[] = []
  for (const [from, to] of [...list].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1)
    if (last && from - last[1] <= apart) last[1] = Math.max(last[1], to)
    else out.push([from, to])
  }
  return out
}
/** What of `list` lies outside `holes`; both in order. */
export function without(list: Span[], holes: Span[]): Span[] {
  const out: Span[] = []
  for (const [from, to] of list) {
    let at = from
    for (const [a, b] of holes) {
      if (b <= at || a >= to) continue
      if (a > at) out.push([at, a])
      at = b
    }
    if (at < to) out.push([at, to])
  }
  return out
}
/** Cut at midnight, by the calendar of the server's time zone. */
function cutAtMidnight([from, to]: Span, zone: string | undefined): [string, Span][] {
  const out: [string, Span][] = []
  let at = from
  while (at < to) {
    const day = dayInZone(at, zone)
    const end = Math.min(to, Math.max(at + SECOND, whenDayBegins(addDays(day, 1), zone)))
    out.push([day, [at, end]])
    at = end
  }
  return out
}
