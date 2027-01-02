/**
 * Nebrio's own entries in Claude Code's settings of the person: its hooks, and the gate among them while "always" is on (DESIGN §10.30). Seen and
 * taken out here by their shape, so that it works without the server and without its key: a computer whose Nebrio is gone is never left with
 * helpers that can't start. Every change is of the file's text at that place alone; what the person wrote stays letter for letter.
 */
import fs from "node:fs"
import path from "node:path"
import { fromHome } from "../../codec/src/index.ts"
import { HOOK_PATH } from "../../asks/src/index.ts"
import { editDocMany, isObj, parseDoc } from "../../upkeep/src/setup/doc.ts"
import { readSettingsFile, writeSettingsFile } from "../../upkeep/src/setup/files.ts"
import { hookMarks, hookPart as hooksOf, isOwnGroup, type HookMarks } from "../../upkeep/src/setup/own-hooks.ts"
import { isStartCommand } from "./session-start.ts"

const ADDRESS = new RegExp(`^http://127\\.0\\.0\\.1:\\d{1,5}${HOOK_PATH}/[A-Za-z]{1,64}(/gate)?$`)
const parses = (text: string): boolean => parseDoc("json", text) !== null

type Which = "gate" | "other" | null
function hookIs(h: unknown): Which {
  if (!isObj(h)) return null
  if (h.type === "command") return isStartCommand(h.command) ? "other" : null
  const m = h.type === "http" && typeof h.url === "string" ? ADDRESS.exec(h.url) : null
  return m ? (m[1] ? "gate" : "other") : null
}
/** A group is Nebrio's when every hook in it is: one the person added something to is theirs. */
function groupIs(g: unknown): Which {
  const hooks = isObj(g) && Array.isArray(g.hooks) ? g.hooks : []
  const all = hooks.map(hookIs)
  if (all.length === 0 || all.includes(null)) return null
  return all.includes("gate") ? "gate" : "other"
}

export interface OwnInSettings {
  hooks: number
  gate: boolean
}

/** What of Nebrio's stands in the settings. Null: the file is there and can't be read as settings. */
export async function ownInSettings(file: string): Promise<OwnInSettings | null> {
  const r = await readSettingsFile(file, parses)
  if (r.state === "missing") return { hooks: 0, gate: false }
  if (r.text === undefined) return null
  const hooks = parseDoc("json", r.text)?.hooks
  if (hooks === undefined && !parses(r.text)) return null
  const all = isObj(hooks) ? Object.values(hooks).flatMap((l) => (Array.isArray(l) ? l.map(groupIs) : [])) : []
  return { hooks: all.filter((g) => g === "other").length, gate: all.includes("gate") }
}

/** Every settings file of Claude Code that Nebrio's hooks may stand in: the usual folder's, and each added account's. */
export function settingsFiles(claudeConfigDir: string, state: string): string[] {
  const added = path.join(state, "agent-folders", "claude_code")
  let ids: string[] = []
  try {
    ids = fs.readdirSync(added, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    /* no added account */
  }
  return [path.join(claudeConfigDir, "settings.json"), ...ids.map((id) => path.join(added, id, "settings.json"))]
}

/**
 * Takes the gate out, or everything of Nebrio's; `keep`: but what is known by these marks. How many groups went; null: the file can't be changed.
 */
export async function takeOut(file: string, what: "all" | "gate", keep?: HookMarks): Promise<number | null> {
  // Between reading and writing somebody else may write: then it is read anew.
  for (let tries = 0; tries < 3; tries++) {
    const r = await readSettingsFile(file, parses)
    if (r.state === "missing") return 0
    if (r.text === undefined) return null
    const doc = parseDoc("json", r.text)
    if (!doc) return null
    if (!isObj(doc.hooks)) return 0
    let went = 0
    let left = 0
    const edits: { path: string[]; value: unknown }[] = []
    for (const [event, list] of Object.entries(doc.hooks)) {
      if (!Array.isArray(list)) {
        left++
        continue
      }
      const kept = list.filter((g) => {
        const is = groupIs(g)
        return is === null || (what === "gate" && is !== "gate") || (keep !== undefined && isOwnGroup(g, keep))
      })
      went += list.length - kept.length
      if (kept.length > 0) left++
      if (kept.length !== list.length) edits.push({ path: ["hooks", event], value: kept.length > 0 ? kept : undefined })
    }
    if (went === 0) return 0
    if (r.state !== "ok") return null
    const w = await writeSettingsFile(file, r.revision, editDocMany("json", r.text, left === 0 ? [{ path: ["hooks"], value: undefined }] : edits))
    if (!("refused" in w)) return went
    if (w.refused !== "stale") return null
  }
  return null
}

/** Why the file can't take the gate now, in a sentence that names it and what to do; null: it can (STORAGE §2.9: else "always" isn't turned on). */
export async function cantTakeGate(file: string, home: string): Promise<string | null> {
  const { state } = await readSettingsFile(file, parses)
  const its = fromHome(home).read(file)
  switch (state) {
    case "ok":
    case "missing":
      return null
    case "link":
      return `${its} is a link to a file ${leadsOut(file, home) ? "outside your home folder" : "elsewhere"}, so Nebrio doesn't write its line into it. Put a file of its own there, then try again.`
    case "read_only":
      return `${its} can't be written, so Nebrio's line can't be put into it. Let your user write it, then try again.`
    default:
      return `${its} can't be read as settings, so Nebrio doesn't write its line into it. Mend what is wrong in it, then try again.`
  }
}
function leadsOut(file: string, home: string): boolean {
  try {
    return !fs.realpathSync(file).startsWith(`${fs.realpathSync(home)}/`)
  } catch {
    return false
  }
}

/** A server beside another Nebrio, and what it leaves alone. */
export const HOOKS_ARE_THE_OTHERS = "This server stands beside another Nebrio, so Claude Code's settings and your shell's start files are left to that one. Sessions you start from your phone ask there all the same."

export interface OwnHooksOptions {
  /** None are put in, looked for or taken out: those that stand there may be another Nebrio's, which they look like. */
  none?: boolean
  files(): string[]
  /** The hooks as they are now, the gate among them while "always" is on; null: there are none. */
  hooks(): Record<string, unknown> | null
  /** Puts them into every one of the files, in place of those that are the same. False: the usual one couldn't be changed. */
  put(): Promise<boolean>
  log(event: string): void
}

/**
 * Keeps what stands in the person's settings as the server's hooks are now, once the person has let them in: the gate there while "always" is on and
 * gone else, the port and the script's own command as they are at this start. One change after the other.
 */
export class OwnHooks {
  readonly #o: OwnHooksOptions
  #doing: Promise<unknown> = Promise.resolve()

  constructor(o: OwnHooksOptions) {
    this.#o = o
  }

  #next<T>(run: () => Promise<T>): Promise<T> {
    const r = this.#doing.then(run)
    this.#doing = r.catch(() => {})
    return r
  }

  stands(): Promise<OwnInSettings | null> {
    return this.#o.none ? Promise.resolve({ hooks: 0, gate: false }) : ownInSettings(this.#o.files()[0]!)
  }

  follow(): Promise<void> {
    return this.#next(async () => {
      const now = await this.stands()
      if (now && now.hooks + (now.gate ? 1 : 0) > 0) await this.#put()
    }).catch(() => this.#o.log("own_hooks_not_changed"))
  }

  /** With the person's yes. */
  on(): Promise<boolean> {
    return this.#next(() => this.#put())
  }

  /** How many groups went out of all the files; null: one of them can't be changed. */
  off(): Promise<number | null> {
    return this.#next(async () => {
      if (this.#o.none) return 0
      const went = await Promise.all(this.#o.files().map((f) => takeOut(f, "all")))
      return went.includes(null) ? null : went.reduce((n: number, x) => n + x!, 0)
    })
  }

  async #put(): Promise<boolean> {
    const hooks = this.#o.none ? null : this.#o.hooks()
    if (!hooks) return false
    const marks = hookMarks(hooksOf(hooks))
    // The new ones first: at no moment is a session without any.
    const put = await this.#o.put()
    for (const f of this.#o.files()) if ((await takeOut(f, "all", marks)) === null) this.#o.log("own_hooks_left")
    return put
  }
}
