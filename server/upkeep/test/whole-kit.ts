/** The whole piece on the real live core, with a stand-in for everything outside it: no network, no real program, and time only when a test lets it go by. */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { LiveCore } from "../../live/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import type { UpkeepNotice } from "../src/notices.ts"
import { systemClock, systemTimer, type AgentKind, type RunningSession, type SessionToolServers, type Switched, type ToolServerReading, type Where } from "../src/ports.ts"
import { createUpkeep, type Upkeep, type UpkeepOptions } from "../src/upkeep.ts"
import { FAKE_PATHS, FakeAccounts } from "./accounts-kit.ts"
import { FakeApp, FakeTime, liveCore, storageAt, tempDir } from "./kit.ts"
import { CodexStandIn, FakeHidden, makeHome, noWriters, type Home, type MakeWith } from "./setup-kit.ts"

/** Sessions as a test says they are; writes down every question put to one. */
export class FakeSessions implements SessionToolServers {
  sessions: RunningSession[] = []
  others = new Map<string, Where>()
  readings = new Map<string, ToolServerReading | null>()
  reads: [string, string][] = []
  switches: [string, string, boolean][] = []
  answer: Switched = { done: true, already: false }
  onSwitch?: () => void
  /** Set: a reading waits for it. */
  slow: Promise<void> | null = null
  where(id: string): Where {
    const s = this.sessions.find((x) => x.id === id)
    return s ? { kind: "here", ...s } : (this.others.get(id) ?? { kind: "gone" })
  }
  running(agent: AgentKind): RunningSession[] {
    return this.sessions.filter((s) => s.agent === agent)
  }
  async read(id: string, name: string): Promise<ToolServerReading | null> {
    this.reads.push([id, name])
    await this.slow
    return this.readings.get(`${id} ${name}`) ?? null
  }
  async switch(id: string, name: string, on: boolean): Promise<Switched> {
    this.switches.push([id, name, on])
    this.onSwitch?.()
    return this.answer
  }
}

export interface Whole {
  root: string
  h: Home
  time: FakeTime
  storage: ServerStorage
  core: LiveCore
  accounts: FakeAccounts
  sessions: FakeSessions
  hidden: FakeHidden
  codex: CodexStandIn
  upkeep: Upkeep
  app: FakeApp
  notices: UpkeepNotice[]
  logged: string[]
  restarts: number
}

export async function wholeFor(t: { after(fn: () => unknown): void }, o: Partial<UpkeepOptions> & { root?: string; before?: (w: { root: string; h: Home; storage: ServerStorage }) => unknown; joined?: (upkeep: Upkeep) => unknown; /** The computer's own clock, for what runs over a real network. */ realTime?: boolean; make?: MakeWith; /** Undefined on purpose: no MCP server can be signed in to. */ hidden?: string | undefined } = {}): Promise<Whole> {
  const { root = tempDir(t, "whole"), before, joined, realTime, make = noWriters, hidden: _hidden, ...options } = o
  const time = (realTime ? { ...systemClock, ...systemTimer } : new FakeTime()) as FakeTime
  const storage = await storageAt(join(root, "state"), time)
  const h = makeHome(root, { link: false, codex: `[mcp_servers.linear]\nurl = "https://mcp.linear.app/mcp"\n\n[mcp_servers.quiet]\ncommand = "q"\nenabled = false\n` })
  writeFileSync(h.localSettings, `{\n  // kept\n  "theme": "dark"\n}\n`)
  mkdirSync(join(root, "bin"), { recursive: true })
  const codex = new CodexStandIn(h.places.codexHome)
  codex.files.toolServer = (name) => ({ found: name === "linear" ? "address" : "none" })
  const w = { root, h, time, storage, codex, accounts: new FakeAccounts(root, h.places), sessions: new FakeSessions(), hidden: new FakeHidden(), notices: [], logged: [], restarts: 0 } as unknown as Whole
  await storage.settings.set("withCodex", true)
  await before?.({ root, h, storage })
  w.core = liveCore(storage, time)
  w.upkeep = createUpkeep({
    storage, core: w.core, clock: time, timer: time,
    serverName: () => "attic-box",
    install: { kind: "unavailable", version: "1.6.3", why: "not_a_service", howToUpdate: "x" },
    makeSetup: make(codex, "hidden" in o ? o.hidden : w.hidden),
    folders: { verdict: async (path) => ({ open: true, real: path }) },
    paths: FAKE_PATHS,
    accounts: () => w.accounts,
    account: (agent) => (agent === "claude_code" ? "Claude Max plan" : "ChatGPT Plus"),
    sessionToolServers: w.sessions,
    notify: (n) => w.notices.push(n),
    restartNow: () => w.restarts++,
    log: (event, fields) => w.logged.push(JSON.stringify([event, fields ?? {}])),
    releases: null,
    places: h.places,
    home: h.home,
    shell: async () => ({ PATH: join(root, "bin"), HOME: h.home }),
    newest: async () => null,
    packages: { owner: async () => null },
    onNetworkDisk: async () => false,
    sessions: { running: () => 0, quiet: () => true },
    speech: { release: null, foundPort: 1, withoutSwap: null },
    battery: { platform: "linux", read: async () => null },
    ...options,
  })
  joined?.(w.upkeep)
  await w.upkeep.start()
  t.after(() => (w.upkeep.stop(), w.core.stop()))
  w.app = new FakeApp(w.core)
  return w
}
