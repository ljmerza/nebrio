/**
 * The agents' setup on this server: `setup.read`, `setup.text`, `setup.change`, `setup.undo`, `setup.find_plugins` (PROTOCOL §6.8), and
 * `setup_files_changed` when the files change on disk. Read here; written by the writers handed in (`MakeSetup`), which ask this part's judge about every
 * change and undo.
 */
import { promises as fsp } from "node:fs"
import { isAbsolute, join } from "node:path"
import { invalid, isAccountName, ok, refuse, type Refusal, type RefusalOf, type RequestOf, type SetupFile, type SetupText, type SetupView } from "../../../codec/src/index.ts"
import { wordFor } from "../../../files/src/index.ts"
import type { Handlers, RequestContext } from "../../../live/src/index.ts"
import type { ServerStorage } from "../../../storage/src/index.ts"
import type { InForce } from "../health.ts"
import { ANSWER_WITHIN_MS, PLUGIN_OPTIONS_MS, SETUP_FOLDER_FOR_MS, SETUP_LOOK_MS } from "../numbers.ts"
import { AGENT_NAMES, AGENTS, type AccountFolder, type AccountFolders, type AgentKind, type By, type ChangeOutcome, type ClaudeProgram, type Clock, type CodexAsks, type Cover, type FolderJudge, type Judge, type Log, type MakeSetup, type SetupWriting, type SignInNow, type Timer, type UndoOutcome } from "../ports.ts"
import type { AgentCommands } from "../programs.ts"
import { guardPlain, LENGTHS, shownName } from "../text/shown.ts"
import type { Seen } from "../toolservers/seen.ts"
import { claudeChoice, claudeSkills, claudeSources, claudeLevelPath, claudeToolServers, claudeView, fileItem, ruleReadable, type ClaudeSources, type ViewExtras } from "./claude.ts"
import { asCodexOption, codexToolServers, codexView, loadCodex } from "./codex.ts"
import { placesOf, type AgentPlaces, type Level, type Loaded } from "./common.ts"
import { covered, coveredClaudeText, NEVER_SHOWN, settingsCovers } from "./covers.ts"
import { isObj, parseDoc, same } from "./doc.ts"
import { EDITORS } from "./editors.ts"
import { readAgentFile, readSettingsFile, revisionOf, sha256 } from "./files.ts"
import { setupHistory } from "./history.ts"
import { claudeParses } from "./parses.ts"
import { PluginOptions } from "./plugin-options.ts"
import { setupReading } from "./reading.ts"
import { setupJudge } from "./risk.ts"

export interface SetupOptions {
  /** The usual folders. */
  places: AgentPlaces
  storage: Pick<ServerStorage, "setupHistory">
  clock: Clock
  timer: Timer
  /** The writers of the agents' files, joined to Codex as this server drives it. */
  makeSetup: MakeSetup
  /** The agents' own commands, at the paths judged for them. */
  commands: AgentCommands
  claude: ClaudeProgram
  /** The sign-in under way, for every device. */
  signInChanged: (now: SignInNow | null) => void
  /** Whose account in plain words, and the installed version. */
  about: (agent: AgentKind) => { account: string; version?: string }
  serverName: () => string
  folders: FolderJudge
  /** Codex's switch; off: its setup is `feature_off`. */
  withCodex: () => boolean
  /** To be sent as `setup_files_changed`. */
  changed: (agent: AgentKind, files: SetupFile[]) => void
  seen: Seen
  accounts?: () => AccountFolders | undefined
  /** What the accounts share is looked after with the files. */
  everyAccount?: { sync(): Promise<void> }
  home?: string
  log?: Log
}

type Answer<T> = { ok: T } | { refused: Refusal }
type Ctx = Pick<RequestContext, "ask" | "deviceId">

const NO_SUCH_FOLDER = "That folder isn't there any more."
const BUILTIN_OR_ODD = /^[A-Za-z0-9_][\w.@/-]*$/

export class AgentSetup {
  readonly #o: SetupOptions
  /** What writes the files, signs in to MCP servers and knows what is approved. */
  readonly writing: SetupWriting
  readonly #judge: Judge
  readonly #options: PluginOptions
  /** Folders whose page was read lately, and when. */
  readonly #watched = new Map<string, number>()
  /** The account of each MCP server's sign-in under way. */
  readonly #signingIn = new Map<string, string | undefined>()
  readonly #prints = new Map<string, string>()
  #cancel: (() => void) | null = null
  #looking: Promise<void> = Promise.resolve()

  constructor(o: SetupOptions) {
    this.#o = o
    this.#judge = setupJudge({ serverName: o.serverName })
    this.#options = new PluginOptions(o.commands)
    this.writing = o.makeSetup({
      claude: o.claude, texts: EDITORS, judge: this.#judge, history: setupHistory(o.storage), changed: (now) => this.#signIn(now), timer: o.timer, now: () => o.clock.now(),
      claudePlaces: () => {
        const p = this.#places("claude_code")
        return { folder: p.claudeConfigDir, state: p.claudeJson }
      },
      reading: setupReading({ claudeJson: () => this.#places("claude_code").claudeJson, approved: (folder, name) => this.writing.servers.standing(folder, name) === "approved" }),
      ...(o.home !== undefined ? { home: o.home } : {}),
      report: (p) => o.log?.("setup_trouble", { kind: p.kind }),
    })
  }

  /** The core checks each answer against what its request may be answered with. */
  readonly handlers: Handlers = {
    "setup.read": (r) => this.read(r.agent, r.folder) as never,
    "setup.text": (r) => this.text(r.agent, r.level, r.folder) as never,
    "setup.change": (r, ctx) => this.change(r, ctx) as never,
    "setup.undo": (r, ctx) => this.undo(r, ctx) as never,
    "setup.find_plugins": (r) => this.findPlugins(r.agent, r.query) as never,
  }

  // ---- reading

  async read(asked: unknown, folder?: string): Promise<Answer<SetupView>> {
    const agent = this.#agent(asked)
    if (typeof agent !== "string") return agent
    const f = await this.#folder(folder)
    if ("refused" in f) return f
    if (f.folder) this.#watched.set(f.folder, this.#o.clock.now())
    const account = this.#account(agent)
    const x = await this.#extras(agent, f.folder, account)
    let view: SetupView
    if (agent === "codex") view = await codexView(this.#places(agent), await loadCodex(this.#places(agent)), { ...x, asks: this.#codexAsks, webSearch: this.writing.codex.webSearch, ...(f.folder ? { folder: f.folder } : {}) })
    else {
      const s = await this.#sources(f.folder)
      view = await claudeView(s, { ...x, options: this.#optionsFor(s, account) })
    }
    // Whose page it is, as long as there is another it could be.
    if (account && isAccountName(account.name)) view.accountName = account.name
    if (account && account.follows.length > 0) view.follows = account.follows
    return ok(view)
  }

  /** What Claude Code goes by outside every project, from the files alone: for the report on its health. */
  async inForce(): Promise<InForce> {
    const agent = "claude_code"
    const { files, everyday, toolServers } = await claudeView(await this.#sources(), await this.#extras(agent, undefined, this.#account(agent)))
    const model = everyday.find((e) => e.key === "default_model")?.value
    return { files, toolServers, ...(model !== undefined ? { model } : {}) }
  }

  async text(asked: unknown, level: string, folder?: string): Promise<Answer<SetupText>> {
    const agent = this.#agent(asked)
    if (typeof agent !== "string") return agent
    if (agent === "codex") return { refused: invalid("agent") }
    // Never the state file, and never an organisation's (SAFETY AS-12).
    if (level !== "user" && level !== "project" && level !== "local") return { refused: invalid("level") }
    const f = await this.#folder(folder)
    if ("refused" in f) return f
    const path = claudeLevelPath(this.#places(agent), level, f.folder)
    if (path === null) return { refused: invalid("folder") }
    const r = await readSettingsFile(path, claudeParses)
    if (r.state === "broken") return fileRefused("in_words", "The settings file can't be read as JSON. Mend it at the computer.")
    if (r.state !== "missing" && r.text === undefined) return fileRefused("in_words", "Your user may not read the settings file.")
    const text = r.text === undefined ? "" : coveredClaudeText(r.text, settingsCovers(agent, EDITORS.json.read(r.text)))
    return ok({ level, path, revision: this.#revision(agent, level, f.folder), text })
  }

  async findPlugins(asked: unknown, query: string): Promise<Answer<{ plugins: { id: string; name: string; marketplace: string; description?: string }[] }>> {
    const agent = this.#agent(asked)
    if (typeof agent !== "string") return agent
    if (agent === "codex") return refuse("machine_cannot", "Codex's plugins can't be searched from here.")
    const q = query.trim().toLowerCase()
    const read = async (path: string): Promise<unknown> => JSON.parse(await readAgentFile(path).catch(() => "null"))
    const plugins: { id: string; name: string; marketplace: string; description?: string }[] = []
    const known = await read(join(this.#places(agent).claudeConfigDir, "plugins", "known_marketplaces.json")).catch(() => null)
    for (const [marketplace, info] of Object.entries(isObj(known) ? known : {})) {
      if (!isObj(info) || typeof info.installLocation !== "string") continue
      const catalogue = await read(join(info.installLocation, ".claude-plugin", "marketplace.json")).catch(() => null)
      for (const p of isObj(catalogue) && Array.isArray(catalogue.plugins) ? catalogue.plugins : []) {
        if (!isObj(p) || typeof p.name !== "string" || plugins.length >= PLUGINS_FOUND_MOST) continue
        const description = typeof p.description === "string" ? p.description : undefined
        if (q && !`${p.name}\n${description ?? ""}`.toLowerCase().includes(q)) continue
        plugins.push({ id: shownName(p.name), name: shownName(p.name), marketplace: shownName(marketplace), ...(description ? { description: guardPlain(description, LENGTHS.description) } : {}) })
      }
    }
    return ok({ plugins })
  }

  // ---- changing

  async change(r: Pick<RequestOf<"setup.change">, "agent" | "basedOn" | "change" | "folder" | "level">, ctx: Ctx): Promise<Answer<Changed>> {
    const agent = this.#agent(r.agent)
    if (typeof agent !== "string") return agent
    const f = await this.#folder(r.folder)
    if ("refused" in f) return f
    const { change: c } = r
    const basedOn = this.#asked(agent, r.basedOn)
    const before = c.kind === "skill_set" ? await this.#whoDecides(agent, c.name, f.folder) : choosable(agent, c)
    if (before) return before
    const asked = { agent, level: r.level, basedOn, change: c, ...(f.folder ? { folder: f.folder } : {}) }
    const once = (yes: boolean): Promise<ChangeOutcome> => {
      const by: By = { deviceId: ctx.deviceId, yes }
      return agent === "claude_code" && c.kind === "plugin_option" ? this.#option({ ...asked, agent, change: c }, by) : this.writing.writers.change(asked, by)
    }
    const answer = await this.#answered(agent, once, ctx)
    if ("ok" in answer) {
      this.#o.log?.("setup_changed", { codex: agent === "codex" })
      if (/^(?:plugin|marketplace)_/.test(c.kind)) this.#options.forget()
      if (c.kind === "tool_server_sign_out") this.#o.seen.signed(agent, c.name, f.folder, false, this.#added(agent))
    }
    return answer
  }

  async undo(r: Pick<RequestOf<"setup.undo">, "agent" | "basedOn" | "folder">, ctx: Ctx): Promise<Answer<Changed>> {
    const agent = this.#agent(r.agent)
    if (typeof agent !== "string") return agent
    const f = await this.#folder(r.folder)
    if ("refused" in f) return f
    return this.#answered(agent, (yes) => this.writing.writers.undo({ agent, basedOn: this.#asked(agent, r.basedOn), ...(f.folder ? { folder: f.folder } : {}) }, { deviceId: ctx.deviceId, yes }), ctx)
  }

  /**
   * Tries, asks for the yes where one is needed, and does it with the yes. Nothing is based on another file than the one asked about: the second try
   * names the same revision. The agent's own command may take longer than a request; then it goes on, and the page hears when the files change.
   */
  async #answered(agent: AgentKind, once: (yes: boolean) => Promise<ChangeOutcome | UndoOutcome>, ctx: Ctx): Promise<Answer<Changed>> {
    const work = async (): Promise<Answer<Changed>> => {
      let done = await once(false)
      if (done.outcome === "needs_yes") {
        const no = ctx.ask({ kind: "setup_risky", ...done.confirmation })
        if (no) return { refused: { ...no.refused, says: done.says } }
        done = await once(true)
      }
      this.#soon()
      if (done.outcome === "done") return ok({ revision: this.#marked(agent, done.revision), counts: done.counts, undoPossible: done.undoPossible })
      if (done.outcome === "needs_yes") return refuse("server_broke", "It changed while you agreed to it, so nothing was written. Look at the page again.", "now")
      return { refused: done.refusal }
    }
    let cancel = (): void => {}
    const late = new Promise<Answer<Changed>>((resolve) => {
      cancel = this.#o.timer.after(ANSWER_WITHIN_MS, () => resolve(refuse("server_broke", `${AGENT_NAMES[agent]} is still at it. The page shows it once it is done.`, "later")))
    })
    return Promise.race([work(), late]).finally(() => cancel())
  }

  /** A plugin's option goes through Claude Code's own command, its value by standard input: no other program of the computer sees it there. */
  async #option(r: { agent: "claude_code"; level: string; basedOn: string; folder?: string; change: { kind: "plugin_option"; id: string; key: string; value: unknown } }, by: By): Promise<ChangeOutcome> {
    const { change: c, folder } = r
    const no = (cause: "feature_off" | "invalid" | "server_broke" | "stale", says: string, field?: string): ChangeOutcome => ({
      outcome: "refused",
      refusal: { cause, says, retry: cause === "server_broke" ? "later" : "no", ...(field ? { field } : {}) } as Extract<ChangeOutcome, { outcome: "refused" }>["refusal"],
    })
    if (!BUILTIN_OR_ODD.test(c.id)) return no("invalid", "That name can't be used.", "id")
    if (r.basedOn !== this.writing.writers.revision(r.agent, r.level as Level, folder)) return no("stale", "The file changed since you opened it; nothing was written. The page shows it as it is now.")
    const text = JSON.stringify(c.value)
    if (c.value === undefined || c.value === null || text.includes(NEVER_SHOWN) || text.includes("⟦hidden:")) return no("invalid", "That value can't be set from here.", "value")
    const verdict = this.#judge({ agent: r.agent, level: r.level, change: c, ...(folder ? { folder } : {}) })
    if (verdict.kind === "forbidden") return { outcome: "refused", refusal: { cause: "forbidden", says: verdict.says, retry: "no", ...(verdict.field ? { field: verdict.field } : {}) } }
    const options = await this.#options.of(c.id, r.basedOn, folder, this.#account(r.agent)?.env)
    if (!options) return no("feature_off", "This plugin's options couldn't be read here, so none was set. Set them at the computer, with /plugin.")
    if (!options.some((o) => o.key === c.key)) return no("invalid", "This plugin has no such option.", "key")
    if (verdict.kind === "ask" && !by.yes) return { outcome: "needs_yes", says: verdict.says, confirmation: verdict.confirmation }
    const env = this.#account(r.agent)?.env
    const done = await this.#o.commands.run(r.agent, ["plugin", "configure", c.id, "--values-stdin"], { ...(folder ? { cwd: folder } : {}), ...(env ? { env } : {}), input: JSON.stringify({ [c.key]: c.value }) })
    if (done.code !== 0) return no("server_broke", "Claude Code didn't make the change. Look at the page again, or do it at the computer.")
    return { outcome: "done", revision: this.writing.writers.revision(r.agent, r.level as Level, folder) ?? "none", counts: "new_sessions", undoPossible: (await this.writing.writers.undoable(r.agent)).possible }
  }

  /** A skill the person can't decide on is refused with who does. */
  async #whoDecides(agent: AgentKind, name: string, folder?: string): Promise<{ refused: Refusal } | null> {
    if (agent === "codex") return null
    const by = (await claudeSkills(await this.#sources(folder))).find((s) => s.name === name)?.fixedBy
    if (by === undefined) return null
    const says = by === "author" ? "Its author decides that only you can use this skill." : by === "plugin" ? "This skill comes with a plugin: switch the plugin on or off." : "Your organisation decides on this skill."
    return refuse("forbidden", says, "no", { field: "name" })
  }

  // ---- for the MCP servers

  /** One MCP server by name, from the files alone (SAFETY NS-23). */
  async toolServer(agent: AgentKind, name: string, folder?: string): Promise<{ folder?: string; found?: { definedAt: string; approval?: string; off: boolean } } | { refused: Refusal }> {
    const off = this.#agent(agent)
    if (typeof off !== "string") return off
    const f = await this.#folder(folder)
    if ("refused" in f) return f
    const all = agent === "codex" ? codexToolServers(await loadCodex(this.#places(agent))) : claudeToolServers(await this.#sources(f.folder))
    const found = all.find((t) => t.name === name)
    return { ...f, ...(found ? { found } : {}) }
  }

  // ---- watching the files

  start(): void {
    const again = (): void => {
      this.#cancel = this.#o.timer.after(SETUP_LOOK_MS, () => void this.look().finally(() => this.#cancel && again()))
    }
    void this.look()
    again()
  }
  stop(): void {
    this.#cancel?.()
    this.#cancel = null
  }

  /** One look at the files. The first at an agent and a folder only learns how things are. */
  look(): Promise<void> {
    return (this.#looking = this.#looking.then(() => this.#look()).catch(() => this.#o.log?.("setup_not_looked_at")))
  }
  async #look(): Promise<void> {
    const now = this.#o.clock.now()
    for (const [f, at] of this.#watched) if (now - at > SETUP_FOLDER_FOR_MS) this.#watched.delete(f)
    await this.#o.everyAccount?.sync().catch(() => this.#o.log?.("own_hooks_not_changed"))
    for (const agent of AGENTS) {
      if (agent === "codex" && !this.#o.withCodex()) continue
      for (const folder of [undefined, ...this.#watched.keys()]) {
        const files = agent === "codex" ? [await loadCodex(this.#places(agent))] : (await this.#sources(folder)).files
        const items = files.map((l) => fileItem(l, this.#revisionOf(agent, l, folder)))
        const print = JSON.stringify(items)
        const key = `${agent}\0${folder ?? ""}`
        const was = this.#prints.get(key)
        this.#prints.set(key, print)
        if (was !== undefined && was !== print) this.#o.changed(agent, items)
      }
    }
  }
  #soon(): void {
    void this.look()
  }

  // ----

  #agent(agent: unknown): AgentKind | { refused: Refusal } {
    if (agent !== "claude_code" && agent !== "codex") return { refused: invalid("agent") }
    return agent === "codex" && !this.#o.withCodex() ? refuse("feature_off", "Codex isn't in use on this server.") : agent
  }

  async #folder(folder?: string): Promise<{ folder?: string } | { refused: Refusal }> {
    if (folder === undefined) return {}
    if (!isAbsolute(folder) || folder.includes("\0")) return { refused: invalid("folder") }
    const real = await fsp.realpath(folder).catch(() => null)
    if (real === null || !(await fsp.stat(real).then((s) => s.isDirectory(), () => false))) return refuse("folder_gone", NO_SUCH_FOLDER)
    const v = await this.#o.folders.verdict(folder, "session_folder")
    return v.open ? { folder: v.real } : v.why === "gone" ? refuse("folder_gone", NO_SUCH_FOLDER) : fileRefused(wordFor(v.why), "That folder can't be opened from here.")
  }

  /** A sign-in goes on with the account it began with, whichever is in use when it ends. */
  #signIn(now: SignInNow | null): void {
    if (now) {
      const id = now.attemptId
      if (!this.#signingIn.has(id)) this.#signingIn.set(id, this.#added(now.agent as AgentKind))
      if (now.step.kind === "done") this.#o.seen.signed(now.agent as AgentKind, now.name, undefined, true, this.#signingIn.get(id))
      if (now.step.kind === "done" || now.step.kind === "failed") this.#signingIn.delete(id)
    }
    this.#o.signInChanged(now)
  }

  /** The account in use, where it isn't the usual one: what is known of one account's MCP server says nothing of another's. */
  #added(agent: AgentKind): string | undefined {
    const a = this.#account(agent)
    return a && !a.usual ? a.accountId : undefined
  }

  /** The account whose page it is, where there are several. */
  #account(agent: AgentKind): AccountFolder | undefined {
    const from = this.#o.accounts?.()
    const all = from?.list(agent) ?? []
    return all.filter((a) => !a.removed).length > 1 ? all.find((a) => a.accountId === from!.inUseId(agent)) : undefined
  }

  /** Codex's own server speaks for the folder it runs with: the page and what is written go by that one. */
  #places(agent: AgentKind): AgentPlaces {
    const p = placesOf(this.#o.places, agent, this.#account(agent))
    if (agent !== "codex") return p
    return { ...p, codexHome: this.writing.codex.home() }
  }

  /** Codex's own server waits longer for its answers than a page does: what comes later is on the next page. */
  get #codexAsks(): CodexAsks {
    return {
      request: (method, params, o) => {
        let cancel = (): void => {}
        const late = new Promise<never>((_, no) => (cancel = this.#o.timer.after(o.timeoutMs, () => no(new Error("too late")))))
        return Promise.race([this.writing.codex.request(method, params as Record<string, unknown>), late]).finally(() => cancel())
      },
    }
  }

  #sources(folder?: string): Promise<ClaudeSources> {
    return claudeSources(this.#places("claude_code"), folder, (name) => (folder === undefined ? "own" : this.writing.servers.standing(folder, name)))
  }

  #revision(agent: AgentKind, level: Level, folder?: string): string {
    return this.#marked(agent, this.writing.writers.revision(agent, level, folder) ?? "none")
  }
  /** Two accounts' files may say the same: a page's revision also says whose it is, so a change made on one never goes into another's. */
  #marked(agent: AgentKind, revision: string): string {
    const a = this.#account(agent)
    return a ? `${revision}.${sha256(a.accountId).slice(0, 8)}` : revision
  }
  /** What the writers call the revision a page was read with; one of another account is none of theirs. */
  #asked(agent: AgentKind, basedOn: string): string {
    const [revision = ""] = basedOn.split(".")
    return this.#marked(agent, revision) === basedOn ? revision : "another account's"
  }
  /** A level nobody writes here has no revision of the writers'. */
  #revisionOf(agent: AgentKind, l: Loaded, folder?: string): string {
    return l.level === "managed" ? revisionOf(l.read.text ?? null) : this.#revision(agent, l.level, folder)
  }

  async #extras(agent: AgentKind, folder: string | undefined, account: AccountFolder | undefined): Promise<ViewExtras> {
    const { writers } = this.writing
    const undo = await writers.undoable(agent)
    const about = this.#o.about(agent)
    const managed = agent === "claude_code" ? new Map((await this.#sources(folder)).files.map((l) => [l.level, this.#revisionOf(agent, l, folder)])) : null
    return {
      account: about.account, ...(about.version ? { version: about.version } : {}),
      undo: undo.possible ? { possible: true, says: `Undo: ${undo.says.charAt(0).toLowerCase()}${undo.says.slice(1)}` } : undo,
      undoServers: undo.possible ? await this.#changedServers(agent) : [],
      revision: (level) => managed?.get(level) ?? this.#revision(agent, level, folder),
      seen: (name) => this.#o.seen.of(agent, name, folder, this.#added(agent)),
      cannot: [...writers.cannot(agent), ...(agent === "claude_code" ? this.#claudeCannot(folder) : [])],
    }
  }

  /** The MCP servers the last change was one of: those that stand differently in the file as it was. */
  async #changedServers(agent: AgentKind): Promise<string[]> {
    const last = (await this.#o.storage.setupHistory(agent)).last()
    if (!last) return []
    const table = agent === "codex" ? "mcp_servers" : "mcpServers"
    const kind = agent === "codex" ? "toml" : "json"
    const text = (await readSettingsFile(last.path, () => true)).text
    if (text === undefined) return []
    try {
      const now = EDITORS[kind].read(text)
      const covers: Cover[] = setupReading({ claudeJson: () => this.#places("claude_code").claudeJson, approved: (f, n) => this.writing.servers.standing(f, n) === "approved" }).covers(agent, "project", last.path, text)
      const [a, b] = [parseDoc(kind, last.before)?.[table], covered(now, [], covers)].map((x, i) => (i === 0 ? x : isObj(x) ? x[table] : undefined)).map((x) => (isObj(x) ? x : {}))
      // Covers are counted anew when one goes or comes: the numbers say nothing here.
      const plain = (v: unknown): unknown => JSON.parse((JSON.stringify(v) ?? "null").replace(/⟦hidden:\d+⟧/g, NEVER_SHOWN))
      return [...new Set([...Object.keys(a!), ...Object.keys(b!)])].filter((n) => !same(plain(a![n]), plain(b![n])))
    } catch {
      return []
    }
  }

  /** What can't be done for Claude Code here, said before the person tries. */
  #claudeCannot(folder?: string): { change: string; says: string }[] {
    const command = this.#o.commands.has("claude_code")
    const by = ["marketplace_add", "marketplace_remove", "marketplace_update", "plugin_install", "plugin_option", "plugin_remove", "plugin_switch", "plugin_update", "tool_server_sign_out"]
    return [
      ...(command ? [] : by.map((change) => ({ change, says: "Claude Code couldn't be found here. Do it at the computer, in Claude Code itself." }))),
      ...(command && this.writing.canSignIn ? [] : [{ change: "tool_server_sign_in", says: "Sign in at the computer: type /mcp in a session and open the MCP server." }]),
      ...(folder ? [] : [{ change: "approvals_forget", says: "Approvals are kept for one folder. Open the setup from that folder." }]),
    ]
  }

  /** All plugins' options within one time; what comes later is on the next page. */
  #optionsFor(s: ClaudeSources, account: AccountFolder | undefined): NonNullable<ViewExtras["options"]> {
    const stamp = this.#revision("claude_code", "user", s.folder)
    let cancel = (): void => {}
    const late = new Promise<null>((resolve) => (cancel = this.#o.timer.after(PLUGIN_OPTIONS_MS, () => resolve(null))))
    void late.then(cancel)
    return (p) => Promise.race([this.#options.of(p.id, stamp, s.folder, account?.env), late])
  }
}

type Changed = { revision: string; counts: "new_sessions" | "next_update"; undoPossible: boolean }
type FileWhy = NonNullable<Refusal["file"]>["why"]
/** As many as fit a page that is searched: a narrower word finds the others. */
const PLUGINS_FOUND_MOST = 100

const fileRefused = (why: FileWhy, says: string): { refused: RefusalOf<"file_refused"> } => refuse("file_refused", says, "no", { file: { why } })

/** What a page offers to choose from is all that can be chosen, and a rule Claude Code would ignore is written only as typed on purpose. */
function choosable(agent: AgentKind, c: RequestOf<"setup.change">["change"]): { refused: Refusal } | null {
  if ((c.kind === "add_rule" || c.kind === "change_rule") && !c.keepAsTyped && !ruleReadable(c.rule)) return { refused: invalid("change.rule") }
  if (c.kind === "set_everyday" && c.value !== null && !(agent === "codex" ? asCodexOption : claudeChoice)(c.key, c.value)) return { refused: invalid("change.value") }
  return null
}

