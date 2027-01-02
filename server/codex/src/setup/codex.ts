/**
 * What each change is for Codex: an edit of its `config.toml`, or something Codex does itself, asked of its app-server or its own command (skills,
 * plugins, marketplaces, signing out of an MCP server).
 */
import type { Caution, SetupChange } from "../../../codec/src/index.ts"
import { toCodex } from "../codex/caution.ts"
import { NotReady } from "../codex/link.ts"
import { isObject, RpcError } from "../codex/rpc.ts"
import type { CodexProgram, Runner } from "../codex/run.ts"
import { SETUP_COMMAND_MS } from "../numbers.ts"
import type { Edit, Path } from "../ports.ts"
import { codexCannot, LACKING, type ChangeKind } from "./cannot.ts"
import { hasCover, uncovered } from "./covers.ts"
import { at, differences, isTable } from "./paths.ts"
import { commandName, commandOf, holdable, keyPath, newServerName, pairs, plain, sourceOf, webAddress, type FormOf, type Now, type Plan } from "./plan.ts"
import { SAYS, stop } from "./refuse.ts"

export interface CodexChangesOptions {
  /** A request to Codex's app-server (`CodexLink.request`). */
  request(method: string, params: Record<string, unknown>): Promise<unknown>
  program(): Promise<CodexProgram>
  runner: Pick<Runner, "run">
  /** Whether an MCP server can be signed in from here. */
  signIn: boolean
}

/** Which kinds go with a method of Codex's: one it hasn't got takes them all with it. */
const NEEDS: Record<string, ChangeKind[]> = {
  "skills/config/write": ["skill_set"],
  "plugin/list": ["plugin_install"],
  "plugin/install": ["plugin_install"],
  "plugin/uninstall": ["plugin_remove"],
  "marketplace/add": ["marketplace_add"],
  "marketplace/remove": ["marketplace_remove"],
  "marketplace/upgrade": ["marketplace_update"],
}

const SERVERS = "mcp_servers"
/** What Codex's web search can be set to, for the everyday choice of that name, and which of them means off. */
export const CODEX_WEB_SEARCH = { choices: ["cached", "disabled", "indexed", "live"], off: "disabled" } as const
const SAY = {
  noChoice: "Codex has no such choice to set from here.",
  noMarketplace: (name: string) => `There's no marketplace called ${name} here any more.`,
  noPlanning: "Codex has no setting to begin every session planning; choose it when starting one.",
  noSse: "Codex can't use an MCP server of the older kind (sse); ask whoever runs it for its http address.",
  notAllUpdated: "Codex couldn't bring every marketplace up to date. Try again, or do it at the computer.",
  onlyUser: "Codex keeps this for the person only, not for one project or folder.",
  onOrOff: "Codex can only switch a skill on or off.",
  signOut: (name: string) => `Codex didn't sign out of ${name} from here; run \`codex mcp logout ${name}\` at the computer.`,
  skillStays: (name: string, on: boolean) => `Codex still has ${name} switched ${on ? "off" : "on"}; something else in its settings decides it.`,
  twoMarketplaces: (name: string) => `There is more than one marketplace called ${name}, so it isn't plain which is meant. Install it at the computer.`,
} as const

export class CodexChanges {
  readonly #o: CodexChangesOptions
  readonly #lacking = new Set<ChangeKind>()

  constructor(o: CodexChangesOptions) {
    this.#o = o
  }

  /** What Codex has no way to do, for `SetupView.cannot`: said before the person tries. */
  cannot(): { change: ChangeKind; says: string }[] {
    return codexCannot({ signIn: this.#o.signIn, lacking: this.#lacking })
  }

  /** Another Codex may be there now: what the last one hadn't got is asked for again. */
  codexReplaced(): void {
    this.#lacking.clear()
  }

  plan(c: SetupChange, now: Now): Plan {
    const cannot = codexCannot({ signIn: this.#o.signIn }).find((x) => x.change === c.kind)
    if (cannot) stop("feature_off", cannot.says)
    const means = (): Record<string, unknown> => now.settings().means
    switch (c.kind) {
      case "set_setting": {
        holdable(c.value, "value", { nothing: false })
        const path = keyPath(c.key)
        const to = uncovered(c.value, path, now.covers(now.settings()), "value")
        return { how: "edits", settings: differences(at(means(), path), to, path), field: "value" }
      }
      case "remove_setting": {
        const path = keyPath(c.key)
        if (at(means(), path) === undefined) stop("stale", SAYS.settingGone)
        return { how: "edits", settings: [{ path }], field: "key" }
      }
      case "set_everyday":
        return everyday(c, means())
      case "tool_server_put": {
        const where = this.#server(means(), c.name)
        const d = c.definition
        if (!isTable(d) || (typeof d.url === "string") === (typeof d.command === "string")) return stop("invalid", SAYS.badDefinition, { field: "definition" })
        if (typeof d.url === "string" && !hasCover(d.url)) webAddress(d.url, "definition")
        holdable(d, "definition", { nothing: false })
        const to = uncovered(d, where, now.covers(now.settings()), "definition")
        return { how: "edits", settings: differences(at(means(), where), to, where), field: "definition" }
      }
      case "tool_server_add": {
        if (c.scope !== "user") stop("feature_off", SAY.onlyUser)
        const name = newServerName(c.name)
        const definition = definitionOf(c.form)
        if (at(means(), [SERVERS, name]) !== undefined) stop("invalid", SAYS.serverThere(name), { field: "name" })
        return { how: "edits", settings: [{ path: [SERVERS, name], value: definition }], field: "form" }
      }
      case "tool_server_switch": {
        if (c.scope !== undefined && c.scope !== "user") stop("feature_off", SAY.onlyUser)
        const path = [...this.#server(means(), c.name), "enabled"]
        if ((at(means(), path) ?? true) === c.on) return { how: "nothing" }
        return { how: "edits", settings: [{ path, value: c.on }], field: "on" }
      }
      case "tool_server_remove":
        return { how: "edits", settings: [{ path: this.#server(means(), c.name) }], field: "name" }
      case "tool_server_sign_out": {
        const name = commandName(c.name)
        this.#server(means(), name)
        return this.#agent(async () => {
          const r = await this.#o.runner.run(await this.#o.program(), ["mcp", "logout", name], { timeoutMs: SETUP_COMMAND_MS })
          if (r.end !== "done") stop("server_broke", SAY.signOut(name))
        })
      }
      case "skill_set": {
        if (c.state !== "on" && c.state !== "off") stop("feature_off", SAY.onOrOff)
        if (!c.name || !plain(c.name)) stop("invalid", SAYS.badName, { field: "name" })
        const on = c.state === "on"
        return this.#agent(async () => {
          const r = await this.#ask("skills/config/write", { name: c.name, enabled: on })
          if (!isObject(r) || r.effectiveEnabled !== on) stop("server_broke", SAY.skillStays(c.name, on))
        })
      }
      case "plugin_install": {
        if (c.scope !== undefined && c.scope !== "user") stop("feature_off", SAY.onlyUser)
        const marketplace = commandName(c.marketplace, "marketplace")
        const id = commandName(c.id, "id")
        return this.#agent(() => this.#install(id.endsWith(`@${marketplace}`) ? id.slice(0, -marketplace.length - 1) : id, marketplace))
      }
      case "plugin_remove": {
        const pluginId = commandName(c.id, "id")
        return this.#agent(async () => void (await this.#ask("plugin/uninstall", { pluginId })))
      }
      case "marketplace_add": {
        const source = sourceOf(c.source)
        return this.#agent(async () => void (await this.#ask("marketplace/add", { source })))
      }
      case "marketplace_remove": {
        const marketplaceName = commandName(c.name)
        return this.#agent(async () => void (await this.#ask("marketplace/remove", { marketplaceName })))
      }
      case "marketplace_update": {
        const name = c.name === undefined ? undefined : commandName(c.name)
        return this.#agent(async () => {
          const r = await this.#ask("marketplace/upgrade", name === undefined ? {} : { marketplaceName: name })
          if (!isObject(r) || !Array.isArray(r.errors) || r.errors.length > 0) stop("server_broke", SAY.notAllUpdated)
        })
      }
      default:
        return stop("invalid", SAYS.badValue)
    }
  }

  #server(means: Record<string, unknown>, name: string): Path {
    return at(means, [SERVERS, name]) === undefined ? stop("stale", SAYS.serverGone(name)) : [SERVERS, name]
  }

  async #install(pluginName: string, marketplace: string): Promise<void> {
    const list = await this.#ask("plugin/list", {})
    const from = (isObject(list) && Array.isArray(list.marketplaces) ? list.marketplaces.filter(isObject) : []).filter((m) => m.name === marketplace)
    if (from.length === 0) stop("stale", SAY.noMarketplace(marketplace))
    if (from.length > 1) stop("feature_off", SAY.twoMarketplaces(marketplace))
    await this.#ask("plugin/install", { pluginName, ...(typeof from[0]!.path === "string" ? { marketplacePath: from[0]!.path } : { remoteMarketplaceName: marketplace }) })
  }

  #agent(run: () => Promise<void>): Plan {
    return {
      how: "agent",
      run: async () => {
        try {
          await run()
        } catch (e) {
          if (e instanceof NotReady) stop("feature_off", e.says)
          if (e instanceof RpcError) stop("server_broke", e.kind === "refused" ? SAYS.notDone("codex") : SAYS.notKnown("codex"))
          throw e
        }
      },
    }
  }

  /** A request; a method this Codex hasn't got is remembered, so that the next page says so beforehand. */
  async #ask(method: string, params: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.#o.request(method, params)
    } catch (e) {
      if (!(e instanceof RpcError) || e.kind !== "not_there") throw e
      for (const k of NEEDS[method] ?? []) this.#lacking.add(k)
      return stop("feature_off", LACKING)
    }
  }
}

function everyday(c: Extract<SetupChange, { kind: "set_everyday" }>, means: Record<string, unknown>): Plan {
  const { value } = c
  if (value !== null && (!value || !plain(value))) stop("invalid", SAYS.badValue, { field: "value" })
  const set = (all: Record<string, string | null>): Plan => {
    const settings: Edit[] = Object.entries(all)
      .filter(([k, v]) => (v === null ? at(means, [k]) !== undefined : at(means, [k]) !== v))
      .map(([k, v]) => ({ path: [k], ...(v === null ? {} : { value: v }) }))
    return settings.length === 0 ? { how: "nothing" } : { how: "edits", settings, field: "value" }
  }
  switch (c.key) {
    case "default_model":
      return set({ model: value })
    case "effort":
      return set({ model_reasoning_effort: value })
    case "web_search":
      if (value !== null && !CODEX_WEB_SEARCH.choices.some((c) => c === value)) stop("invalid", SAYS.badValue, { field: "value" })
      return set({ web_search: value })
    case "default_caution": {
      // Codex's sandbox, approvals and reviewer together, in one write: there is never half of a caution.
      if (value === null) return set({ sandbox_mode: null, approval_policy: null, approvals_reviewer: null })
      if (!CAUTIONS.includes(value as Caution)) stop("invalid", SAYS.badValue, { field: "value" })
      if (value === "plan_first") stop("feature_off", SAY.noPlanning)
      const to = toCodex(value as Caution)
      return set({ sandbox_mode: to.sandbox, approval_policy: to.approvalPolicy, approvals_reviewer: to.approvalsReviewer })
    }
    case "effort_for_model":
    case "folder_freedom":
    case "update_channel":
      return stop("feature_off", SAY.noChoice, { field: "key" })
    default:
      return stop("invalid", SAYS.badKey, { field: "key" })
  }
}
const CAUTIONS: readonly Caution[] = ["accept_edits", "ask", "own_judgement", "plan_first", "read_only", "refuse_unasked", "skip_asking"]

/** A form as Codex writes an MCP server down. */
function definitionOf(form: FormOf): Record<string, unknown> {
  if (form.kind === "address") {
    if (form.transport === "sse") stop("feature_off", SAY.noSse, { field: "form.transport" })
    if (form.transport !== "http") stop("invalid", SAYS.badValue, { field: "form.transport" })
    return { url: webAddress(form.url, "form.url"), ...(form.headers.length ? { http_headers: pairs(form.headers, "header") } : {}) }
  }
  if (form.kind !== "command") return stop("invalid", SAYS.badValue, { field: "form" })
  return { ...commandOf(form), ...(form.env.length ? { env: pairs(form.env, "variable") } : {}) }
}
