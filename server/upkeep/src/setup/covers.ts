/**
 * Covers for hidden values (SAFETY AS-8 to AS-10). A place known to hold secrets (a variable's value, a header, a helper's or a hook's command, a
 * MCP server's command nobody approved) is withheld whole; any other text that looks like a secret is covered whole too, and so is what follows an
 * option for a secret in a list of a command's words.
 *
 * Covers are never kept: they are made again from the same file, numbered the same way, for the page and for the writers of the files, who take one
 * back only in the very place it was made for. So a number counts within one file, and the files a page is made of count from different beginnings.
 */
import type { Cover } from "../ports.ts"
import { HIDDEN, mask } from "../text/shown.ts"
import { eachString, parseJsonc, type JPath } from "../text/jsonc.ts"
import { getIn, isObj, type Obj } from "./doc.ts"

export const coverText = (n: number): string => `⟦hidden:${n}⟧`
const COVER_MARK = "⟦hidden:"
/** What stands for a secret where it can't come back from (SAFETY NS-24): the same sign without a number, since no number leads back to it. */
export const NEVER_SHOWN = HIDDEN

/** Where the numbers of a page's parts begin: a settings file and `.claude.json` at 1. No file has a thousand of them. */
const PROJECT_FROM = 1000
export const NAMES_FROM = 2000

/** Names of keys whose value is a secret whatever it looks like. */
export const SECRET_KEY = /api[_-]?key|bearer|cookie|credential|passwd|password|private[_-]?key|secret|token/i

/** Settings of Claude Code that are a whole command: write-only (AS-8). Its own documentation, settings page; alphabetical. */
export const CLAUDE_HELPERS: ReadonlySet<string> = new Set([
  "apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "fileSuggestion", "gcpAuthRefresh", "otelHeadersHelper", "policyHelper", "processWrapper", "proxyAuthHelper", "statusLine", "subagentStatusLine",
])

export type SecretPlace = (path: JPath) => boolean

/** In a settings file of Claude Code. */
export const claudeSecretPlace: SecretPlace = (path) => {
  const { keys, last } = named(path)
  if (inTable(keys, ["env", "headers"]) || SECRET_KEY.test(last)) return true
  return CLAUDE_HELPERS.has(keys[0] ?? "") || (keys[0] === "hooks" && (last === "command" || last === "url"))
}
/** In the definition of an MCP server, the path beginning in it. `brought`: a project brings it and nobody approved it. */
export const serverSecretPlace = (path: JPath, brought = false): boolean => {
  const { keys, last } = named(path)
  return inTable(keys, ["env", "headers", "http_headers"]) || SECRET_KEY.test(last) || (brought && ["args", "command", "url"].includes(keys[0] ?? ""))
}
/** In Codex's `config.toml`. */
export const codexSecretPlace: SecretPlace = (path) => {
  const { keys, last } = named(path)
  if (inTable(keys, ["env", "headers", "http_headers"]) || SECRET_KEY.test(last)) return true
  if (keys[0] === "shell_environment_policy") return keys[1] === "set" && keys.length >= 3
  return keys[0] === "notify" || (keys[0] === "hooks" && (last === "command" || typeof path.at(-1) === "number"))
}
const named = (path: JPath): { keys: string[]; last: string } => {
  const keys = path.filter((k): k is string => typeof k === "string")
  return { keys, last: keys.at(-1) ?? "" }
}
const inTable = (keys: string[], tables: string[]): boolean => {
  const at = keys.findIndex((k) => tables.includes(k))
  return at >= 0 && keys.length > at + 1
}

/** What a variable that is on or off says for each. */
export const ON_OFF = [["1", "0"], ["on", "off"], ["true", "false"], ["yes", "no"]] as const
/** On or off is told anyway, and an empty text hides nothing. */
const plainAnyway = (text: string): boolean => text === "" || ON_OFF.some((p) => (p as readonly string[]).includes(text.toLowerCase()))

const needsCover = (text: string, secret: boolean): boolean => (secret && !plainAnyway(text)) || text.includes(COVER_MARK) || text.includes(NEVER_SHOWN) || mask(text).covered

/** Whether `text` is what the option before it in a list is given, and that option's name says it is secret (`["--token", "…"]`): the masker reads such a list, too. */
const givenAsSecret = (before: unknown, text: string): boolean =>
  typeof before === "string" && before.startsWith("-") && !mask(JSON.stringify([before])).covered && mask(JSON.stringify([before, text])).covered

/** `given`: the option before it in its list is for a secret. */
function each(value: unknown, f: (text: string, path: JPath, given: boolean) => void, path: JPath, before?: unknown): void {
  if (typeof value === "string") f(value, path, givenAsSecret(before, value))
  else if (Array.isArray(value)) value.forEach((v, i) => each(v, f, [...path, i], value[i - 1]))
  else if (isObj(value)) for (const [k, v] of Object.entries(value)) each(v, f, [...path, k])
}

function numbered(parts: { path: JPath; secret: SecretPlace }[], means: Obj, from: number): Cover[] {
  const out: Cover[] = []
  for (const p of parts) each(getIn(means, p.path), (text, path, given) => needsCover(text, given || p.secret(path.slice(p.path.length))) && out.push({ cover: coverText(from + out.length), path, hides: text }), p.path)
  return out
}

/** The covers of a settings file of either agent. */
export const settingsCovers = (agent: "claude_code" | "codex", means: Obj): Cover[] => numbered([{ path: [], secret: agent === "codex" ? codexSecretPlace : claudeSecretPlace }], means, 1)

/** The covers of `.claude.json`: of the MCP servers in it, the only thing of it that is ever shown (AS-12). */
export function claudeJsonCovers(means: Obj): Cover[] {
  const secret = (p: JPath): boolean => serverSecretPlace(p.slice(1))
  const projects = isObj(means.projects) ? Object.keys(means.projects) : []
  return numbered([{ path: ["mcpServers"], secret }, ...projects.map((p) => ({ path: ["projects", p, "mcpServers"], secret }))], means, 1)
}

/** The covers of a project's `.mcp.json`. */
export const mcpJsonCovers = (means: Obj, approved: (name: string) => boolean): Cover[] => numbered([{ path: ["mcpServers"], secret: (p) => serverSecretPlace(p.slice(1), !approved(String(p[0]))) }], means, PROJECT_FROM)

/**
 * A secret outside the values, in a comment or a name: a cover of no place, which no value takes. The writers keep nothing of a text they can't cover
 * whole, so it isn't copied into the history.
 */
export function elsewhere(text: string, covers: readonly Cover[]): Cover[] {
  // The longest first, since one may be a part of another; in its place the masker's own sign, which it leaves as it is but for a quote before it.
  const rest = covers.toSorted((a, b) => b.hides.length - a.hides.length).reduce((t, c) => [c.hides, JSON.stringify(c.hides).slice(1, -1)].reduce((x, hides) => (hides === "" ? x : x.replaceAll(hides, HIDDEN)), t), text)
  const bare = (t: string): string => t.replace(/["']/g, "")
  return bare(mask(rest).text) !== bare(rest) ? [{ cover: coverText(covers.length + 1), path: [], hides: rest }] : []
}

/** A value of the file with its covers in place. */
export function covered(value: unknown, where: JPath, covers: readonly Cover[]): unknown {
  if (typeof value === "string") return covers.find((c) => c.path.length === where.length && c.path.every((k, i) => k === where[i]))?.cover ?? value
  if (Array.isArray(value)) return value.map((v, i) => covered(v, [...where, i], covers))
  return isObj(value) ? tableOf(Object.entries(value).map(([k, v]) => [k, covered(v, [...where, k], covers)])) : value
}

/**
 * A settings file of Claude Code as text, covers in it. A secret in a comment, in a name or in a key written twice can't come back, and stands there as
 * what is never shown.
 */
export function coveredClaudeText(text: string, covers: readonly Cover[]): string {
  const root = parseJsonc(text)
  if (!root) throw new Error("not read")
  const left = [...covers]
  let out = ""
  let at = 0
  eachString(root, (value, node, path) => {
    const i = left.findIndex((c) => c.hides === value && c.path.length === path.length && c.path.every((k, n) => k === path[n]))
    const put = i >= 0 ? left.splice(i, 1)[0]!.cover : needsCover(value, claudeSecretPlace(path)) ? NEVER_SHOWN : undefined
    out += mask(text.slice(at, node.start)).text + (put === undefined ? text.slice(node.start, node.end) : JSON.stringify(put))
    at = node.end
  })
  return out + mask(text.slice(at)).text
}

/** Whether anything in `value` is withheld. */
export function holdsSecret(value: unknown, secret: SecretPlace): boolean {
  let found = false
  each(value, (text, path, given) => void (found ||= needsCover(text, given || secret(path))), [])
  return found
}

/** A copy with every secret taken out for good. */
export function withheld(value: unknown, secret: SecretPlace, path: JPath = [], before?: unknown): unknown {
  if (typeof value === "string") return needsCover(value, givenAsSecret(before, value) || secret(path)) ? NEVER_SHOWN : value
  if (Array.isArray(value)) return value.map((v, i) => withheld(v, secret, [...path, i], value[i - 1]))
  return isObj(value) ? tableOf(Object.entries(value).map(([k, v]) => [k, withheld(v, secret, [...path, k])])) : value
}

/** `Object.fromEntries` keeps a key called `__proto__` a key. */
const tableOf = (entries: [string, unknown][]): Obj => Object.fromEntries(entries)
