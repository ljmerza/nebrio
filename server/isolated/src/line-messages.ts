/** What devices ask of the line and of what new sessions are told: how many at once, one that waits, more time, and "always" (PROTOCOL §11.1, §11.3, §11.13). */
import { ok, refuse } from "../../codec/src/index.ts"
import type { Handlers } from "../../live/src/index.ts"
import type { Line } from "./line.ts"
import type { SealedOptions } from "./ports.ts"
import { HOLDS_BACK_FROM, holdsBack } from "./turned.ts"
import { MORE_TIME_MINUTES, MORE_TIME_MOST_MINUTES } from "../../box/src/values.ts"
import type { MoreTime } from "../../box/src/watch.ts"
import { SAYS } from "../../box/src/words.ts"

type Mine = "sealed.limit.set" | "sealed.line.remove" | "sealed.more_time" | "isolated_note.set"
/** One that is being started is a session, or none, within a few seconds. */
const STARTED_SOON_S = 5

export function lineMessages(d: {
  o: SealedOptions
  line: Line
  more(sessionId: string, most: number, minutes: number, seen: number): Promise<MoreTime>
  /** Why this computer can't run isolated sessions at all, whatever the switches say; null: it could. */
  cannot(): string | null
  changed(deviceId: string): Promise<void>
}): Required<Pick<Handlers, Mine>> {
  const { o, line } = d
  const { settings } = o.storage
  const notKept = () => refuse("server_broke", SAYS.command.notKept, "now")
  return {
    "sealed.limit.set": async (req, ctx) => {
      const { limit } = req as { limit: { kind: string; count?: number } }
      const wrong = () => refuse("invalid", SAYS.limit.wrong, "no", { field: "limit.count" })
      const now = settings.limit()
      if (limit.kind === "no_limit" && now.kind !== "no_limit") {
        const no = ctx.ask({ kind: "sealed_no_limit", says: SAYS.limit.none })
        if (no) return no
      }
      try {
        const r = await settings.setLimit(limit as never, { deviceId: ctx.deviceId })
        if (!r.ok) return wrong()
        if (!r.already) await d.changed(ctx.deviceId)
        return ok({ done: true, already: r.already })
      } catch {
        return notKept()
      }
    },
    "sealed.line.remove": async (req) => {
      try {
        const r = await line.remove(req.waitId)
        if (r.ok) return ok({ done: true, already: r.already })
        return r.why === "busy" ? refuse("busy", SAYS.line.beingStarted, "now", { retryAfterSeconds: STARTED_SOON_S }) : refuse("gone", SAYS.line.begun)
      } catch {
        return refuse("server_broke", SAYS.line.notRemoved, "now")
      }
    },
    "sealed.more_time": async (req) => {
      const r = await d.more(req.sessionId, MORE_TIME_MOST_MINUTES, MORE_TIME_MINUTES, req.endsAt)
      return r.ok ? ok({ endsAt: r.endsAt, moreMinutes: r.moreMinutes }) : refuse(r.cause, r.says, r.cause === "server_broke" ? "now" : "no")
    },
    "isolated_note.set": async (req, ctx) => {
      const note = req.note as "not_told" | "may_offer" | "always"
      const workflows = req.workflows as "ask" | "off" | undefined
      if (workflows !== undefined && note !== "always") return refuse("invalid", SAYS.note.workflowsAlone, "no", { field: "workflows" })
      const was = settings.note()
      const wasFlows = settings.workflows()
      if (note !== "not_told" && !(note === was && (workflows === undefined || workflows === wasFlows))) {
        const cannot = d.cannot()
        if (cannot !== null) return refuse("machine_cannot", cannot)
        if (!settings.isOn("sealed") || !settings.isOn("sealedCommand")) return refuse("feature_off", SAYS.note.off, "no", { field: "sealed_command" })
      }
      if (note === "always" && (was !== "always" || (workflows === "ask" && wasFlows === "off"))) {
        const version = o.claudeVersion?.()
        if (holdsBack(version) !== true) return refuse("machine_cannot", SAYS.note.olderThanNeeded(version, HOLDS_BACK_FROM))
        const cannotTake = await o.gateRefusal?.()
        if (cannotTake) return refuse("machine_cannot", cannotTake)
        const no = ctx.ask({ kind: "isolated_always", says: SAYS.note.always, command: SAYS.note.gate(o.hookPort), warning: SAYS.note.alwaysMisses })
        if (no) return no
      }
      try {
        const r = await settings.setNote(note, { deviceId: ctx.deviceId }, workflows)
        if (!r.ok) return refuse("invalid", SAYS.note.workflowsAlone, "no", { field: "workflows" })
        if (!r.already) await d.changed(ctx.deviceId)
        return ok({ done: true, already: r.already })
      } catch {
        return notKept()
      }
    },
  }
}
