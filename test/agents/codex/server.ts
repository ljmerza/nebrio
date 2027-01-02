/**
 * The fake Codex's app server: the recorded messages, over whatever carries them. It
 * runs inside a test (`CodexServer`), or as a process of its own, shared by windows and by a server under test.
 *
 * What wasn't recorded and is chosen here is said at its place with "open:". Methods known only from memory
 * (`thread/list`, `thread/loaded/list`, `turn/steer`, `thread/compact/start`) or by name alone (`account/read`) are there so
 * that something can be tried with them; that they work here proves nothing about the real one.
 */
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs"
import { createServer, type Server } from "node:http"
import { basename, dirname, join } from "node:path"
import { WebSocketServer } from "ws"
import { startCommand } from "../command.ts"
import type { Gates } from "../gates.ts"
import type { Play, Step, Turn } from "../play.ts"
import { CodexConfig, pathOf } from "./config.ts"
import { CODEX_VERSION, Rollout, uuid7 } from "./rollout.ts"

export interface Line { send(message: unknown): void; close(): void }
interface Connection { number: number; line: Line; ready: boolean }
interface TurnState { id: string; status: "completed" | "failed" | "inProgress" | "interrupted"; startedAt: number; completedAt?: number; durationMs?: number; error: { message: string } | null; items: any[] }
interface Asked { method: string; params: Record<string, unknown>; id: number | string; done: (answer: { result?: any; error?: any }) => void }
interface Thread {
  id: string
  cwd: string
  model: string
  effort: string
  sandbox: { type: string; [k: string]: unknown }
  policy: string
  reviewer: string
  name?: string
  rollout?: Rollout
  turns: TurnState[]
  running?: { turn: TurnState; stop: AbortController; open: Map<string, any> }
  status: { type: string; activeFlags?: string[] }
  subscribers: Set<Connection>
  asks: Asked[]
  allowed: Set<string>
  taken: number
  total: { input: number; cached: number; output: number; reasoning: number }
}
export interface CodexServerWishes { home: string; /** The fake's own folder, for the commands it really runs. */ folder?: string; play: Play; gates: Gates; version?: string; now?: () => number; /** Told of every message that comes in. */ heard?: (h: { connection: number; message: any }) => void; /** What a play's `crash` does. */ crash?: () => void; config?: CodexConfig }

class Stopped extends Error {}
class Refusal extends Error {
  code: number
  constructor(message: string, code = -32600) {
    super(message)
    this.code = code
  }
}

const OBJECT: Record<string, () => Thread["sandbox"]> = {
  "read-only": () => ({ type: "readOnly", networkAccess: false }),
  "workspace-write": () => ({ type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }),
  "danger-full-access": () => ({ type: "dangerFullAccess" }),
}
const WORD: Record<string, string> = { readOnly: "read-only", workspaceWrite: "workspace-write", dangerFullAccess: "danger-full-access" }

export class CodexServer {
  readonly threads = new Map<string, Thread>()
  readonly #connections = new Set<Connection>()
  readonly #o: CodexServerWishes
  readonly #now: () => number
  readonly config: CodexConfig
  #count = 0
  #asked = 0
  #http: Server | undefined

  constructor(o: CodexServerWishes) {
    this.#o = o
    this.#now = o.now ?? Date.now
    this.config = o.config ?? new CodexConfig(join(o.home, "config.toml"))
  }

  // --- connections ---------------------------------------------------------------------------------------------------

  /** Listens on a unix socket, at `/rpc` and nowhere else. */
  async listen(socket: string): Promise<void> {
    mkdirSync(dirname(socket), { recursive: true, mode: 0o700 })
    rmSync(socket, { force: true })
    const ws = new WebSocketServer({ noServer: true, maxPayload: 0 })
    this.#http = createServer((_req, res) => void res.writeHead(404).end())
    this.#http.on("upgrade", (req, s, head) => {
      if (req.url !== "/rpc") return void s.end("HTTP/1.1 404 Not Found\r\n\r\n")
      ws.handleUpgrade(req, s, head, (w) => {
        const c = this.attach({ send: (m) => w.send(JSON.stringify(m)), close: () => w.terminate() })
        w.on("message", (d, binary) => (binary ? w.close(1003) : c.take(String(d))))
        w.on("close", c.gone)
        w.on("error", c.gone)
      })
    })
    await new Promise<void>((done, fail) => this.#http!.once("error", fail).listen(socket, done))
  }
  async stop(): Promise<void> {
    for (const t of this.threads.values()) t.running?.stop.abort("gone")
    for (const c of this.#connections) c.line.close()
    this.#connections.clear()
    if (this.#http) await new Promise<void>((d) => this.#http!.close(() => d()))
  }
  attach(line: Line): { take(text: string): void; gone(): void } {
    const c: Connection = { number: ++this.#count, line, ready: false }
    this.#connections.add(c)
    return {
      take: (text) => {
        const m = JSON.parse(text)
        this.#o.heard?.({ connection: c.number, message: m })
        if (m.method === undefined) return this.#answered(m)
        if (m.id === undefined) return
        void this.#request(c, m)
      },
      gone: () => {
        this.#connections.delete(c)
        for (const t of this.threads.values()) t.subscribers.delete(c)
      },
    }
  }
  /** Cuts every connection, as a server that is stopped does; its threads stay in this object. */
  cutAll(): void {
    for (const c of [...this.#connections]) c.line.close()
  }

  async #request(c: Connection, m: { id: number | string; method: string; params?: any }): Promise<void> {
    const answer = (v: Record<string, unknown>) => c.line.send({ id: m.id, ...v })
    let answered = false
    try {
      const say = (result: unknown) => {
        answered = true
        answer({ result })
      }
      const result = await this.#do(c, m.method, m.params ?? {}, say)
      if (!answered) answer({ result })
    } catch (e) {
      if (answered) throw e
      answer({ error: { code: e instanceof Refusal ? e.code : -32603, message: (e as Error).message } })
    }
  }
  #tell(t: Thread, method: string, params: Record<string, unknown> = {}): void {
    for (const c of t.subscribers) c.line.send({ method, params: { threadId: t.id, ...params } })
  }
  #status(t: Thread, type: string, activeFlags?: string[]): void {
    t.status = { type, ...(activeFlags ? { activeFlags } : {}) }
    for (const c of this.#connections) if (c.ready) c.line.send({ method: "thread/status/changed", params: { threadId: t.id, status: t.status } })
  }

  // --- what a client can ask -----------------------------------------------------------------------------------------

  async #do(c: Connection, method: string, p: any, say: (result: unknown) => void): Promise<unknown> {
    if (this.#o.play.codex?.without?.includes(method)) throw new Refusal(`unknown variant \`${method}\``, -32601)
    if (method === "initialize") {
      if (typeof p.clientInfo?.name !== "string" || typeof p.clientInfo?.version !== "string") throw new Refusal("clientInfo is missing")
      c.ready = true
      return { userAgent: `${p.clientInfo.name}/${this.#o.version ?? CODEX_VERSION} (made up)`, platformFamily: "unix", platformOs: process.platform === "darwin" ? "macos" : "linux" }
    }
    if (!c.ready) throw new Refusal("Not initialized")
    switch (method) {
      case "thread/start": {
        if (this.#o.play.codex?.refusesThread) throw new Refusal(this.#o.play.codex.refusesThread)
        const config = this.config.read()
        if (config.approval_policy === "untrusted") throw new Refusal("approval_policy = \"untrusted\" is no longer supported; remove this setting")
        const word = p.sandbox ?? config.sandbox_mode ?? "read-only"
        if (!OBJECT[word]) throw new Refusal(`unknown variant \`${typeof word === "string" ? word : "object"}\` for sandbox`)
        const cwd = p.cwd ?? process.cwd()
        const t: Thread = { id: uuid7(this.#now()), cwd, model: p.model ?? config.model ?? "gpt-example", effort: config.model_reasoning_effort ?? "medium", sandbox: OBJECT[word](), policy: p.approvalPolicy ?? config.approval_policy ?? "on-request", reviewer: p.approvalsReviewer ?? config.approvals_reviewer ?? "user", turns: [], status: { type: "idle" }, subscribers: new Set([c]), asks: [], allowed: new Set(), taken: 0, total: { input: 0, cached: 0, output: 0, reasoning: 0 } }
        this.threads.set(t.id, t)
        // Trust given by nobody: with enough allowed, in a repository or a folder with its own settings, unless forbidden.
        if (word !== "read-only" && p.disableImplicitProjectTrust !== true && this.config.trusts(cwd) === undefined && (existsSync(join(cwd, ".git")) || existsSync(join(cwd, ".codex")))) this.config.trust(cwd)
        say({ thread: { id: t.id, path: null, cwd, status: t.status, turns: [] }, model: t.model, reasoningEffort: t.effort, sandbox: t.sandbox, approvalPolicy: t.policy, approvalsReviewer: t.reviewer })
        return void c.line.send({ method: "thread/started", params: { thread: { id: t.id } } })
      }
      case "thread/resume": {
        const t = this.#load(p.threadId)
        t.subscribers.add(c)
        say({ thread: { id: t.id, path: t.rollout!.file, cwd: t.cwd, status: t.status, ...(t.name ? { name: t.name } : {}), ...(p.excludeTurns ? {} : { turns: t.turns }) }, model: t.model, reasoningEffort: t.effort, sandbox: t.sandbox, approvalPolicy: t.policy, approvalsReviewer: t.reviewer })
        // What a client that joins is told again: the past's whole count, what isn't finished, what waits for an answer.
        if (t.total.input) c.line.send({ method: "thread/tokenUsage/updated", params: { threadId: t.id, tokenUsage: this.#usage(t) } })
        for (const item of t.running?.open.values() ?? []) c.line.send({ method: "item/started", params: { threadId: t.id, turnId: t.running!.turn.id, item } })
        for (const a of t.asks) c.line.send({ id: a.id, method: a.method, params: a.params })
        return
      }
      case "thread/fork": {
        // open: the params and the new history. The new thread has the old one's turns, in a file of its own.
        const from = this.#load(p.threadId)
        const t: Thread = { ...from, id: uuid7(this.#now()), turns: structuredClone(from.turns), running: undefined, rollout: undefined, status: { type: "idle" }, subscribers: new Set([c]), asks: [], allowed: new Set(), total: { ...from.total } }
        t.rollout = this.#rolloutFor(t)
        for (const x of t.turns) this.#write(t.rollout, x)
        this.threads.set(t.id, t)
        return { thread: { id: t.id, path: t.rollout.file, cwd: t.cwd, status: t.status }, model: t.model, reasoningEffort: t.effort, sandbox: t.sandbox }
      }
      case "thread/read": {
        const t = this.threads.get(p.threadId) ?? this.#fromFile(p.threadId)
        return { thread: { id: t.id, path: t.rollout?.file ?? null, cwd: t.cwd, status: this.threads.has(t.id) ? t.status : { type: "notLoaded" }, ...(t.name ? { name: t.name } : {}), ...(p.includeTurns ? { turns: t.turns } : {}) } }
      }
      case "thread/inject_items": {
        const t = this.#loaded(p.threadId)
        const rollout = (t.rollout ??= this.#rolloutFor(t))
        for (const { type, ...rest } of p.items) rollout.item(type, rest)
        return {}
      }
      case "thread/name/set": {
        const t = this.#loaded(p.threadId)
        t.name = p.name
        say({})
        // open: who gets it. Everybody does.
        for (const x of this.#connections) if (x.ready) x.line.send({ method: "thread/name/updated", params: { threadId: t.id, threadName: p.name } })
        return
      }
      case "thread/unsubscribe": {
        const t = this.threads.get(p.threadId)
        if (!t) return { status: "notLoaded" }
        const was = t.subscribers.delete(c)
        if (!t.subscribers.size && !t.running && this.config.read().thread_unload_delay_secs === 0) this.unload(t.id)
        return { status: was ? "unsubscribed" : "notSubscribed" }
      }
      case "thread/archive":
      case "thread/delete": {
        const t = this.threads.get(p.threadId) ?? this.#fromFile(p.threadId)
        const aside = join(this.#o.home, "archived_sessions") // open: where an archived file goes; this name is from memory
        if (t.rollout && method === "thread/archive") mkdirSync(aside, { recursive: true }), renameSync(t.rollout.file, join(aside, basename(t.rollout.file)))
        else if (t.rollout) rmSync(t.rollout.file, { force: true })
        t.running?.stop.abort("gone")
        this.threads.delete(t.id)
        say({})
        if (method === "thread/delete") for (const x of this.#connections) if (x.ready) x.line.send({ method: "thread/deleted", params: { threadId: t.id } })
        return
      }
      case "thread/list": {
        const ids = this.written()
        const from = p.cursor ? ids.indexOf(p.cursor) : 0
        const page = ids.slice(from, from + (p.limit ?? 25))
        return { data: page.map((id) => ({ id, ...(this.threads.get(id)?.name ? { name: this.threads.get(id)!.name } : {}), status: this.threads.get(id)?.status ?? { type: "notLoaded" }, path: Rollout.find(this.#o.home, id) })), nextCursor: ids[from + page.length] ?? null }
      }
      case "thread/loaded/list":
        return { data: [...this.threads.keys()], nextCursor: null }
      case "thread/compact/start": {
        const t = this.#loaded(p.threadId)
        say({})
        return void this.#run(t, [], null, { steps: [{ compact: "" }] })
      }
      case "turn/start": {
        const t = this.#loaded(p.threadId)
        if (this.#o.play.codex?.refusesTurn) throw new Refusal(this.#o.play.codex.refusesTurn)
        if (!Array.isArray(p.input) || !p.input.length) throw new Refusal("input is empty")
        if (typeof p.sandboxPolicy === "string") throw new Refusal("invalid type: string, expected a sandbox policy")
        // An override holds for this turn and every later one.
        if (p.sandboxPolicy) t.sandbox = p.sandboxPolicy
        if (p.approvalPolicy) t.policy = p.approvalPolicy
        if (p.approvalsReviewer) t.reviewer = p.approvalsReviewer
        if (p.model) t.model = p.model
        if (p.effort) t.effort = p.effort
        if (t.running) {
          // Blended into the turn that runs. open: the answer names that turn.
          say({ turn: { id: t.running.turn.id, status: "inProgress", items: [] } })
          return this.#person(t, t.running.turn, p.input, p.clientUserMessageId ?? null, true)
        }
        const turn = this.#run(t, p.input, p.clientUserMessageId ?? null)
        const answer = { turn: { id: turn.id, status: "inProgress", items: [] } }
        if (!this.#o.play.codex?.lateAnswers) return say(answer)
        await new Promise((d) => setImmediate(d))
        return answer
      }
      case "turn/steer": {
        const t = this.#loaded(p.threadId)
        if (!t.running || (p.expectedTurnId && p.expectedTurnId !== t.running.turn.id)) throw new Refusal("no active turn to steer")
        say({ turnId: t.running.turn.id })
        return this.#person(t, t.running.turn, p.input, p.clientUserMessageId ?? null, true)
      }
      case "turn/interrupt": {
        const t = this.#loaded(p.threadId)
        if (t.running?.turn.id !== p.turnId) throw new Refusal("no such turn is running")
        say({})
        return t.running!.stop.abort("interrupted")
      }
      case "mcpServerStatus/list": {
        if (p.threadId !== undefined && !this.threads.has(p.threadId)) throw new Refusal(`thread not found: ${p.threadId}`)
        const word = { ready: "connected", failed: "failed", sign_in: "authenticationRequired", off: "disabled", starting: "starting" }
        return { data: (this.#o.play.servers ?? []).map((s) => ({ name: s.name, tools: Object.fromEntries(Array.from({ length: s.tools ?? 0 }, (_, i) => [`tool_${i + 1}`, { name: `tool_${i + 1}`, inputSchema: { type: "object" } }])), serverInfo: null, authStatus: s.state === "sign_in" ? "notLoggedIn" : "unsupported", toolsError: null, runtimeStatus: word[s.state] })), nextCursor: null }
      }
      case "config/mcpServer/reload":
        for (const s of this.#o.play.servers ?? []) if (s.state === "failed") s.state = "ready"
        return {}
      case "config/read":
        return { config: this.config.read(), ...(p.includeLayers ? { layers: [{ name: { type: "user" }, version: this.config.version, config: this.config.read() }] } : {}) }
      case "config/value/write": {
        if (p.expectedVersion && p.expectedVersion !== this.config.version) throw new Refusal("the configuration file was modified since it was read")
        const keys = pathOf(p.keyPath)
        const old = keys.reduce<any>((v, k) => v?.[k], this.config.read())
        this.config.set(keys, p.mergeStrategy === "upsert" && old && typeof old === "object" && !Array.isArray(old) ? { ...old, ...p.value } : p.value)
        return { status: "ok", version: this.config.version }
      }
      case "account/read": {
        const kept = join(this.#o.home, "fake-sign-in.json")
        const a = existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")) : (this.#o.play.account ?? { signedIn: true, email: "priya@quaver.example", plan: "plus" })
        return { account: a.signedIn ? { type: "chatgpt", email: a.email ?? "priya@quaver.example", planType: a.plan ?? "plus" } : null, requiresOpenaiAuth: true }
      }
      default:
        throw new Refusal(`method not found: unknown variant \`${method}\``, -32601)
    }
  }

  // --- threads -------------------------------------------------------------------------------------------------------

  /** Ids of the threads that have a file, newest first. */
  written(): string[] {
    const at = join(this.#o.home, "sessions")
    if (!existsSync(at)) return []
    return (readdirSync(at, { recursive: true }) as string[]).filter((f) => f.endsWith(".jsonl")).map((f) => f.slice(-42, -6)).sort().reverse()
  }
  /** The server lets a thread go, as it does after a long rest; whoever wants it back resumes it. */
  unload(id: string): void {
    const t = this.#loaded(id)
    this.threads.delete(id)
    this.#status(t, "notLoaded")
  }
  /** The thread failed as a whole. */
  breaks(id: string): void {
    this.#status(this.#loaded(id), "systemError")
  }
  #loaded(id: string): Thread {
    const t = this.threads.get(id)
    if (!t) throw new Refusal(`thread not found: ${id}`)
    return t
  }
  #load(id: string): Thread {
    const there = this.threads.get(id)
    if (there?.rollout) return there
    const t = this.#fromFile(id)
    this.threads.set(id, t)
    return t
  }
  #rolloutFor(t: Thread): Rollout {
    return new Rollout({ home: this.#o.home, cwd: t.cwd, id: t.id, version: this.#o.version ?? CODEX_VERSION, model: t.model, now: this.#now, approvalPolicy: t.policy, sandbox: WORD[t.sandbox.type], age: this.#o.play.codex?.age ?? "newer" })
  }
  /** A thread from its file: enough to show what was said and to go on. */
  #fromFile(id: string): Thread {
    const file = Rollout.find(this.#o.home, id)
    if (!file) throw new Refusal(`no rollout found for thread id ${id}`)
    const rollout = Rollout.open(file, { home: this.#o.home, version: this.#o.version ?? CODEX_VERSION, now: this.#now, age: this.#o.play.codex?.age ?? "newer" })
    const lines = readFileSync(file, "utf8").split("\n").flatMap((l) => {
      try {
        return [JSON.parse(l)]
      } catch {
        return [] // half a line at the end
      }
    })
    const t: Thread = { id, cwd: lines[0].payload.cwd, model: "gpt-example", effort: "medium", sandbox: OBJECT["read-only"](), policy: "on-request", reviewer: "user", rollout, turns: [], status: { type: "idle" }, subscribers: new Set(), asks: [], allowed: new Set(), taken: 0, total: { input: 0, cached: 0, output: 0, reasoning: 0 } }
    let turn: TurnState | undefined
    let begun = false
    const n = () => `item-${t.turns.reduce((s, x) => s + x.items.length, 0) + 1}`
    const open = (at: string, turnId?: string) => {
      turn = { id: turnId ?? uuid7(Date.parse(at)), status: "completed", startedAt: Math.floor(Date.parse(at) / 1000), error: null, items: [] }
      t.turns.push(turn)
    }
    for (const { timestamp, type, payload: q } of lines) {
      if (type !== "event_msg") continue
      if (q.type === "task_started") {
        open(timestamp, q.turn_id)
        begun = true
        turn!.status = "inProgress"
      } else if (q.type === "user_message") {
        if (!begun) open(timestamp)
        turn!.items.push({ id: n(), type: "userMessage", clientId: null, content: [{ type: "text", text: q.message, text_elements: [] }] })
      } else if (q.type === "agent_message") turn?.items.push({ id: n(), type: "agentMessage", text: q.message })
      else if (q.type === "agent_reasoning") turn?.items.push({ id: n(), type: "reasoning", summary: [q.text], content: [] })
      else if (q.type === "token_count" && q.info) t.total = { input: q.info.total_token_usage.input_tokens, cached: q.info.total_token_usage.cached_input_tokens, output: q.info.total_token_usage.output_tokens, reasoning: q.info.total_token_usage.reasoning_output_tokens }
      else if ((q.type === "task_complete" || q.type === "turn_aborted") && turn) {
        turn.status = q.type === "turn_aborted" ? "interrupted" : q.error ? "failed" : "completed"
        turn.error = q.error ? { message: q.error.message } : null
        if (q.completed_at) Object.assign(turn, { completedAt: q.completed_at, durationMs: q.duration_ms })
        begun = false
      }
    }
    return t
  }
  #write(r: Rollout, x: TurnState): void {
    for (const i of x.items) {
      if (i.type === "userMessage") r.user(i.content[0].text ?? "", { turn: x.id })
      else if (i.type === "agentMessage") r.says(i.text)
    }
    r.completes(x.items.findLast((i) => i.type === "agentMessage")?.text ?? null)
  }
  #usage(t: Thread): Record<string, unknown> {
    const say = (u: Thread["total"]) => ({ totalTokens: u.input + u.output, inputTokens: u.input, cachedInputTokens: u.cached, cacheWriteInputTokens: 0, outputTokens: u.output, reasoningOutputTokens: u.reasoning })
    return { total: say(t.total), last: say({ input: 4100, cached: 2900, output: 140, reasoning: 20 }), modelContextWindow: 200_000 }
  }

  // --- a turn --------------------------------------------------------------------------------------------------------

  #run(t: Thread, input: any[], clientId: string | null, told?: Turn): TurnState {
    const turn: TurnState = { id: uuid7(this.#now()), status: "inProgress", startedAt: Math.floor(this.#now() / 1000), error: null, items: [] }
    const stop = new AbortController()
    t.running = { turn, stop, open: new Map() }
    t.turns.push(turn)
    const began = this.#now()
    const words = input.map((i) => i.text ?? "").join("")
    const work = async () => {
      await null // the answer to who asked goes first, unless a play says otherwise
      t.rollout ??= this.#rolloutFor(t)
      this.#status(t, "active", [])
      this.#tell(t, "turn/started", { turn: { id: turn.id, status: "inProgress", items: [] } })
      if (input.length) this.#person(t, turn, input, clientId, false)
      let error: { message: string } | null = null
      let last: string | null = null
      try {
        for (const step of (told ?? this.#next(t, words)).steps) {
          const said = await this.#step(t, turn, step, stop.signal)
          if (typeof said === "string") last = said
          if (typeof said === "object") {
            error = said
            break
          }
        }
        this.#count_(t, turn)
      } catch (e) {
        if (!(e instanceof Stopped)) throw e
      }
      if (stop.signal.reason === "gone") return
      turn.status = stop.signal.aborted ? "interrupted" : error ? "failed" : "completed"
      turn.error = error
      turn.completedAt = Math.floor(this.#now() / 1000)
      turn.durationMs = this.#now() - began
      if (stop.signal.aborted) t.rollout.aborted()
      else t.rollout.completes(last, error ? { message: error.message, codex_error_info: "other" } : undefined)
      for (const a of t.asks.splice(0)) if (!this.#o.play.codex?.silentAsks) this.#tell(t, "serverRequest/resolved", { requestId: a.id })
      t.running = undefined
      // Resting comes before the turn's own end.
      this.#status(t, "idle")
      this.#tell(t, "turn/completed", { turn: { id: turn.id, status: turn.status, items: [], error, durationMs: turn.durationMs } })
      this.#tell(t, "thread/tokenUsage/updated", { turnId: turn.id, tokenUsage: this.#usage(t) })
    }
    void work()
    return turn
  }
  #next(t: Thread, words: string): Turn {
    const turns = this.#o.play.turns ?? []
    const told = turns.find((x) => x.when !== undefined && words.includes(x.when))
    if (told) return told
    return turns.filter((x) => x.when === undefined)[t.taken++] ?? { steps: [{ say: "Done." }] }
  }
  #count_(t: Thread, turn: TurnState): void {
    t.total.input += 4100
    t.total.cached += 2900
    t.total.output += 140
    t.total.reasoning += 20
    t.rollout!.counts()
    this.#tell(t, "thread/tokenUsage/updated", { turnId: turn.id, tokenUsage: this.#usage(t) })
  }
  #person(t: Thread, turn: TurnState, input: any[], clientId: string | null, added: boolean): void {
    const words = input.map((i) => i.text ?? "").join("")
    if (added) t.rollout!.added(words)
    else t.rollout!.user(words, { turn: turn.id, localImages: input.filter((i) => i.type === "localImage").map((i) => i.path), images: input.filter((i) => i.type === "image").map((i) => i.url) })
    this.#whole(t, turn, { id: this.#itemId(turn), type: "userMessage", clientId, content: input })
  }
  #itemId = (turn: TurnState): string => `item-${turn.id.slice(-4)}-${turn.items.length + 1}`
  #begins(t: Thread, turn: TurnState, item: any): void {
    turn.items.push(item)
    t.running!.open.set(item.id, item)
    this.#tell(t, "item/started", { turnId: turn.id, item: structuredClone(item) })
  }
  #ends(t: Thread, turn: TurnState, item: any, more: Record<string, unknown> = {}): void {
    Object.assign(item, more)
    t.running?.open.delete(item.id)
    this.#tell(t, "item/completed", { turnId: turn.id, item: structuredClone(item) })
  }
  #whole(t: Thread, turn: TurnState, item: any): void {
    this.#begins(t, turn, item)
    this.#ends(t, turn, item)
  }
  async #at(gate: string | undefined, stop: AbortSignal): Promise<void> {
    if (stop.aborted) throw new Stopped()
    if (!gate) return
    try {
      await this.#o.gates.pass(gate, stop)
    } catch {
      throw new Stopped()
    }
  }

  /** One step: the last words said, or the error the turn ends with. */
  async #step(t: Thread, turn: TurnState, step: Step, stop: AbortSignal): Promise<string | { message: string } | void> {
    if (stop.aborted) throw new Stopped()
    const id = this.#itemId(turn)
    const r = t.rollout!
    if ("say" in step) {
      const item = { id, type: "agentMessage", text: "" }
      this.#begins(t, turn, item)
      // Pieces that cut words, as they come from the wire.
      const pieces = step.say.match(/[\s\S]{1,7}/gu) ?? []
      for (const [i, delta] of pieces.entries()) {
        if (i === 1) await this.#at(step.until, stop)
        this.#tell(t, "item/agentMessage/delta", { turnId: turn.id, itemId: id, delta })
      }
      if (pieces.length < 2) await this.#at(step.until, stop)
      this.#ends(t, turn, item, { text: step.say })
      r.says(step.say)
      return step.say
    }
    if ("think" in step) {
      const item = { id, type: "reasoning", summary: [] as string[], content: [] }
      this.#begins(t, turn, item)
      this.#tell(t, "item/reasoning/summaryTextDelta", { itemId: id, delta: step.think })
      await this.#at(step.until, stop)
      this.#ends(t, turn, item, { summary: [step.think] })
      return r.thinks(step.think)
    }
    if ("tool" in step) return this.#tool(t, turn, step, id, stop)
    if ("runs" in step) return this.#really(t, turn, step.runs, id, stop)
    if ("edit" in step) {
      const { path, before, after } = step.edit
      const rows = (s: string, sign: string) => s.replace(/\n$/, "").split("\n").map((l) => sign + l).join("\n")
      const n = (s: string) => s.replace(/\n$/, "").split("\n").length
      const add = before === ""
      const item = { id, type: "fileChange", status: "inProgress", changes: [{ path, kind: add ? { type: "add" } : { type: "update", move_path: null }, diff: add ? `@@ -0,0 +1,${n(after)} @@\n${rows(after, "+")}` : `@@ -1,${n(before)} +1,${n(after)} @@\n${rows(before, "-")}\n${rows(after, "+")}` }] }
      this.#begins(t, turn, item)
      if (step.ask && this.#asks(t, step.ask.always)) {
        const no = await this.#decide(t, turn, "item/fileChange/requestApproval", { itemId: id, reason: step.ask.reason ?? null, grantRoot: null }, `edit ${path}`, stop)
        if (no) return void this.#ends(t, turn, item, { status: "declined" })
      }
      this.#ends(t, turn, item, { status: "completed" })
      return r.edits(path, add ? { after } : { before, after })
    }
    if ("questions" in step) {
      const questions = step.questions.map((q) => ({ id: q.header.toLowerCase().replaceAll(/\W+/g, "_"), header: q.header, question: q.question, isSecret: false, options: q.options.map((o) => ({ label: o.label, description: o.description })) }))
      const got = await this.#ask(t, turn, "item/tool/requestUserInput", { itemId: id, questions }, "waitingOnUserInput", stop)
      r.calls("request_user_input", { questions }, JSON.stringify(got.result ?? { answers: {} }))
      return
    }
    if ("permissions" in step) {
      const got = await this.#ask(t, turn, "item/permissions/requestApproval", { itemId: id, reason: step.reason ?? null, permissions: { network: null, fileSystem: null, ...step.permissions } }, "waitingOnApproval", stop)
      r.calls("request_permissions", { permissions: step.permissions }, JSON.stringify(got.result ?? { permissions: {} }))
      return
    }
    if ("plan" in step) {
      this.#whole(t, turn, { id, type: "plan", text: step.plan })
      return r.plans(step.plan)
    }
    if ("compact" in step) {
      this.#whole(t, turn, { id, type: "contextCompaction" })
      return r.compacts()
    }
    if ("trouble" in step) return this.#tell(t, "error", { willRetry: true, error: { message: step.trouble } })
    if ("sends" in step) return this.#tell(t, step.sends.method, { turnId: turn.id, ...step.sends.params })
    if ("fails" in step) {
      this.#tell(t, "error", { willRetry: false, error: { message: step.fails.text } })
      return { message: step.fails.text }
    }
    // A limit has nothing of its own but words.
    if ("limit" in step) return { message: `You've hit your usage limit. Try again at ${step.limit.inWords}.` }
    if ("helper" in step) {
      // open: how it looks on the wire. Only its file and the line that names it are written.
      const h = r.helper()
      h.user(step.helper.prompt)
      for (const s of step.helper.steps) {
        if (!("say" in s)) throw new Error("the fake Codex's helpers only say something")
        await this.#at(s.until, stop)
        h.says(s.say)
      }
      return h.completes(null)
    }
    if ("crash" in step) {
      this.#o.crash?.()
      return this.cutAll()
    }
    if ("until" in step) return this.#at(step.until, stop)
    throw new Error(`nobody recorded how Codex does this: ${Object.keys(step)[0]}`)
  }

  /** A command that is really run, below the server's process. open: whether its output comes in pieces; here it is told at the end. */
  async #really(t: Thread, turn: TurnState, plain: string, id: string, stop: AbortSignal): Promise<void> {
    const began = this.#now()
    const folder = this.#o.folder ?? this.#o.home
    const output = join(folder, "output", `${turn.id}-${id}`)
    const item = { id, type: "commandExecution", command: `/bin/bash -lc '${plain.replaceAll("'", "'\\''")}'`, commandActions: [{ type: "unknown", command: plain }], status: "inProgress" }
    this.#begins(t, turn, item)
    const call = t.rollout!.runs(plain)
    const running = startCommand(plain, { cwd: t.cwd, output, folder })
    const stopped = new Promise<undefined>((done) => (stop.aborted ? done(undefined) : stop.addEventListener("abort", () => done(undefined), { once: true })))
    const code = await Promise.race([running.ended, stopped])
    const text = readFileSync(output, "utf8")
    if (code === undefined) {
      running.stop()
      this.#ends(t, turn, item, { status: "failed", aggregatedOutput: text })
      throw new Stopped()
    }
    t.rollout!.item("function_call_output", { call_id: call, output: text })
    this.#ends(t, turn, item, { status: code ? "failed" : "completed", aggregatedOutput: text, exitCode: code, durationMs: this.#now() - began })
  }

  async #tool(t: Thread, turn: TurnState, step: Extract<Step, { tool: string }>, id: string, stop: AbortSignal): Promise<void> {
    const r = t.rollout!
    const began = this.#now()
    const mcp = /^mcp__(.+?)__(.+)$/.exec(step.tool)
    if (mcp) {
      const item = { id, type: "mcpToolCall", server: mcp[1], tool: mcp[2], arguments: step.input, status: "inProgress" }
      this.#begins(t, turn, item)
      await this.#at(step.until, stop) // a turn that is stopped may leave this without its end
      this.#ends(t, turn, item, { status: step.fails ? "failed" : "completed", ...(step.fails ? { error: { message: step.output } } : { result: { content: [{ type: "text", text: step.output }] } }), durationMs: this.#now() - began })
      return r.tool(mcp[1], mcp[2], step.input, step.output, step.fails)
    }
    if (step.tool !== "Bash") throw new Error(`the fake Codex has no tool ${step.tool}`)
    const plain = String(step.input.command)
    const command = `/bin/bash -lc '${plain.replaceAll("'", "'\\''")}'`
    const commandActions = [{ type: "unknown", command: plain }]
    const item = { id, type: "commandExecution", command, commandActions, status: "inProgress" }
    this.#begins(t, turn, item)
    const call = r.runs(plain)
    const out = (text: string) => r.item("function_call_output", { call_id: call, output: text })
    if (step.ask && this.#asks(t, step.ask.always) && !t.allowed.has(command)) {
      const no = await this.#decide(t, turn, "item/commandExecution/requestApproval", { itemId: id, command, commandActions, cwd: t.cwd, ...(step.ask.reason ? { reason: step.ask.reason } : {}) }, command, stop)
      if (no) {
        out("declined")
        return this.#ends(t, turn, item, { status: "declined" })
      }
    }
    const half = Math.ceil(step.output.length / 2)
    if (half) this.#tell(t, "item/commandExecution/outputDelta", { itemId: id, delta: step.output.slice(0, half) })
    try {
      await this.#at(step.until, stop)
    } catch (e) {
      this.#ends(t, turn, item, { status: "failed", aggregatedOutput: step.output.slice(0, half) })
      throw e
    }
    if (step.output.length > half) this.#tell(t, "item/commandExecution/outputDelta", { itemId: id, delta: step.output.slice(half) })
    out(step.output)
    this.#ends(t, turn, item, { status: step.fails ? "failed" : "completed", aggregatedOutput: step.output, exitCode: step.fails ? 1 : 0, durationMs: this.#now() - began })
  }

  // --- requests to the clients ---------------------------------------------------------------------------------------

  /** Whether a person is asked at all: not under `never`, not with everything allowed, and not when a reviewer answers. */
  #asks(t: Thread, always = false): boolean {
    return t.reviewer === "user" && t.policy !== "never" && (always || t.sandbox.type !== "dangerFullAccess")
  }
  /** True: no. */
  async #decide(t: Thread, turn: TurnState, method: string, params: Record<string, unknown>, what: string, stop: AbortSignal): Promise<boolean> {
    const { result } = await this.#ask(t, turn, method, params, "waitingOnApproval", stop)
    if (result?.decision === "acceptForSession") t.allowed.add(what)
    // open: whether `cancel` ends the turn by itself. Here it does.
    if (result?.decision === "cancel") t.running?.stop.abort("interrupted")
    return result?.decision !== "accept" && result?.decision !== "acceptForSession"
  }
  async #ask(t: Thread, turn: TurnState, method: string, params: Record<string, unknown>, flag: string, stop: AbortSignal): Promise<{ result?: any; error?: any }> {
    const n = this.#asked++
    let done!: (a: { result?: any }) => void
    const answered = new Promise<{ result?: any }>((d) => (done = d))
    const ask: Asked = { id: this.#o.play.codex?.wordIds ? `ask-${randomBytes(3).toString("hex")}` : n, method, params: { threadId: t.id, turnId: turn.id, ...params }, done }
    t.asks.push(ask)
    this.#status(t, "active", [flag])
    for (const c of t.subscribers) c.line.send({ id: ask.id, method, params: ask.params })
    const stopped = new Promise<never>((_d, fail) => stop.addEventListener("abort", () => fail(new Stopped()), { once: true }))
    const got = await Promise.race([answered, stopped])
    this.#status(t, "active", [])
    return got
  }
  /** The first answer counts, with exactly the id that was sent; a later one is for nothing. */
  #answered(m: { id: number | string; result?: any; error?: any }): void {
    for (const t of this.threads.values()) {
      const at = t.asks.findIndex((a) => a.id === m.id)
      if (at < 0) continue
      const [a] = t.asks.splice(at, 1)
      this.#tell(t, "serverRequest/resolved", { requestId: a.id })
      // open: what an error does to the others who hold the request. Here the worst: it is a no for everybody.
      return a.done(m)
    }
  }
}
