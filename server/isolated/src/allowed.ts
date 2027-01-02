/**
 * How far an isolated session may reach (DESIGN §10.32, SAFETY TS-153): the one place that decides it, for every way one is started, picked up, restarted or
 * sent on. It is given what was asked and by whom, and answers with the reach that holds or with `internet_off`; the network of its containers is made
 * from that answer alone (`server/box/src/start.ts`, `Starting.prepare`, which nothing goes past), and the look before the first word is made against it.
 *
 * It reads the switch in the moment it is asked, never when the wish was made. A switch that isn't there, can't be read or was changed from
 * outside is off: that is the storage's word (`settings.isolatedInternet`), and nothing here makes more of it.
 */
import { CHOICE_SAYS as S } from "../../box/src/choice-words.ts"
import type { ChoiceRefused, Reach } from "../../box/src/ports.ts"
import type { Asker } from "./who-may.ts"

/** The switches as they are now. */
export interface Switches {
  /** `isolatedInternet`: whether any of them may reach anything but its maker. */
  internet: boolean
  /** `agentsNoInternet`: those an agent starts may not. */
  agentsNone: boolean
  /** What this computer is called, for the sentences. */
  server: string
}
export type Held = { ok: true; reach: Reach } | (ChoiceRefused & { cause: "internet_off"; /** The switch, and not whose start it is: once that is on, it goes. */ switch: boolean })

/** `wish` left out: nobody spoke of its reach. `again`: a session that was there before, whoever wakes it. */
export function reachNow(wish: Reach | undefined, who: Asker | "again", s: Switches): Held {
  const off = (says: string, bySwitch: boolean, field?: ChoiceRefused["field"]): Held => ({ ok: false, cause: "internet_off", says, switch: bySwitch, ...(field ? { field } : {}) })
  if (wish === "maker_only") return { ok: true, reach: wish }
  if (!s.internet) {
    // What there is; its first line, its card and its record say which.
    if (wish === undefined) return { ok: true, reach: "maker_only" }
    return who === "agent" ? off(S.internetOffHere, true) : who === "shell" ? off(S.internetOffShell, true) : who === "again" ? off(S.hadInternet(s.server), true, "noInternet") : off(S.internetOffOn(s.server), true, "sealed.network")
  }
  return who === "agent" && s.agentsNone ? off(S.internetOff, false) : { ok: true, reach: wish ?? "internet_only" }
}
