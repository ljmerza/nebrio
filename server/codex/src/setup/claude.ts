/**
 * What each change is for Claude Code: an edit of one of its settings files, or a command of its own. Its own state file (`.claude.json`) is written for
 * approvals alone; the MCP servers in it are changed by Claude Code.
 */
import type { Caution, SetupChange } from "../../../codec/src/index.ts"
import { SETUP_COMMAND_MS } from "../numbers.ts"
import type { ClaudeProgram, Edit, Path } from "../ports.ts"
import { hasCover, uncovered } from "./covers.ts"
import { ALL_APPROVED, APPROVED, namesIn, OFF_HERE, REFUSED, SERVERS } from "./levels.ts"
import { at, differences, isTable, own } from "./paths.ts"
import { commandName, commandOf, holdable, keyPath, newServerName, pairs, plain, sourceOf, webAddress, type FormOf, type Now, type Plan } from "./plan.ts"
import { SAYS, stop } from "./refuse.ts"

/** Claude Code's own words on its command line. Only the option for whom it is (`--scope`) and the two words of `add-json` aren't measured. */
const WORDS = {
  addServer: (name: string, definition: string, scope: string) => ["mcp", "add-json", "--scope", scope, name, definition],
  marketplace: (what: "add" | "remove" | "update", which?: string) => ["plugin", "marketplace", what, ...(which === undefined ? [] : [which])],
  plugin: (what: "disable" | "enable" | "install" | "uninstall" | "update", id: string, scope: string) => ["plugin", what, "--scope", scope, id],
  removeServer: (name: string, scope: string) => ["mcp", "remove", "--scope", scope, name],
  signOut: (name: string) => ["mcp", "logout", name],
} as const

/** A caution as Claude Code's mode (`permissions.defaultMode`). It has none that only reads. */
const MODE: Record<Caution, string | null> = {
  accept_edits: "acceptEdits", ask: "default", own_judgement: "auto", plan_first: "plan", read_only: null, refuse_unasked: "dontAsk",
  skip_asking: "bypassPermissions",
}
/** The states of a skill, as Claude Code writes them. */
const SKILL = { on: "on", name_only: "name-only", user_only: "user-invocable-only", off: "off" } as const
const LISTS = ["allow", "ask", "deny"]

export class ClaudeChanges {
  readonly #program: ClaudeProgram | undefined

  constructor(program: ClaudeProgram | undefined) {
    this.#program = program
  }

  plan(c: SetupChange, now: Now): Plan {
    const { level } = now
    switch (c.kind) {
      case "set_setting": {
        holdable(c.value, "value", { nothing: true })
        const path = keyPath(c.key)
        const to = uncovered(c.value, path, now.covers(now.settings()), "value")
        return { how: "edits", settings: differences(at(now.settings().means, path), to, path), field: "value" }
      }
      case "remove_setting": {
        const path = keyPath(c.key)
        if (at(now.settings().means, path) === undefined) stop("stale", SAYS.settingGone)
        return { how: "edits", settings: [{ path }], field: "key" }
      }
      case "set_everyday":
        return this.#everyday(c, now)
      case "add_rule": {
        const list = this.#list(now, c.list, "list")
        if (list.rules.includes(c.rule)) return { how: "nothing" }
        return { how: "edits", settings: [list.add(ruleOf(c.rule))], field: "rule" }
      }
      case "change_rule": {
        const rule = this.#rule(now, c.id)
        return { how: "edits", settings: [{ path: rule.path, value: ruleOf(c.rule) }], field: "rule" }
      }
      case "move_rule": {
        const rule = this.#rule(now, c.id)
        const to = this.#list(now, c.toList, "toList")
        if (rule.path[1] === c.toList) return { how: "nothing" }
        return { how: "edits", settings: [{ path: rule.path }, ...(to.rules.includes(rule.text) ? [] : [to.add(rule.text)])], field: "id" }
      }
      case "remove_rule":
        return { how: "edits", settings: [{ path: this.#rule(now, c.id).path }], field: "id" }
      case "set_env": {
        const path = ["env", variable(c.name)]
        const was = at(now.settings().means, path)
        if (c.value === undefined) {
          if (!c.keep) stop("invalid", SAYS.badValue, { field: "value" })
          return was === undefined ? stop("stale", SAYS.variableGone) : { how: "nothing" }
        }
        if (c.value.includes("\0")) stop("invalid", SAYS.badValue, { field: "value" })
        return { how: "edits", settings: [{ path, value: c.value }], field: "value" }
      }
      case "remove_env": {
        const path = ["env", c.name]
        if (at(now.settings().means, path) === undefined) stop("stale", SAYS.variableGone)
        return { how: "edits", settings: [{ path }], field: "name" }
      }
      case "tool_server_add":
        return this.#add(c, now)
      case "tool_server_put":
        return this.#put(c, now)
      case "tool_server_remove": {
        const was = this.#server(now, c.name)
        if (level.level === "project") return { how: "edits", servers: [{ path: [SERVERS, c.name] }], field: "name" }
        const name = commandName(c.name)
        return this.#command(now, [WORDS.removeServer(name, level.level)], was)
      }
      case "tool_server_switch":
        return this.#switch(c, now)
      case "tool_server_approve": {
        // Kept for one folder and one person: at any other level it is the folder's own page that is missing.
        if (level.folder === undefined || level.level !== "local") stop("invalid", SAYS.needsFolder, { field: "folder" })
        return this.#approve(now, c.name, c.approve)
      }
      case "approvals_forget": {
        if (level.folder === undefined) stop("invalid", SAYS.needsFolder, { field: "folder" })
        if (level.level !== "local") stop("invalid", SAYS.otherLevel, { field: "level" })
        const gone = (means: unknown, above: Path): Edit[] => [APPROVED, REFUSED, ALL_APPROVED].filter((k) => own(at(means, above), k) !== undefined).map((k) => ({ path: [...above, k] }))
        const settings = now.hasFolder() ? gone(now.settings().means, []) : []
        const servers = gone(now.servers().means, level.above)
        return settings.length + servers.length === 0 ? { how: "nothing" } : { how: "edits", settings, servers, field: "name" }
      }
      case "tool_server_sign_out":
        return this.#command(now, [WORDS.signOut(commandName(c.name))])
      case "plugin_install": {
        const scope = c.scope ?? "user"
        if (scope !== level.level) stop("invalid", SAYS.wrongLevel, { field: "level" })
        const marketplace = commandName(c.marketplace, "marketplace")
        const id = commandName(c.id, "id")
        return this.#command(now, [WORDS.plugin("install", id.endsWith(`@${marketplace}`) ? id : `${id}@${marketplace}`, scope)])
      }
      case "plugin_update":
      case "plugin_remove":
        return this.#command(now, [WORDS.plugin(c.kind === "plugin_update" ? "update" : "uninstall", commandName(c.id, "id"), level.level)])
      case "plugin_switch":
        return this.#command(now, [WORDS.plugin(c.on ? "enable" : "disable", commandName(c.id, "id"), level.level)])
      case "plugin_option": {
        holdable(c.value, "value", { nothing: true })
        const path = now.place({ what: "plugin_option", id: c.id, key: c.key }) ?? stop("feature_off", SAYS.noPlace("claude_code"))
        return { how: "edits", settings: [{ path, value: c.value }], field: "value" }
      }
      case "marketplace_add":
        return this.#command(now, [WORDS.marketplace("add", sourceOf(c.source))])
      case "marketplace_remove":
        return this.#command(now, [WORDS.marketplace("remove", commandName(c.name))])
      case "marketplace_update":
        return this.#command(now, [WORDS.marketplace("update", c.name === undefined ? undefined : commandName(c.name))])
      case "skill_set": {
        if (!Object.hasOwn(SKILL, c.state)) stop("invalid", SAYS.badValue, { field: "state" })
        const path = now.place({ what: "skill", name: c.name }) ?? stop("feature_off", SAYS.noPlace("claude_code"))
        return { how: "edits", settings: [{ path, value: SKILL[c.state] }], field: "state" }
      }
      case "replace_text":
        return { how: "text", text: c.text }
      default:
        // `tool_server_sign_in` never comes here: it begins an attempt.
        return stop("invalid", SAYS.badValue)
    }
  }

  #everyday(c: Extract<SetupChange, { kind: "set_everyday" }>, now: Now): Plan {
    const set = (path: Path, value: string | null): Plan => {
      if (value !== null && (!value || !plain(value))) stop("invalid", SAYS.badValue, { field: "value" })
      if (value === null && at(now.settings().means, path) === undefined) return { how: "nothing" }
      return { how: "edits", settings: [{ path, ...(value === null ? {} : { value }) }], field: "value", ...(c.key === "update_channel" ? { counts: "next_update" } : {}) }
    }
    switch (c.key) {
      case "default_model":
        return set(["model"], c.value)
      case "effort":
        return set(["effortLevel"], c.value)
      case "effort_for_model":
        if (!c.model || !plain(c.model) || c.model === "__proto__") stop("invalid", SAYS.badValue, { field: "model" })
        return set(["modelSettings", c.model, "effortLevel"], c.value)
      case "default_caution": {
        if (c.value !== null && !Object.hasOwn(MODE, c.value)) stop("invalid", SAYS.badValue, { field: "value" })
        const mode = c.value === null ? null : MODE[c.value as Caution] ?? stop("feature_off", "Claude Code has no such mode to begin every session with; choose it when starting one.")
        return set(["permissions", "defaultMode"], mode)
      }
      default:
        return set(now.place({ what: "everyday", key: c.key, ...(c.model !== undefined ? { model: c.model } : {}) }) ?? stop("feature_off", SAYS.noPlace("claude_code"), { field: "key" }), c.value)
    }
  }

  // ---- rules

  #list(now: Now, list: string, field: string): { rules: unknown[]; add(rule: string): Edit } {
    if (!LISTS.includes(list)) stop("invalid", SAYS.badValue, { field })
    const path = ["permissions", list]
    const rules = at(now.settings().means, path)
    if (rules !== undefined && !Array.isArray(rules)) stop("invalid", SAYS.badValue, { field })
    return { rules: rules ?? [], add: (rule) => (rules === undefined ? { path, value: [rule] } : { path: [...path, rules.length], value: rule }) }
  }

  #rule(now: Now, id: string): { path: Path; text: string } {
    const path = now.place({ what: "rule", id })
    const text = path && at(now.settings().means, path)
    return path && typeof text === "string" ? { path, text } : stop("stale", SAYS.ruleGone)
  }

  // ---- MCP servers

  /** The table the level's MCP servers stand in. */
  #servers(now: Now): Path {
    return [...now.level.above, SERVERS]
  }

  #server(now: Now, name: string): unknown {
    return own(at(now.servers().means, this.#servers(now)), name) ?? stop("stale", SAYS.serverGone(name))
  }

  #add(c: Extract<SetupChange, { kind: "tool_server_add" }>, now: Now): Plan {
    const { level } = now
    if (c.scope !== level.level) stop("invalid", SAYS.wrongLevel, { field: "scope" })
    const name = newServerName(c.name)
    const definition = definitionOf(c.form)
    if (hasCover(JSON.stringify(definition))) stop("invalid", SAYS.badCover, { field: "form" })
    if (own(at(now.servers().means, this.#servers(now)), name) !== undefined) stop("invalid", SAYS.serverThere(name), { field: "name" })
    if (level.level === "project") return { how: "edits", servers: [{ path: [SERVERS, name], value: definition }], field: "form" }
    return this.#command(now, [WORDS.addServer(name, JSON.stringify(definition), level.level)])
  }

  #put(c: Extract<SetupChange, { kind: "tool_server_put" }>, now: Now): Plan {
    const { level } = now
    const was = this.#server(now, c.name)
    const d = c.definition
    if (!isTable(d) || (typeof d.url === "string") === (typeof d.command === "string")) return stop("invalid", SAYS.badDefinition, { field: "definition" })
    if (typeof d.url === "string" && !hasCover(d.url)) webAddress(d.url, "definition")
    holdable(d, "definition", { nothing: true })
    const where = [...this.#servers(now), c.name]
    if (level.level === "project") {
      const to = uncovered(d, where, now.covers(now.servers()), "definition")
      return { how: "edits", servers: differences(was, to, where), field: "definition" }
    }
    const name = commandName(c.name)
    const to = JSON.stringify(uncovered(d, where, now.covers(now.servers()), "definition"))
    return this.#command(now, [WORDS.removeServer(name, level.level), WORDS.addServer(name, to, level.level)], was)
  }

  #switch(c: Extract<SetupChange, { kind: "tool_server_switch" }>, now: Now): Plan {
    const { level } = now
    if (c.scope !== undefined && c.scope !== level.level) stop("invalid", SAYS.wrongLevel, { field: "scope" })
    if (level.level === "user") stop("feature_off", SAYS.offEverywhere)
    if (now.projects().includes(c.name)) return this.#approve(now, c.name, c.on)
    // A project's settings can't say what becomes of an MCP server that is the person's own.
    if (level.level !== "local") stop("stale", SAYS.serverGone(c.name))
    const state = now.servers().means
    if (![at(state, [SERVERS]), at(state, this.#servers(now))].some((t) => own(t, c.name) !== undefined)) stop("stale", SAYS.serverGone(c.name))
    return this.#lists(now, c.on ? { out: [[OFF_HERE, c.name]] } : { into: [OFF_HERE, c.name] })
  }

  /** Into one list and out of the other: the approvals and nothing else, so that nothing is said of trusting the folder (AS-21). */
  #approve(now: Now, name: string, yes: boolean): Plan {
    if (!now.projects().includes(name)) stop("stale", SAYS.serverGone(name))
    return this.#lists(now, yes ? { into: [APPROVED, name], out: [[REFUSED, name]] } : { into: [REFUSED, name], out: [[APPROVED, name]] })
  }

  /**
   * The lists of a folder stand in its own settings and in Claude Code's state file, and both count. A name goes out of both; it is put into the folder's
   * settings, and into the state file only where the folder has none.
   */
  #lists(now: Now, o: { into?: [string, string]; out?: [string, string][] }): Plan {
    const places = [
      ...(now.hasFolder() ? [{ key: "settings" as const, means: now.settings().means as unknown, above: [] as Path }] : []),
      ...(now.level.level === "local" ? [{ key: "servers" as const, means: now.servers().means as unknown, above: now.level.above }] : []),
    ]
    const first = places[0] ?? stop("file_refused", SAYS.noFolder(".claude"), { why: "in_words" })
    const edits = { settings: [] as Edit[], servers: [] as Edit[] }
    for (const p of places) {
      const t = at(p.means, p.above)
      for (const [list, name] of o.out ?? []) {
        const v = own(t, list)
        // From the last to the first, so that each still stands where it is said to.
        if (Array.isArray(v)) for (let i = v.length - 1; i >= 0; i--) if (v[i] === name) edits[p.key].push({ path: [...p.above, list, i] })
      }
    }
    if (o.into && !places.some((p) => namesIn(at(p.means, p.above), o.into![0]).includes(o.into![1]))) {
      const [list, name] = o.into
      const v = own(at(first.means, first.above), list)
      edits[first.key].push(Array.isArray(v) ? { path: [...first.above, list, v.length], value: name } : { path: [...first.above, list], value: [name] })
    }
    return edits.settings.length + edits.servers.length === 0 ? { how: "nothing" } : { how: "edits", ...edits, field: "name" }
  }

  // ---- its own commands

  /** `was`: the MCP server as it is, put back when a later step isn't done. */
  #command(now: Now, steps: string[][], was?: unknown): Plan {
    const program = this.#program ?? stop("feature_off", SAYS.notRun("claude_code"))
    const folder = now.level.folder ?? now.level.settings.within
    const run = async (words: string[]): Promise<{ code: number | null }> => program.run(words, { folder, timeoutMs: SETUP_COMMAND_MS })
    return {
      how: "agent",
      run: async () => {
        if (!(await program.program())) stop("feature_off", SAYS.notRun("claude_code"))
        for (const [i, words] of steps.entries()) {
          const r = await run(words).catch(() => ({ code: null }))
          if (r.code === 0) continue
          if (i > 0 && was !== undefined) await run(WORDS.addServer(steps[0]!.at(-1)!, JSON.stringify(was), now.level.level)).catch(() => undefined)
          stop("server_broke", r.code === null ? SAYS.notKnown("claude_code") : SAYS.notDone("claude_code"))
        }
      },
    }
  }
}

/** A form as Claude Code writes an MCP server down. */
function definitionOf(form: FormOf): Record<string, unknown> {
  if (form.kind === "address") {
    if (form.transport !== "http" && form.transport !== "sse") return stop("invalid", SAYS.badValue, { field: "form.transport" })
    return { type: form.transport, url: webAddress(form.url, "form.url"), ...(form.headers.length ? { headers: pairs(form.headers, "header") } : {}) }
  }
  if (form.kind !== "command") return stop("invalid", SAYS.badValue, { field: "form" })
  return { ...commandOf(form), ...(form.env.length ? { env: pairs(form.env, "variable") } : {}) }
}

function ruleOf(rule: string): string {
  if (!rule.trim() || !plain(rule)) stop("invalid", SAYS.badValue, { field: "rule" })
  return rule
}

function variable(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name === "__proto__") stop("invalid", SAYS.badName, { field: "name" })
  return name
}
