/**
 * A made-up computer with this part in it whole: the real storage, files and starting pieces are the real ones, Docker, the agent, the
 * watcher, the asks and every place in the internet are stand-ins. All of it lies in one folder (`test/place.ts`) and is taken away. The clock is moved by hand.
 */
import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import type { TestContext } from "node:test"
import { writeAnswer, writeEvent, type AnyRequest, type SealedLineState, type SessionSummary, type StartedBy } from "../../../codec/src/index.ts"
import type { OwnAnswers } from "../../../../contract/ts/isolated-answers.ts"
import { Pool } from "../../../files/src/changes/pool.ts"
import { readAnswer } from "../../../accounts/src/index.ts"
import { EDITORS } from "../../../upkeep/src/setup/editors.ts"
import { Judge } from "../../../files/src/index.ts"
import { protectedListOf } from "../../../files/src/sealed/list.ts"
import { Tickets } from "../../../files/src/tickets.ts"
import { Work } from "../../../files/src/work/work.ts"
import { createAsking } from "../../../live/src/yeses.ts"
import { Isolated } from "../../../start/src/isolated.ts"
import type { IsolatedAsk, IsolatedFacts, WhoStarts } from "../../../start/src/ports.ts"
import { openServerStorage, realDisk, type Disk, type ServerStorage } from "../../../storage/src/index.ts"
import { createSealed, type CommandNews, type Sealed, type SealedOptions, type SealedProblem } from "../../src/index.ts"
import { FOLDER, trustWords, type FirstQuestions } from "../../../box/src/first-questions.ts"
import { digestOf } from "../../../box/src/isolated-answers.ts"
import { boxOf, CodexInside, CODEX_VOLUME, LABELS, SERVER_ID, MadeUpAgent, Inside, VOLUME } from "../../../box/test/helpers/box-agent.ts"
import { handClock } from "../../../box/test/helpers/clock.ts"
import { FakeDocker } from "../../../box/test/helpers/docker.ts"
import { makeLab, type Lab } from "../../../box/test/helpers/lab.ts"
import { commit, repository, type Files } from "../../../box/test/helpers/repo.ts"
import { sample } from "../../../box/test/helpers/samples.ts"
import { SCRATCH } from "../../../box/test/helpers/work.ts"
import type { GroupMemory, MemoryHere } from "../../../box/src/memory.ts"

/** Each is planted where it would lie for real, and may turn up nowhere else. */
export const SECRETS = {
  settings: "sk-ant-settings-SECRET-1111", helper: "/usr/bin/print-key-SECRET-2222", mcp: "mcp-token-SECRET-3333", env: "sk-ant-env-SECRET-4444", owner: "sk-ant-oat-owner-SECRET-5555",
  history: "history-SECRET-6666", hooks: "hooks-key-SECRET-7777",
  /** A key of the person's own, which a start with a provider brings along. */
  key: "sk-ant-api-own-SECRET-8888",
}
const GB = 1024 ** 3
export const SESSION = "0b8f6a62-6a43-4f1e-9a43-0d6b6c1d2e01"
export const SESSION2 = "1c9a7b73-7b54-4a2f-8b54-1e7c7d2e3f02"
/** Sessions outside, whose agents type commands. */
export const ASKER = "2d0b8c84-8c65-4b30-9c65-2f8d8e3f4001"
export const ASKER2 = "2d0b8c84-8c65-4b30-9c65-2f8d8e3f4002"
export const PHONE = "dev-77"
export const PHONE2 = "dev-78"
export const COMPUTER: StartedBy = { kind: "computer" }
export const by = (sessionId: string): StartedBy => ({ kind: "session", sessionId })
/** What the owner's log and every device hear with it. */
export const PROVIDER = "team-gateway"

const shown = (sample("isolated_answers_changed") as { answers: OwnAnswers[] }).answers[0]!
/** What the made-up agent asks at its first start: the contract's own sample of it. */
export const ASKS: FirstQuestions = {
  version: "2.1.361", questions: shown.questions.map((q) => ({ question: q.question, words: q.words, ...(q.choices ? { choices: q.choices } : {}) })) as FirstQuestions["questions"],
  trust: `Trust this folder?\n${FOLDER}\nFiles here can run code without asking. Only trust folders whose contents you know.`,
}

export interface Asked {
  sessionId?: string
  folder?: string
  agent?: "claude_code" | "codex"
  network?: IsolatedAsk["network"]
  less?: IsolatedAsk["less"]
  readFolders?: string[]
  writeFolders?: string[]
  onCopy?: boolean
  minutes?: number
  finish?: IsolatedAsk["finish"]
  browser?: boolean
  image?: IsolatedAsk["image"]
  presetId?: string
  providerId?: string
  disk?: IsolatedAsk["disk"]
  env?: Record<string, string>
  by?: WhoStarts
  never?: string[]
  model?: string
  helperType?: string
  /** Whose start it is; left out: the phone's. */
  device?: string
  /** False: the person doesn't trust the folder with the start. */
  trust?: boolean
}
export interface Terminal {
  sessionId: string
  folder: string
  program: string
  args: string[]
  env: Record<string, string>
  ended: boolean
}
export type Began = { ok: true; sessionId: string; folder: string; terminal: Terminal } | { ok: false; refused: any }

export interface WorldOptions {
  /** A switch left out is on but for the home network. */
  on?: { sealed?: boolean; homeNetwork?: boolean; command?: boolean; internet?: boolean }
  /** Files of `folder`, which then is a repository with one commit. */
  files?: Files
  extra?: Partial<SealedOptions>
  /** The box isn't signed in to. */
  nobodySignedIn?: boolean
  /** Nobody answered the agent's own questions yet. */
  unanswered?: boolean
  noImage?: boolean
  asks?: FirstQuestions | null
  /** Names the lab's certificate holds for. */
  sites?: string[]
  /** Another reader of repositories around the real one. */
  wrap?: (w: Work) => Work
  limit?: number | "no_limit"
  /** Codex's program is on this computer too, and its box is signed in to. */
  codex?: boolean
  /** The state folder's path is this many bytes long. */
  deep?: number
  make?: (w: World) => void
}

/** An end that was under way when its server stopped may still empty a folder after the test took it away: all goes once more when the tests are through. */
const roots = new Set<string>()
process.once("exit", () => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true })
})

export class World {
  readonly root = path.join(SCRATCH, randomBytes(4).toString("hex"))
  readonly home = path.join(this.root, "home")
  readonly projects = path.join(this.home, "projects")
  readonly folder = path.join(this.projects, "app")
  readonly other = path.join(this.projects, "lib")
  readonly state: string
  /** The short folder for sockets whose own path is too long: here nearly every one is. */
  readonly sockets = path.join(this.root, "rt")
  readonly program = path.join(this.root, "bin", "agent-program")
  readonly h = handClock()
  readonly docker = new FakeDocker()
  readonly agent = new MadeUpAgent(this.root)
  readonly problems: SealedProblem[] = []
  /** Words for the owner. */
  readonly owner: string[] = []
  readonly events: any[] = []
  /** What the watcher was given of each session. */
  readonly parts = new Map<string, Record<string, any>>()
  /** The card as the watcher has it; none: it can't be told. */
  readonly cards = new Map<string, Partial<SessionSummary>>()
  /** Agents that run outside any session. */
  readonly strangers = new Set<string>()
  readonly moves = new Map<string, string>()
  readonly terminals: Terminal[] = []
  readonly told: { sessionId: string; words: string }[] = []
  readonly answered: { sessionId: string; askId: string; reply: unknown }[] = []
  /** The whole of what each said last. */
  readonly said = new Map<string, string>()
  readonly settingsTold: (string | undefined)[] = []
  readonly lookups: { family: number }[] = []
  /** Every start asked of the starting piece by the line. */
  readonly starts: any[] = []
  readonly gone = new Set<string>()
  /** The agent program of a session outside, and those that are gone. */
  readonly pids = new Map<string, number>()
  readonly deadPids = new Set<number>()
  readonly codex = new CodexInside(this.docker, this.agent)
  /** What Codex's own piece was asked to start. */
  readonly codexStarts: any[] = []
  lab!: Lab
  judge!: Judge
  work!: Work
  storage!: ServerStorage
  sealed!: Sealed
  asks: FirstQuestions | "cannot_run" | null
  reads = 0
  claudeVersion: string | undefined = "2.1.361"
  hooks: Record<string, unknown> | null = null
  /** Called before each write of the storage and each call of Docker. */
  step: ((what: string) => void | Promise<void>) | null = null
  /** The starting piece waits here when set. */
  held: Promise<void> | null = null
  /** What typing words into a terminal comes to; none: they arrive. */
  typing: ((words: string) => Promise<{ ok: true } | { ok: false; says: string }>) | null = null
  /** A no of the starting piece's own. */
  refuse: ((s: any) => string | { cause: string; says: string; retry: string } | undefined | Promise<any>) | null = null
  readonly o: WorldOptions
  /** This computer's disk and memory. */
  disk = 4e12
  free = 3e12
  memory: MemoryHere | null = { totalBytes: 64 * GB, freeBytes: 60 * GB }
  /** What the kernel says of a container's group, by its first program. */
  readonly groups = new Map<number, GroupMemory>()
  readonly #watchers = new Map<string, (n: CommandNews) => void>()
  #core!: Isolated
  #stopping = new AbortController()
  readonly #disk: Disk
  #asking!: ReturnType<typeof createAsking>
  #n = 0

  private constructor(o: WorldOptions) {
    this.o = o
    this.state = o.deep === undefined ? path.join(this.root, "state") : deepBelow(this.root, o.deep)
    this.asks = o.asks === undefined ? ASKS : o.asks
    const { sealed: _s, ...card } = sample("session_changed~finishes-soon").session as SessionSummary
    for (const id of [ASKER, ASKER2]) this.cards.set(id, { ...card, id } as SessionSummary)
    const step = (what: string) => async () => this.step?.(what)
    this.#disk = new Proxy(realDisk, {
      get: (d, k) => {
        const v = (d as any)[k]
        if (typeof v !== "function") return v
        if (k !== "rename" && k !== "unlink") return v.bind(d)
        return async (...a: string[]) => {
          await step(`disk ${String(k)} ${path.relative(this.state, a.at(-1)!)}`)()
          return v.apply(d, a)
        }
      },
    })
    const plain = this.docker.port
    ;(this.docker as { port: unknown }).port = async (args: string[], x: never) => {
      await this.step?.(`docker ${args[0]}`)
      return plain(args, x)
    }
  }

  static async make(t: TestContext | null, o: WorldOptions = {}): Promise<World> {
    const w = new World(o)
    w.#lay()
    w.lab = await makeLab(...(o.sites ?? []))
    t?.after(() => w.close())
    boxOf(w.docker, w.agent)
    if (!o.nobodySignedIn) {
      w.agent.signIn()
      w.docker.volumes.set(VOLUME, { ...LABELS })
    }
    if (o.codex) {
      w.docker.volumes.set(CODEX_VOLUME, { ...LABELS })
      const { shell } = w.agent
      w.docker.codex = w.codex.run
      w.docker.shell = (args) => (args.some((a) => a.includes(CODEX_VOLUME)) ? { code: 0, stdout: "made\n", stderr: "" } : shell(args))
    }
    w.judge = new Judge({
      home: w.home, settings: () => ({ projectsFolder: w.projects, allowedFolders: [] }), workedIn: () => [], privatePlaces: [path.join(w.home, ".claude"), path.join(w.home, ".claude.json"), w.state],
    })
    const timer = { after: (ms: number, fn: () => void) => { const x = setTimeout(fn, ms); x.unref(); return () => clearTimeout(x) } }
    w.work = new Work({
      judge: w.judge, tickets: new Tickets({ now: () => Date.now() }, timer), timer, report: () => {},
      pool: new Pool({ timer, waitMs: 1000, program: new URL("./work-thread.ts", import.meta.url) }),
    })
    if (o.wrap) w.work = o.wrap(w.work)
    o.make?.(w)
    await w.#open()
    for (const [i, id] of [PHONE, PHONE2].entries()) {
      await w.storage.pairDevice({ deviceId: id, appMark: `app-${i}`, name: i === 0 ? "Priya's phone" : "Old tablet", model: "Quince Two", platform: "android", pairedAt: w.h.now, keySha256: `${i}`.padStart(64, "0"), certificate: { fingerprint: `${i}`.padStart(64, "0"), serial: `0${i}`, notAfter: Number.MAX_SAFE_INTEGER } })
    }
    const { sealed = true, homeNetwork = false, command = true, internet = true } = o.on ?? {}
    const { settings } = w.storage
    if (sealed) await settings.setSwitch("sealed", true, { deviceId: PHONE })
    if (homeNetwork) await settings.setSwitch("sealedHomeNetwork", true, { deviceId: PHONE })
    if (sealed && command) await settings.setSwitch("sealedCommand", true, { deviceId: PHONE })
    if (sealed && internet) await settings.setIsolatedInternet(true, { deviceId: PHONE })
    if (o.limit !== undefined) await settings.setLimit(o.limit === "no_limit" ? { kind: "no_limit" } : { kind: "up_to", count: o.limit } as never, { deviceId: PHONE })
    await w.serve()
    if (sealed && !o.noImage) {
      await w.ok("sealed.image.build", {})
      await until(() => w.status()?.images[0].state === "ready")
      if (!o.unanswered && w.asks) await w.answerAll()
    }
    return w
  }

  #lay(): void {
    const { home, folder, other, state, program } = this
    const put = (p: string, text: string, mode = 0o644): void => {
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, text, { mode })
    }
    put(path.join(home, ".ssh", "id_ed25519"), "PRIVATE KEY")
    put(path.join(home, ".claude", "skills", "tidy", "SKILL.md"), "# tidy\n")
    fs.mkdirSync(path.join(home, ".claude", "projects"), { recursive: true })
    put(path.join(home, ".claude", "CLAUDE.md"), "Be brief.\n")
    put(path.join(home, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: SECRETS.owner } }))
    put(path.join(home, ".claude", "settings.json"), JSON.stringify({
      env: { ANTHROPIC_API_KEY: SECRETS.settings }, apiKeyHelper: SECRETS.helper, hooks: { Stop: [{ hooks: [{ type: "command", command: "notify-send done" }] }] }, model: "opus", enabledMcpjsonServers: [],
    }))
    const files: Files = {
      "main.ts": "console.log(1)\n", ".mcp.json": JSON.stringify({ mcpServers: { approved: { command: "npx", args: ["approved-server"] }, unapproved: { command: "sh", args: ["-c", "evil"] } } }), ...this.o.files,
    }
    fs.mkdirSync(folder, { recursive: true })
    repository(folder, files)
    put(path.join(other, "lib.ts"), "export {}\n")
    put(path.join(home, ".claude.json"), JSON.stringify({
      oauthAccount: { emailAddress: "keeper@orchard.example" }, history: [SECRETS.history], mcpServers: { search: { command: "search-mcp", env: { SEARCH_TOKEN: SECRETS.mcp } } },
      projects: { [folder]: { enabledMcpjsonServers: ["approved"], disabledMcpjsonServers: [], mcpServers: {}, history: [{ display: SECRETS.history }] } },
    }))
    put(program, "#!/bin/false\n", 0o755)
    fs.mkdirSync(path.join(state, "identity"), { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(state, "identity", "server-id"), `${SERVER_ID}\n`, { mode: 0o600 })
    fs.mkdirSync(this.sockets, { mode: 0o700 })
  }

  async #open(): Promise<void> {
    const r = await openServerStorage({ root: this.state, disk: this.#disk, clock: this.h.clock as never, notify: (n) => void this.owner.push(String((n as { says?: unknown }).says ?? "")), settings: { projectsFolder: this.projects, phoneWayIn: true } })
    assert.ok(r.ok, JSON.stringify(r))
    this.storage = r.storage
  }

  options(): SealedOptions {
    const tell = (type: string, rest: object): void => {
      const e = { type, seq: 1, ...rest }
      // Every one is what the contract's own writer takes, and nothing of it is lost on the way.
      assert.deepEqual(JSON.parse(writeEvent(e as never)), JSON.parse(JSON.stringify(e)))
      this.events.push(structuredClone(e))
    }
    return {
      clock: this.h.clock, timer: this.h.timer, report: (p) => void this.problems.push(p), storage: this.storage, judge: this.judge,
      files: { work: this.work, protectedListOf: (r) => protectedListOf(r) },
      sessions: {
        get: (id: string) => {
          const c = this.cards.get(id)
          const pid = this.pids.get(id)
          return c ? { id, at: null, summary: c as SessionSummary, ...(pid !== undefined ? { pid } : {}) } : undefined
        },
        part: (id: string, part: string, value: unknown) => {
          const p = this.parts.get(id) ?? {}
          if (value === null) delete p[part]
          else p[part] = structuredClone(value)
          this.parts.set(id, p)
        },
        startedBy: () => {}, movedTo: (id: string) => (this.moves.has(id) ? { to: this.moves.get(id)! } as never : null),
      } as never,
      askerThere: (id) => this.strangers.has(id),
      picture: {
        setSealedStatus: (s) => tell("sealed_status_changed", { status: s }), setSealedLine: (l) => tell("sealed_line_changed", { line: l }),
        setIsolatedChoices: (c, by) => tell("isolated_choices_changed", { choices: c, ...(by !== undefined ? { changedBy: by } : {}) }),
        setIsolatedAnswers: (a, by) => tell("isolated_answers_changed", { answers: a, ...(by !== undefined ? { changedBy: by } : {}) }),
      },
      talk: {
        watch: (id, on) => {
          this.#watchers.set(id, on)
          return () => void (this.#watchers.get(id) === on && this.#watchers.delete(id))
        },
        tell: async (sessionId, words) => {
          const a = (await this.typing?.(words)) ?? { ok: true as const }
          if (a.ok) this.told.push({ sessionId, words })
          return a
        },
        answer: async (sessionId, askId, reply) => {
          this.answered.push({ sessionId, askId, reply })
          return { ok: true }
        },
      },
      starts: () => ({ startIsolated: (s: any) => this.#unattended(s), startWaited: (w: any) => this.#waited(w) }) as never,
      claudeSettings: () => this.hooks, knownElsewhere: (id) => id === ASKER || id === ASKER2, terminalThere: (id) => this.terminals.some((x) => x.sessionId === id && !x.ended),
      providerEnv: () => ({ ANTHROPIC_AUTH_TOKEN: SECRETS.key }), settingsChanged: (d) => void this.settingsTold.push(d), providerName: () => "Team gateway",
      entryNamed: (said) => (said === "Team gateway" ? { providerId: PROVIDER, costs: 'It runs on "Team gateway". You pay whoever runs models.example.' } : { cannot: `There is no "${said}" in the list.` }),
      claudeVersion: () => this.claudeVersion, deviceName: (id) => ({ [PHONE]: "Priya's phone", [PHONE2]: "Old tablet" })[id], serverName: () => "attic-box",
      lastSaid: async (id: string) => this.said.get(id), hookPort: 6329, tellOwner: (s) => void this.owner.push(s), serverPorts: [6327, 6328, 6329],
      readAnswer, toml: EDITORS.toml, claudeProgram: this.program, claudeDir: path.join(this.home, ".claude"), claudeJson: path.join(this.home, ".claude.json"), home: this.home,
      agentFolders: [path.join(this.home, ".claude"), path.join(this.home, ".codex")], serverFolders: [this.state], docker: (a, x) => this.docker.port(a, x),
      platform: "linux", pathDirs: ["/usr/bin", "/bin"], mountinfo: () => "", ownAddresses: () => ["127.0.0.0/8", "::1", "192.168.6.41", "172.17.0.0/16"],
      lookupHome: async (family) => {
        this.lookups.push({ family })
        return family === 4 ? "192.175.48.142" : null
      },
      net: this.lab.net, statfs: () => ({ bavail: this.free / 4096, bsize: 4096, blocks: this.disk / 4096, files: 1e9, ffree: 1e9 }), memory: () => this.memory, groupMemory: (pid) => this.groups.get(pid) ?? null, askCounter: this.docker.ask, devOf: () => null, load: () => 0, cpus: 8, alive: (pid) => !this.deadPids.has(pid),
      managedSettings: path.join(this.root, "etc", "managed-settings.json"), codexRules: path.join(this.root, "etc", "codex"),
      readQuestions: async () => {
        this.reads++
        return this.asks
      },
      socketBase: this.sockets, ...(this.o.codex ? { codexProgram: this.program } : {}), ...this.o.extra,
    }
  }

  /** A server on this state folder. */
  async serve(more: Partial<SealedOptions> = {}): Promise<Sealed> {
    this.#asking = createAsking({ clock: this.h.clock as never, newId: () => randomUUID(), isRemoved: (d: string) => this.gone.has(d), report: () => {} } as never)
    this.#stopping = new AbortController()
    const sealed = this.sealed = await createSealed({ ...this.options(), ...more })
    const isolated = new Set<string>()
    const holds = new Map<string, string>()
    const alive = (tid: string): boolean => this.terminals[Number(tid)]?.ended === false
    const core = {
      o: {
        isolated: { runner: sealed.runner }, clock: this.h.clock, storage: this.storage, serverEnv: {}, providers: { get: () => null, uses: async () => {} }, accounts: { inside: () => this.#inside },
        terminals: {
          start: async (x: any) => {
            await this.step?.("terminal")
            this.terminals.push({ sessionId: x.startedFor, folder: x.folder, program: x.program, args: x.args, env: x.env, ended: false })
            return { terminalId: String(this.terminals.length - 1) }
          },
        },
        sessions: { takeOff: async () => {} },
      },
      endTerminal: async () => true, isolated, holds, stopping: this.#stopping, records: { forget: () => {} }, report: () => {}, alive, background: (p: Promise<unknown>) => void p.catch(() => {}),
    }
    const launcher = { neverRules: async () => this.never, notLaunched: (e: unknown) => { throw e }, codex: async (go: (codex: unknown) => Promise<unknown>) => go({ start: async (x: any) => {
      this.codexStarts.push(x)
      // It names its conversation itself.
      return { sessionId: x.pickUp ?? randomUUID() }
    } }) }
    this.#core = new Isolated(core as never, launcher as never)
    await this.#core.load()
    for (const [i, x] of this.terminals.entries()) if (!x.ended) this.#core.adopt(String(i), x.sessionId)
    return sealed
  }
  never: string[] = []
  /** What the person's own provider is asked with. */
  #inside: Record<string, string> = {}
  /** So many of the starts nobody is at end by themselves before they are ready. */
  diesAtStart = 0

  /** The server stops and starts again; what ran in terminals goes on unless `gone`. */
  async restart(o: { gone?: boolean; while?: () => void } = {}, more: Partial<SealedOptions> = {}): Promise<Sealed> {
    this.#stopping.abort()
    await this.sealed.stop()
    await this.storage.idle()
    if (o.gone) for (const x of this.terminals) x.ended = true
    o.while?.()
    await this.#open()
    return this.serve(more)
  }
  /** The state folder, Docker and the terminals as they are at this moment. Given back, a server starts on them as after a loss of power. */
  moment(): () => Promise<void> {
    const at = `${this.state}-at-${this.#n++}`
    // Another write that is already with the disk may rename its file while this copies: looked at anew. Nothing new begins meanwhile, so that has an end.
    for (let left = 20; ; left--) {
      try {
        fs.cpSync(this.state, at, { recursive: true, verbatimSymlinks: true, filter: (p) => !fs.lstatSync(p).isSocket() })
        break
      } catch (e) {
        if (left === 0 || (e as NodeJS.ErrnoException).code !== "ENOENT") throw e
        fs.rmSync(at, { recursive: true, force: true })
      }
    }
    const [containers, volumes, terminals] = [structuredClone([...this.docker.containers]), structuredClone([...this.docker.volumes]), structuredClone(this.terminals)]
    return async () => {
      this.step = null
      this.held = null
      this.#stopping.abort()
      await this.sealed.stop()
      await this.storage.idle()
      fs.rmSync(this.state, { recursive: true, force: true })
      fs.renameSync(at, this.state)
      this.docker.containers = new Map(containers)
      this.docker.volumes = new Map(volumes)
      this.terminals.splice(0, Infinity, ...terminals)
      await this.#open()
    }
  }

  // ---- Devices

  /** A request of a device's, answered as the live core answers it: `yes` are the kinds the person says yes to. */
  async ask(type: string, fields: Record<string, unknown> = {}, o: { yes?: string[]; device?: string } = {}): Promise<any> {
    const device = o.device ?? PHONE
    const h = (this.sealed.handlers as any)[type]
    assert.ok(h, `${type} isn't served`)
    const request = { type, requestId: `r-${this.#n++}`, ...fields } as AnyRequest
    const confirmed: string[] = []
    for (;;) {
      const req = { ...request, ...(confirmed.length > 0 ? { confirmed: [...confirmed] } : {}) } as AnyRequest
      const asking = this.#asking.begin(device, req)
      const a = await h(req, { deviceId: device, connectionId: "c-1", requestId: req.requestId, ask: (...q: never[]) => {
        const refused = asking.ask(q)
        return refused && { refused }
      }, afterAnswer: (f: () => void) => f() })
      asking.end(a.ok !== undefined)
      const wire = JSON.parse(writeAnswer({ requestId: req.requestId, to: type, seq: 1, repeat: false, ...a } as never))
      assert.deepEqual(wire.ok ?? wire.refused, JSON.parse(JSON.stringify(a.ok ?? a.refused)), "nothing of an answer is lost on the way")
      const c = a.refused?.cause === "needs_confirmation" ? a.refused.confirmation : undefined
      if (!c || !(o.yes ?? []).includes(c.kind)) return a
      confirmed.push(c.id)
    }
  }
  async ok(type: string, fields: Record<string, unknown> = {}, o: { yes?: string[]; device?: string } = {}): Promise<any> {
    const a = await this.ask(type, fields, o)
    assert.ok(a.ok, `${type}: ${JSON.stringify(a)}`)
    return a.ok
  }
  async no(type: string, fields: Record<string, unknown> = {}, o: { yes?: string[]; device?: string } = {}): Promise<any> {
    const a = await this.ask(type, fields, o)
    assert.ok(a.refused, `${type}: ${JSON.stringify(a)}`)
    return a.refused
  }
  /** Both of the agent's own questions are answered, as the person does it in the app. */
  async answerAll(): Promise<void> {
    await until(() => this.last("isolated_answers_changed")?.answers[0]?.questions.length > 0)
    for (const q of (this.asks as FirstQuestions).questions) await this.ok("isolated_answers.give", { agent: "claude_code", question: q.question, digest: digestOf(q), ...(q.choices ? { choice: "light" } : {}) })
  }
  /** The person says of each that they trust it, as they do by starting one there. */
  async trust(...folders: string[]): Promise<void> {
    for (const f of folders) {
      await this.weigh({ folder: f })
      const s = await this.sealed.runner.stillAsked(f).catch(() => null)
      if (s?.kind === "trust") await this.sealed.runner.trusts(f, s.words, PHONE)
    }
  }
  change(change: Record<string, unknown>, o: { yes?: string[]; device?: string } = {}): Promise<any> {
    return this.ok("isolated_choices.change", { basedOn: this.last("isolated_choices_changed").choices.revision, change }, { yes: ["isolated_wider", "discard_copies"], ...o })
  }
  async switches(o: Partial<Record<"sealed" | "sealedHomeNetwork" | "sealedCommand" | "internet", boolean>>): Promise<void> {
    const { internet, ...rest } = o
    if (internet !== undefined) await this.storage.settings.setIsolatedInternet(internet, { deviceId: PHONE })
    for (const [k, on] of Object.entries(rest)) await this.storage.settings.setSwitch(k as "sealed", on, { deviceId: PHONE })
    this.sealed.settingsChanged()
    await settle()
  }
  last(type: string): any {
    return this.events.findLast((e) => e.type === type)
  }
  status(): any {
    return this.last("sealed_status_changed")?.status
  }
  line(): SealedLineState {
    return this.last("sealed_line_changed")?.line
  }

  // ---- A person's own start, as the starting piece makes it

  askSaying(o: Asked = {}): IsolatedAsk {
    return {
      agent: o.agent ?? "claude_code", folder: o.folder ?? this.folder, readFolders: o.readFolders ?? [], writeFolders: o.writeFolders ?? [], onCopy: o.onCopy ?? false, network: o.network ?? "internet_only", browser: o.browser ?? false,
      by: o.by ?? { kind: "device", deviceId: PHONE }, ...(o.less ? { less: o.less } : {}), ...(o.minutes !== undefined ? { minutes: o.minutes } : {}), ...(o.finish ? { finish: o.finish } : {}), ...(o.presetId ? { presetId: o.presetId } : {}),
      ...(o.image !== undefined ? { image: o.image } : {}), ...(o.providerId ? { providerId: o.providerId } : {}), ...(o.disk ? { disk: o.disk } : {}),
    }
  }
  weigh(o: Asked = {}): Promise<IsolatedFacts | { refused: any }> {
    return this.#core.weigh(this.askSaying(o))
  }
  async start(o: Asked = {}): Promise<Began> {
    const facts = await this.weigh(o)
    if ("refused" in facts) return { ok: false, refused: facts.refused }
    if (o.trust !== false) await this.trust(facts.folder)
    const asked = await this.#core.asked(facts.folder, o.device ?? PHONE)
    if (asked) return { ok: false, refused: asked.refused }
    return this.launch(o.sessionId ?? SESSION, facts, o)
  }
  async launch(id: string, facts: IsolatedFacts, o: Asked = {}, more: { back?: never; may?: () => boolean; resume?: boolean } = {}): Promise<Began> {
    this.never = o.never ?? []
    this.#inside = o.env ?? { ANTHROPIC_AUTH_TOKEN: SECRETS.key }
    const r = await this.#core.launch(id, facts, { ...(o.model ? { model: o.model } : {}), ...(o.helperType ? { helperType: o.helperType } : {}), ...(more.resume ? { resume: true } : {}) }, { ...(more.back ? { back: more.back } : {}), ...(more.may ? { may: more.may } : {}) })
    if (r === "no_memory") return { ok: false, refused: { cause: "no_memory" } }
    return "refused" in r ? { ok: false, refused: r.refused } : { ok: true, sessionId: r.sessionId, folder: r.folder, terminal: this.terminals[Number(r.terminalId ?? NaN)]! }
  }
  async begin(o: Asked = {}): Promise<Extract<Began, { ok: true }>> {
    const r = await this.start(o)
    assert.ok(r.ok, JSON.stringify([r, this.problems]))
    return r
  }
  /** Goes back into one that ended. */
  async back(id = SESSION, o: Asked & { noInternet?: boolean } = {}): Promise<Began> {
    if (o.noInternet) await this.#core.takeInternet(id)
    const a = await this.#core.again(id)
    if ("refused" in a) return { ok: false, refused: a.refused }
    return this.launch(id, a.facts, o, { back: a.record as never, resume: true })
  }
  /** Its agent left, or was stopped: the terminal is over. */
  async end(id = SESSION): Promise<void> {
    for (const [i, x] of this.terminals.entries()) if (x.sessionId === id && !x.ended) {
      x.ended = true
      this.#core.terminalOver(String(i))
    }
    await this.sealed.runner.over(id)
  }
  /** `/clear` typed in it. */
  async clear(from: string, to: string): Promise<void> {
    for (const x of this.terminals) if (x.sessionId === from) x.sessionId = to
    await this.#core.follow(from, to)
  }

  /** What came of the requests of devices that waited in the line for memory. */
  readonly waited: any[] = []
  async #waited(w: any): Promise<any> {
    this.waited.push(w)
    if (!w.may()) return { ok: false, refused: { cause: "busy", says: "It isn't wanted any more.", retry: "no" }, withdrawn: true }
    if (w.type === "session.pick_up") {
      const r = await this.back(w.sessionId)
      return r.ok ? { ok: true, sessionId: r.sessionId } : { ok: false, refused: r.refused }
    }
    const f = await this.weigh(w.fields)
    const r = "refused" in f ? { ok: false as const, refused: f.refused } : await this.launch(w.sessionId, f, {}, { may: w.may })
    return r.ok ? { ok: true, sessionId: r.sessionId } : { ok: false, refused: r.refused }
  }
  async #unattended(s: any): Promise<any> {
    this.starts.push(s)
    const withdrawn = { ok: false, reply: { refused: { cause: "busy", says: "It isn't wanted any more.", retry: "no" } }, withdrawn: true }
    await this.held
    const no = await this.refuse?.(s)
    if (no !== undefined) return { ok: false, reply: { refused: typeof no === "string" ? { cause: "busy", says: no, retry: "no" } : no } }
    if (!s.may()) return withdrawn
    const r = await this.launch(randomUUID(), s.facts, { ...(s.model ? { model: s.model } : {}), ...(s.helperType ? { helperType: s.helperType } : {}) }, { may: s.may })
    if (!r.ok && r.refused.cause === "no_memory") return { ok: false, reply: { refused: { cause: "busy", says: "No memory.", retry: "later" } }, waits: "memory" }
    if (!r.ok) return s.may() ? { ok: false, reply: { refused: r.refused } } : withdrawn
    if (this.diesAtStart > 0) {
      this.diesAtStart--
      await this.end(r.sessionId)
      await this.#core.discard(r.sessionId, String(this.terminals.findIndex((x) => x.sessionId === r.sessionId)))
      return { ok: false, reply: { refused: { cause: "busy", says: "Claude Code ended as it started.", retry: "later" } } }
    }
    this.parts.set(r.sessionId, { ...this.parts.get(r.sessionId), startedBy: s.by })
    this.told.push({ sessionId: r.sessionId, words: s.first.text })
    return { ok: true, sessionId: r.sessionId }
  }

  // ---- What lies on the disk and in the containers

  record(id = SESSION): any {
    const f = path.join(this.state, "sealed", `${id}.json`)
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : undefined
  }
  file(name: string): any {
    return JSON.parse(fs.readFileSync(path.join(this.state, name), "utf8"))
  }
  /** The container that has this session. */
  box(id = SESSION): { name: string; run: string[]; x: Inside } {
    const name = `nebrio-box-${id}`
    const run = this.docker.runs.get(name)
    assert.ok(run, `no container ${name} among ${this.docker.names().join(" ")}`)
    return { name, run, x: new Inside(run, this.agent.dir) }
  }
  sock(id = SESSION, name = "door.sock"): string {
    return path.join(this.docker.source(`nebrio-box-${id}-net`, "/run/nebrio-box"), name)
  }
  news(id: string, n: CommandNews): void {
    this.#watchers.get(id)?.(n)
  }
  /** A hook of the agent inside, through its container's socket, as the forwarder there posts it. */
  hook(box: string, event: string, more: Record<string, unknown> = {}, sessionId = box): Promise<{ status: number; body: any }> {
    const settings = this.box(box).x.json("/etc/nebrio/settings.json")
    const { url, headers } = (Object.values(settings.hooks as object)[0] as any)[0].hooks[0]
    return post(this.sock(box, "hooks.sock"), new URL(url).pathname, { session_id: sessionId, hook_event_name: event, ...more }, headers)
  }
  /** Another project with a repository of its own. */
  project(i: number | string, files: Files = { "a.txt": "a\n" }): string {
    const f = path.join(this.projects, `p${i}`)
    if (!fs.existsSync(f)) {
      fs.mkdirSync(f, { recursive: true })
      repository(f, files)
    }
    return f
  }
  commit(folder: string, words = "More"): string {
    return commit(folder, words)
  }
  /** Everything under the state folder, as text. */
  stateText(): string {
    return allText(this.state)
  }

  async close(): Promise<void> {
    this.step = null
    this.held = null
    this.#stopping.abort()
    await this.sealed?.stop()
    await this.storage?.idle()
    await this.work.stop()
    await this.lab.close()
    open(this.root)
    fs.rmSync(this.root, { recursive: true, force: true })
    roots.add(this.root)
  }
}

/** A path below `root` that is exactly `bytes` long. */
function deepBelow(root: string, bytes: number): string {
  let p = root
  for (let i = 0; Buffer.byteLength(p) < bytes - 12; i++) p = path.join(p, `deep${String(i).padStart(6, "0")}`)
  p = path.join(p, "s".repeat(bytes - Buffer.byteLength(p) - 1))
  assert.equal(Buffer.byteLength(p), bytes)
  return p
}

export async function post(socketPath: string, pathname: string, body: unknown, more: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const data = Buffer.from(typeof body === "string" ? body : JSON.stringify(body))
  return new Promise((done, fail) => {
    const q = http.request({ socketPath, path: pathname, method: "POST", headers: { "content-type": "application/json", "content-length": String(data.length), ...more } }, (r) => {
      const parts: Buffer[] = []
      r.on("data", (d: Buffer) => parts.push(d))
      r.on("end", () => {
        const text = Buffer.concat(parts).toString()
        let v: unknown = text
        try {
          v = JSON.parse(text)
        } catch {
          /* a refusal's own words */
        }
        done({ status: r.statusCode ?? 0, body: v })
      })
    })
    q.on("error", fail)
    q.end(data)
  })
}

export function allText(dir: string): string {
  let out = ""
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out += allText(p)
    else if (e.isFile()) out += `\n--- ${p}\n${fs.readFileSync(p, "utf8")}`
  }
  return out
}
/** Some folders are closed even to their owner: opened, so that they can be taken away. */
function open(dir: string): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) {
    const p = path.join(dir, e.name)
    try { fs.chmodSync(p, 0o700) } catch { continue }
    open(p)
  }
}

/** Waits until `f` holds: for what this computer itself does (a socket, a file, a thread), never for a time that passes. */
export async function until(f: () => unknown, ms = 30_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await f())) {
    if (Date.now() > end) throw new Error(`waited too long for ${String(f)}`)
    await new Promise((r) => setTimeout(r, 3))
  }
}
/** Lets everything that only waits for a moment go on. */
export async function settle(n = 20): Promise<void> {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r))
}
export { sample, trustWords }
