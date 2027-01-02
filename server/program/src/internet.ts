/**
 * The switch for the internet of isolated sessions (PROTOCOL §11.19): the question before it is turned on, the same from a device and in the person's own
 * shell, and what `nebrio sealed internet` and the two sizes' commands do over the owner's socket. What the switch means is the isolated sessions' own
 * piece's to say (`isolated/src/allowed.ts`); here it is only turned.
 */
import type { Question, StartedBy } from "../../codec/src/index.ts"
import type { RoomChange, RoomSize } from "../../../contract/ts/room.ts"
import { EXIT } from "./numbers.ts"
import type { RunningServer } from "./server.ts"

type Said = Record<string, unknown>

/** What waits for the internet and goes by itself once it is on. */
export interface Waits {
  starts: number
  schedules: number
}
const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`

export function internetQuestion(computer: string, { starts, schedules }: Waits, homeNetwork: boolean): Question {
  const all = starts + schedules
  const who = [...(starts > 0 ? [count(starts, "start")] : []), ...(schedules > 0 ? [count(schedules, "schedule")] : [])].join(" and ")
  return {
    kind: "isolated_internet_on",
    says: `Isolated sessions on ${computer} may then reach the internet when that is chosen for them.${homeNetwork ? " Your home network can be chosen again too." : ""}${all === 0 ? "" : ` ${who} ${all === 1 ? "waits for it and goes" : "wait for it and go"} then.`}`,
    warning: "What runs in one with the internet can send away whatever it can read: its folder, the folders it was given, and the isolated sessions' sign-in.",
  }
}

const ONLY_BY_HAND = "Only you can turn this on: typed at a prompt in a terminal of your own, not from a script or an agent, or in the app on a paired device. Everything is as it was."
const refused = (exitCode: number, cause: string, says: string): Said => ({ ok: false, exitCode, cause, says })

/** Those that run and may reach more than their maker: turning it off leaves them as they are. */
function running(server: RunningServer): { sessionId: string; name: string }[] {
  return server.watcher.list().flatMap((k) => {
    const s = k.summary.sealed
    return s && s.overBecause === undefined && s.less?.network !== "maker_only" && server.sealed.runs(k.id) ? [{ sessionId: k.id, name: k.summary.name.text.text }] : []
  })
}

/** `nebrio sealed internet`, `room` and `more-room`. Undefined: another command. */
export async function runRoomCommand(server: RunningServer, cmd: Said, by: StartedBy): Promise<Said | undefined> {
  const c = server.sealed.command
  const { settings } = server.storage
  switch (cmd.cmd) {
    case "sealed_internet": {
      const on = settings.isolatedInternet()
      if (cmd.on === undefined) return { ok: true, on, already: true, running: on ? [] : running(server) }
      if (cmd.on === false) {
        const r = await settings.setIsolatedInternet(false, "command")
        if (!r.ok) return { ok: false, exitCode: EXIT.failed, says: "That couldn't be kept." }
        if (!r.already) server.internetTurned()
        return { ok: true, on: false, already: r.already, running: running(server) }
      }
      // Asked before anything else is said: an agent hears the same words however it is.
      if (by.kind !== "computer" || !server.typedByHand(cmd.pid)) return refused(EXIT.notYours, "from_an_agent", ONLY_BY_HAND)
      if (on) return { ok: true, on, already: true, running: [] }
      const can = server.sealedPossible()
      if (!can.ok) return { ok: false, exitCode: EXIT.failed, says: can.says }
      const q = internetQuestion(server.name, server.waitsForInternet(), settings.isOn("sealedHomeNetwork"))
      // Asked with other words than were answered, it is asked anew: more may wait for it by now.
      if (cmd.yes !== q.says) return { ...refused(EXIT.usage, "needs_yes", `${q.says} ${q.warning}`), asks: q.says, warning: q.warning }
      const r = await settings.setIsolatedInternet(true, "command")
      if (!r.ok) return { ok: false, exitCode: EXIT.failed, says: "That couldn't be kept." }
      if (!r.already) server.internetTurned()
      return { ok: true, on: true, already: r.already, running: [] }
    }
    case "sealed_room": {
      const change = cmd.kind === undefined ? undefined : ({ kind: cmd.kind, size: cmd.size } as RoomChange)
      const r = await c.room(by, change)
      return { ...r }
    }
    case "sealed_more_room":
      return { ...(await c.moreRoom(typeof cmd.id === "string" ? cmd.id : "", cmd.size as RoomSize, by)) }
    default:
      return undefined
  }
}
