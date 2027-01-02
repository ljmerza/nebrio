/** Stand-ins for what other parts give: each does the least that its port says, and writes down what it was asked. */
import fs from "node:fs"
import path from "node:path"
import type { Always, AccountHere, Accounts, Agent, Codex, DeskHere, Entry, Given, GivenAsked, IsolatedAsk, IsolatedFacts, Models, Provider, Providers, Refused, Runner, SealedFile, StillAsked, ToWait } from "../../src/ports.ts"
import { STANDIN } from "./control.ts"

/** As cards have them. */
const LABELS: Record<string, string> = { "claude-opus-5-5": "Opus 5.5", "claude-opus-5-6": "Opus 5.6", "claude-haiku-5-5": "Haiku 5.5" }
const modelLabel = (id: string): string => LABELS[id] ?? id

export class FakeDesk implements DeskHere {
  settings: Record<string, unknown> | null = { hooks: { Stop: [{ hooks: [{ type: "http", url: "http://127.0.0.1:1/hook" }] }] } }
  readonly flushed: string[] = []
  readonly followed: [string, string][] = []
  claudeSettings() {
    return this.settings
  }
  flush(sessionId: string) {
    this.flushed.push(sessionId)
  }
  follow(from: string, to: string) {
    this.followed.push([from, to])
  }
}

type Begin = Parameters<Codex["start"]>[0]
export class CodexStandIn implements Codex {
  readyNow: Awaited<ReturnType<Codex["ready"]>> = { ready: true, version: "0.130.0" }
  readonly started: (Begin & { how: "alone" | "go_on" | "start" })[] = []
  readonly driven = new Set<string>()
  readonly calls: string[] = []
  /** What the next start throws. */
  fails: { why: string; says: string } | undefined
  asksAbout: ReturnType<Codex["wouldAsk"]> = null as never
  outcome: { outcome: "done" } | { outcome: "not_done"; why: string } | { outcome: "not_known"; why: string } = { outcome: "done" }
  #n = 0
  async ready() {
    return this.readyNow
  }
  async #start(how: "alone" | "go_on" | "start", o: Begin) {
    this.started.push({ ...o, how })
    if (this.fails) throw Object.assign(new Error("codex"), this.fails)
    const sessionId = o.pickUp && !(o as { copy?: boolean }).copy ? o.pickUp : `019a0000-0000-7000-8000-${String(++this.#n).padStart(12, "0")}`
    this.driven.add(sessionId)
    return { sessionId }
  }
  start(o: Begin) {
    return this.#start("start", o)
  }
  startUnattended(o: Begin) {
    return this.#start("alone", o)
  }
  proceedWith(o: Parameters<Codex["proceedWith"]>[0]) {
    return this.#start("go_on", o as never)
  }
  wouldAsk() {
    return this.asksAbout
  }
  accountOf() {
    return "acc-codex"
  }
  drives(id: string) {
    return this.driven.has(id)
  }
  async setModel(id: string, model: string | null, effort: string | null) {
    this.calls.push(`model ${id} ${model} ${effort}`)
    return { ...this.outcome, turnUnderway: "keeps_old" as const }
  }
  async setCaution(id: string, caution: string) {
    this.calls.push(`caution ${id} ${caution}`)
    return this.outcome
  }
  async end(id: string) {
    this.calls.push(`end ${id}`)
    if (this.outcome.outcome === "done") this.driven.delete(id)
    return this.outcome
  }
}

export class FakeAccounts implements Accounts {
  list: AccountHere[]
  inUse: Record<Agent, string> = { claude_code: "acc-usual", codex: "acc-codex" }
  readonly signedOut = new Set<string>()
  readonly limited = new Set<string>()
  never: string[] | null = ["Bash(rm:*)"]
  /** Folders Claude Code would ask about. */
  untrusted: Set<string> | undefined = new Set()
  /** Those with a key, and what each is asked with. */
  readonly keys: FakeProviders
  /** Of a provider's id: new sessions start on it. */
  newOn: string | null = null
  constructor(list: AccountHere[], keys: FakeProviders) {
    this.list = list
    this.keys = keys
  }
  async given(asked: GivenAsked): Promise<Given | { no: "account_gone" | "entry_gone"; says: string }> {
    const providerId = asked.runsOn !== undefined ? (this.keys.get(asked.runsOn) ? asked.runsOn : null) : (asked.providerId ?? null)
    const p = providerId === null ? undefined : this.keys.get(providerId)
    if (p === null) return { no: "entry_gone", says: "This provider was removed." }
    const account = p?.kind === "anthropic_key" ? this.#keyFolder(p) : this.startWith("claude_code", p ? asked.accountId : (asked.runsOn ?? asked.accountId))
    if (!account) return { no: "account_gone", says: "This account was removed." }
    return { entryId: p?.id ?? account.accountId, name: p?.name ?? account.name, providerId, account, settings: { env: {}, helpers: {} } }
  }
  /** Beside the second account's, one for each key. */
  #keyFolder(p: FakeProvider) {
    const accountId = `key-${p.id}`
    if (!this.list.some((a) => a.accountId === accountId)) {
      const folder = path.join(path.dirname(this.list[0]!.folder), accountId)
      fs.mkdirSync(folder, { recursive: true })
      this.list.push({ agent: "claude_code", accountId, name: p.name, folder, usual: false, removed: false, runsOn: p.id })
    }
    return this.startWith("claude_code", accountId)
  }
  clean(_given: Given, base: Record<string, string | undefined>) {
    return base
  }
  over(given: Given, added: Readonly<Record<string, string>>) {
    return { ...added, ...(given.providerId === null ? {} : this.keys.envs[given.providerId] ?? {}), ...given.account.env }
  }
  inside(providerId: string) {
    return this.keys.get(providerId) ? this.keys.envs[providerId] ?? {} : null
  }
  entry(id: string): Entry | null {
    const p = this.keys.get(id)
    if (p) return { entryId: id, name: p.name, kind: p.kind ?? "own_address", paid: `You pay ${p.name}.`, sees: `${p.name} sees what is written.`, forNew: this.forNew() === id, state: "ready", running: 0, isolated: this.insecure.has(id) ? { possible: false, says: "An isolated session needs an address that begins with https." } : { possible: true }, isSubscription: false }
    const a = this.list.find((x) => x.agent === "claude_code" && x.accountId === id && !x.removed && x.runsOn === undefined)
    return a ? { entryId: id, name: a.name, kind: "subscription", paid: "Paid by your Claude subscription.", sees: "Anthropic sees what is written.", forNew: this.forNew() === id, state: this.signedOut.has(id) ? "signed_out" : "ready", running: 0, isolated: { possible: false, says: "Isolated sessions have a sign-in of their own." }, isSubscription: true } : null
  }
  /** Those whose address isn't https. */
  readonly insecure = new Set<string>()
  forNew() {
    return this.newOn ?? this.inUse.claude_code
  }
  startWith(agent: Agent, accountId = this.inUse[agent]) {
    const a = this.list.find((x) => x.agent === agent && x.accountId === accountId && !x.removed)
    return a && { ...a, env: a.usual ? ({} as Record<string, string>) : { [agent === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"]: a.folder } }
  }
  folders(agent: Agent) {
    return this.list.filter((x) => x.agent === agent)
  }
  inUseId(agent: Agent) {
    return this.inUse[agent]
  }
  async ready(_agent: Agent, accountId: string, given?: Given) {
    return given?.providerId == null && this.signedOut.has(accountId) ? { ready: false as const, says: "Nobody is signed in to this account." } : { ready: true as const }
  }
  atLimit(_agent: Agent, accountId: string) {
    return this.limited.has(accountId)
  }
  async wouldAskTrust(_accountId: string, folder: string) {
    return this.untrusted?.has(folder)
  }
  async neverRules() {
    return this.never
  }
  /** Why the look before every start says no; undefined: it doesn't. */
  refuses?: string
  async lastLook() {
    return this.refuses === undefined ? undefined : { says: this.refuses }
  }
}

export type FakeProvider = Provider & { kind?: Entry["kind"] }
export class FakeProviders implements Providers {
  /** What a session of each is started with. */
  readonly envs: Record<string, Record<string, string>> = { "prov-a": { ANTHROPIC_BASE_URL: "http://127.0.0.1:9/p", ANTHROPIC_AUTH_TOKEN: "made-up-key" } }
  list: FakeProvider[] = [{
    id: "prov-a", name: "Basalt relay", charges: true,
    isFree: (m) => m === "free-one", price: (m) => (m === "free-one" ? null : { in: 2.4, out: 11 }),
  }]
  readonly used: [string, string | null][] = []
  nameOf(id: string) {
    return id === "nobody" ? "OpenRouter" : this.list.find((p) => p.id === id)?.name
  }
  get(id: string) {
    return this.list.find((p) => p.id === id) ?? null
  }
  async uses(sessionId: string, providerId: string | null) {
    this.used.push([sessionId, providerId])
  }
}

export class FakeModels implements Models {
  switchOn = false
  now: Record<Agent, string | null> = { claude_code: "claude-opus-5-5", codex: "gpt-5.6-sol" }
  /** Asked for the standard one, it waits for this first. */
  before: Promise<unknown> = Promise.resolve()
  list(agent: Agent) {
    return (agent === "codex" ? ["gpt-5.6-sol", "gpt-5.6-luna"] : ["claude-opus-5-5", "claude-haiku-5-5"]).map((id) => ({ id, label: modelLabel(id) }))
  }
  async standard(agent: Agent) {
    await this.before
    const id = this.now[agent]
    return id === null ? null : { id, label: modelLabel(id) }
  }
  newestOn() {
    return this.switchOn
  }
}

export class FakeAlways implements Always {
  isOn = false
  on() {
    return this.isOn
  }
  runner() {
    return { description: "Follows an isolated session.", prompt: "Follow it to its end." }
  }
}

type Prepare = Parameters<Runner["prepare"]>[0]
/** Instead of a container `prepare` gives the played Claude Code a folder of its own. */
export class FakeRunner implements Runner {
  readonly calls: { op: string; [k: string]: any }[] = []
  /** What the next call of that name answers instead: a refusal, or a throw. */
  readonly says: { [op in "makeCopy" | "prepare" | "weigh" | "weighAgain"]?: Refused | "throws" } = {}
  asks: StillAsked | null = null
  ownNames: string[] = []
  mayReach: string[] = ["registry.npmjs.org"]
  signIn: "box" | "key_outside" = "box"
  /** The copy is made once this is through. */
  copying: Promise<unknown> = Promise.resolve()
  /** Where the copy lies, if not where it belongs. */
  copyAt: string | undefined
  codexSession = "inside-codex"
  env: Record<string, string> = {}
  readonly dir: string
  constructor(dir: string) {
    this.dir = dir
  }
  #answer<T>(op: keyof FakeRunner["says"], good: () => T): T | Refused {
    const s = this.says[op]
    if (s === "throws") throw new Error("the container tool broke")
    return s ?? good()
  }
  ops(op: string) {
    return this.calls.filter((c) => c.op === op)
  }
  async weigh(ask: IsolatedAsk) {
    this.calls.push({ op: "weigh", ask })
    const off = this.reachesNow(ask.less?.network ?? ask.network)
    if (off) return off
    return this.#answer("weigh", () => ({ facts: this.facts(ask) }))
  }
  facts(ask: IsolatedAsk): IsolatedFacts {
    return {
      agent: ask.agent, folder: ask.folder, readFolders: ask.readFolders, writeFolders: ask.writeFolders.map((asked) => this.write(asked)), onCopy: ask.onCopy, network: ask.network,
      ...(ask.less ? { less: ask.less } : {}), ...(ask.less?.network === "places" ? { mayReach: [...this.mayReach, ...this.ownNames] } : {}), ownNames: ask.less?.network === "places" ? [...this.ownNames] : [],
      ...(ask.minutes !== undefined ? { minutes: ask.minutes } : {}), ...(ask.finish ? { finish: ask.finish } : {}), browser: ask.browser, ...(ask.presetId ? { preset: "Tests only" } : {}), ...(ask.image ? { image: ask.image } : {}),
      ...(ask.providerId ? { providerId: ask.providerId } : {}), ...(ask.disk ? { disk: ask.disk } : {}), signIn: this.signIn,
    }
  }
  write(asked: string) {
    const folder = fs.realpathSync(asked)
    const s = fs.statSync(folder)
    return { asked, folder, dev: s.dev, ino: s.ino }
  }
  async weighAgain(r: SealedFile) {
    this.calls.push({ op: "weighAgain", record: r })
    if (this.reachesNow(r.less?.network ?? r.network)) return { refused: { cause: "internet_off", says: "It had the internet, and isolated sessions have none on attic-box now. It can go on without.", retry: "no", field: "noInternet" } } as Refused
    return this.#answer("weighAgain", () => ({
      facts: {
        agent: "claude_code" as const, folder: r.copy?.real ?? r.writeFolder, readFolders: r.readFolders, writeFolders: (r.writeFolders ?? []).map((f) => this.write(f)), onCopy: !!r.copy, network: r.network as "less",
        ...(r.less ? { less: r.less as never } : {}), ...(r.mayReach ? { mayReach: r.mayReach } : {}), ownNames: [], browser: r.browser === true, ...(r.finish ? { finish: r.finish as never } : {}),
        ...(r.preset ? { preset: r.preset } : {}), ...(r.image ? { image: r.image as never } : {}), ...(r.providerId ? { providerId: r.providerId } : {}), ...(r.disk ? { disk: r.disk as never } : {}), signIn: (r.signIn ?? "box") as "box",
      },
    }))
  }
  async stillAsked() {
    return this.asks
  }
  async trusts(folder: string, words: string, deviceId: string) {
    this.calls.push({ op: "trusts", folder, words, deviceId })
    this.asks = null
  }
  async makeCopy(o: { sessionId: string; folder: string; signal: AbortSignal; disk?: unknown }) {
    this.calls.push({ op: "makeCopy", sessionId: o.sessionId, folder: o.folder, ...(o.disk ? { disk: o.disk } : {}) })
    await this.copying
    return this.#answer("makeCopy", () => {
      const folder = this.copyAt ?? path.join(this.dir, "copies", o.sessionId, "work")
      fs.mkdirSync(folder, { recursive: true })
      return { folder, copy: { real: o.folder, beganAtCommit: "0123456789abcdef0123456789abcdef01234567" } }
    })
  }
  /** Whether there is memory for one more; who has it for now, and who waits in the line. */
  room = true
  readonly holds: string[] = []
  readonly line = new Map<string, ToWait>()
  /** Whether isolated sessions may have the internet. */
  internet = true
  reachesNow(network: string) {
    return this.internet || network === "maker_only" ? null : { refused: { cause: "internet_off", says: "Isolated sessions have no internet on attic-box. Nothing was started.", retry: "no", field: "sealed.network" } } as Refused
  }
  hasMemory() {
    return this.room && this.line.size === 0
  }
  memory(sessionId: string) {
    if (!this.room) return null
    this.holds.push(sessionId)
    return { free: () => void this.holds.splice(this.holds.indexOf(sessionId), 1) }
  }
  async waitForMemory(w: ToWait) {
    this.calls.push({ op: "waitForMemory", ...w })
    this.line.set(w.sessionId, w)
    return { waitId: `wait-${w.sessionId}` }
  }
  waitsAs(sessionId: string) {
    return this.line.has(sessionId) ? `wait-${sessionId}` : undefined
  }
  async dropCopy(sessionId: string) {
    this.calls.push({ op: "dropCopy", sessionId })
    fs.rmSync(path.join(this.dir, "copies", sessionId), { recursive: true, force: true })
  }
  async prepare(p: Prepare) {
    this.calls.push({ op: "prepare", ...p })
    return this.#answer("prepare", () =>
      p.facts.agent === "codex"
        ? { agent: "codex" as const, session: this.codexSession }
        : { agent: "claude_code" as const, program: process.execPath, args: [STANDIN, ...p.claudeArgs], env: { ...p.env, ...this.env, STANDIN_INSIDE: "1", CLAUDE_CONFIG_DIR: this.inside } })
  }
  get inside(): string {
    return path.join(this.dir, "inside")
  }
  async over(sessionId: string) {
    this.calls.push({ op: "over", sessionId })
  }
  async runs(sessionId: string) {
    return this.#cleared.get(sessionId) ?? sessionId
  }
  readonly #cleared = new Map<string, string>()
  /** The world tells it what the stand-in inside said. */
  cleared(from: string, to: string): void {
    this.#cleared.set(from, to)
  }
  async follow(from: string, to: string) {
    this.calls.push({ op: "follow", from, to })
  }
}
