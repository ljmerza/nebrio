/** The two requests this program answers itself (PROTOCOL §6.1): `server.forget_me` and `settings.change`. */
import { ok, refuse, serverBroke, type Question } from "../../codec/src/index.ts"
import type { Handlers } from "../../live/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"

/**
 * The answer has to go out before the connection closes, and a crash after it mustn't leave the device paired. So it is taken off the
 * list on disk first (`takeOff`), and what it has open is closed once the answer is sent.
 */
export function forgetMe(p: { takeOff(deviceId: string): Promise<"broken" | "gone" | "removed">; close(deviceId: string): void }): Pick<Handlers, "server.forget_me"> {
  return {
    "server.forget_me": async (_req, ctx) => {
      const how = await p.takeOff(ctx.deviceId).catch(() => "broken" as const)
      if (how === "broken") return { refused: serverBroke("later") }
      ctx.afterAnswer(() => p.close(ctx.deviceId))
      return ok({ done: true as const, already: how === "gone" })
    },
  }
}

export interface SettingsParts {
  settings: ServerStorage["settings"]
  computer(): string
  /** `upkeep.selfUpdate.setSwitch`. */
  selfUpdate(on: boolean): Promise<{ already: boolean } | { cannot: string }>
  /** Whether isolated sessions can be here at all; else why not, in words. */
  sealedPossible(): { ok: true } | { ok: false; says: string }
  /** What is asked before the internet is turned on for isolated sessions, with what waits for it now. */
  internetQuestion(): Question
  /** Every device is told of the settings as they are now, and what waited for one goes on. */
  changed(byDevice: string): void
}

/** What turning a switch on needs a yes for (PROTOCOL §6.1, §10.3). Turning one off never needs any. */
export function questionFor(setting: string, computer: string): Question | null {
  switch (setting) {
    case "sealed":
      return { kind: "sealed_on", says: "Sessions can then be started in a container where nothing asks before a tool is used. Each start still asks you." }
    case "sealed_home_network":
      return {
        kind: "sealed_home_network",
        says: `An isolated session on ${computer} may then be given your home network as well. Each start still asks you.`,
        warning: "It could then reach your router, printers and other computers at home.",
      }
    case "sealed_command":
      return {
        kind: "sealed_command_on",
        says: `A command on ${computer} may then start isolated sessions: typed by you, or by an agent that decides so by itself.`,
        warning: "An agent that was led astray could start them too. They can use the isolated sessions' sign-in, and so use up your limits; one with the internet could send that sign-in away.",
      }
    default:
      return null
  }
}

const GUARDED = { sealed: "sealed", sealed_home_network: "sealedHomeNetwork", sealed_command: "sealedCommand", newest_model: "newestModel" } as const
const PLAIN = { continue_after_signin: "continueAfterSignIn", with_codex: "withCodex" } as const

export function settingsChange(p: SettingsParts): Pick<Handlers, "settings.change"> {
  return {
    "settings.change": async (req, ctx) => {
      const { setting, on } = req
      const done = (already: boolean) => {
        if (!already) p.changed(ctx.deviceId)
        return ok({ done: true as const, already })
      }
      const isOn = setting === "isolated_internet" ? p.settings.isolatedInternet() : setting in PLAIN ? p.settings.get()[PLAIN[setting as keyof typeof PLAIN]] : setting in GUARDED ? p.settings.isOn(GUARDED[setting as keyof typeof GUARDED]) : undefined
      if (isOn === on) return done(true)
      if (on) {
        if (setting === "sealed" || setting === "sealed_command" || setting === "sealed_home_network" || setting === "isolated_internet") {
          const can = p.sealedPossible()
          if (!can.ok) return refuse("machine_cannot", can.says)
        }
        const q = setting === "isolated_internet" ? p.internetQuestion() : questionFor(setting, p.computer())
        const refused = q && ctx.ask(q)
        if (refused) return refused
      }
      if (setting === "self_update") {
        const r = await p.selfUpdate(on)
        return "cannot" in r ? refuse("machine_cannot", r.cannot) : done(r.already)
      }
      if (setting in PLAIN) return done((await p.settings.set(PLAIN[setting as keyof typeof PLAIN], on)).already)
      const by = { deviceId: ctx.deviceId }
      const r = setting === "agents_no_internet" ? await p.settings.setAgentsNoInternet(on, by) : setting === "isolated_internet" ? await p.settings.setIsolatedInternet(on, by) : await p.settings.setSwitch(GUARDED[setting as keyof typeof GUARDED], on, by)
      return r.ok ? done(r.already) : { refused: serverBroke("later") }
    },
  }
}
