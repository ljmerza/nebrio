/**
 * What an isolated session's screen shows, as every device gets it (PROTOCOL §11.1 "The agent program's own questions", SAFETY TS-48). It stands
 * around the held terminals: the piece that watches the sessions is handed `terminals` in their place, so what is told of a menu and what is
 * pressed come from one judgement.
 *
 * Without the whole internet a prompt that offers to allow what was blocked can only be left. Every other menu is handed on as it is and waits for
 * the person, the agent program's own too: nothing here presses anything (VS-1).
 */
import type { HeldTerminal, Known, Sessions, Terminals } from "./ports.ts"

export interface OwnScreensOptions {
  terminals: Terminals
  /** The sessions; asked late, since whoever keeps them is itself handed `terminals`. */
  sessions(): Pick<Sessions, "list"> | undefined
}

export class OwnScreens {
  readonly #o: OwnScreensOptions

  constructor(o: OwnScreensOptions) {
    this.#o = o
  }

  /** The held terminals, with their menus as they are to be told. */
  readonly terminals: Terminals = {
    list: () => this.#o.terminals.list().map((t) => this.#told(t)),
    onChange: (fn) => this.#o.terminals.onChange((id, now) => fn(id, now ? this.#told(now) : null)),
  }

  #isolatedOn(terminalId: string): Known | undefined {
    return this.#o.sessions()?.list().find((k) => k.terminalId === terminalId && k.summary.sealed !== undefined)
  }

  #told(t: HeldTerminal): HeldTerminal {
    if (t.screen.kind !== "menu" || t.ended || t.screen.menu.kind !== "allow_blocked") return t
    const k = this.#isolatedOn(t.terminalId)
    const less = k?.summary.sealed?.less?.network
    if (!k || less === undefined || less === "internet_only" || less === "home_network") return t
    return { ...t, screen: { ...t.screen, menu: { ...t.screen.menu, choices: ["leave"] } } }
  }
}
