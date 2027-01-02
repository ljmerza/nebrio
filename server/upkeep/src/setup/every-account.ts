/**
 * What holds for every account of an agent without being a choice (DESIGN §10.5, SAFETY TS-87); what an account shares by choice is put in and kept in
 * step by `accounts` alone:
 *
 * - `startSettings`: the "never" rules of the usual folder and of the account's own, read anew for each start. Only what refuses is given.
 * - `putHooks`, `removeHooks`: this server's own hooks in the usual folder, with the person's yes, and out of every folder again.
 * - `sync`: the hooks, once the person put them into the usual folder, in every account's.
 *
 * The usual folder is only ever read, but for the hooks. Every path is asked of the one function that gives them out, and what leads to a sign-in isn't opened.
 */
import { promises as fsp, readFileSync, realpathSync } from "node:fs"
import { join, posix } from "node:path"
import type { AccountFolder, AccountFolders, AccountPaths, Log } from "../ports.ts"
import type { AgentPlaces } from "./common.ts"
import { editDoc, isObj, parseDoc, type Obj } from "./doc.ts"
import { readSettingsFile, writeSettingsFile } from "./files.ts"
import { hasOwnHooks, hookMarks, hookPart, withOwnHooks, withoutOwnHooks, type HookMarks } from "./own-hooks.ts"
import { claudeParses } from "./parses.ts"
import { leadsToSignIn } from "./sign-ins.ts"

/**
 * A rule about files as it reads outside the settings file it stood in. `/x` means `x` beside that file, so in another folder's settings
 * it would mean another file; as `//<root>/x` it means the same one everywhere. Everything else already means the same everywhere.
 */
export function wholeRule(rule: string, root: string): string {
  const m = /^(Edit|Glob|Grep|LS|MultiEdit|NotebookEdit|NotebookRead|Read|Write)\((.+)\)$/s.exec(rule)
  if (!m || !m[2]!.startsWith("/") || m[2]!.startsWith("//")) return rule
  return `${m[1]}(/${posix.join(root, m[2]!)})`
}

export interface EveryAccountOptions {
  /** The usual folders. */
  places: Pick<AgentPlaces, "claudeConfigDir">
  paths: AccountPaths
  accounts: () => AccountFolders | undefined
  /** The settings with this server's own hooks, for the folders of every account. */
  hooks?: () => Record<string, unknown> | null
  log?: Log
}

export class EveryAccount {
  readonly #o: EveryAccountOptions
  /** One thing at a time: a look can't put back hooks that are just being taken out. */
  #lane: Promise<unknown> = Promise.resolve()
  /** The rules a file held when it was last read whole, by its path. */
  readonly #rules = new Map<string, string[]>()

  constructor(o: EveryAccountOptions) {
    this.#o = o
  }

  /** One look at every account's folder: at the start, every few seconds with the settings files, and whenever a start wants it now. */
  sync(): Promise<void> {
    return this.#next(() => this.#hooksEverywhere())
  }

  // ---- "Never" rules

  /**
   * What the one settings file of a start holds (`--settings` can be given once): what the asks' piece gives, and the "never" rules of the usual folder and
   * of the account the session begins with, as they stand in the files at this moment (DESIGN §10.5, §10.27). Null when there is neither. Not waited for,
   * since the settings of a start are asked for that way. Codex has nothing like these rules.
   */
  startSettings(given: Record<string, unknown> | null, accountId?: string): Record<string, unknown> | null {
    const all = this.#o.accounts()
    const own = this.#added().find((a) => a.accountId === (accountId ?? all?.inUseId("claude_code")))
    const rules = [this.#o.places.claudeConfigDir, ...(own ? [own.folder] : [])].flatMap((f) => this.#neverIn(f))
    if (rules.length === 0) return given
    const had = isObj(given?.permissions) ? given.permissions : {}
    const deny = Array.isArray(had.deny) ? had.deny : []
    return { ...given, permissions: { ...had, deny: [...new Set([...deny, ...rules])] } }
  }

  #neverIn(folder: string): string[] {
    const path = join(folder, "settings.json")
    let text: string
    try {
      const real = realpathSync(this.#settingsOf(folder))
      if (leadsToSignIn(real)) throw new Error("a sign-in")
      text = readFileSync(real, "utf8").replace(/^\uFEFF/, "")
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        this.#rules.delete(path)
        return []
      }
      return this.#unread(path)
    }
    if (!claudeParses(text)) return this.#unread(path)
    const p = parseDoc("json", text)?.permissions
    const rules = (isObj(p) && Array.isArray(p.deny) ? p.deny : []).filter((r): r is string => typeof r === "string" && r !== "").map((r) => wholeRule(r, folder))
    this.#rules.set(path, rules)
    return rules
  }

  /** Half written, or broken by hand: what it held when it was whole goes on holding. */
  #unread(path: string): string[] {
    this.#o.log?.("never_rules_unread", { known: this.#rules.has(path) })
    return this.#rules.get(path) ?? []
  }

  // ---- this server's own hooks

  /**
   * Puts this server's hooks into the person's own settings, so that sessions started at the computer report too. The caller has the person's yes (`nebrio
   * setup`, at the computer). Hooks of this server that are there already are replaced; every other one stays. False: the file couldn't be changed.
   */
  async putHooks(): Promise<boolean> {
    const hooks = hookPart(this.#o.hooks?.())
    if (!hooks) return false
    const done = await this.#next(() => this.#hooks(this.#o.places.claudeConfigDir, hooks, hookMarks(hooks)))
    if (done !== null) await this.sync()
    return done !== null
  }

  /** Takes this server's hooks out of the usual settings and every added account's, removed ones' too. Tells how many. */
  removeHooks(): Promise<number> {
    const marks = hookMarks(hookPart(this.#o.hooks?.()))
    return this.#next(async () => {
      let n = 0
      for (const f of [this.#o.places.claudeConfigDir, ...this.#added().map((a) => a.folder)]) n += (await this.#hooks(f, null, marks)) ?? 0
      return n
    })
  }

  /**
   * The person says yes to them once, for the usual folder; every other account follows. The usual folder's file must be readable to say
   * that they are gone from it.
   */
  async #hooksEverywhere(): Promise<void> {
    const hooks = hookPart(this.#o.hooks?.())
    const added = this.#added().filter((a) => !a.removed)
    if (!hooks || added.length === 0) return
    const marks = hookMarks(hooks)
    const usual = await readSettingsFile(this.#settingsOf(this.#o.places.claudeConfigDir), claudeParses)
    if (usual.state === "broken" || (usual.text === undefined && usual.state !== "missing")) return
    const wanted = usual.text !== undefined && hasOwnHooks(parseDoc("json", usual.text)?.hooks, marks)
    for (const a of added) await this.#hooks(a.folder, wanted ? hooks : null, marks)
  }

  /** How many were taken out; null when the file can't be changed. */
  async #hooks(folder: string, hooks: Obj | null, marks: HookMarks): Promise<number | null> {
    try {
      if ((await whatLiesAt(folder)) !== "folder") return null
      const path = this.#settingsOf(folder)
      const r = await readSettingsFile(path, claudeParses)
      if (r.state !== "ok" && r.state !== "missing") return null
      const now = (r.text !== undefined ? parseDoc("json", r.text) : null)?.hooks
      const without = withoutOwnHooks(isObj(now) ? now : {}, marks)
      if (!hooks && without.removed === 0) return 0
      const text = editDoc("json", r.text ?? null, ["hooks"], hooks ? withOwnHooks(now, hooks) : without.hooks)
      if (text === r.text) return 0
      const w = await writeSettingsFile(path, r.revision, text)
      return "refused" in w ? null : without.removed
    } catch {
      this.#o.log?.("own_hooks_not_changed")
      return null
    }
  }

  #settingsOf(folder: string): string {
    return this.#o.paths.path("claude_code", folder, "settings.json")
  }

  #added(): AccountFolder[] {
    return (this.#o.accounts()?.list("claude_code") ?? []).filter((a) => !a.usual)
  }

  #next<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#lane.then(fn, fn)
    this.#lane = next.catch(() => {})
    return next
  }
}

async function whatLiesAt(path: string): Promise<"folder" | "missing" | "other"> {
  try {
    return (await fsp.lstat(path)).isDirectory() ? "folder" : "other"
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing"
    throw e
  }
}
