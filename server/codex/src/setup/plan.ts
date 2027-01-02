/**
 * What a change comes to: edits of the level's files, a whole text, or something the agent does itself.
 */
import { clean } from "../../../terminals/src/guard.ts"
import type { Changed } from "./refuse.ts"
import { SAYS, stop } from "./refuse.ts"
import { DEPTH_MAX, KEY_MAX, NAME_MAX } from "../numbers.ts"
import type { Cover, Edit, Path, SetupReading } from "../ports.ts"
import type { Level } from "./levels.ts"
import type { Held } from "./text-file.ts"
import type { SetupChange } from "../../../codec/src/index.ts"

export type FormOf = Extract<SetupChange, { kind: "tool_server_add" }>["form"]

export type Plan = { counts?: Changed["counts"] } & (
  /** `field`: what of the message the values come from. Covers in them are looked for in the file they are written to. */
  | { how: "edits"; settings?: Edit[]; servers?: Edit[]; field: string }
  | { how: "text"; text: string }
  /** Nothing has to change: it is so already. */
  | { how: "nothing" }
  /** The agent changes it itself, by its own command. Throws `Stop` when it didn't. */
  | { how: "agent"; run(): Promise<void> }
)

/** The level a change is for, its files read when they are asked for. */
export interface Now {
  level: Level
  settings(): Held
  servers(): Held
  covers(h: Held): Cover[]
  /** The names of the MCP servers the project itself brings (`.mcp.json`). */
  projects(): string[]
  /** Whether the project has a folder for Claude Code's settings. */
  hasFolder(): boolean
  place: (of: Parameters<SetupReading["place"]>[2]) => Path | undefined
}

/** A setting's name with dots between its parts. */
export function keyPath(key: string, field = "key"): string[] {
  const parts = key.split(".")
  if (key.length > KEY_MAX || parts.some((p) => !p || p === "__proto__" || !plain(p))) stop("invalid", SAYS.badKey, { field })
  return parts
}

/** Nothing in it is hidden, turns round or ends a line. */
export const plain = (text: string): boolean => clean(text).text === text && !/[\r\n\t]/.test(text)

/** A name given to an agent's command: never an option, a second word or something that isn't seen. */
export function commandName(name: string, field = "name"): string {
  if (!name || name.length > NAME_MAX || !/^[A-Za-z0-9_@][A-Za-z0-9_.@/:-]*$/.test(name)) stop("invalid", SAYS.badName, { field })
  return name
}

/** A name for a new MCP server: letters, digits, `-` and `_`, as both agents take it. */
export function newServerName(name: string): string {
  if (!isServerName(name)) stop("invalid", SAYS.badServerName, { field: "name" })
  return name
}
export const isServerName = (name: string): boolean => name.length <= NAME_MAX && /^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(name) && name !== "__proto__"

/** Where a marketplace comes from: an address, or a folder. Never an option. */
export function sourceOf(source: string): string {
  if (!source.trim() || source.startsWith("-") || !plain(source)) stop("invalid", SAYS.badSource, { field: "source" })
  return source
}

export function webAddress(url: string, field: string): string {
  const u = URL.parse(url)
  if (!u || (u.protocol !== "https:" && u.protocol !== "http:") || /[\s\0]/.test(url)) stop("invalid", SAYS.badAddress, { field })
  return url
}

/** The variables or headers of a form. Each name once, and only as such a name can be. */
export function pairs(list: readonly { name: string; value: string }[], as: "header" | "variable"): Record<string, string> {
  const name = as === "header" ? /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/ : /^[A-Za-z_][A-Za-z0-9_]*$/
  const seen = new Set<string>()
  for (const p of list) {
    const once = as === "header" ? p.name.toLowerCase() : p.name
    if (!name.test(p.name) || p.name === "__proto__" || /[\0\r\n]/.test(p.value) || seen.has(once)) stop("invalid", SAYS.badPair, { field: "form" })
    seen.add(once)
  }
  return Object.fromEntries(list.map((p) => [p.name, p.value]))
}

export function commandOf(form: Extract<FormOf, { kind: "command" }>): { command: string; args: string[] } {
  if (!form.command.trim() || form.command.startsWith("-") || [form.command, ...form.args].some((w) => w.includes("\0"))) stop("invalid", SAYS.badCommand, { field: "form.command" })
  return { command: form.command, args: form.args }
}

/** A value a settings file can hold. */
export function holdable(value: unknown, field: string, o: { nothing: boolean }, depth = 0): void {
  if (depth > DEPTH_MAX || value === undefined || (value === null && !o.nothing) || (typeof value === "number" && !Number.isFinite(value))) stop("invalid", SAYS.badValue, { field })
  if (typeof value === "object" && value !== null)
    for (const [k, v] of Object.entries(value)) {
      if (k === "__proto__") stop("invalid", SAYS.badValue, { field })
      holdable(v, field, o, depth + 1)
    }
}
