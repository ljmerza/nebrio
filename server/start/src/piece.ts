/**
 * Starting and changing sessions, and later: the requests this part answers and what it gives to the others. Which file does which
 * request's work shows in the table `answers`; here they are joined, and what happens in terminals and on cards is passed to whom it concerns.
 */
import { causeAllowed, type AnyRequest, type HandlerTable, type RequestType, type RetryAdvice } from "../../codec/src/index.ts"
import type { NewsEvent, RequestContext } from "../../live/src/index.ts"
import { Whose } from "./accounts.ts"
import { cautionOfClaudeMode } from "./caution.ts"
import { Core, isRefusal, refuse, type Ctx, type Refusal, type Reply } from "./core.ts"
import { GoBack } from "./go-back.ts"
import { Isolated } from "./isolated.ts"
import { Jobs } from "./jobs.ts"
import { Launcher } from "./launch.ts"
import { ModelAndMode } from "./model.ts"
import { ModelChoice } from "./model-from.ts"
import { Moves } from "./move.ts"
import type { IsolatedFacts, StartedBy, StartsOptions, WaitedRequest } from "./ports.ts"
import { Restarts } from "./restart.ts"
import { RunsOnChoice } from "./runs-on.ts"
import { Scheduled } from "./scheduled.ts"
import { Schedules } from "./schedules.ts"
import { Words, type FirstMessage } from "./send.ts"
import { SideQuestions } from "./side.ts"
import { Starts, type UnattendedEnd } from "./start.ts"
import { Starting } from "./starting.ts"
import { ToolServers } from "./tool-servers.ts"

export const SERVED = [
  "jobs.restart_behind", "schedule.pause", "schedule.put", "schedule.remove", "schedule.run_now", "session.clear", "session.end", "session.go_back", "session.go_back.preview",
  "session.move_agent", "session.move_provider", "session.move_to", "session.pick_up", "session.restart", "session.set_caution", "session.set_model", "session.side_question",
  "session.start", "session.tool_server.reconnect", "session.tool_servers",
] as const satisfies readonly RequestType[]
export type Served = (typeof SERVED)[number]
type Answers = { [K in Served]: (req: Extract<AnyRequest, { type: K }>, ctx: Ctx) => Promise<Reply> }

export interface StartsPiece {
  readonly handlers: Pick<HandlerTable<RequestContext>, Served>
  /** Once terminals, sessions and the store are there: takes over what an earlier run left, and keeps time from then on. */
  start(): Promise<void>
  stop(): void
  /** For the asks' desk (`pickUp`): a message to a session that has ended brings it back. */
  pickUp(sessionId: string, deviceId: string): Promise<{ ok: true } | { ok: false; refused: Refusal["refused"] }>
  /** For the asks' desk (`copy`): a message to a session the server only watches goes on in a copy. */
  copy(sessionId: string, deviceId: string): Promise<{ ok: true; sessionId: string } | { ok: false; refused: Refusal["refused"] }>
  /** For the asks' hooks: the folders a session was given besides its own. */
  addedFolders(sessionId: string): readonly string[] | undefined
  /** For whoever writes to agents: whether nobody is at this session, since a schedule or a command started it. */
  nobodyThere(who: { sessionId?: string; terminalId?: string }): boolean
  /** For the sessions' `session.take_off`: ends a background job. Throws when it didn't end. */
  endJob(jobId: string, at: { accountId?: string }): Promise<void>
  /**
   * For the isolated sessions' line and command: starts one nobody is at, with what was weighed and agreed. `may` is asked before each step. Nothing
   * is asked for or answered: what would need the person ends it. A refusal comes back whole, with the cause, the sentence and the field its maker chose.
   * `helperType`, `model`: what a turned helper was asked for as; it keeps both, however often it comes back.
   */
  startIsolated(s: { facts: IsolatedFacts; model?: string; effort?: string; helperType?: string; deviceId: string; by: StartedBy; first: FirstMessage; may(): boolean }): Promise<UnattendedEnd>
  /** One that waited in the line for memory begins, as it was agreed and judged by what is so now. */
  startWaited(w: WaitedRequest): Promise<{ ok: true; sessionId: string } | { ok: false; refused: Refusal["refused"]; withdrawn?: true }>
  /** For whoever answers for MCP servers (`toolserver.details`, `session.tool_server.switch`): one of a session that runs in a terminal here. */
  readonly toolServers: Pick<ToolServers, "read" | "switch">
  /** News the host sends on: a schedule hears that its message came back. */
  heard(news: NewsEvent): void
  /** What a schedule may wait for changed (a limit, a removed device): looks at once instead of within the minute. */
  look(): void
  /** Uploads that go with schedules, so that they aren't tidied away. */
  uploadsInUse(): string[]
  /** For tests: nothing this part began is going on any more. */
  idle(): Promise<void>
}

/** A cause this request may not have is said as `busy`, or where it hasn't that either as the server's trouble; the sentence stays (PROTOCOL §11.17). */
function allowed(type: Served, r: Reply): Reply {
  if (!isRefusal(r) || causeAllowed(type, r.refused.cause)) return r
  const { says, retry, howAtTerminal, retryAfterSeconds } = r.refused
  return refuse(causeAllowed(type, "busy") ? "busy" : "server_broke", says, retry as RetryAdvice, {
    ...(howAtTerminal !== undefined ? { howAtTerminal } : {}), ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  })
}

export function createStarts(o: StartsOptions): StartsPiece {
  const c = new Core(o)
  const whose = new Whose(c)
  const launcher = new Launcher(c, whose)
  const models = new ModelChoice(c)
  const words = new Words(c)
  const isolated = new Isolated(c, launcher)
  const starting = new Starting(c)
  const on = new RunsOnChoice(c, whose)
  const starts = new Starts(c, { starting, launcher, isolated, words, models, on })
  const jobs = new Jobs(c, { launcher, whose, models })
  const restarts = new Restarts({ c, starting, launcher, isolated, models, whose, starts, jobs, on })
  const back = new GoBack(c)
  const model = new ModelAndMode(c, { models, restarts, starts })
  const moves = new Moves(c, { starting, launcher, isolated, starts, restarts, on })
  const side = new SideQuestions(c)
  const servers = new ToolServers(c)
  const schedules = new Schedules(c, new Scheduled(c, { starts, restarts, isolated, launcher, words, starting, on }))

  const answers: Answers = {
    "jobs.restart_behind": (req, ctx) => jobs.restartBehind(req, ctx),
    "schedule.pause": (req, ctx) => schedules.pause(req, ctx),
    "schedule.put": (req, ctx) => schedules.put(req, ctx),
    "schedule.remove": (req) => schedules.remove(req),
    "schedule.run_now": (req, ctx) => schedules.runNow(req, ctx),
    "session.clear": (req) => restarts.clear(req.sessionId),
    "session.end": (req, ctx) => restarts.end(req.sessionId, ctx),
    "session.go_back": (req, ctx) => back.goBack(req, ctx),
    "session.go_back.preview": (req) => back.preview(req),
    "session.move_agent": (req, ctx) => moves.moveAgent(req, ctx),
    "session.move_provider": (req, ctx) => moves.moveProvider(req, ctx),
    "session.move_to": (req, ctx) => restarts.moveTo(req, ctx),
    "session.pick_up": (req, ctx) => restarts.pickUp(req, ctx),
    "session.restart": (req, ctx) => restarts.restart(req, ctx),
    "session.set_caution": (req, ctx) => model.setCaution(req, ctx),
    "session.set_model": (req, ctx) => model.setModel(req, ctx),
    "session.side_question": (req) => side.ask(req),
    "session.start": (req, ctx) => starts.start(req, ctx),
    "session.tool_server.reconnect": (req) => servers.reconnect(req),
    "session.tool_servers": (req) => servers.list(req),
  }
  const handlers = Object.fromEntries(SERVED.map((type) => [type, async (req: never, ctx: RequestContext) => allowed(type, await c.track(answers[type](req, ctx)))])) as unknown as Pick<HandlerTable<RequestContext>, Served>

  /** Nobody can be asked for a yes: what needs one is refused. */
  const nobody = (deviceId: string): Ctx => ({ deviceId, requestId: "", ask: ((...q: { says: string }[]) => refuse("busy", q[0]!.says)) as never })
  const unlisten: (() => void)[] = []
  const modes = new Map<string, string>()

  function terminalChanged(terminalId: string, held: ReturnType<typeof o.terminals.get> | null): void {
    if (!held || held.ended) {
      isolated.terminalOver(terminalId)
      starts.terminalGone(terminalId)
      c.unnamed.delete(terminalId)
      if (!held) c.terminalAccounts.delete(terminalId)
      modes.delete(terminalId)
      return
    }
    // Somebody answered an agent's question in the terminal itself.
    starting.screenChanged(terminalId)
    if (held.agent !== "claude_code") return
    const shows = c.showing(terminalId)
    if (shows === undefined) return
    isolated.terminalShows(terminalId, shows)
    seesMode(terminalId, shows, held)
  }
  function seesMode(terminalId: string, shows: string, held: NonNullable<ReturnType<typeof o.terminals.get>>): void {
    const mode = held.screen.kind === "box" ? held.screen.mode : undefined
    if (mode === undefined || modes.get(terminalId) === mode || !cautionOfClaudeMode(mode)) return
    modes.set(terminalId, mode)
    c.sawMode(shows, mode)
  }

  /** One an earlier run left at the question about trust, started with nobody there (or by 1.0.0, which named none): no card can say whose it is. */
  async function endLeft(terminalId: string): Promise<void> {
    const which = await c.d.waitFor(terminalId, c.t.leftMs, (r) => (c.fileSession(terminalId) !== undefined ? "ready" : r.says.kind === "menu" ? r.menu?.which ?? null : null))
    if (which === "trust") await c.endTerminal(terminalId)
  }

  return {
    handlers,
    toolServers: servers,
    async start() {
      await o.terminals.ready()
      await isolated.load()
      for (const h of o.terminals.list()) {
        if (h.agent !== "claude_code") continue
        // At a question before its first word no file of the agent's names it: what was written down when it was asked does.
        const asked = h.ended || h.startedFor !== undefined || c.fileSession(h.terminalId) !== undefined ? undefined : c.records.ofTerminal(h.terminalId)
        if (asked !== undefined) {
          o.sessions.hear({ agent: "claude_code", sessionId: asked, at: o.clock.now(), terminalId: h.terminalId, kind: "began", how: "new" })
          continue
        }
        const named = c.showing(h.terminalId)
        const move = named === undefined ? null : o.sessions.movedTo(named)
        const began = o.terminals.tracker(h.terminalId)?.client.info.startedAt ?? 0
        // The terminal keeps the name it was started for: cleared since, it holds the new conversation; started after that, the old one picked up again.
        const id = move?.how === "cleared" && began <= move.at ? move.to : named
        // Changed at the terminal before this server started, it isn't in any file.
        if (id !== undefined && !h.ended) seesMode(h.terminalId, id, h)
        if (id !== undefined && c.isolated.has(id)) isolated.adopt(h.terminalId, id)
        else if (!h.ended && h.startedFor === undefined && c.fileSession(h.terminalId) === undefined) c.background(endLeft(h.terminalId))
      }
      unlisten.push(o.terminals.onChange(terminalChanged), o.sessions.onChange((id, known) => {
        models.look(id, known)
        // Cleared at the computer: the new conversation runs in the same program, with what that was given.
        const move = o.sessions.movedTo(id)
        if (move?.how === "cleared") c.records.follow(id, move.to)
        schedules.touched(id)
      }))
      for (const k of o.sessions.list()) models.look(k.id, k)
      schedules.start()
    },
    stop() {
      c.stopping.abort()
      schedules.stop()
      starting.stop()
      model.stop()
      for (const off of unlisten.splice(0)) off()
    },
    async pickUp(sessionId, deviceId) {
      const r = await restarts.pickUp({ sessionId }, nobody(deviceId))
      return isRefusal(r) ? { ok: false, refused: r.refused } : { ok: true }
    },
    async copy(sessionId, deviceId) {
      const w = c.where(sessionId)
      if (w.kind === "gone" || w.kind === "moved") return { ok: false, refused: c.notThere(w).refused }
      const r = starting.answer(await starting.once(`copy:${w.id}`, () => restarts.copyAsIs(w, deviceId)), (x) => ({ sessionId: x.sessionId }))
      return isRefusal(r) ? { ok: false, refused: r.refused } : { ok: true, sessionId: (r.ok as { sessionId: string }).sessionId }
    },
    addedFolders: (sessionId) => c.records.get(sessionId)?.added,
    nobodyThere: (who) => starts.nobodyThere(who),
    async endJob(jobId, at) {
      if (!(await jobs.stopById(jobId, at.accountId))) throw new Error("job_not_stopped")
    },
    async startWaited(w) {
      const r = await (w.type === "session.start" ? starts.startWaited(w) : restarts.pickUpWaited(w))
      return isRefusal(r) ? { ok: false, refused: r.refused, ...(w.may() ? {} : { withdrawn: true as const }) } : { ok: true, sessionId: w.sessionId }
    },
    startIsolated: ({ facts, ...s }) => starts.unattended({ ...s, agent: facts.agent, folder: facts.folder, caution: "skip_asking", providerId: facts.providerId, isolated: facts }),
    heard: (news) => schedules.heard(news),
    look: () => schedules.poke(),
    uploadsInUse: () => schedules.uploadsInUse(),
    idle: () => c.idle(),
  }
}
