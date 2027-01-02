/**
 * `session.rules` (PROTOCOL §6.5): the permission rules in force for a session, where each comes from and which count. Read anew each time from the
 * settings the agent itself reads, and never written. Of those files nothing but the rules goes out, a rule with its secrets covered. One that is
 * there and can't be read is named in `notRead` with the line and what is wrong there, never with a word of its text (SAFETY VS-21, AS-9).
 *
 * How Claude Code takes them (its documentation: code.claude.com/docs/en/permissions and /settings, read December 2026): the lists of all sources are
 * put together; `deny` is tried first, then `ask`, then `allow`, and the first that fits decides. With `allowManagedPermissionRulesOnly` in the managed
 * settings only the rules that stand there count.
 */
import { readdir, stat } from "node:fs/promises"
import path from "node:path"
import { setImmediate as nextTurn } from "node:timers/promises"
import type { Reply, RequestOf, RuleInForce, RulesNotRead, ShortText } from "../../codec/src/index.ts"
import { fileFacts, readSmall } from "../../conversations/src/inside.ts"
import { whatIsWrong } from "./broken-json.ts"
import { obj, type Json } from "./hooks/answers.ts"
import { NOT_READ_MAX, RULE_LOOKED_AT, RULE_MAX, RULES_SHOWN_MAX, SETTINGS_FILE_MAX } from "./numbers.ts"
import type { RuleFiles, Sessions } from "./ports.ts"
import { whyNotHere, whichSession } from "./resolve.ts"
import { canonical, short, type Clock, type Log } from "./util.ts"

/** Where Claude Code looks for an organisation's settings (code.claude.com/docs/en/settings). */
export const MANAGED_FOLDER = process.platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code"

/** In the order in which they decide. */
const LISTS = ["deny", "ask", "allow"] as const

/** `Tool` or `Tool(content)`; a bracket inside is only the end where no `\` stands before it. Anything else the agent passes over. */
const A_RULE = /^[^\s()]+(?:\((?:|[^]*[^\\](?:\\\\)*|(?:\\\\)+)\))?$/

export interface RulesOptions {
  sessions: Sessions
  clock: Clock
  log: Log
  files(sessionId: string): RuleFiles
  managedFolder: string
  /** Rules agreed to for this session alone. */
  agreed(sessionId: string): readonly string[]
  /** The folders in which the session may look without asking. */
  looksAllowedIn(sessionId: string): string[]
}

interface Source {
  from: RuleInForce["from"]
  /** Left out for the server's own file. */
  path?: string
  settings: Json
}

export async function rulesInForce(o: RulesOptions, req: RequestOf<"session.rules">): Promise<Reply<"session.rules">> {
  const r = whichSession(o.sessions, o.clock, req.sessionId, { followCleared: false })
  if (r.kind !== "here") return whyNotHere(r)
  // Codex keeps no such lists.
  const { sources, notRead } = r.known.summary.agent === "claude_code" ? await sourcesOf(o, o.files(r.id)) : { sources: [], notRead: [] }
  // Of several managed files the last that says it holds.
  const managedOnly = sources.filter((s) => s.from === "managed").map((s) => s.settings.allowManagedPermissionRulesOnly).findLast((v) => typeof v === "boolean") === true
  for (const rule of o.agreed(r.id)) sources.push({ from: "session", settings: { permissions: { allow: [rule] } } })

  const count: RuleInForce[] = []
  const passedOver: RuleInForce[] = []
  for (const list of LISTS) {
    for (const s of sources) {
      const entries = obj(s.settings.permissions)[list]
      if (!Array.isArray(entries)) continue
      for (const e of entries as unknown[]) {
        const rule: RuleInForce = { list, rule: shown(typeof e === "string" ? e : canonical(e)), from: s.from, ...(s.path !== undefined ? { path: s.path } : {}) }
        // A project brings its own file along: many long rules must not keep everybody else waiting.
        await nextTurn()
        // What was agreed to here was the agent's own offer, Codex's in a form of its own.
        if (s.from !== "session" && !(typeof e === "string" && A_RULE.test(e))) passedOver.push({ ...rule, ignored: "faulty" })
        else if (managedOnly && s.from !== "managed") passedOver.push({ ...rule, ignored: "managed_only" })
        else count.push(rule)
      }
    }
  }
  const rules = [...count, ...passedOver]
  if (rules.length > RULES_SHOWN_MAX) o.log({ event: "rules_not_all_shown", count: rules.length - RULES_SHOWN_MAX })
  if (notRead.length > NOT_READ_MAX) o.log({ event: "settings_files_not_all_named", count: notRead.length - NOT_READ_MAX })
  return {
    ok: { rules: rules.slice(0, RULES_SHOWN_MAX), managedOnly, looksAllowedIn: o.looksAllowedIn(r.id), ...(notRead.length > 0 ? { notRead: notRead.slice(0, NOT_READ_MAX) } : {}) },
  }
}

/** Of a very long one only the beginning is looked at, without its last word: that may be half of a secret, which nothing would know for one. */
function shown(rule: string): ShortText {
  if (rule.length <= RULE_LOOKED_AT) return short(rule, RULE_MAX)
  const s = short(`${rule.slice(0, RULE_LOOKED_AT).replace(/(?<!\S)\S*$/, "")}…`, RULE_MAX)
  return { ...s, cut: true }
}

/** The settings that hold for it, the strongest first; a file that is two of them counts once, as the stronger. */
async function sourcesOf(o: RulesOptions, f: RuleFiles): Promise<{ sources: Source[]; notRead: RulesNotRead[] }> {
  const files: { from: Source["from"]; file: string }[] = []
  // An organisation's settings are this computer's: they aren't in an isolated session's container.
  if (f.agentFolder !== undefined) for (const file of await managedFiles(o.managedFolder)) files.push({ from: "managed", file })
  if (f.handedIn !== undefined) files.push({ from: "command_line", file: f.handedIn })
  if (f.projectFolder !== undefined) {
    files.push({ from: "local", file: path.join(f.projectFolder, ".claude", "settings.local.json") }, { from: "project", file: path.join(f.projectFolder, ".claude", "settings.json") })
  }
  if (f.agentFolder !== undefined) files.push({ from: "user", file: path.join(f.agentFolder, "settings.json") })
  const seen = new Set<string>()
  const sources: Source[] = []
  const notRead: RulesNotRead[] = []
  for (const { from, file } of files) {
    const facts = await fileFacts(file)
    if (facts ? seen.has(facts.file) : !(await isThere(file))) continue
    if (facts) seen.add(facts.file)
    const read = await settingsIn(file, facts)
    if ("settings" in read) sources.push({ from, settings: read.settings, ...(from === "command_line" ? {} : { path: file }) })
    else {
      o.log({ event: "settings_file_passed_over", kind: from })
      // The server's own file is nothing the person can look into or mend.
      if (from !== "command_line") notRead.push({ path: file, from, says: read.says })
    }
  }
  return { sources, notRead }
}

/** Whether something stands there, though it can't be looked at. A link that leads nowhere is nothing. */
async function isThere(file: string): Promise<boolean> {
  return stat(file).then(() => true, (e: NodeJS.ErrnoException) => e.code !== "ENOENT" && e.code !== "ENOTDIR")
}

/** A file's settings, or why there are none. An empty file holds none, and nothing is wrong with it. */
async function settingsIn(file: string, facts: { isFile: boolean; size: number } | null): Promise<{ settings: Json } | { says: string }> {
  // Asked first whether it is a file at all: a pipe would never answer.
  if (facts && !facts.isFile) return { says: "This isn't an ordinary file, so its rules aren't shown here." }
  if (facts && facts.size > SETTINGS_FILE_MAX) return { says: "This file is larger than the server looks through, so its rules aren't shown here." }
  const text = facts ? await readSmall(file, SETTINGS_FILE_MAX) : null
  if (text === null) return { says: "The server couldn't open this file, so its rules aren't shown here." }
  if (text.trim() === "") return { settings: {} }
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return { says: `${whatIsWrong(text)}, so nothing in this file counts.` }
  }
  return typeof v === "object" && v !== null && !Array.isArray(v) ? { settings: v as Json } : { says: "This file holds no settings, so nothing in it counts." }
}

/** The one file, then those of the folder beside it by their names, hidden ones left out. */
async function managedFiles(folder: string): Promise<string[]> {
  const beside = path.join(folder, "managed-settings.d")
  const names = await readdir(beside).catch(() => [])
  return [path.join(folder, "managed-settings.json"), ...names.filter((n) => n.endsWith(".json") && !n.startsWith(".")).sort().map((n) => path.join(beside, n))]
}
