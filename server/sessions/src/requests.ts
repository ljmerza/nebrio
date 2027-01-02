/**
 * The requests this part answers. Hand them to the live core: `core.serve(sessionRequests(…))`. `session.lookup` and the history are
 * answered by the conversations' piece, over `knownSessions`; `refused.list` and `session.rules` by whoever settles the asks, who finds the
 * session's folder, account and command line in `Watcher.detail`.
 */
import { stat } from "node:fs/promises"
import { ok, refuse } from "../../codec/src/index.ts"
import { movedSays } from "../../conversations/src/index.ts"
import type { Handlers } from "../../live/src/index.ts"
import { boardOf } from "./board.ts"
import { listCommands } from "./commands.ts"
import { oneLine } from "./guard.ts"
import { CALLS_LISTED } from "./limits.ts"
import { canTake } from "./names.ts"
import { toCodex } from "./offers.ts"
import { errorName, whole, type Clock, type HelperRows, type LineSource, type PastSessions, type Report, type Timer, type UseSource } from "./ports.ts"
import { SAYS } from "./says.ts"
import type { SessionDetail, Watcher } from "./watcher.ts"
import { UseKeeper } from "./uses.ts"

export interface RequestOptions {
  watcher: Watcher
  clock: Clock
  timer: Timer
  report: Report
  /** As the messages say its name. */
  computerName: () => string
  /** The sessions off the list, by the history. */
  past: PastSessions
  /** The helpers' rows of a board. */
  helperRows: HelperRows
  uses: UseSource
  line: LineSource
  /**
   * Ends a background job (whoever starts and ends sessions does): needed to take a running one off. `at.configDir` is the folder the job
   * is known in: the agent has to be run with that as its configuration folder, or it doesn't find the job.
   */
  endJob: (jobId: string, at: { configDir: string; accountId?: string }) => Promise<void>
}

type Requests = "commands.list" | "session.awaited" | "session.awaited.count" | "session.board" | "session.rename" | "session.take_off" | "session.tool_calls"

export function sessionRequests(o: RequestOptions): Required<Pick<Handlers, Requests>> {
  const w = o.watcher
  const uses = new UseKeeper({ source: o.uses, clock: o.clock, timer: o.timer, report: o.report })

  const movedOf = (moved: NonNullable<ReturnType<Watcher["wentOn"]>>) => refuse("moved", movedSays(moved.how, toCodex(w, moved.to)), "no", { moved })

  /** The session, listed or in the history; or where it went, or that it is gone. */
  async function find(sessionId: string): Promise<{ d: SessionDetail; refused?: undefined } | ReturnType<typeof movedOf> | ReturnType<typeof goneOf>> {
    const d = w.detail(sessionId)
    if (d?.known) return { d }
    const moved = w.movedAway(sessionId)
    if (moved) return movedOf(moved)
    return d && (await o.past.lookup(sessionId)).kind === "history" ? { d } : goneOf()
  }
  const goneOf = () => refuse("gone", SAYS.gone)
  /** Its program is gone: it went on in another conversation, or it is over. */
  const endedOf = (sessionId: string) => {
    const moved = w.wentOn(sessionId)
    return moved ? movedOf(moved) : refuse("gone", SAYS.ended)
  }

  const isFolder = async (path: string) => {
    try {
      return (await stat(path)).isDirectory()
    } catch {
      return false
    }
  }

  return {
    "commands.list": async (req) => {
      let { folder } = req
      let configDir: string | undefined
      if (req.sessionId !== undefined) {
        const f = await find(req.sessionId)
        if (f.refused) return f
        folder ??= f.d.folder
        configDir = f.d.configDir
      }
      if (folder !== undefined && !(await isFolder(folder))) return refuse("folder_gone", SAYS.folderAway(o.computerName()))
      if (req.agent === "codex") return ok({ supported: false, commands: [] })
      return ok(await listCommands({ agent: req.agent, folder, configDir: configDir ?? w.claudeConfigDir() }))
    },

    "session.board": async (req) => {
      const f = await find(req.sessionId)
      if (f.refused) return f
      return ok(await boardOf(req.sessionId, { watcher: w, helpers: o.helperRows, past: o.past, uses, line: o.line.waiting() }))
    },

    "session.rename": async (req) => {
      const name = oneLine(req.name)
      if (name === "") return refuse("invalid", SAYS.nameEmpty, "no", { field: "name" })
      const known = w.get(req.sessionId)
      if (!known) {
        const moved = w.wentOn(req.sessionId)
        return moved ? movedOf(moved) : goneOf()
      }
      if (known.summary.agent === "codex") return refuse("not_controllable", SAYS.codexKeepsName)
      const watched = () => refuse("not_controllable", SAYS.watchedOnly, "no", { howAtTerminal: SAYS.renameThere })
      if (!canTake(known)) return watched()
      const taken = await w.rename(req.sessionId, name)
      return taken === "cannot" ? (w.get(req.sessionId) ? watched() : goneOf()) : ok({ taken })
    },

    "session.take_off": async (req, ctx) => {
      const f = await find(req.sessionId)
      if (f.refused) return f
      const { d } = f
      const job = d.jobRunning && d.jobId !== undefined && d.configDir !== undefined ? { id: d.jobId, configDir: d.configDir } : undefined
      if (job) {
        const asked = ctx.ask({ kind: "take_off_running_job", says: SAYS.takeOffJob })
        if (asked) return asked
        try {
          await o.endJob(job.id, { configDir: job.configDir, ...(d.accountId !== undefined ? { accountId: d.accountId } : {}) })
        } catch (e) {
          o.report({ kind: "job_not_ended", errorName: errorName(e) })
          return refuse("server_broke", SAYS.cannotEndJob, "later")
        }
      }
      await w.takeOff(req.sessionId)
      return ok({ stillRunsInTerminal: d.alive === true && !job && d.known?.summary.place !== "background_job" })
    },

    "session.tool_calls": async (req) => {
      const is = await w.callsOut(req.sessionId)
      if (is.over) return endedOf(req.sessionId)
      // Never an empty list for what isn't known: that would say that none runs.
      if (!is.calls) return refuse("server_broke", SAYS.callsNotKnown, "later")
      return ok({ calls: is.calls.slice(0, CALLS_LISTED), total: is.calls.length, readAt: whole(w.now()) })
    },

    "session.awaited": async (req) => {
      const is = await w.awaited(req.sessionId)
      if (is.over) return endedOf(req.sessionId)
      return is.list ? ok(is.list) : refuse("server_broke", SAYS.waitsNotKnown, "later")
    },

    "session.awaited.count": async (req, ctx) => {
      const { counts, alike } = req
      const said = await w.sayCounts(req.sessionId, req.thingId, { counts, alike, deviceId: ctx.deviceId })
      if (said === "over") return endedOf(req.sessionId)
      if (said === "ended") return refuse("gone", SAYS.thisEnded)
      if (said === "no_like") return refuse("invalid", SAYS.nothingAlike, "no", { field: "alike" })
      if ("ended" in said) return refuse("gone", SAYS.thingEnded(said.ended.text))
      if ("always" in said) return refuse("forbidden", said.always === "helper" ? SAYS.helpersCount : said.always === "workflow" ? SAYS.workflowsCount : said.always === "isolated" ? SAYS.isolatedCount : SAYS.callsCount)
      return ok({ done: true, already: said.already })
    },
  }
}
