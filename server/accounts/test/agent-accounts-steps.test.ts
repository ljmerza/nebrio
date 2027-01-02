/**
 * Accounts, step by step (SAFETY TS-16's index, TS-18, TS-20): the server stopped after every write of adding, choosing and
 * removing, a full disk, the index changed by hand, and two things asked at once. With a made-up agent that needs no program.
 */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { type OwnerNotice, openServerStorage } from "../../storage/src/index.ts"
import type { AccountsOfAgent } from "../../codec/src/index.ts"
import { AgentAccounts } from "../src/agent-accounts/service.ts"
import { Shares } from "../src/agent-accounts/shares.ts"
import { covered, readAnswer } from "../src/agent-accounts/claude.ts"
import { ownSignInEnv } from "../src/env.ts"
import type { Yes } from "../src/agent-accounts/service.ts"
import { FakeTime, tempDir, until } from "./kit/world.ts"
import { FileAgent, treeOf } from "./kit/many.ts"
import { EDITORS } from "../../upkeep/src/setup/editors.ts"
import { TrickDisk } from "./kit/trick-disk.ts"

const said: Yes<never> = () => undefined
const notSaid: Yes<true> = () => true

class Bench {
  readonly dir = tempDir("steps")
  readonly state = path.join(this.dir, "state")
  readonly agent = new FileAgent("claude_code", path.join(this.dir, "usual"))
  readonly time = new FakeTime()
  disk = new TrickDisk()
  s!: AgentAccounts
  shown: AccountsOfAgent[] = []
  problems: any[] = []
  notices: OwnerNotice[] = []
  switched = 0
  running: Record<string, number> = {}
  /** The sign-in's program: what it did in the folder, and whether it has ended. */
  onStart: (dir: string) => void = () => {}
  over = true
  #stop: () => void = () => {}
  constructor() {
    this.agent.put(this.agent.usualFolder, "priya@orchard.example")
  }
  async start(): Promise<void> {
    this.s?.stop()
    this.#stop()
    this.disk = new TrickDisk()
    const opened = await openServerStorage({ root: this.state, disk: this.disk, clock: this.time, notify: (n) => void this.notices.push(n), settings: { projectsFolder: this.dir, phoneWayIn: true } })
    if (!opened.ok) throw new Error("storage refused")
    this.#stop = () => void opened.storage.idle()
    this.s = new AgentAccounts({
      clock: this.time, timer: this.time, report: (p) => void this.problems.push(p), agents: [this.agent], shares: new Shares({ toml: EDITORS.toml }), storage: opened.storage,
      terminals: {
        start: async (o) => {
          this.onStart(o.env!.CLAUDE_CONFIG_DIR!)
          const now = this.time.now()
          return { attemptId: o.attemptId, agent: o.agent, startedAt: now, endsAt: now, page: () => undefined, onPage: () => () => {}, ended: this.over ? Promise.resolve({ at: now, how: "exited" as const }) : new Promise<never>(() => {}), end: () => {} }
        },
        get: () => undefined,
      },
      picture: { setAccounts: (l) => void (this.shown = l) },
      signInFolder: this.dir, computer: () => "attic-box", agentOn: () => true, startedWith: new Set(), signInElsewhere: () => false,
      running: (_a, id) => this.running[id] ?? 0, switched: () => void this.switched++, otherPerson: () => {}, signedIn: () => {},
    })
    await this.s.open()
    await this.s.look()
  }
  get usualId(): string {
    return this.s.index.get("claude_code").usual.accountId
  }
  get list() {
    return this.s.list()[0]!
  }
  id(name: string): string {
    return this.list.accounts.find((a) => a.name === name)!.accountId
  }
  folder(name: string): string {
    return this.list.accounts.find((a) => a.name === name)!.folder
  }
  async add(name: string, shares: ("settings" | "skills")[] = []): Promise<void> {
    this.onStart = (dir) => this.agent.put(dir, "pascha@choir.example")
    const r = await this.s.add({ agent: "claude_code", name, shares })
    if (!("ok" in r)) throw new Error(JSON.stringify(r))
    await until(() => (this.list.accounts.find((a) => a.name === name)?.signingIn?.step as { kind?: string } | undefined)?.kind === "done", 30_000, "signed in")
  }
  use(name: string) {
    return this.s.use({ agent: "claude_code", accountId: this.id(name), basedOn: this.list.revision }, said)
  }
  remove(name: string) {
    return this.s.remove({ agent: "claude_code", accountId: this.id(name) }, said)
  }
  close(): void {
    this.s?.stop()
    fs.rmSync(this.dir, { recursive: true, force: true })
  }
}
const FOLDERS = "agent-folders/claude_code"
const has = (r: object, k: string): any => (r as any)[k]

/** Runs `act` with the server stopped after 0, 1, 2 … writes until it gets through; `then` looks after the next start. */
async function everyStep(prepare: (b: Bench) => Promise<void>, act: (b: Bench) => Promise<unknown>, then: (b: Bench, step: number) => void | Promise<void>): Promise<number> {
  for (let step = 0; step < 80; step++) {
    const b = new Bench()
    try {
      await b.start()
      await prepare(b)
      const from = b.disk.steps
      b.disk.stopAfter = from + step
      await act(b).catch(() => undefined)
      const through = b.disk.steps < b.disk.stopAfter
      await b.start()
      await then(b, step)
      if (through) return step
    } finally {
      b.close()
    }
  }
  throw new Error("it never got through")
}

test("TS-18: the server is stopped after every step of adding: no half account, no folder left that no agent ran in, the usual folder byte for byte", async () => {
  let usual: Record<string, string>
  const steps = await everyStep(
    async (b) => {
      fs.mkdirSync(path.join(b.agent.usualFolder, "skills", "tidy"), { recursive: true })
      fs.writeFileSync(path.join(b.agent.usualFolder, "skills", "tidy", "SKILL.md"), "tidy")
      usual = treeOf(b.agent.usualFolder)
    },
    async (b) => {
      b.over = false
      await b.s.add({ agent: "claude_code", name: "Work", shares: ["skills", "settings"] })
    },
    (b, step) => {
      const dir = path.join(b.state, FOLDERS)
      const folders = fs.existsSync(dir) ? fs.readdirSync(dir) : []
      const added = b.list.accounts.filter((a) => !a.usual)
      assert.deepEqual(folders, added.map((a) => a.accountId), `step ${step}`)
      for (const a of added) assert.deepEqual([a.name, a.shares.length, a.state], ["Work", 2, "signed_out"], `step ${step}`)
      assert.deepEqual(treeOf(b.agent.usualFolder), usual, `step ${step}`)
      assert.equal(b.s.inUseId("claude_code"), b.usualId)
    },
  )
  assert.ok(steps > 4, `${steps}`)
})

test("TS-18: the server is stopped after every step of choosing: the one before or the one chosen, never neither, and no file in any folder touched", async () => {
  let was: Record<string, string>[]
  let work = ""
  await everyStep(
    async (b) => {
      await b.add("Work")
      work = b.folder("Work")
      was = [treeOf(work), treeOf(b.agent.usualFolder)]
    },
    (b) => b.use("Work"),
    (b, step) => {
      assert.ok([b.usualId, b.id("Work")].includes(b.s.inUseId("claude_code")), `step ${step}`)
      assert.deepEqual([treeOf(work), treeOf(b.agent.usualFolder)], was, `step ${step}`)
      assert.ok(!b.problems.some((p) => p.what === "changed_outside"), `step ${step}`)
    },
  )
})

test("TS-18: the server is stopped after every step of removing: listed or removed, its conversations and the usual folder as they were, its links gone once it is removed", async () => {
  let usual: Record<string, string>
  await everyStep(
    async (b) => {
      fs.mkdirSync(path.join(b.agent.usualFolder, "skills", "tidy"), { recursive: true })
      await b.add("Work", ["skills"])
      fs.mkdirSync(path.join(b.folder("Work"), "projects", "-x"), { recursive: true })
      fs.writeFileSync(path.join(b.folder("Work"), "projects", "-x", "c.jsonl"), "{}\n")
      await b.s.setMain({ agent: "claude_code", accountId: b.id("Work") })
      usual = treeOf(b.agent.usualFolder)
    },
    (b) => b.remove("Work"),
    (b, step) => {
      const f = b.s.folders("claude_code").find((x) => !x.usual)!
      const tree = treeOf(f.folder)
      assert.equal(tree["projects/-x/c.jsonl"], "{}\n", `step ${step}`)
      assert.equal("skills/tidy" in tree, !f.removed, `step ${step}: ${JSON.stringify(tree)}`)
      if (f.removed) assert.equal(tree[".credentials.json"], undefined)
      assert.equal(b.list.accounts.filter((a) => a.main).length, 1)
      assert.deepEqual(treeOf(b.agent.usualFolder), usual, `step ${step}`)
      assert.ok(fs.existsSync(path.join(b.agent.usualFolder, "skills", "tidy")), "a link was never followed")
    },
  )
})

test("TS-18: a disk with no room: refused in words, nothing changed, and no folder left behind", async () => {
  const b = new Bench()
  try {
    await b.start()
    await b.add("Work")
    b.disk.fullAfter = b.disk.steps
    assert.equal(has(await b.s.add({ agent: "claude_code", name: "Third", shares: [] }), "refused"), "server_broke")
    assert.equal(has(await b.use("Work"), "refused"), "server_broke")
    assert.equal(has(await b.s.rename({ agent: "claude_code", accountId: b.id("Work"), name: "Press" }), "refused"), "server_broke")
    assert.deepEqual(b.list.accounts.map((a) => [a.name, a.inUse]), [["Usual", true], ["Work", false]])
    assert.equal(fs.readdirSync(path.join(b.state, FOLDERS)).length, 1)
    assert.equal(b.switched, 0)
  } finally {
    b.close()
  }
})

test("TS-16 (the index): changed by hand it isn't believed: set aside, the usual folder in use, the owner told, every folder listed anew", async () => {
  for (const [how, change] of [
    ["in use", (t: string) => { const v = JSON.parse(t); v.agents[0].inUseId = v.agents[0].added[0].accountId; return JSON.stringify(v) }],
    ["a name", (t: string) => t.replace('"Work"', '"Wrok"')],
    ["no seal", (t: string) => { const v = JSON.parse(t); v.seal = ""; return JSON.stringify(v) }],
    ["damaged", () => "{"],
    ["an id that leads out", (t: string) => { const v = JSON.parse(t); v.agents[0].added[0].accountId = "../../x"; return JSON.stringify(v) }],
  ] as const) {
    const b = new Bench()
    try {
      await b.start()
      await b.add("Work")
      const file = path.join(b.state, "agent-folders", "index.json")
      assert.equal(fs.statSync(file).mode & 0o777, 0o600)
      fs.writeFileSync(file, change(fs.readFileSync(file, "utf8")))
      await b.start()
      assert.equal(b.s.inUseId("claude_code"), b.usualId, how)
      assert.deepEqual(b.list.accounts.map((a) => a.name).sort(), ["Added 1", "Usual"], how)
      assert.ok(b.problems.some((p) => p.what === "changed_outside") && b.notices.some((n) => n.kind === "set_aside"), how)
      assert.ok(fs.readdirSync(path.join(b.state, "agent-folders")).some((n) => n.startsWith("index.json.damaged-")), how)
      // The list made anew is believed at the next start.
      b.problems = []
      await b.start()
      assert.ok(!b.problems.some((p) => p.what === "changed_outside"), how)
    } finally {
      b.close()
    }
  }
})

test("a missing index lists the folders that are there; wider rights are set right and the owner told; one a newer server wrote is set aside, and it goes on", async () => {
  const b = new Bench()
  try {
    await b.start()
    await b.add("Work")
    const file = path.join(b.state, "agent-folders", "index.json")
    fs.rmSync(file)
    fs.chmodSync(b.folder("Work"), 0o755)
    const folder = b.folder("Work")
    await b.start()
    assert.deepEqual(b.list.accounts.map((a) => a.name).sort(), ["Added 1", "Usual"])
    assert.equal(fs.statSync(folder).mode & 0o777, 0o700)
    assert.ok(b.notices.some((n) => n.kind === "permissions_tightened"))
    const newer = JSON.stringify({ format: 2, whatever: true })
    fs.writeFileSync(file, newer)
    await b.start()
    assert.deepEqual(b.list.accounts.map((a) => a.name).sort(), ["Added 1", "Usual"])
    assert.ok(b.notices.some((n) => n.kind === "set_aside"))
    const aside = fs.readdirSync(path.dirname(file)).find((n) => n.startsWith("index.json."))!
    assert.equal(fs.readFileSync(path.join(path.dirname(file), aside), "utf8"), newer)
  } finally {
    b.close()
  }
})

test("a folder deleted by hand: the account is not known and says so, the agent isn't started there, and it can be taken off the list", async () => {
  const b = new Bench()
  try {
    await b.start()
    await b.add("Work")
    const gone = b.folder("Work")
    fs.rmSync(gone, { recursive: true })
    await b.s.look("claude_code", true)
    const a = b.list.accounts.find((x) => x.name === "Work")!
    assert.deepEqual([a.state, a.says, a.whose], ["not_known", "Its folder can't be read.", undefined])
    assert.equal(has(await b.use("Work"), "refused"), "invalid")
    assert.equal(has(await b.s.signIn({ agent: "claude_code", where: { kind: "account", accountId: a.accountId } }, said), "refused"), "gone")
    assert.deepEqual(has(await b.remove("Work"), "ok"), { done: true, already: false })
    assert.deepEqual(b.agent.signedOut, [])
    assert.ok(!fs.existsSync(gone))
  } finally {
    b.close()
  }
})

test("an account is removed and chosen in the same moment: whichever came first is done and the other isn't; one that a session took up during its sign-out stays in the list", async () => {
  const b = new Bench()
  try {
    await b.start()
    await b.add("Work")
    const id = b.id("Work")
    const [removed, used] = await Promise.all([b.remove("Work"), b.use("Work")])
    const inUse = b.s.inUseId("claude_code") === id
    const listed = b.list.accounts.some((a) => a.accountId === id)
    assert.equal(inUse && !listed, false, "never one in use that isn't on the list")
    assert.equal("ok" in removed, !listed, JSON.stringify([removed, used]))
    assert.equal("ok" in used, inUse)
    await b.add("Third")
    b.agent.before = (what) => {
      if (what === "sign_out") b.running[b.id("Third")] = 1
    }
    assert.equal(has(await b.remove("Third"), "refused"), "busy")
    assert.ok(b.list.accounts.some((a) => a.name === "Third"))
  } finally {
    b.close()
  }
})

test("an answer that comes late doesn't take the place of a newer one", async () => {
  const b = new Bench()
  try {
    await b.start()
    let goAhead = (): void => {}
    let first = true
    b.agent.before = (what) => {
      if (what !== "ask" || !first) return
      first = false
      b.agent.silent.add(b.agent.usualFolder)
      return new Promise<void>((r) => (goAhead = r))
    }
    const slow = b.s.signIn({ agent: "claude_code", where: { kind: "account", accountId: b.usualId } }, notSaid)
    await until(() => !first, 30_000)
    b.agent.silent.clear()
    await b.s.signIn({ agent: "claude_code", where: { kind: "account", accountId: b.usualId } }, notSaid)
    b.agent.silent.add(b.agent.usualFolder)
    goAhead()
    await slow
    assert.equal(b.list.accounts[0]!.state, "signed_in")
  } finally {
    b.close()
  }
})

test("asked at most every ten seconds, and by itself each hour", async () => {
  const b = new Bench()
  try {
    await b.start()
    let asked = 0
    b.agent.before = (w) => void (w === "ask" && asked++)
    await b.s.look()
    assert.equal(asked, 0)
    await b.time.advance(10_001)
    await b.s.look()
    assert.equal(asked, 1)
    b.s.start()
    await b.time.advance(3_600_000 + 10)
    await until(() => asked >= 2, 30_000)
  } finally {
    b.close()
  }
})

test("TS-15: where the agent's answer is read, any shape of address is masked at once and nothing else of the answer is kept", () => {
  assert.equal(covered("priya@orchard.example"), "p…a@orchard.example")
  for (const [e, c] of [["ab@x.example", "…@x.example"], ["abc@x.example", "a…@x.example"], ["+a b@x", undefined], ["a@b@c", undefined], [7, undefined], ["\u202ea-_@x.example", "…@x.example"]] as const) assert.equal(covered(e), c)
  assert.deepEqual(readAnswer('{"loggedIn":true,"authMethod":"claude.ai","email":"priya@orchard.example","orgId":"o","orgName":"Orchard","subscriptionType":"max"}'), { kind: "signed_in", whose: "p…a@orchard.example", plan: "Max" })
  assert.deepEqual(readAnswer('{"loggedIn":false,"email":"priya@orchard.example"}'), { kind: "signed_out" })
  assert.equal(readAnswer("Not logged in"), undefined)
})

test("DESIGN §10.5: a long-lived sign-in in the server's own environment reaches no agent, and its value is never looked at", () => {
  const env = { PATH: "/bin", get CLAUDE_CODE_OAUTH_TOKEN(): string { throw new Error("its value was looked at") } } as unknown as NodeJS.ProcessEnv
  const out = ownSignInEnv(env)
  assert.equal(out.PATH, "/bin")
  assert.ok("CLAUDE_CODE_OAUTH_TOKEN" in out && out.CLAUDE_CODE_OAUTH_TOKEN === undefined, "named as absent")
})

test("LISTS 14: a server started from inside a session doesn't tell the agents it asks that they are that session's", () => {
  const out = ownSignInEnv({ PATH: "/bin", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s", NEBRIO_BERTH: "b", TMUX: "/t", LANG: "C.UTF-8" })
  assert.deepEqual(Object.entries(out).filter(([, v]) => v !== undefined), [["PATH", "/bin"], ["LANG", "C.UTF-8"]])
})
