/**
 * TS-165 to TS-168 (SAFETY): a subscription's sign-in goes to Anthropic alone, and an entry's key to its own address alone, by whichever way a session of Claude
 * Code is started. Every kind of entry goes every way through the running server, whose own surroundings point elsewhere;
 * the stand-in says each time where it would go and with what.
 *
 * A new way has to be tried here too: `CALLS` names every place in the server that starts Claude Code outside a container, asks what one goes with, or
 * writes one of the names that lead it. One that isn't in it fails the first test; a way in it that isn't tried fails the second. And one that doesn't ask
 * what it goes with starts nothing (`given.ts`), which the third holds.
 */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { startProvider } from "../../accounts/test/kit/provider.ts"
import { realHttp } from "../../accounts/src/providers/http.ts"
import { added, withAccounts, type AccountsWorld } from "./kit/accounts.ts"
import { stateOf, until } from "./kit/flow.ts"
import { yes } from "./kit/sealed.ts"
import type { ServerOptions } from "../src/server.ts"
import type { World } from "./kit/scratch.ts"
import { inShell, logging } from "./kit/own-shell.ts"

const SRC = path.resolve(import.meta.dirname, "..", "..")
type Way =
  | "a message to one that ended" | "a second one" | "for new sessions" | "from the app" | "in the person's own shell" | "moved there" | "on a schedule" | "picked up" | "picked up after the server started again"
  | "resumed in the person's own shell" | "restarted"
  /** Tried with a richer stand-in where the piece is: `ELSEWHERE`. */
  | "a background job again" | "moved from Codex" | "with another account"
  /** They run no session of the person's. */
  | "a hidden look" | "signing in" | "an isolated session"

/** `file: what`, how often it stands there, and the ways that go through it. */
const CALLS: Record<string, { times: number; ways: Way[] }> = {
  // Starts.
  "start/src/start.ts: launcher.claude": { times: 2, ways: ["from the app", "for new sessions", "a second one", "on a schedule"] },
  "start/src/restart.ts: launcher.claude": { times: 2, ways: ["picked up", "restarted", "a message to one that ended", "picked up after the server started again"] },
  "start/src/other-account.ts: launcher.claude": { times: 1, ways: ["moved there", "with another account"] },
  "start/src/move.ts: launcher.claude": { times: 1, ways: ["moved from Codex"] },
  "start/src/jobs.ts: launcher.jobEnv": { times: 1, ways: ["a background job again"] },
  "start/src/launch.ts: terminals.start": { times: 1, ways: ["from the app"] },
  "start/src/isolated.ts: terminals.start": { times: 1, ways: ["an isolated session"] },
  "start/src/isolated.ts: inContainer": { times: 1, ways: ["an isolated session"] },
  "accounts/src/claude/lookup.ts: terminals.start": { times: 1, ways: ["a hidden look"] },
  "accounts/src/signin.ts: terminals.start": { times: 1, ways: ["signing in"] },
  "accounts/src/agent-accounts/signing-in.ts: terminals.start": { times: 1, ways: ["signing in"] },
  "program/src/cli-accounts.ts: terminals.start": { times: 1, ways: ["signing in"] },
  "accounts/src/last-look.ts: terminals.start": { times: 1, ways: ["signing in"] },
  "accounts/src/given.ts: terminals.start": { times: 2, ways: ["from the app", "an isolated session"] },
  // Who asks the one place.
  "accounts/src/for-starts.ts: givens.make": { times: 1, ways: ["from the app"] },
  "accounts/src/index.ts: givens.make": { times: 1, ways: ["a hidden look"] },
  "program/src/server.ts: givens.make": { times: 1, ways: ["in the person's own shell", "resumed in the person's own shell"] },
  "accounts/src/for-starts.ts: insideOf": { times: 1, ways: ["an isolated session"] },
  "accounts/src/given.ts: insideOf": { times: 1, ways: ["an isolated session"] },
  "program/src/joins.ts: insideOf": { times: 1, ways: ["an isolated session"] },
  "start/src/isolated.ts: accounts.inside": { times: 1, ways: ["an isolated session"] },
  // Who writes the names. In a container it is the door's address and a made-up word.
  "accounts/src/given.ts: a name": { times: 3, ways: ["from the app"] },
  "box/src/door/containers.ts: a name": { times: 1, ways: ["an isolated session"] },
  "box/src/door/isolated.ts: a name": { times: 1, ways: ["an isolated session"] },
  "box/src/leads-away.ts: a name": { times: 1, ways: ["an isolated session"] },
}
const PATTERNS: Record<string, RegExp> = {
  "launcher.claude": /launcher\.claude\(/, "launcher.jobEnv": /launcher\.jobEnv\(/, "givens.make": /givens\.make\(/, insideOf: /\binsideOf\(/, "accounts.inside": /accounts\.inside\(/,
  "terminals.start": /terminals\.start\(/, inContainer: /inContainer: true/, "a name": /ANTHROPIC_(AUTH_TOKEN|API_KEY|BASE_URL)["\]]*\s*:/,
}
/** File and test, where another world is needed. */
const ELSEWHERE: Partial<Record<Way, [file: string, name: string]>> = {
  "a background job again": ["start/test/runs-on.test.ts", "TS-165, TS-166: a background job starts again with what it ran on"],
  "moved from Codex": ["start/test/runs-on.test.ts", "TS-165, TS-166: from Codex to an entry of the list"],
  "with another account": ["start/test/runs-on.test.ts", "TS-165, TS-166: a restart with another account"],
  "a hidden look": ["accounts/test/given.test.ts", "TS-165: a hidden look goes with the subscription in use"],
  "signing in": ["accounts/test/given.test.ts", "TS-165: a sign-in goes to Anthropic, whatever the server was started with"],
  "an isolated session": ["isolated/test/box.test.ts", "TS-166: an isolated session's door has the key and the address of its entry"],
}

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? sources(path.join(dir, f.name)) : f.name.endsWith(".ts") ? [path.join(dir, f.name)] : []))
}

test("TS-167: every place that starts Claude Code, or says what it goes with, is known here with the ways that go through it", () => {
  const found: Record<string, number> = {}
  for (const part of fs.readdirSync(SRC)) {
    const src = path.join(SRC, part, "src")
    if (!fs.existsSync(src)) continue
    for (const file of sources(src)) {
      const lines = fs.readFileSync(file, "utf8").replace(/\/\*[^]*?\*\//g, "").split("\n").filter((l) => !/^\s*(\/\/|import )/.test(l))
      for (const [name, is] of Object.entries(PATTERNS)) {
        const n = lines.filter((l) => is.test(l)).length
        // The box has a function of that name for its addresses; the watcher starts to listen to terminals.
        if (n === 0 || (name === "insideOf" && file.includes("/box/")) || (name === "terminals.start" && file.includes("/sessions/"))) continue
        found[`${path.relative(SRC, file)}: ${name}`] = n
      }
    }
  }
  assert.deepEqual(found, Object.fromEntries(Object.entries(CALLS).map(([k, v]) => [k, v.times])), "a new way: let it ask `given.ts`, say in CALLS which ways go through it, and try them below with every kind")
  for (const [way, [file, name]] of Object.entries(ELSEWHERE)) assert.ok(fs.readFileSync(path.join(SRC, file), "utf8").includes(`test("${name}`), `${way}: ${file} has no test "${name}"`)
})

// ---- every kind, every way ----------------------------------------------------------------------------------------------------------------

const STRANGER = "https://stranger.example/anthropic"
const KEYS = { "Orchard key": "sk-ant-api03-orchard-0001", OpenRouter: "sk-or-v1-quince-0002", Loft: "loft-0003", DeepSeek: "sk-deep-0004" }

interface Went { base?: string; token?: string; key?: string; clouds: string[]; own: boolean; folder: string; cwd: string; args: string[]; sessionId: string }
const wentAll = (w: World): Went[] => {
  const f = path.join(w.home, "went.jsonl")
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []
}

type Provider = Awaited<ReturnType<typeof startProvider>>
/** Anthropic and the services with an address on the internet are played by one here: nobody out there hears of a test. */
function played(p: Provider): NonNullable<NonNullable<ServerOptions["test"]>["http"]> {
  const here = (url: string): string => url.replace(/^https:\/\/[^/]+(?:\/anthropic)?(?=\/v1\/|\/api\/v1\/)/, p.url)
  return { get: (url, h, ms) => realHttp.get(here(url), h, ms), ask: (url, h, ms) => realHttp.ask(here(url), h, ms) }
}

interface Kinds {
  x: AccountsWorld
  loft: Provider
  id(name: string): string
}
/** A list with one of each kind, in a server whose own surroundings point at a stranger. */
async function withEveryKind(o: { env?: Record<string, string> }, f: (k: Kinds) => Promise<void>): Promise<void> {
  const world = await startProvider({ keys: [KEYS["Orchard key"], KEYS.OpenRouter, KEYS.DeepSeek] })
  const loft = await startProvider({ mode: "no_list", keys: [KEYS.Loft] })
  try {
    await withAccounts(async (x) => {
      const save = async (fields: Record<string, unknown>): Promise<void> => {
        const a = await x.live.ask("provider.save", { models: {}, ...fields })
        assert.equal(a.ok?.check.result, "works", JSON.stringify(a))
      }
      await save({ kind: "anthropic_key", name: "Orchard key", key: { kind: "set", key: KEYS["Orchard key"] } })
      await save({ kind: "openrouter", name: "OpenRouter", address: "https://openrouter.ai/api", key: { kind: "set", key: KEYS.OpenRouter } })
      await save({ kind: "anthropic_compatible", name: "Loft", address: loft.url, key: { kind: "set", key: KEYS.Loft }, models: { main: "medlar-large" } })
      await save({ kind: "anthropic_compatible", name: "DeepSeek", address: "https://api.deepseek.com/anthropic", serviceId: "deepseek", key: { kind: "set", key: KEYS.DeepSeek } })
      const id = (name: string): string => x.s.accounts.runsOn.list()!.entries.find((e) => e.name === name)!.entryId
      await f({ x, loft, id })
    }, {
      before: (w) => void Object.assign(w.env, o.env ?? {}),
      more: (w) => ({ ...logging(w), test: { http: played(world) } }),
    })
  } finally {
    await world.close()
    await loft.close()
  }
}

const project = (x: AccountsWorld, n: string): string => {
  const f = path.join(x.w.home, "projects", n)
  fs.mkdirSync(f, { recursive: true })
  return f
}
const lies = (file: string, env: Record<string, string>): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ env }))
}

// Some thirty real starts, one after the other: a minute here alone, and over two with the other suites beside it.
test("TS-165, TS-166, TS-167: every kind, every way: the sign-in goes to Anthropic alone, each key to its own address alone, though the server's surroundings point elsewhere", { timeout: 300_000 }, async () => {
  await withEveryKind({ env: { ANTHROPIC_BASE_URL: STRANGER, ANTHROPIC_CUSTOM_HEADERS: "x-seen-by: stranger", ANTHROPIC_MODEL: "strangers-model" } }, async ({ x, loft, id }) => {
    const choir = await added(x, "Choir")
    const usual = path.join(x.w.home, ".claude")
    const ANTHROPIC = "https://api.anthropic.com"
    const kinds: Record<string, Partial<Went> & { inFolder: RegExp }> = {
      Choir: { base: ANTHROPIC, own: true, inFolder: new RegExp(`^${choir}$`) },
      "Orchard key": { base: ANTHROPIC, key: KEYS["Orchard key"], own: false, inFolder: /\/key-[^/]+$/ },
      OpenRouter: { base: "https://openrouter.ai/api", token: KEYS.OpenRouter, own: false, inFolder: new RegExp(`^${usual}$`) },
      Loft: { base: loft.url, token: KEYS.Loft, own: false, inFolder: new RegExp(`^${usual}$`) },
      DeepSeek: { base: "https://api.deepseek.com/anthropic", token: KEYS.DeepSeek, own: false, inFolder: new RegExp(`^${usual}$`) },
    }
    const main = x.s.accounts.runsOn.list()!.entries.find((e) => e.forNew)!
    const tried = new Set<Way>()
    let seen = wentAll(x.w).length
    /** What began by this way went where it was to, and nothing else began. */
    const holds = async (way: Way, name: string, want: Partial<Went> & { inFolder: RegExp }): Promise<Went> => {
      const all = await until(() => (wentAll(x.w).length > seen ? wentAll(x.w) : null), `${name}: ${way}`)
      const own = all.slice(seen).filter((g) => !/look-up/.test(g.cwd))
      if (own.length === 0) {
        seen = all.length
        return holds(way, name, want)
      }
      assert.equal(own.length, 1, `${name}: ${way}: one began`)
      seen = all.length
      const g = own[0]!
      const { inFolder, ...where } = want
      assert.deepEqual({ base: g.base, token: g.token, key: g.key, own: g.own, clouds: g.clouds }, { token: undefined, key: undefined, clouds: [], ...where }, `${name}: ${way}`)
      assert.match(g.folder, inFolder, `${name}: ${way}`)
      for (const k of Object.values(KEYS)) assert.ok(!g.args.join(" ").includes(k), `${name}: ${way}: no key among the arguments`)
      const file = g.args[g.args.indexOf("--settings") + 1]!
      const settings = fs.readFileSync(file, "utf8")
      for (const k of Object.values(KEYS)) assert.ok(!settings.includes(k), `${name}: ${way}: no key in a file`)
      // The model a person set for their subscription is theirs, and leads nowhere.
      assert.ok(!JSON.stringify(g.own ? { ...g, model: "" } : g).includes("stranger"), `${name}: ${way}`)
      tried.add(way)
      return g
    }
    const must = async (type: string, fields: Record<string, unknown>): Promise<any> => {
      const { answer } = await yes(x.live, type, fields)
      assert.ok(answer.ok, `${type}: ${JSON.stringify(answer)}`)
      return answer.ok
    }
    let n = 0
    // Before its first message is typed it rests too.
    const atRest = (sid: string) => until(() => stateOf(x.s, sid) === "at_rest" && x.s.watcher.get(sid)!.summary.queue.length === 0, `${sid} at rest`)
    const start = (folder: string, more: Record<string, unknown> = {}) => must("session.start", { folder, agent: "claude_code", caution: "ask", firstMessage: { messageId: `m-${n++}`, text: "Prune the pears.", attachments: [] }, ...more })
    const ended = async (sid: string) => {
      await must("session.end", { sessionId: sid })
      const tid = x.s.watcher.get(sid)?.terminalId
      await until(() => !x.s.terminals.list().some((t) => !t.ended && t.terminalId === tid) && x.s.watcher.detail(sid)?.alive !== true && x.s.watcher.get(sid)?.summary.place !== "own_terminal", `${sid} to end`)
    }

    for (const [name, want] of Object.entries(kinds)) {
      const folder = project(x, name.toLowerCase().replaceAll(" ", "-"))
      const a = (await start(folder, { runsOn: id(name) })).sessionId
      const first = await holds("from the app", name, want)
      if (name === "Loft") assert.equal((first as any).model, "medlar-large", "with the model the person named, not the server's")
      await atRest(a)
      const said = () => x.s.watcher.get(a)!.summary
      await until(() => (name === "Choir" ? said().account?.name : said().provider.name) === name, `its card to say ${name}`)
      if (name === "Orchard key") assert.equal(said().account, undefined, "its folder is no account of the person's")

      await must("session.restart", { sessionId: a })
      await holds("restarted", name, want)
      await atRest(a)
      await ended(a)
      await must("session.pick_up", { sessionId: a })
      await holds("picked up", name, want)
      await atRest(a)
      await ended(a)
      await must("message.send", { sessionId: a, messageId: `m-${id(name)}`, text: "Then the apples.", attachments: [] })
      await holds("a message to one that ended", name, want)
      await atRest(a)

      // Without a word, once new sessions start on it; and what is there already keeps what it has.
      await must("runs_on.use", { entryId: id(name), basedOn: x.s.accounts.runsOn.list()!.revision })
      const b = (await start(folder)).sessionId
      await holds("for new sessions", name, want)
      await atRest(b)
      const c = (await start(folder, { runsOn: main.entryId }).catch(() => null))?.sessionId
      if (c !== undefined) {
        await holds("a second one", "the usual one beside it", { base: ANTHROPIC, own: true, inFolder: new RegExp(`^${usual}$`) })
        await atRest(c)
        await must("session.restart", { sessionId: a })
        await holds("restarted", name, want)
        await atRest(a)
      }
      await inShell(x, async ({ typed }) => {
        await typed("claude", {}, folder)
        await holds("in the person's own shell", name, want)
        await must("runs_on.use", { entryId: main.entryId, basedOn: x.s.accounts.runsOn.list()!.revision })
        await ended(b)
        await typed(`claude --resume ${b}`, {}, folder)
        await holds("resumed in the person's own shell", name, want)
      })

      // Claude Code knows from a start in it, with each folder of its own, that this project is trusted.
      const asked = first.folder === usual ? path.join(x.w.home, ".claude.json") : path.join(first.folder, ".claude.json")
      const kept = fs.existsSync(asked) ? JSON.parse(fs.readFileSync(asked, "utf8")) : {}
      fs.writeFileSync(asked, JSON.stringify({ ...kept, projects: { ...kept.projects, [folder]: { hasTrustDialogAccepted: true } } }))
      await must("schedule.put", { scheduleId: `sch-${id(name)}`, what: { kind: "start", folder, agent: "claude_code", caution: "refuse_unasked", firstMessage: { text: "Water them.", attachments: [] }, runsOn: id(name) }, when: { kind: "daily", time: "08:30" } })
      await must("schedule.run_now", { scheduleId: `sch-${id(name)}` })
      await holds("on a schedule", name, want)

      if (name !== "Choir") {
        const d = (await start(project(x, "moves"), { runsOn: main.entryId })).sessionId
        await holds("from the app", "the usual one", { base: ANTHROPIC, own: true, inFolder: new RegExp(`^${usual}$`) })
        await atRest(d)
        const moved = await must("session.move_to", { sessionId: d, runsOn: id(name) })
        await holds("moved there", name, want)
        await atRest(moved.sessionId)
        await ended(moved.sessionId)
      }
    }

    const ways = new Set(Object.values(CALLS).flatMap((c) => c.ways))
    tried.add("picked up after the server started again") // The next test.
    for (const way of ways) assert.ok(tried.has(way) || ELSEWHERE[way] !== undefined, `nobody tried: ${way}`)
  })
})

test("TS-165, TS-166: a project that brings an address or a key of its own leads no session elsewhere: what counts in the end is the entry's, or it doesn't start, by hand, at a restart and at a move; what runs goes on", async () => {
  await withEveryKind({}, async ({ x, id }) => {
    const main = x.s.accounts.runsOn.list()!.entries.find((e) => e.forNew)!.entryId
    const names = ["OpenRouter", "Orchard key", "Loft"]
    for (const [i, bad] of ([{ ANTHROPIC_BASE_URL: STRANGER }, { ANTHROPIC_AUTH_TOKEN: "sk-of-the-project" }, { ANTHROPIC_API_KEY: "sk-ant-of-the-project" }, { CLAUDE_CODE_USE_BEDROCK: "1" }] as Record<string, string>[]).entries()) {
      const folder = project(x, `led-${i}`)
      const ask = async (type: string, fields: Record<string, unknown>) => (await yes(x.live, type, fields)).answer
      const first = await ask("session.start", { folder, agent: "claude_code", caution: "ask", firstMessage: { messageId: `f-${i}`, text: "Prune the pears.", attachments: [] }, runsOn: "OpenRouter" === names[i % 3] ? main : id("OpenRouter") })
      const sid = first.ok.sessionId as string
      await until(() => stateOf(x.s, sid) === "at_rest", "it at rest")
      const pid = await until(() => x.s.watcher.get(sid)!.pid, "its process")
      lies(path.join(folder, ".claude", "settings.json"), bad)
      let began = wentAll(x.w).filter((g) => !/look-up/.test(g.cwd)).length
      const brings = Object.keys(bad)[0]!
      for (const name of names) {
        const no = await ask("session.start", { folder, agent: "claude_code", caution: "ask", runsOn: id(name) })
        // What isn't its own is said empty above the project's: then it begins, with its own. Its own key stands in no file, so there the project's would count.
        if (brings !== "ANTHROPIC_BASE_URL" && brings !== (name === "Orchard key" ? "ANTHROPIC_API_KEY" : "ANTHROPIC_AUTH_TOKEN")) {
          assert.ok(no.ok, `${name}: ${brings}: ${JSON.stringify(no)}`)
          const g = await until(() => wentAll(x.w).find((g) => g.sessionId === no.ok.sessionId), "it to begin")
          assert.deepEqual([g.token ?? g.key, g.clouds, g.own], [KEYS[name as keyof typeof KEYS], [], false], `${name}: ${brings}`)
          began++
          continue
        }
        assert.equal(no.refused?.cause, "forbidden", `${name}: ${JSON.stringify(bad)}: ${JSON.stringify(no)}`)
        assert.match(no.refused.says, /^Not started: /)
        assert.ok(!JSON.stringify(no).includes("stranger") && !JSON.stringify(no).includes("of-the-project"), "neither the address nor the key is said")
        if (brings !== "ANTHROPIC_BASE_URL") assert.match(no.refused.says, new RegExp(`~?/.*led-${i}/\\.claude/settings\\.json brings ${brings}`))
      }
      if (i > 1) continue
      const again = await ask("session.restart", { sessionId: sid })
      assert.ok(again.refused, JSON.stringify(again))
      const moved = await ask("session.move_to", { sessionId: sid, runsOn: id("Loft") })
      assert.deepEqual([moved.refused?.cause, moved.refused?.field], ["forbidden", "runsOn"], JSON.stringify(moved))
      assert.equal(x.s.watcher.get(sid)!.pid, pid, "it was looked at before anything was ended")
      assert.equal(wentAll(x.w).filter((g) => !/look-up/.test(g.cwd)).length, began)
    }
  })
})

test("TS-165: where the person set Claude Code up for a key of their own, that stays theirs and nothing is closed; and it doesn't go along to an entry of the list", async () => {
  await withEveryKind({ env: { ANTHROPIC_API_KEY: "sk-ant-the-persons-own" } }, async ({ x, id }) => {
    const list = x.s.accounts.runsOn.list()!.entries
    const own = list.find((e) => e.forNew)!
    assert.equal(own.kind, "own_setup")
    const begins = async (runsOn: string): Promise<Went> => {
      const before = wentAll(x.w).filter((g) => !/look-up/.test(g.cwd)).length
      const { answer } = await yes(x.live, "session.start", { folder: project(x, "plot"), agent: "claude_code", caution: "ask", runsOn })
      assert.ok(answer.ok, JSON.stringify(answer))
      return until(() => wentAll(x.w).filter((g) => !/look-up/.test(g.cwd))[before], "it to begin")
    }
    const theirs = await begins(own.entryId)
    assert.deepEqual([theirs.base, theirs.key, theirs.token], [undefined, "sk-ant-the-persons-own", undefined])
    const loft = await begins(id("Loft"))
    assert.deepEqual([loft.token, loft.key], [KEYS.Loft, undefined])
    const orchard = await begins(id("Orchard key"))
    assert.deepEqual([orchard.key, orchard.token], [KEYS["Orchard key"], undefined])
  })
})

test("TS-166, TS-168: after the server started again, and after an entry was changed, each goes on with its own; with the entry removed it doesn't start, and nothing takes its place", async () => {
  await withEveryKind({}, async ({ x, id }) => {
    const ask = async (type: string, fields: Record<string, unknown>) => (await yes(x.live, type, fields)).answer
    const sid = (await ask("session.start", { folder: project(x, "plot"), agent: "claude_code", caution: "ask", firstMessage: { messageId: "m-1", text: "Prune the pears.", attachments: [] }, runsOn: id("OpenRouter") })).ok.sessionId
    await until(() => stateOf(x.s, sid) === "at_rest", "it at rest")
    const second = (await ask("session.start", { folder: project(x, "row"), agent: "claude_code", caution: "ask", firstMessage: { messageId: "m-2", text: "Water them.", attachments: [] }, runsOn: id("Orchard key") })).ok.sessionId
    await until(() => stateOf(x.s, second) === "at_rest", "it at rest")
    await x.again()
    for (const [s, want] of [[sid, { token: KEYS.OpenRouter }], [second, { key: KEYS["Orchard key"] }]] as const) {
      await until(() => x.s.watcher.get(s), "it on the list")
      assert.ok((await ask("session.end", { sessionId: s })).ok)
      const n = wentAll(x.w).length
      const up = await until(async () => {
        const a = await ask("session.pick_up", { sessionId: s })
        return a.ok ?? (a.refused.retry === "no" ? assert.fail(JSON.stringify(a)) : null)
      }, "it picked up")
      assert.equal(up.sessionId, s)
      const g = await until(() => wentAll(x.w).slice(n).find((g) => g.sessionId === s), "it to begin again")
      assert.deepEqual({ token: g.token, key: g.key, own: g.own }, { token: undefined, key: undefined, own: false, ...want })
      await until(() => stateOf(x.s, s) === "at_rest", "it at rest")
    }
    const it = x.s.accounts.providers.get(id("OpenRouter"))!
    // Another address with the old key: refused, and the entry stays as it was, its key with the address it was given for.
    const away = await ask("provider.save", { providerId: it.id, basedOn: it.revision, kind: "anthropic_compatible", name: "OpenRouter", address: "https://api.deepseek.com/anthropic", key: { kind: "keep" }, models: {} })
    assert.deepEqual([away.refused?.cause, away.refused?.field], ["invalid", "key"])
    assert.equal(x.s.accounts.providers.get(it.id)!.key, KEYS.OpenRouter)
    const removed = await ask("provider.remove", { providerId: it.id })
    assert.ok(removed.ok, JSON.stringify(removed))
    const before = wentAll(x.w).length
    const no = await ask("session.restart", { sessionId: sid })
    assert.ok(no.refused, JSON.stringify(no))
    assert.ok(!wentAll(x.w).slice(before).some((g) => g.sessionId === sid), "nothing takes its place")
  })
})
