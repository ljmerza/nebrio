/**
 * The piece put together: the judge, the requests about files, folders, web links, changes and a sealed session's work, the routes
 * for downloads, looking and uploading, and the second port for web links. Handed to the program, which serves them.
 *
 *   const files = createFilesAndWeb({ home, storage, guard, sessions, isolated, tools, places, ... })
 *   core.serve(files.handlers)                       // each request of this part, with the live core's context
 *   for (const r of files.routes) wayIn.addRoute(r)
 *   await files.start()
 */
import { randomBytes } from "node:crypto"
import * as path from "node:path"
import { createYeses, type AtStake, type RepoFacts, type ServerNotice, type Yeses } from "../../codec/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import { Allowed } from "./allowed.ts"
import { Changes } from "./changes/changes.ts"
import { Pool } from "./changes/pool.ts"
import { ChangeStore, type BeforeEdit } from "./changes/store.ts"
import { downloadRoutes } from "./download.ts"
import { Files } from "./files.ts"
import { Folders, type FolderPlace } from "./folders.ts"
import { useGuard } from "./guard.ts"
import { Judge } from "./judge.ts"
import { movedPlaces } from "./names.ts"
import {
  errorWord, systemClock, systemTimer, type Clock, type Conversations, type FilesProblem, type Fsx, type Handlers, type HttpRoute, type IsolatedSessions, type PushTools, type Runner,
  type SessionsView, type TextGuard, type Timer,
} from "./ports.ts"
import { systemRunner } from "./run.ts"
import { protectedListOf, type ProtectedAtStart } from "./sealed/list.ts"
import type { PushHook } from "./sealed/push.ts"
import { Sealed } from "./sealed/sealed.ts"
import { Tools } from "./sealed/tools.ts"
import { signInsOf } from "./sign-ins.ts"
import { Tickets } from "./tickets.ts"
import { UploadStore } from "./uploads.ts"
import { LOOK, UPLOADS, WORK } from "./values.ts"
import { WebLinks } from "./web.ts"
import { WEB_OFF, featureOff, serverBroke } from "./words.ts"
import { Work, type WorkJobs } from "./work/work.ts"

/** The contract's most places a repository is told to push to, and the longest name of one. */
const PUSHES_TOLD = 5
const PUSH_NAME = 200

export interface FilesAndWebOptions {
  /** The owner's home folder. */
  home: string
  platform?: string
  /** The server's own environment: where a tool's variable has moved a place that holds keys, and the ssh agent's socket. */
  environment?: Readonly<Record<string, string | undefined>>
  /** The real storage, opened. */
  storage: Pick<ServerStorage, "devices" | "files" | "folder" | "identity" | "isolatedSessions" | "kept" | "settings">
  /** What this computer is called, for a question about one of its folders. */
  computer(): string
  /** A folder got its yes or lost it: every device is told of the settings as they are now. */
  settingsChanged(byDevice: string): void
  /** The program's one cleaner of outside text. */
  guard: TextGuard
  /** The modules this part's threads begin in: each calls `changesThread` or `workThread` with that same cleaner. */
  threads: { changes: URL; work: URL }
  /** Claude Code's configuration folder (`CLAUDE_CONFIG_DIR` or `~/.claude`) and Codex's (`CODEX_HOME` or `~/.codex`). */
  agents: { claude: string; codex: string }
  /** More places closed as private: added accounts' folders, the terminals folder, the admin socket's folder. */
  privatePlaces?: string[]
  /** The sessions, for requests that name one. */
  sessions?: SessionsView
  /** What the isolated sessions say of one beside its record. */
  isolated: IsolatedSessions
  /** The person's own `git`, `gh` and `glab`, by the full paths found at setup. */
  tools: PushTools
  /** Folders sessions worked in, with when. */
  places(): Iterable<FolderPlace>
  /** The conversations' reader, for what a session itself changed. Without it only what isn't committed, and commits, are shown. */
  conversations?: Conversations
  /** Where a yes is asked for and used up; one of its own unless given. */
  yeses?: Yeses
  clock?: Clock
  timer?: Timer
  fs?: Fsx
  runner?: Runner
  /** The server's log: fixed words, ids and counts only. */
  report?(p: FilesProblem): void
  /** What every device is told of one of the server's own files, once each: into `server_changed.notices`, beside the storage's. */
  notice?(n: ServerNotice): void
  /** Web links; off when null. */
  web: null | {
    port: number
    bindHost?: string
    host(): string
    /** The server's own ports, by the settings in force. */
    ownPorts(): number[]
    /** Whether a connection may come from there, as the way in judges its own (SAFETY NS-1). */
    judgeSource(remote: string | undefined): boolean
  }
  /** Tests only. */
  test?: {
    between?(real: string): void | Promise<void>
    afterChunk?(): void | Promise<void>
    touchLimitMs?: number
    uploadLimits?: Partial<{ newPerHour: number; putsPerMinute: number }>
    changes?: { everyMs?: number; firstNewsMs?: number }
    push?: PushHook
  }
}

/** What an agent changed: for whoever hears of a file tool before it runs, whoever hears a session begin, and the list of sessions. */
export interface ChangesNoted {
  /**
   * Awaited before a file tool is let run: keeps the file as it is now, if this is the session's first change to it. Never fails and
   * never takes longer than `BEFORE.waitMs`. Any tool may be handed in; those that write no named file are passed over.
   */
  beforeEdit(call: BeforeEdit): Promise<void>
  /** The call was refused and won't run: the copy made for it alone goes. */
  notEdited(call: { sessionId: string; callId: string }): Promise<void>
  /** A session began: notes where `HEAD` is. One that was picked up or condensed began earlier, and is passed over. */
  sessionBegan(news: { sessionId: string; folder?: string; how?: "cleared" | "condensed" | "new" | "picked_up" }): Promise<void>
  /** The repository a folder is in, asked of the disk at most every `LOOK.factsMs`. Null: none; undefined: not known. */
  repoFacts(folder: string): Promise<RepoFacts | null | undefined>
  /** Targets followed, folders watched, threads there, looks begun (tests: nothing is left running). */
  readonly following: number
  readonly watching: number
  readonly threads: number
  readonly looks: number
}

/** All of the contract's `AtStake` but what could be safer: that is known to whoever starts sessions. */
export type FolderStake = Omit<AtStake, "safer">

export interface FilesAndWeb {
  judge: Judge
  /** For the live core. */
  handlers: Handlers
  /** For the way in, each once. */
  routes: HttpRoute[]
  /** What was uploaded, for messages that name it. */
  uploads: UploadStore
  /** For links in chats: a file is there only if the judge lets it be viewed (CS-42). */
  fileExists(p: string): Promise<boolean>
  web: WebLinks | null
  files: Files
  folders: Folders
  tickets: Tickets
  changes: ChangesNoted
  /** What stands at stake in a folder for a session that doesn't ask (PROTOCOL §4.4). Always answers within `LOOK.stakeMs`; what isn't known by then is named. */
  atStake(folder: string): Promise<FolderStake>
  /** Copies made, read, compared and taken away, and patches and packages, for whoever starts sealed sessions and keeps their copies. */
  work: WorkJobs
  /** The project's list of what must not be changed, for the record of a session that begins on a copy of this repository. */
  protectedListOf(repository: string): Promise<ProtectedAtStart>
  start(): Promise<void>
  /** Until nothing goes on in the background: what was thrown away is gone, pushes that were cut off are asked about. */
  idle(): Promise<void>
  stop(): Promise<void>
}

export function createFilesAndWeb(o: FilesAndWebOptions): FilesAndWeb {
  const clock = o.clock ?? systemClock
  const timer = o.timer ?? systemTimer
  const st = o.storage
  const report = (p: FilesProblem) => {
    try {
      o.report?.(p)
    } catch {
      // not ours
    }
  }
  const guard: TextGuard = { clean: o.guard.clean, mask: o.guard.mask, shortText: o.guard.shortText }
  useGuard(guard)
  const home = path.resolve(o.home)
  const environment = o.environment ?? {}
  const privatePlaces = [
    o.agents.claude, o.agents.codex, path.join(home, ".claude.json"),
    path.dirname(st.folder.abs("settings.json")), ...movedPlaces(environment), ...(o.privatePlaces ?? []),
  ].map((p) => path.resolve(p))
  const judge = new Judge({
    home,
    ...(o.platform ? { platform: o.platform } : {}),
    settings: () => {
      const s = st.settings.get()
      return { projectsFolder: s.projectsFolder, allowedFolders: st.settings.allowedFolders().map((f) => f.folder) }
    },
    workedIn: () => [...o.places()].map((p) => p.folder),
    privatePlaces,
    attachmentsDir: st.folder.abs("attachments"),
    ...(o.fs ? { fs: o.fs } : {}),
    timer,
    ...(o.test?.touchLimitMs !== undefined ? { touchLimitMs: o.test.touchLimitMs } : {}),
    ...(o.test?.between ? { between: o.test.between } : {}),
  })
  const tickets = new Tickets(clock, timer)
  const files = new Files({ judge, tickets, ...(o.sessions ? { sessions: o.sessions } : {}), agents: o.agents, ...(o.fs ? { fs: o.fs } : {}) })
  const folders = new Folders({ judge, places: o.places, ...(o.fs ? { fs: o.fs } : {}) })
  const yeses = o.yeses ?? createYeses({ clock, newId: () => `cf_${randomBytes(24).toString("base64url")}` })
  const allowed = new Allowed({ judge, files, storage: st, yeses, clock, computer: o.computer, changed: o.settingsChanged })
  const uploads = new UploadStore({ folder: st.folder, kept: st.kept, clock, timer, report, ...(o.test?.uploadLimits ? { limits: o.test.uploadLimits } : {}) })
  const web = o.web
    ? new WebLinks({
        judge, clock, timer, port: o.web.port,
        ...(o.web.bindHost ? { bindHost: o.web.bindHost } : {}),
        host: o.web.host, ownPorts: o.web.ownPorts,
        identity: () => {
          const c = st.identity.current()
          return c.kind === "ok" ? { keyPem: c.keyPem, certificateText: c.certificateText } : null
        },
        devices: st.devices,
        judgeSource: o.web.judgeSource,
        report,
      })
    : null

  const pool = new Pool({ timer, program: o.threads.changes, report: (why) => report({ kind: "changes_look_failed", why }) })
  const store = new ChangeStore({
    folder: st.folder, judge, clock, timer,
    head: async (real) => {
      const a = await pool.ask({ kind: "head", judge: judge.facts(), ms: LOOK.lookMs, real }, { urgent: true })
      return a.kind === "done" ? a.result : null
    },
    listed: (id) => o.sessions?.get(id) !== undefined,
    report: (kind, why) => report({ kind, why }),
  })
  const changes = new Changes({
    judge, tickets, store, pool, clock, timer, ...(o.sessions ? { sessions: o.sessions } : {}), ...(o.conversations ? { conversations: o.conversations } : {}),
    report: (why) => report({ kind: "changes_look_failed", why }),
    ...(o.test?.changes?.everyMs !== undefined ? { everyMs: o.test.changes.everyMs } : {}),
    ...(o.test?.changes?.firstNewsMs !== undefined ? { firstNewsMs: o.test.changes.firstNewsMs } : {}),
  })
  const noted: ChangesNoted = {
    beforeEdit: (call) => store.beforeEdit(call),
    notEdited: (call) => store.notEdited(call),
    sessionBegan: async (n) => {
      if (n.folder !== undefined && (n.how === undefined || n.how === "new" || n.how === "cleared")) await store.sessionBegan(n.sessionId, n.folder)
    },
    repoFacts: (folder) => changes.repoFacts(folder),
    get following() {
      return changes.following
    },
    get watching() {
      return changes.watching
    },
    get threads() {
      return pool.threads
    },
    get looks() {
      return changes.looks
    },
  }
  /** Null when it hasn't come in time or went wrong. */
  const inTime = async <T>(what: Promise<T>): Promise<T | null> => {
    let cancel = (): void => {}
    const late = new Promise<null>((r) => (cancel = timer.after(LOOK.stakeMs, () => r(null))))
    return Promise.race([what.catch(() => null), late]).finally(cancel)
  }
  const atStake = async (folder: string): Promise<FolderStake> => {
    const [repo, open] = await Promise.all([
      inTime(pool.ask({ kind: "stake", judge: judge.facts(), ms: LOOK.stakeJobMs, real: folder }, { urgent: true })),
      inTime(signInsOf(home, environment)),
    ])
    const got = repo?.kind === "done" ? repo.result : {}
    const known = got ?? {}
    const pushes = known.pushesTo ?? []
    const notKnown: FolderStake["notKnown"] = []
    if (got !== null && (known.pushesTo === undefined || pushes.length > PUSHES_TOLD)) notKnown.push("pushes")
    if (got !== null && (known.uncommitted === undefined || known.unpushed === undefined)) notKnown.push("repository")
    if (!open?.whole) notKnown.push("sign_ins")
    return {
      ...(known.uncommitted !== undefined ? { uncommittedFiles: known.uncommitted } : {}), ...(known.unpushed !== undefined ? { unpushedCommits: known.unpushed } : {}), ...(got === null ? { noRepository: true as const } : {}),
      pushesTo: pushes.slice(0, PUSHES_TOLD).map((p) => o.guard.shortText(p, PUSH_NAME).text), signedIn: open?.names ?? [], notKnown,
    }
  }
  const work = new Work({
    judge, tickets, timer, report,
    pool: new Pool({ timer, program: o.threads.work, waitMs: WORK.waitMs }),
  })
  const sealed = new Sealed(
    { ...(o.sessions ? { sessions: o.sessions } : {}), isolated: o.isolated, storage: st, work, yeses, clock, report, notice: (n) => o.notice?.(n) },
    new Tools({ tools: o.tools, runner: o.runner ?? systemRunner, home, ...(environment.SSH_AUTH_SOCK ? { sshAgent: environment.SSH_AUTH_SOCK } : {}), folder: st.folder, report }),
    o.test?.push,
  )
  let cancelSweep = (): void => {}
  const sweepLater = (): void => {
    cancelSweep = timer.after(UPLOADS.sweepMs, () => {
      sweepLater()
      void store.sweep()
    })
  }

  /** A handler that fails unexpectedly answers `server_broke` and logs fixed words, never the path or the bytes. */
  const kept = <A extends unknown[], R>(request: string, fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    try {
      return await fn(...a)
    } catch (e) {
      report({ kind: "handler_failed", request, why: errorWord(e) })
      return { refused: serverBroke() } as R
    }
  }

  const handlers: Handlers = {
    "files.list": kept("files.list", (req, ctx) => files.list(req, ctx)),
    "files.open": kept("files.open", (req, ctx) => files.open(req, ctx)),
    "files.view_private": kept("files.view_private", (req, ctx) => files.viewPrivate(req, ctx)),
    "folders.allow": kept("folders.allow", (req, ctx) => allowed.allow(req, ctx)),
    "folders.take_back": kept("folders.take_back", (req, ctx) => allowed.takeBack(req, ctx)),
    "folders.suggest": kept("folders.suggest", (req) => folders.suggest(req)),
    "folders.create_project": kept("folders.create_project", (req) => folders.createProject(req)),
    "changes.follow": kept("changes.follow", (req, ctx) => changes.follow(req, ctx)),
    "changes.unfollow": kept("changes.unfollow", (req, ctx) => changes.unfollow(req, ctx)),
    "changes.diff": kept("changes.diff", (req, ctx) => changes.diff(req, ctx)),
    "web.open": kept("web.open", async (req, ctx) =>
      web ? web.open(req, ctx) : { refused: featureOff(WEB_OFF) }),
    ...Object.fromEntries(Object.entries(sealed.handlers).map(([name, fn]) => [name, kept(name, fn as (...a: unknown[]) => Promise<unknown>)])),
  }

  const routes: HttpRoute[] = [
    ...downloadRoutes({ judge, tickets, ...(o.test?.afterChunk ? { afterChunk: o.test.afterChunk } : {}) }),
    ...uploads.routes(),
  ]

  const fileExists = async (p: string): Promise<boolean> => {
    if (typeof p !== "string" || !path.isAbsolute(p)) return false
    const opened = await judge.openJudged(p, "view", "file").catch(() => null)
    if (!opened || !opened.ok) return false
    await opened.handle.close().catch(() => {})
    return true
  }

  let started = false
  return {
    judge, handlers, routes, uploads, fileExists, web, files, folders, tickets, changes: noted, atStake, work, protectedListOf,
    idle: () => sealed.idle(),
    async start() {
      if (started) return
      started = true
      await uploads.start()
      await sealed.start()
      sweepLater()
      if (web) await web.start()
    },
    async stop() {
      started = false
      uploads.stop()
      cancelSweep()
      changes.stop()
      await work.stop()
      await pool.close()
      // A copy being written is let finish; a disk that hangs isn't waited for.
      let cancel = (): void => {}
      await Promise.race([store.idle(), new Promise<void>((r) => (cancel = timer.after(WORK.waitMs, r)))])
      cancel()
      tickets.close()
      if (web) await web.stop()
    },
  }
}
