/**
 * Whose a session is, and which of the agent's folders a start is given (DESIGN §10.5, PROTOCOL §11.5). Whether somebody is signed in and what stands at
 * its limit is the accounts' piece's to know; nothing here opens a file in an account's folder.
 */
import path from "node:path"
import { refuse, type Core, type Refusal } from "./core.ts"
import type { AccountHere, AccountStart, Agent, Known } from "./ports.ts"
import { SAYS } from "./says.ts"

/** The one variable of each agent that names its folder. */
const FOLDER_VARIABLE: Readonly<Record<Agent, string>> = { claude_code: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" }

/** Whose folder a file lies in; the innermost, should one lie in another. */
export function folderHolding(folders: readonly AccountHere[], file: string): AccountHere | undefined {
  const inside = (folder: string): boolean => path.resolve(file).startsWith(path.resolve(folder) + path.sep)
  return folders.filter((f) => inside(f.folder)).sort((a, b) => b.folder.length - a.folder.length)[0]
}

/** A command for the person's own terminal, with that account's folder. */
export function atComputer(a: AccountStart | undefined, command: string): string {
  return `${Object.entries(a?.env ?? {}).map(([k, v]) => `${k}='${v.replaceAll("'", "'\\''")}' `).join("")}${command}`
}

export class Whose {
  readonly #c: Core

  constructor(c: Core) {
    this.#c = c
  }

  /**
   * First where its conversation lies: there the agent will look for it, and no record a program may have written over moves it (TS-16). Then what was
   * known of it at its start; then the usual one.
   */
  id(id: string, agent: Agent, known: Known | undefined): string | undefined {
    const { accounts, sessions } = this.#c.o
    const folders = accounts.folders(agent)
    const lies = known?.at ? folderHolding(folders, known.at.path) : undefined
    if (lies) return lies.accountId
    const dir = sessions.detail(id)?.configDir
    const at = dir === undefined ? undefined : folders.find((f) => path.resolve(f.folder) === path.resolve(dir))
    return this.#c.records.get(id)?.accountId ?? sessions.detail(id)?.accountId ?? at?.accountId ?? folders.find((f) => f.usual)?.accountId
  }

  /** What a session is started again with: its own, whichever is in use; `gone` when that one was removed. */
  own(id: string, agent: Agent, known: Known | undefined): AccountStart | Refusal {
    const own = this.id(id, agent, known)
    return (own === undefined ? undefined : this.#c.o.accounts.startWith(agent, own)) ?? refuse("gone", SAYS.accountRemoved, "no", { field: "accountId" })
  }

  /** What a command about one of its sessions needs, also of an account removed since. */
  envOf(agent: Agent, accountId: string | undefined): Record<string, string> {
    const f = this.#c.o.accounts.folders(agent).find((x) => x.accountId === accountId)
    return f && !f.usual ? { [FOLDER_VARIABLE[agent]]: f.folder } : {}
  }

  /** An isolated one has a sign-in of its own, and one with a provider that provider's key. */
  hasNone(id: string, known: Known | undefined): "isolated" | "provider" | undefined {
    if (this.#c.isolated.has(id) || known?.summary.sealed !== undefined) return "isolated"
    return this.providerId(id, known) === undefined ? undefined : "provider"
  }

  /** The provider it uses; undefined: the subscription. */
  providerId(id: string, known: Known | undefined): string | undefined {
    const p = known?.summary.provider.id ?? this.#c.records.get(id)?.providerId
    return p === undefined || p === "subscription" ? undefined : p
  }

  /** Whether it stands at a limit of its account's: by its own card, or as the accounts know it (TS-94). */
  atLimit(id: string, agent: Agent, own: string | undefined): boolean {
    return isLimit(this.#c.o.sessions.get(id)?.summary.stop?.wall) || (own !== undefined && this.#c.o.accounts.atLimit(agent, own) === true)
  }

  /** What agents inherit of the server's environment. Its own folder variable goes, unless it names what counts as the usual folder here. */
  inherited(agent: Agent): Record<string, string | undefined> {
    const { [FOLDER_VARIABLE[agent]]: named, ...rest } = this.#c.o.serverEnv
    const usual = this.#c.o.accounts.folders(agent).find((f) => f.usual)?.folder
    return named !== undefined && usual !== undefined && path.resolve(named) === path.resolve(usual) ? { ...rest, [FOLDER_VARIABLE[agent]]: named } : rest
  }
}

/**
 * Whether what stops a session is a limit of its account's (DESIGN §10.27, PROTOCOL §6.10): `wait` for a window, every `pay`, and one model. The
 * service's own trouble, a sign-in and somebody else's decision aren't.
 */
export function isLimit(wall: unknown): boolean {
  const w = wall as { kind?: string; trouble?: { kind?: string; window?: string } } | undefined
  if (w?.kind === "model") return true
  return w?.kind === "account" && (w.trouble?.kind === "pay" || (w.trouble?.kind === "wait" && w.trouble.window !== "service"))
}
