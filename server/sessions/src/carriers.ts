/**
 * What carries each session: a terminal the server holds, a process, a job. Put together from the process files, the command lines, the
 * news and the folders, and from it whether a session lives. What can't be told is `undefined`, and never counts as running for ever.
 */
import { lowerId, readRowId } from "./accounts.ts"
import { claudeFolderName } from "./agent-files.ts"
import type { ProcessInfo } from "./computer.ts"
import { CLOCKS_APART, NEWS_IS_LIFE_FOR } from "./limits.ts"
import type { AgentKind, HeldTerminal } from "./ports.ts"
import type { Dossier } from "./dossier.ts"
import type { AgentNews, TasksNews, ToolCallNews } from "./sessions.ts"
import type { Shared } from "./shared.ts"
import type { Table } from "./table.ts"
import type { Folders } from "./watch/folders.ts"
import { jobRuns, jobSays, type Jobs } from "./watch/jobs.ts"
import type { Processes } from "./watch/processes.ts"
import type { HeldTerminals } from "./watch/terminals.ts"

interface Told {
  sessionId: string
  at: number
}

export interface CarriersOptions {
  shared: Shared
  table: Table
  folders: Folders
  processes: Processes
  terminals: HeldTerminals
  jobs: Jobs
}

export class Carriers {
  readonly #o: CarriersOptions
  /** The latest session each process and each terminal was said (by news) to carry. */
  readonly #byPid = new Map<number, Told>()
  readonly #byTerminal = new Map<string, Told>()
  /** Processes matched to a conversation by their folder: for as long as they live. */
  readonly #matched = new Map<number, string>()
  /** Which session a process's command line means: said once, meant from then on. */
  readonly #named = new Map<number, { told: string; id: string }>()

  constructor(o: CarriersOptions) {
    this.#o = o
  }

  /** Sessions are called otherwise now. */
  renamed(names: ReadonlyMap<string, string>): void {
    for (const m of [this.#byPid, this.#byTerminal]) for (const t of (m as Map<unknown, Told>).values()) t.sessionId = names.get(t.sessionId) ?? t.sessionId
    for (const [pid, id] of this.#matched) this.#matched.set(pid, names.get(id) ?? id)
    for (const n of this.#named.values()) n.id = names.get(n.id) ?? n.id
    this.#o.terminals.renamed(names)
  }

  // ---- What the news says of it.

  /** Which session a process and a terminal carry from now on; older news than the last says nothing. */
  heard(news: AgentNews, id: string): void {
    const note = <K>(m: Map<K, Told>, key: K | undefined) => {
      if (key === undefined) return
      const was = m.get(key)
      if (!was || news.at >= was.at) m.set(key, { sessionId: id, at: news.at })
    }
    note(this.#byPid, news.pid)
    note(this.#byTerminal, news.terminalId)
  }

  saidOfPid(pid: number | undefined): string | undefined {
    return pid === undefined ? undefined : this.#byPid.get(pid)?.sessionId
  }
  saidOfTerminal(terminalId: string | undefined): string | undefined {
    return terminalId === undefined ? undefined : this.#byTerminal.get(terminalId)?.sessionId
  }

  /** The session that the process or terminal of some news carried before: by news, else by what was last worked out. */
  before(news: AgentNews, id: string): string | undefined {
    return (
      this.saidOfPid(news.pid) ??
      this.saidOfTerminal(news.terminalId) ??
      this.#o.table.all().find(
        (x) => x.id !== id && ((news.pid !== undefined && x.carrier.pids.includes(news.pid)) || (news.terminalId !== undefined && x.carrier.terminal?.terminalId === news.terminalId)),
      )?.id
    )
  }

  /** The account that news comes from: its file's, else its process's, else its terminal's. */
  accountOfNews(news: AgentNews | ToolCallNews | TasksNews, own: string): string | undefined {
    const { folders, processes, table, terminals } = this.#o
    const byPath = news.path !== undefined ? folders.idOfPath(news.agent, news.path) : undefined
    if (byPath !== undefined) return byPath
    if (table.ofOwn(own).length < 2 && news.pid === undefined && news.terminalId === undefined) return undefined
    const file = news.agent === "claude_code" && news.pid !== undefined ? processes.fileOf(news.pid) : undefined
    if (file) return folders.idAt("claude_code", file.configDir)
    const t = news.terminalId !== undefined ? terminals.get(news.terminalId) : undefined
    const before =
      this.saidOfPid(news.pid) ?? this.saidOfTerminal(news.terminalId) ?? (t && this.#startedFor(t)) ??
      table.ofOwn(own).find((x) => news.pid !== undefined && x.carrier.pids.includes(news.pid))?.id
    const r = before !== undefined ? table.get(before) : undefined
    return r?.agent === news.agent ? r.acct : undefined
  }

  // ---- Which session a terminal shows.

  #startedFor(t: HeldTerminal): string | undefined {
    return this.#o.terminals.startedFor(t, (id) => this.#o.table.nameNow(id))
  }

  /** `guess`: also by its folder alone. */
  shownIn(t: HeldTerminal, guess = true): string | undefined {
    const byTerminal = this.#byTerminal.get(t.terminalId)
    if (t.pid === undefined) return byTerminal?.sessionId ?? this.#startedFor(t)
    const file = this.#o.processes.fileOf(t.pid)
    const sameProcess = this.#byPid.get(t.pid)
    const news = sameProcess && byTerminal ? (byTerminal.at > sameProcess.at ? byTerminal : sameProcess) : (sameProcess ?? byTerminal)
    if (file?.sessionId && (!news || file.mtimeMs >= news.at)) return this.#o.table.idAt(file.sessionId, this.#o.folders.idAt("claude_code", file.configDir))
    return news?.sessionId ?? (guess ? this.#matched.get(t.pid) : undefined) ?? this.#startedFor(t)
  }

  /** The session a process's command line names: its terminal says which of two with one id, else the one written last. */
  #byArguments(pid: number, sessionId: string, agent: AgentKind, inTerminal: string | undefined): string {
    const own = lowerId(sessionId)
    const had = this.#named.get(pid)
    if (had?.told === own && this.#o.table.get(had.id)) return had.id
    const id = inTerminal !== undefined && readRowId(inTerminal).sessionId === own ? inTerminal : this.#o.table.idAt(own)
    // Only once there are files to choose from.
    if (this.#o.table.dossier(id, agent).file) this.#named.set(pid, { told: own, id })
    return id
  }

  // ---- Everything together.

  /** Works out each session's carriers, life and folder from the last reading. */
  link(): void {
    const { shared, table, folders, processes, terminals, jobs } = this.#o
    const now = shared.now()
    for (const r of table.all()) r.carrier = { pids: [] }
    // Terminals the server holds.
    const inTerminal = new Map<number, string>()
    for (const t of terminals.all()) {
      const id = this.shownIn(t)
      terminals.shows(t.terminalId, id)
      if (id === undefined) continue
      if (t.pid !== undefined) inTerminal.set(t.pid, id)
      const r = table.dossier(id, t.agent)
      const had = r.carrier.terminal
      if (!had || (had.ended && !t.ended) || (!!had.ended === !!t.ended && t.startedAt > had.startedAt)) r.carrier.terminal = t
    }
    // Claude Code's process files.
    const filed = new Set<number>()
    for (const f of processes.files) {
      const alive = processes.alive(f.pid, f.procStart, f.startedAt)
      if (alive === false) continue
      filed.add(f.pid)
      // A job's process that waits for work has no conversation yet.
      if (!f.sessionId || (f.kind === "bg" && !f.jobId)) continue
      const r = table.dossierOf(f.sessionId, "claude_code", folders.idAt("claude_code", f.configDir))
      if (processes.readable && processes.otherUses.has(f.pid)) r.notPerson ??= "other_use"
      if (f.entrypoint?.startsWith("sdk-") || (f.kind !== undefined && f.kind !== "interactive" && f.kind !== "bg")) r.notPerson ??= "program"
      if (alive === true) r.carrier.pids.push(f.pid)
      if (!r.carrier.procFile || f.mtimeMs > r.carrier.procFile.mtimeMs) r.carrier.procFile = f
    }
    // Agents' processes without a file of their own.
    const claimed = new Set(table.all().filter((r) => r.carrier.pids.length > 0 || r.carrier.terminal).map((r) => r.id))
    for (const [pid, a] of processes.sessions) {
      if (filed.has(pid)) continue
      const told = this.saidOfPid(pid)
      const byArguments = told === undefined && a.sessionId !== undefined && !a.fork
      const id = told ?? (byArguments ? this.#byArguments(pid, a.sessionId!, a.agent, inTerminal.get(pid)) : (this.#matched.get(pid) ?? this.#byFolder(processes.get(pid)!, a.agent, claimed)))
      if (id === undefined) continue
      if (told === undefined && !byArguments) this.#matched.set(pid, id)
      claimed.add(id)
      const r = table.dossier(id, a.agent)
      if (!r.carrier.pids.includes(pid)) r.carrier.pids.push(pid)
      r.carrier.agentProcess = a
    }
    if (processes.readable) {
      for (const pid of [...this.#matched.keys()]) if (!processes.sessions.has(pid)) this.#matched.delete(pid)
      for (const pid of [...this.#named.keys()]) if (!processes.sessions.has(pid)) this.#named.delete(pid)
    }
    // News that names a process: only the latest session it was said to carry.
    for (const [pid, n] of this.#byPid) {
      const r = table.get(n.sessionId)
      if (!r || processes.alive(pid) !== true || r.carrier.pids.includes(pid)) continue
      const f = processes.files.find((x) => x.pid === pid)
      if (!f || f.mtimeMs < n.at || (f.sessionId !== undefined && table.idAt(f.sessionId, folders.idAt("claude_code", f.configDir)) === n.sessionId)) r.carrier.pids.push(pid)
    }
    for (const j of jobs.all) {
      if (!j.sessionId) continue
      const r = table.dossierOf(j.sessionId, "claude_code", folders.idAt("claude_code", j.configDir))
      if (!r.carrier.job || j.mtimeMs > r.carrier.job.mtimeMs) r.carrier.job = j
    }
    for (const r of table.all()) {
      r.alive = this.#aliveOf(r, now)
      if (r.alive === true) r.lastAliveAt = now
      r.folder = r.said?.folder ?? r.head?.cwd ?? r.carrier.procFile?.cwd ?? r.carrier.terminal?.folder ?? r.news?.folder ?? r.carrier.pids.map((pid) => processes.get(pid)?.cwd).find((c) => c) ?? r.folder
      this.#claims(r)
    }
  }

  #aliveOf(r: Dossier, now: number): boolean | undefined {
    const { processes } = this.#o
    const t = r.carrier.terminal
    if (t && !t.ended) return true
    if (r.carrier.pids.length > 0) return true
    if (t) return false
    if (r.news?.left !== undefined && (r.news.claim === undefined || r.news.left >= r.news.lastAt)) return false
    // A job whose file says it works, with no process: it is starting again, or died while its service was down. Not known.
    if (jobRuns(r.carrier.job)) return undefined
    if (r.runByServer) return r.news !== undefined && now - r.news.lastAt < NEWS_IS_LIFE_FOR ? true : undefined
    if (!processes.readable) return undefined
    if (r.agent === "codex" && processes.codexServer) return undefined
    return false
  }

  /** A process with no word of which conversation it carries: the newest person's conversation begun in its folder since it started. */
  #byFolder(p: ProcessInfo, agent: AgentKind, claimed: ReadonlySet<string>): string | undefined {
    if (!p.cwd) return undefined
    const now = this.#o.shared.now()
    let best: Dossier | undefined
    for (const r of this.#o.table.all()) {
      if (r.agent !== agent || !r.file || claimed.has(r.id) || r.notPerson || r.head?.person === false) continue
      if (agent === "claude_code" && !r.file.path.includes(`/${claudeFolderName(p.cwd)}/`)) continue
      if (agent === "codex" && r.head?.cwd !== p.cwd) continue
      // Begun (or written) since the process started; once the clock has been seen going back, times can't tell.
      const written = Math.max(r.file.mtimeMs, r.said?.stirredAt ?? -Infinity)
      const clockBack = this.#o.shared.era > 0 || (p.startedAt !== undefined && p.startedAt > now + CLOCKS_APART)
      if (!clockBack && p.startedAt !== undefined && written < p.startedAt - CLOCKS_APART) continue
      if (!best || r.file.mtimeMs > best.file!.mtimeMs) best = r
    }
    return best?.id
  }

  /** What Claude Code's process file and a job's state file claim of the turn. */
  #claims(r: Dossier): void {
    const { shared } = this.#o
    const f = r.carrier.procFile
    if (f && f.sessionId === r.own && f.status && r.carrier.pids.includes(f.pid)) {
      const at = f.statusUpdatedAt ?? f.updatedAt ?? f.mtimeMs
      const key = `${f.pid}:${f.status}:${at}`
      if (key !== r.procKey) {
        r.procKey = key
        const kind = f.status === "busy" ? "open" : f.status === "waiting" ? "waiting" : f.status === "idle" || f.status === "shell" ? "rest" : undefined
        r.procClaim = kind ? shared.claim("process", kind, at) : undefined
      }
    } else {
      r.procClaim = undefined
      r.procKey = undefined
    }
    const j = r.carrier.job
    const key = j && `${j.state}:${j.mtimeMs}`
    if (!j || key === r.jobKey) return
    r.jobKey = key
    const says = jobSays(j)
    r.jobClaim = says && { ...shared.claim("job", says.kind, j.mtimeMs), ...says }
  }

  // ---- For whoever asks whether one was used since a moment.

  /** What carries it now, so that another carrier can be told from the same. */
  marks(r: Dossier): string[] {
    const out = r.carrier.pids.map((pid) => `p:${pid}:${this.#o.processes.get(pid)?.start ?? ""}`)
    const t = r.carrier.terminal
    if (t && !t.ended) out.push(`t:${t.terminalId}:${t.startedAt}`)
    return out
  }

  /** When each thing that carries it now began, as far as that is known. */
  beganAt(r: Dossier): number[] {
    const f = r.carrier.procFile
    const t = r.carrier.terminal
    return [t && !t.ended ? t.startedAt : undefined, ...r.carrier.pids.map((pid) => this.#o.processes.get(pid)?.startedAt), f && r.carrier.pids.includes(f.pid) ? f.startedAt : undefined].filter(
      (x) => x !== undefined,
    )
  }
}

