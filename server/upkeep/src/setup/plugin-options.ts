/**
 * A plugin's options, read with Claude Code's own `claude plugin configure <id> --json` (facts Q-20) and set with
 * `--values-stdin`. A secret one's value is dropped here, the moment it is read: nothing past this file ever has it.
 *
 * The answer's shape isn't in the facts: a list or an object of options is understood, each with its value and whether
 * it is secret (`sensitive` or `secret`); one whose key or value looks like a secret counts as secret too. Anything else
 * gives no options, never an error.
 */
import type { PluginItem } from "../../../codec/src/index.ts"
import type { AgentCommands } from "../programs.ts"
import { isObj } from "./doc.ts"
import { PLUGIN_COMMAND_MS } from "../numbers.ts"
import { claudeSecretPlace, holdsSecret, NEVER_SHOWN } from "./covers.ts"

/** As many as the page takes of one plugin, and as long as it takes a name. */
const OPTIONS_MOST = 100
const KEY_LONGEST = 200

export type PluginOption = PluginItem["options"][number]

export function readOptions(output: string): PluginOption[] | null {
  let j: unknown
  try {
    j = JSON.parse(output)
  } catch {
    return null
  }
  const from = isObj(j) && j.options !== undefined ? j.options : j
  const list: [unknown, unknown][] = Array.isArray(from) ? from.map((o) => [isObj(o) ? (o.key ?? o.name) : undefined, o]) : isObj(from) ? Object.entries(from) : []
  if (!Array.isArray(from) && !isObj(from)) return null
  const out: PluginOption[] = []
  for (const [key, o] of list.slice(0, OPTIONS_MOST)) {
    if (typeof key !== "string" || key === "" || key.length > KEY_LONGEST || !isObj(o)) continue
    const has = o.value !== undefined && o.value !== null
    const sensitive = o.sensitive === true || o.secret === true || holdsSecret(o.value, () => claudeSecretPlace([key]))
    out.push({ key, ...(has ? { value: sensitive ? NEVER_SHOWN : o.value } : {}), sensitive })
  }
  return out
}

/** Asks for plugins' options, one at a time, and remembers them until `stamp` (versions and settings files) says otherwise. */
export class PluginOptions {
  readonly #known = new Map<string, { stamp: string; options: PluginOption[] | null }>()
  readonly #asking = new Map<string, Promise<PluginOption[] | null>>()
  #lane: Promise<unknown> = Promise.resolve()
  readonly #commands: AgentCommands | undefined

  constructor(commands: AgentCommands | undefined) {
    this.#commands = commands
  }

  forget(): void {
    this.#known.clear()
    this.#asking.clear()
  }

  of(id: string, stamp: string, cwd?: string, env?: Record<string, string>): Promise<PluginOption[] | null> {
    const commands = this.#commands
    if (!commands?.has("claude_code")) return Promise.resolve(null)
    // Each account has its own plugins, and its own answers.
    const at = `${id}\u0000${cwd ?? ""}${env ? `\u0000${JSON.stringify(env)}` : ""}`
    const known = this.#known.get(at)
    if (known?.stamp === stamp) return Promise.resolve(known.options)
    const key = `${at}\u0000${stamp}`
    const going = this.#asking.get(key)
    if (going) return going
    const p = this.#lane.then(async () => {
      const r = await commands.run("claude_code", ["plugin", "configure", id, "--json"], { ...(cwd ? { cwd } : {}), ...(env ? { env } : {}), timeoutMs: PLUGIN_COMMAND_MS })
      const options = r.code === 0 ? readOptions(r.output) : null
      if (this.#asking.get(key) === p) {
        this.#asking.delete(key)
        this.#known.set(at, { stamp, options })
      }
      return options
    })
    this.#lane = p.catch(() => {})
    this.#asking.set(key, p)
    return p
  }
}
