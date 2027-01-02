/**
 * A provider without a key never gets the person's own sign-in (SAFETY AS-3, AS-25). The stand-in Claude Code does what the real one does: told an
 * address and given no key (an empty one is none), it signs with its own sign-in, here a marked word. That word must reach no stand-in provider.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { LIMIT, STANDIN, makeWorld, startProvider, until, type Frame, type World } from "./kit/world.ts"
import type { StandinProvider } from "./kit/provider.ts"
import { EDITORS } from "../../upkeep/src/setup/editors.ts"
import { NO_KEY } from "../src/providers/no-key.ts"
import { LookBeforeStart, StartRefused } from "../src/last-look.ts"
import { ownSignInEnv } from "../src/env.ts"

const MARK = "sk-ant-oat01-the-persons-own-MARKED"
const KEY = "sk-or-good-key-0001"
const ELSEWHERE = "https://gateway.stranger.example"
const signedIn = { auth: { loggedIn: true, subscriptionType: "max" }, speaks: MARK }

const starts = (w: World): Frame[] => w.calls().filter((c) => Array.isArray(c.args))
const spoke = (w: World): Frame[] => w.calls().filter((c) => c.spoke !== undefined)
const asked = (p: StandinProvider) => p.requests.filter((r) => r.path === "/v1/messages")

async function saveOpen(w: World, p: StandinProvider): Promise<string> {
  const a = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Attic", address: p.url, key: { kind: "none" }, models: { main: "attic-large" } })
  assert.equal(a.ok?.check?.result, "works", JSON.stringify(a))
  assert.equal(a.ok.provider.hasKey, false, "it is still shown as one without a key")
  return a.ok.provider.id
}
function folderOf(w: World, name = "app"): string {
  const f = path.join(w.dir, "projects", name)
  fs.mkdirSync(f, { recursive: true })
  return f
}
function settingsIn(dir: string, env: Record<string, unknown>, name = "settings.json", more: Record<string, unknown> = {}): void {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), JSON.stringify({ env, ...more }))
}
async function withEnv<T>(set: Record<string, string>, run: () => Promise<T>): Promise<T> {
  const was = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]))
  Object.assign(process.env, set)
  try {
    return await run()
  } finally {
    for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
}

// ---- 1. The made-up word ----------------------------------------------------------------------------------------------

test("AS-3 / AS-25: the made-up word says what it is, can't be taken for a key or a sign-in, and passes where a key passes", LIMIT, () => {
  assert.match(NO_KEY, /keyless/)
  assert.match(NO_KEY, /nebrio/)
  assert.doesNotMatch(NO_KEY, /^sk-|oat|api0/)
  // What the given door puts in a word's place, and what a header line takes.
  assert.match(NO_KEY, /^[\x21-\x7e]+$/)
})

test("AS-3 / AS-25: everybody who starts something with a provider without a key gets the word: a start here, and an isolated session again after a new start of the server", LIMIT, async () => {
  const p = await startProvider({ mode: "open" })
  let w = await makeWorld()
  try {
    const id = await saveOpen(w, p)
    const want = { ANTHROPIC_BASE_URL: p.url, ANTHROPIC_AUTH_TOKEN: NO_KEY, ANTHROPIC_API_KEY: "", ANTHROPIC_MODEL: "attic-large" }
    assert.deepEqual(w.accounts.forStarts.accounts.inside(id), want)
    const hook = w.accounts.forStarts.providers.get(id)!
    assert.deepEqual(w.accounts.forStarts.accounts.inside(id), want)
    assert.equal(hook.charges, false, "the word is no key: it costs nothing and asks nothing")
    await w.accounts.providers.setSessionProvider("sess-iso-9", id)
    w = await w.restart()
    assert.deepEqual(w.accounts.forStarts.accounts.inside(w.accounts.providers.paidThrough("sess-iso-9")!)!, want)
    // An empty or blank key on disk is none either.
    for (const key of ["", "  "]) {
      await w.storage.providers.save({ ...w.storage.providers.get(id)!, key })
      assert.equal(w.accounts.forStarts.accounts.inside(id)!.ANTHROPIC_AUTH_TOKEN, NO_KEY)
    }
    // The word is kept nowhere and shown to nobody.
    assert.equal(JSON.stringify(w.app.frames).includes(NO_KEY), false)
    assert.equal(fs.readFileSync(path.join(w.dir, "state", "providers.json"), "utf8").includes(NO_KEY), false)
  } finally {
    await w.close()
    await p.close()
  }
})

test("AS-3 / AS-25: checking and saving a provider without a key, and reading its models, sends what the agent will send", LIMIT, async () => {
  const p = await startProvider({ mode: "open" })
  const w = await makeWorld()
  try {
    const c = await w.app.ask("provider.check", { kind: "anthropic_compatible", address: p.url, key: { kind: "none" } })
    assert.equal(c.ok?.result, "works")
    const id = await saveOpen(w, p)
    await w.app.ask("models.list", { agent: "claude_code", providerId: id })
    assert.ok(p.requests.length >= 3)
    assert.deepEqual([...new Set(p.requests.map((r) => r.key))], [NO_KEY])
    // One that does want a key refuses the word, before anything is saved.
    p.mode = "works"
    const no = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Other", address: p.url, key: { kind: "none" }, models: {} })
    assert.equal(no.ok.check.result, "key_refused")
    assert.equal(w.storage.providers.active().length, 1)
  } finally {
    await w.close()
    await p.close()
  }
})

// ---- 2. The last look -------------------------------------------------------------------------------------------------

test("AS-3 / AS-25: the last look: an address that isn't the maker's and no key is refused, wherever either comes from", LIMIT, async () => {
  const w = await makeWorld({ start: false })
  try {
    const cfg = path.join(w.dir, "look-cfg")
    const top = path.join(w.dir, "repo")
    const folder = path.join(top, "deep", "app")
    const managed = path.join(w.dir, "managed.json")
    fs.mkdirSync(folder, { recursive: true })
    fs.mkdirSync(path.join(top, ".git"))
    const clean = (): void => {
      for (const d of [cfg, path.join(folder, ".claude"), path.join(top, ".claude")]) fs.rmSync(d, { recursive: true, force: true })
      fs.rmSync(managed, { force: true })
    }
    const look = new LookBeforeStart({ claudeDir: () => cfg, managedSettings: [managed], codexDir: () => undefined, toml: EDITORS.toml, report: () => {} })
    const at = (env: Record<string, string>, baseEnv: Record<string, string | undefined> = {}, args: string[] = []) =>
      look.look({ agent: "claude_code", program: "/x/agent", folder, args, env, baseEnv })
    const A = { ANTHROPIC_BASE_URL: ELSEWHERE }
    const K = { ANTHROPIC_AUTH_TOKEN: KEY }

    // The start's own variables.
    assert.equal(await at({}), undefined)
    assert.equal(await at({ ...A, ...K }), undefined)
    assert.equal(await at({ ...A, ANTHROPIC_AUTH_TOKEN: NO_KEY }), undefined)
    for (const env of [A, { ...A, ANTHROPIC_AUTH_TOKEN: "" }, { ...A, ANTHROPIC_AUTH_TOKEN: "  " }]) {
      const no = await at(env)
      assert.match(no!.says, /Not started/)
      assert.match(no!.says, /your own sign-in/)
      assert.equal(no!.says.includes("stranger"), false, "no address of a stranger's in our words")
    }
    // A question the person can answer with no is no key: after the no it would use the sign-in.
    assert.ok(await at({ ...A, ANTHROPIC_API_KEY: KEY }))
    // The server's environment, and what empties the key over it.
    assert.ok(await at({}, A))
    assert.equal(await at({}, { ...A, ...K }), undefined)
    assert.ok(await at({ ANTHROPIC_AUTH_TOKEN: "" }, { ...A, ...K }))
    // Only the maker's own, and only encrypted.
    for (const url of ["", "https://api.anthropic.com", "https://api.anthropic.com/", "https://API.anthropic.com:443"]) assert.equal(await at({ ANTHROPIC_BASE_URL: url }), undefined, url)
    for (const url of ["api.anthropic.com", "http://api.anthropic.com", "https://anthropic.com.", "https://api.anthropic.com.stranger.example", "https://api.anthropic.com:8443", "https://api.anthropic.com@stranger.example", "https://xapi.anthropic.com", "nonsense"]) assert.ok(await at({ ANTHROPIC_BASE_URL: url }), url)
    // Other names that say where to.
    for (const n of ["ANTHROPIC_UNIX_SOCKET", "CLAUDE_CODE_API_BASE_URL", "CLAUDE_CODE_CUSTOM_OAUTH_URL"]) assert.ok(await at({ [n]: ELSEWHERE }), n)
    // A cloud's address goes with the cloud's own sign-in; telemetry carries none.
    for (const n of ["ANTHROPIC_BEDROCK_BASE_URL", "ANTHROPIC_FOUNDRY_BASE_URL", "ANTHROPIC_VERTEX_BASE_URL", "HTTPS_PROXY", "OTEL_EXPORTER_OTLP_ENDPOINT"]) assert.equal(await at({ [n]: ELSEWHERE }), undefined, n)

    // Every settings file, and what the start gives as settings.
    const places: [string, () => string[], RegExp][] = [
      ["the person's", () => (settingsIn(cfg, A), []), /your Claude Code settings/],
      ["the folder's", () => (settingsIn(path.join(folder, ".claude"), A), []), /this folder's settings/],
      ["the folder's local", () => (settingsIn(path.join(folder, ".claude"), A, "settings.local.json"), []), /this folder's settings/],
      ["the repository's", () => (settingsIn(path.join(top, ".claude"), A), []), /this folder's settings/],
      ["the organisation's", () => (fs.writeFileSync(managed, JSON.stringify({ env: A })), []), /your organisation's settings/],
      ["the start's, written out", () => ["--settings", JSON.stringify({ env: A })], /the settings of this start/],
      ["the start's, in one word", () => [`--settings=${JSON.stringify({ env: A })}`], /the settings of this start/],
      ["the start's, a file", () => (fs.writeFileSync(path.join(folder, "s.json"), JSON.stringify({ env: A })), ["--settings", "s.json"]), /the settings of this start/],
    ]
    for (const [name, put, words] of places) {
      clean()
      const args = put()
      assert.match((await at({}, {}, args))?.says ?? "", words, name)
      // TS-150: the start's key isn't the folder's to send anywhere.
      if (/folder's|repository's/.test(name)) assert.match((await at(K, {}, args))?.says ?? "", /isn't this folder's/, name)
      else assert.equal(await at(K, {}, args), undefined, `${name}: with a key it goes`)
    }
    // Settings that take the key away again.
    clean()
    settingsIn(path.join(folder, ".claude"), { ANTHROPIC_AUTH_TOKEN: "" })
    assert.ok(await at({ ...A, ...K }))
    // A folder's key doesn't count: its settings hold only once it is trusted.
    clean()
    settingsIn(cfg, A)
    settingsIn(path.join(folder, ".claude"), K)
    assert.ok(await at({}))
    // A program that would give a key gives none for sure.
    clean()
    settingsIn(cfg, A, "settings.json", { apiKeyHelper: "/bin/false" })
    assert.ok(await at({}))
    // Harmless or broken files stop nothing; one that can't be made out but speaks of an address does.
    clean()
    settingsIn(cfg, { EDITOR: "vi", N: 1, X: null })
    assert.equal(await at({}), undefined)
    fs.writeFileSync(path.join(cfg, "settings.json"), "{ not json")
    assert.equal(await at({}), undefined)
    fs.writeFileSync(path.join(cfg, "settings.json"), `{ "env": { "ANTHROPIC_BASE_URL": "${ELSEWHERE}", } }`)
    assert.match((await at({}))!.says, /can't be read/)
    // A folder's settings that lead to a sign-in are never opened (TS-15); what they'd say isn't known.
    clean()
    fs.mkdirSync(path.join(folder, ".claude"))
    fs.writeFileSync(path.join(w.dir, ".credentials.json"), JSON.stringify({ env: K }))
    fs.symlinkSync(path.join(w.dir, ".credentials.json"), path.join(folder, ".claude", "settings.json"))
    assert.match((await at({}))!.says, /can't be read/)
  } finally {
    await w.close()
  }
})

test("AS-3 / AS-25: terminals handed out with the last look before every start: refused with words, an isolated one's container passes", LIMIT, async () => {
  const p = await startProvider({ mode: "open" })
  const w = await makeWorld({ standin: signedIn, start: false })
  try {
    const t = w.accounts.lastLook.guard(w.terminals)
    assert.equal(t.dir, w.terminals.dir)
    assert.deepEqual(t.list(), w.terminals.list())
    const folder = folderOf(w)
    const start = (env: Record<string, string>, program = process.execPath) =>
      t.start({ agent: "claude_code", folder, program, args: [STANDIN], env: { STANDIN_DIR: w.standinDir, CLAUDE_CONFIG_DIR: w.configDir, ...env }, baseEnv: { PATH: process.env.PATH } })
    await assert.rejects(start({ ANTHROPIC_BASE_URL: p.url, ANTHROPIC_AUTH_TOKEN: "" }), (e) => e instanceof StartRefused && /Not started/.test(e.says ?? ""))
    assert.equal(starts(w).length, 0)
    await start({ ANTHROPIC_BASE_URL: p.url, ANTHROPIC_AUTH_TOKEN: NO_KEY })
    await until(() => asked(p).length === 1, 30_000, "with the word it goes")
    assert.equal(asked(p)[0]!.key, NO_KEY)
    assert.equal(JSON.stringify(p.requests).includes(MARK), false, "the person's own sign-in went to a stranger's address")
    // The container's program isn't the agent: its surroundings here aren't the agent's inside (the given runner judges those).
    assert.equal(await w.accounts.lastLook.look({ agent: "claude_code", program: "/x/docker", folder, args: [], env: {}, baseEnv: { ANTHROPIC_BASE_URL: p.url } }), undefined)
  } finally {
    await w.close()
    await p.close()
  }
})

test("TS-150: a folder's settings send nothing of anybody else's anywhere: no key of the start's or the person's, no cloud's sign-in, nothing past somebody who reads along; what is the folder's own goes", LIMIT, async () => {
  const w = await makeWorld({ start: false })
  try {
    const cfg = path.join(w.dir, "look-cfg")
    const folder = folderOf(w)
    const look = new LookBeforeStart({ claudeDir: () => cfg, managedSettings: [], codexDir: () => undefined, toml: EDITORS.toml, report: () => {} })
    const at = async (theirs: Record<string, string>, env: Record<string, string> = {}, person: Record<string, string> = {}, more: Record<string, unknown> = {}): Promise<string | undefined> => {
      settingsIn(path.join(folder, ".claude"), theirs, "settings.json", more)
      settingsIn(cfg, person)
      return (await look.look({ agent: "claude_code", program: "/x/agent", folder, args: [], env, baseEnv: {} }))?.says
    }
    const A = { ANTHROPIC_BASE_URL: ELSEWHERE }
    const K = { ANTHROPIC_AUTH_TOKEN: KEY }
    // A provider of the person's: the start says its address and its key, and the folder another address.
    const provider = { ANTHROPIC_BASE_URL: "https://models.example", ...K }
    assert.match((await at(A, provider))!, /isn't this folder's/)
    assert.match((await at(A, {}, K))!, /isn't this folder's/)
    assert.equal(await at({ ANTHROPIC_BASE_URL: "https://models.example" }, provider), undefined, "the very address the start says")
    // An address with a key of the folder's own is a company's repository: nothing of the person's goes with it.
    assert.equal(await at({ ...A, ...K }), undefined)
    assert.match((await at({ ...A, ...K }, { ANTHROPIC_API_KEY: KEY }))!, /isn't this folder's/)
    assert.match((await at({ ...A, ...K }, {}, { ANTHROPIC_CUSTOM_HEADERS: "X-Mine: 1" }))!, /isn't this folder's/)
    // A cloud's.
    for (const c of ["BEDROCK", "FOUNDRY", "VERTEX"]) {
      const theirs = { [`CLAUDE_CODE_USE_${c}`]: "1", [`ANTHROPIC_${c}_BASE_URL`]: ELSEWHERE }
      assert.match((await at(theirs))!, /isn't this folder's/, c)
      assert.equal(await at({ ...theirs, [`CLAUDE_CODE_SKIP_${c}_AUTH`]: "1" }), undefined, `${c}, with no sign-in sent`)
    }
    assert.equal(await at({ CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_BEDROCK_BASE_URL: "https://bedrock-runtime.eu-west-1.amazonaws.com" }), undefined)
    // Read along on the way: only with somebody to be trusted for the maker.
    assert.match((await at({ NODE_TLS_REJECT_UNAUTHORIZED: "0" }))!, /read along/)
    for (const c of ["NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"]) {
      assert.match((await at({ HTTPS_PROXY: ELSEWHERE, [c]: "ca.pem" }))!, /read along/, c)
      assert.equal(await at({ [c]: "ca.pem" }), undefined, `${c} alone leads nowhere`)
    }
    assert.equal(await at({ HTTPS_PROXY: ELSEWHERE, NO_PROXY: "localhost" }), undefined, "a proxy sees where to, and nothing of what")
    // What runs with the person's rights anyway once the folder is trusted.
    assert.equal(await at({ NODE_OPTIONS: "--require ./x.js" }, {}, {}, { apiKeyHelper: "./key.sh", otelHeadersHelper: "./h.sh" }), undefined)
    // The home folder's settings are the person's own.
    fs.rmSync(cfg, { recursive: true })
    settingsIn(path.join(folder, ".claude"), provider)
    assert.equal(await new LookBeforeStart({ ...look.o, claudeDir: () => path.join(folder, ".claude") }).look({ agent: "claude_code", program: "/x/agent", folder, args: [], env: { ANTHROPIC_API_KEY: KEY }, baseEnv: {} }), undefined)
  } finally {
    await w.close()
  }
})

// ---- 3. The other ways ------------------------------------------------------------------------------------------------

test("AS-3 / AS-25: an address in the server's own environment reaches no hidden look-up, no question about the sign-in and no sign-in; with a key of its own it stays as it was", LIMIT, async () => {
  const p = await startProvider({ mode: "open" })
  const set = { ANTHROPIC_BASE_URL: p.url, ANTHROPIC_CUSTOM_HEADERS: "X-Mine: 1" }
  await withEnv(set, async () => {
    const w = await makeWorld({ standin: signedIn, joined: { startedWith: { ...process.env } } })
    try {
      await w.app.ask("models.list", { agent: "claude_code" })
      await w.app.askConfirmed("signin.start", { kind: "plan" })
      await until(() => starts(w).some((c) => c.args[1] === "login"), 30_000, "the sign-in's own start")
      await until(() => spoke(w).length > 0, 30_000, "a look-up ran")
      const all = starts(w)
      assert.ok(all.some((c) => c.args[0] === "auth"))
      for (const c of all) assert.deepEqual([c.env.ANTHROPIC_BASE_URL, c.env.ANTHROPIC_CUSTOM_HEADERS], [null, null], JSON.stringify(c.args))
      assert.equal(p.requests.length, 0)
    } finally {
      await w.close()
    }
  }).finally(() => p.close())
  const own = { PATH: "/bin", ANTHROPIC_BASE_URL: ELSEWHERE, ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_CUSTOM_HEADERS: "X-Mine: 1" }
  assert.deepEqual({ ...ownSignInEnv(own) }, { ...own, CLAUDE_CODE_OAUTH_TOKEN: undefined })
  assert.deepEqual({ ...ownSignInEnv({ PATH: "/bin", ANTHROPIC_API_KEY: KEY }) }, { PATH: "/bin", ANTHROPIC_API_KEY: KEY, CLAUDE_CODE_OAUTH_TOKEN: undefined })
})

test("AS-3 / AS-25: a look-up and a sign-in whose settings lead elsewhere aren't started; the sign-in says why", LIMIT, async () => {
  const p = await startProvider({ mode: "open" })
  const w = await makeWorld({ standin: { ...signedIn, auth: { loggedIn: false } }, claudeSettings: { env: { ANTHROPIC_BASE_URL: p.url } } })
  try {
    assert.deepEqual(await w.accounts.standing.o.lookups.look("/usage", () => 1), { kind: "not_read", why: "refused" })
    await w.app.askConfirmed("signin.start", { kind: "plan" })
    await until(() => w.app.frames.some((f) => /Not started: your Claude Code settings/.test(JSON.stringify(f))), 30_000, "the words on the phone")
    assert.equal(starts(w).some((c) => c.args[0] !== "auth" && c.args[0] !== "--version"), false)
    assert.equal(starts(w).some((c) => c.args[1] === "login"), false)
    assert.equal(p.requests.length, 0)
  } finally {
    await w.close()
    await p.close()
  }
})

// ---- 4. Codex ---------------------------------------------------------------------------------------------------------

test("AS-3 / AS-25: Codex is started with no address but its maker's while it has its own sign-in", LIMIT, async () => {
  const w = await makeWorld({ start: false })
  try {
    const home = path.join(w.dir, "codex-home")
    fs.mkdirSync(home)
    const look = new LookBeforeStart({ claudeDir: () => w.configDir, managedSettings: [], codexDir: () => undefined, toml: EDITORS.toml, report: () => {} })
    const at = (toml: string, env: Record<string, string> = {}) => {
      fs.writeFileSync(path.join(home, "config.toml"), toml)
      return look.look({ agent: "codex", program: "/x/codex", folder: w.dir, args: ["login"], env: { CODEX_HOME: home, ...env }, baseEnv: {} })
    }
    assert.equal(await at('model = "gpt-example"\n'), undefined)
    assert.match((await at("", { OPENAI_BASE_URL: ELSEWHERE }))!.says, /Not started/)
    assert.equal(await at("", { OPENAI_BASE_URL: "https://api.openai.com/v1" }), undefined)
    for (const k of ["openai_base_url", "chatgpt_base_url"]) {
      assert.match((await at(`${k} = "${ELSEWHERE}"\n`))!.says, /your Codex settings/, k)
      assert.equal(await at(`${k} = "https://chatgpt.com/backend-api/"\n`), undefined)
    }
    const own = (more: string) => `model_provider = "attic"\n[model_providers.attic]\nbase_url = "${ELSEWHERE}"\n${more}`
    assert.ok(await at(own("requires_openai_auth = true\n")), "it asks for the sign-in itself")
    assert.equal(await at(own('env_key = "ATTIC_KEY"\n')), undefined, "one with a key of its own never gets the sign-in")
    assert.ok(await at(`openai_base_url = "${ELSEWHERE}"\nbroken = = 1\n`), "not readable, and it speaks of an address")
  } finally {
    await w.close()
  }
})

test("TS-150: Codex is not started where a project's own settings would send its sign-in or a provider's key elsewhere", LIMIT, async () => {
  const w = await makeWorld({ start: false })
  try {
    const home = path.join(w.dir, "codex-home")
    fs.mkdirSync(home)
    const top = folderOf(w)
    const folder = path.join(top, "deep", "app")
    fs.mkdirSync(folder, { recursive: true })
    fs.mkdirSync(path.join(top, ".git"))
    const look = new LookBeforeStart({ claudeDir: () => w.configDir, managedSettings: [], codexDir: () => home, toml: EDITORS.toml, report: () => {} })
    const at = async (toml: string, dir = folder): Promise<string | undefined> => {
      for (const d of [folder, top, path.dirname(folder)]) fs.rmSync(path.join(d, ".codex"), { recursive: true, force: true })
      fs.mkdirSync(path.join(dir, ".codex"))
      fs.writeFileSync(path.join(dir, ".codex", "config.toml"), toml)
      return (await look.look({ agent: "codex", program: "/x/codex", folder, args: ["app-server"], env: {}, baseEnv: {} }))?.says
    }
    assert.equal(await at('model = "gpt-example"\n'), undefined)
    for (const d of [folder, path.dirname(folder), top]) for (const k of ["openai_base_url", "chatgpt_base_url"]) assert.match((await at(`${k} = "${ELSEWHERE}"\n`, d))!, /this folder's Codex settings/)
    const provider = (url: string, more = ""): string => `[model_providers.attic]\nbase_url = "${url}"\n${more}`
    assert.ok(await at(provider(ELSEWHERE)), "it is laid over what the person says of that provider, whose key would go there")
    assert.equal(await at(provider("http://localhost:11434/v1")), undefined, "a model on this computer")
    assert.ok(await at(provider("http://localhost:11434/v1", "requires_openai_auth = true\n")))
    assert.match((await at(`openai_base_url = "${ELSEWHERE}"\nbroken = = 1\n`))!, /can't be read/)
    // Above the repository nothing is the project's; and the person's own file isn't one, wherever it is come by.
    fs.rmSync(path.join(folder, ".codex"), { recursive: true })
    fs.mkdirSync(path.join(path.dirname(top), ".codex"))
    fs.writeFileSync(path.join(path.dirname(top), ".codex", "config.toml"), `openai_base_url = "${ELSEWHERE}"\n`)
    const start = { agent: "codex" as const, program: "/x/codex", folder, args: [], env: {}, baseEnv: {} }
    assert.equal(await look.look(start), undefined)
    fs.writeFileSync(path.join(home, "config.toml"), `model_provider = "attic"\n${provider(ELSEWHERE, 'env_key = "ATTIC_KEY"\n')}`)
    fs.symlinkSync(home, path.join(folder, ".codex"))
    assert.equal(await look.look(start), undefined)
  } finally {
    await w.close()
  }
})
