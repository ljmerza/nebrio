/**
 * The refusals that no other test meets on its way: each request asked as an app asks it, where it can't be done, with the cause and the words the
 * person reads. The rest stand with what they are about.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FileAgent, add, boxWorld, claude, manyWorld, named } from "./kit/many.ts"
import { askToGoOn, failed, limited, offered, session, stopOf, HOUR, MIN } from "./kit/stopped.ts"
import { TrickDisk } from "./kit/trick-disk.ts"
import { COMPUTER, LIMIT, makeWorld, startProvider, tempDir, until, type Frame, type World } from "./kit/world.ts"

type Asked = [type: string, fields: Frame, cause: string, says: string, field?: string]

async function each(w: World, all: Asked[]): Promise<void> {
  for (const [type, fields, cause, says, field] of all) {
    const { answer } = await w.app.askConfirmed(type, fields)
    assert.deepEqual([answer.refused?.cause, answer.refused?.says, answer.refused?.field], [cause, says, field], `${type} ${JSON.stringify(answer)}`)
  }
}
async function inWorld(made: Promise<World>, run: (w: World) => Promise<void>): Promise<void> {
  const w = await made
  try {
    await run(w)
    w.app.assertValid()
  } finally {
    await w.close()
  }
}
const KEY = "sk-or-good-key-0001"
const set = (key: string): Frame => ({ kind: "set", key })
const codexIn = (): FileAgent => new FileAgent("codex", tempDir("codex"))

test("Codex switched off: everything asked of it says so", LIMIT, () => inWorld(manyWorld({}, { settings: { withCodex: false } }), async (w) => {
  const off = `Codex isn't used on ${COMPUTER}: it is switched off in the settings.`
  const one = { agent: "codex", accountId: "ac-1" }
  await each(w, ([
    ["account.check", { agent: "codex" }], ["accounts.add", { agent: "codex", name: "Work", shares: [] }], ["accounts.remove", one], ["accounts.rename", { ...one, name: "Work" }],
    ["accounts.set_main", one], ["accounts.signin", { agent: "codex", where: { kind: "isolated" } }], ["accounts.use", { ...one, basedOn: "ac-0" }], ["agent.sign_out", { agent: "codex" }],
    ["allowance.refresh", { agent: "codex" }], ["models.list", { agent: "codex" }],
  ] as [string, Frame][]).map(([type, fields]): Asked => [type, fields, "feature_off", off]))
}))

test("Claude Code not installed; and with a cloud's account, which has no sign-in", LIMIT, async () => {
  const gone = `Claude Code isn't installed on ${COMPUTER}.`
  await inWorld(makeWorld({ claude: false }), (w) => each(w, [["allowance.refresh", { agent: "claude_code" }, "machine_cannot", gone]]))
  const cloud = "Claude Code here uses a cloud's account, and that has no sign-in of its own."
  await inWorld(makeWorld({ standin: { auth: { loggedIn: true, authMethod: "none", apiProvider: "bedrock" } } }), (w) => each(w, [
    ["signin.start", { kind: "plan" }, "machine_cannot", cloud],
    ["agent.sign_out", { agent: "claude_code" }, "machine_cannot", cloud],
  ]))
})

test("a sign-out that Claude Code doesn't confirm is told as that; Codex's is made at the computer", LIMIT, () => inWorld(manyWorld({ logoutFails: true }), (w) => each(w, [
  ["agent.sign_out", { agent: "claude_code" }, "machine_cannot", "Claude Code didn't sign out."],
  ["agent.sign_out", { agent: "codex" }, "machine_cannot", "Codex signs out at the computer: codex logout."],
])))

test("while the sign-in's program starts there is no page: no code is taken, no window opened, and the allowance waits", LIMIT, () => inWorld(manyWorld({ login: "hangs" }, { machine: "mac" }), async (w) => {
  const { answer } = await w.app.askConfirmed("signin.start", { kind: "plan" })
  const { attemptId } = answer.ok
  await each(w, [
    ["signin.code", { attemptId, code: "homecode0001#abcdefghijklmnop" }, "busy", "The sign-in's page isn't there yet."],
    ["signin.on_computer", { attemptId }, "gone", "The sign-in's page isn't there yet."],
    ["allowance.refresh", { agent: "claude_code" }, "busy", "A sign-in is in progress. Usage is read after it."],
  ])
}))

test("the health report: a page that never comes is no report", LIMIT, () => inWorld(makeWorld({ standin: { auth: { loggedIn: true }, firstRun: true } }), async (w) => {
  assert.equal(await w.accounts.health.read(true), undefined)
}))

test("AS-3 / AS-4: a key or an address that can't be right, and a provider that isn't there", LIMIT, () => inWorld(makeWorld(), async (w) => {
  const p = { kind: "anthropic_compatible", name: "Quincegate", address: "https://quincegate.example", models: {} }
  const odd = "Keys are plain letters, digits and signs, and something else is in this one. Take it from the provider's page once more."
  const gone = "This provider isn't there any more."
  await each(w, [
    ["provider.save", { ...p, key: set("sk made up") }, "invalid", odd, "key"],
    ["provider.save", { ...p, key: set("sk-mäde-up") }, "invalid", odd, "key"],
    ["provider.save", { ...p, key: set(KEY), address: "quincegate" }, "invalid", "Look for a slip in the address: a blank, a missing part, or something after a ? or #. A whole one looks like https://quaver.example/v1.", "address"],
    ["provider.save", { ...p, key: set(KEY), providerId: "pv-none", basedOn: "pr-0" }, "gone", gone],
    ["provider.check", { kind: p.kind, providerId: "pv-none", key: { kind: "keep" } }, "gone", gone],
  ])
  assert.equal(w.storage.providers.active().length, 0)
}))

test("the credit that can't be read, and nothing more written once the disk is full", LIMIT, async () => {
  const p = await startProvider()
  const disk = new TrickDisk()
  try {
    await inWorld(manyWorld({}, { disk }), async (w) => {
      const relay = { kind: "openrouter", name: "Basalt relay", address: `${p.url}/api`, models: {} }
      const saved = await w.app.ask("provider.save", { ...relay, key: set(KEY) })
      const providerId = saved.ok.provider.id
      p.mode = "not_this_api"
      await w.time.advance(2 * MIN)
      await each(w, [["provider.credit", { providerId }, "machine_cannot", "The provider didn't say what is left."]])
      p.mode = "works"
      const work = await add(w)
      await w.app.ask("account.check", { agent: "claude_code" })
      const one = { agent: "claude_code", accountId: work.accountId }
      const full = "It couldn't be written down on the computer."
      disk.fullAfter = disk.steps
      await each(w, [
        ["provider.save", { ...relay, name: "Quincegate", key: set(KEY) }, "server_broke", full],
        ["provider.remove", { providerId }, "server_broke", full],
        ["accounts.add", { agent: "claude_code", name: "Third", shares: [] }, "server_broke", full],
        ["accounts.rename", { ...one, name: "Press" }, "server_broke", full],
        ["accounts.set_main", one, "server_broke", full],
        ["accounts.use", { ...one, basedOn: claude(w).revision }, "server_broke", full],
        ["accounts.remove", one, "server_broke", full],
      ])
      disk.fullAfter = Infinity
      assert.equal(named(w, "Work").inUse, false)
      assert.deepEqual(claude(w).accounts.map((a: Frame) => a.name), ["Usual", "Work"])
      assert.equal(w.storage.providers.active().length, 1)
    })
  } finally {
    await p.close()
  }
})

test("an account that isn't there, that nobody can say anything about, that is being signed in to, or whose setup can't be read", LIMIT, () => inWorld(manyWorld(), async (w) => {
  await until(() => claude(w)?.canAdd.possible, 30_000, "asked")
  const work = await add(w)
  const one = { agent: "claude_code", accountId: work.accountId }
  w.setStandin({ ...w.standinState(), login: "hangs" })
  fs.writeFileSync(path.join(w.configDir, "settings.json"), "{ not json")
  await each(w, [
    ["accounts.remove", { ...one, accountId: "ac-none" }, "invalid", "This account isn't there any more.", "accountId"],
    ["accounts.add", { agent: "claude_code", name: "Third", shares: ["settings"] }, "machine_cannot", "Your own setup can't be read, so nothing was copied from it. Add the account without MCP servers and settings."],
  ])
  assert.equal(claude(w).accounts.length, 2, "nothing half-made")
  const again = await w.app.askConfirmed("accounts.signin", { agent: "claude_code", where: { kind: "account", accountId: work.accountId } })
  assert.equal(again.first.refused.confirmation.says, '"Work" is signed in as p…a@choir.example already. Signing in again replaces that.')
  await each(w, [["accounts.remove", one, "busy", "Claude Code is being signed in to already. Finish that, or stop it."]])
  await w.app.ask("accounts.signin.stop", { attemptId: again.answer.ok.attemptId })
  // Its folder can't be looked into: how it stands isn't known.
  fs.renameSync(work.folder, `${work.folder}-away`)
  await each(w, [["accounts.use", { ...one, basedOn: claude(w).revision }, "invalid", 'Claude Code was asked whether "Work" is signed in and didn\'t say. Everything is as it was.', "accountId"]])
  const asked = await w.app.ask("accounts.signin", { agent: "claude_code", where: { kind: "account", accountId: work.accountId } })
  assert.equal(asked.refused.confirmation.says, 'Nobody could say yet whether "Work" is signed in. Should it be, a new sign-in takes the old one\'s place.')
}))

test("where a choice wouldn't count none is made, and an agent without such a sign-in isn't signed in to", LIMIT, async () => {
  const startedWith = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: "/w/orchard" }
  await inWorld(manyWorld({}, { joined: { startedWith } }), async (w) => {
    await until(() => claude(w)?.accounts.length === 1, 30_000, "listed")
    // The one in use is chosen already; only another would need the choice.
    await w.storage.agentFolders.change("claude_code", (e) => void e.added.push({ accountId: "ac-second", name: "Work", shares: [], addedAt: 1 }))
    await each(w, [["accounts.use", { agent: "claude_code", accountId: "ac-second", basedOn: claude(w).revision }, "machine_cannot", "The server was started with CLAUDE_CONFIG_DIR set, so a choice here wouldn't count."]])
  })
  const codex = codexIn()
  codex.signIn = () => undefined as never
  await inWorld(manyWorld({}, { joined: { codexAccounts: codex } }), async (w) => {
    const usual = w.accounts.agentAccounts.inUseId("codex")
    const none = "Codex has no sign-in of this kind."
    await each(w, [
      ["accounts.add", { agent: "codex", name: "Work", shares: [] }, "machine_cannot", none],
      ["accounts.signin", { agent: "codex", where: { kind: "account", accountId: usual } }, "machine_cannot", none],
    ])
  })
  fs.rmSync(codex.usualFolder, { recursive: true, force: true })
})

test("an account's program that is missing or too old", LIMIT, async () => {
  const codex = codexIn()
  await inWorld(manyWorld({ version: "2.0.1" }, { joined: { codexAccounts: codex } }), async (w) => {
    codex.why = { why: "not_installed", says: "Codex isn't installed here." }
    await each(w, [
      ["accounts.add", { agent: "claude_code", name: "Work", shares: [] }, "machine_cannot", "This Claude Code can't say whose account it uses. Update it first."],
      ["accounts.add", { agent: "codex", name: "Work", shares: [] }, "machine_cannot", "Codex isn't installed here."],
    ])
  })
  fs.rmSync(codex.usualFolder, { recursive: true, force: true })
})

test("the isolated sessions' sign-in while another runs", LIMIT, async () => {
  const { w } = await boxWorld({ login: "hangs" })
  await inWorld(Promise.resolve(w), async () => {
    assert.ok((await w.app.askConfirmed("accounts.signin", { agent: "claude_code", where: { kind: "account", accountId: w.accounts.agentAccounts.inUseId("claude_code") } })).answer.ok)
    await each(w, [["accounts.signin", { agent: "claude_code", where: { kind: "isolated" } }, "busy", "Claude Code is being signed in to already."]])
  })
})

test("session.go_on: what somebody has to put right first is named, each by its own words", LIMIT, async () => {
  const p = await startProvider()
  try {
    await inWorld(makeWorld(), async (w) => {
      const save = async (name: string): Promise<{ id: string; name: string }> => {
        const s = await w.app.ask("provider.save", { kind: "anthropic_compatible", name, address: p.url, key: set(KEY), models: {} })
        return { id: s.ok.provider.id, name }
      }
      const [refuses, elsewhere, removed] = [await save("Quincegate"), await save("Medlarhost"), await save("Basalt relay")]
      const now = w.time.now()
      await session(w, "s-key", [failed(now, "this key isn't known here", { error: "authentication_failed", status: 401 })], { terminal: "not_running", over: { provider: refuses } })
      await session(w, "s-address", [failed(now, "Not Found", { status: 404 })], { terminal: "not_running", over: { provider: elsewhere } })
      await session(w, "s-gone", [failed(now, "Not Found", { status: 500 })], { terminal: "not_running", over: { provider: removed } })
      await w.app.askConfirmed("provider.remove", { providerId: removed.id })
      const first = (id: string) => stopOf(w, id)?.whatNext?.first
      await until(() => first("s-key") === "key" && first("s-address") === "address" && first("s-gone") === "provider", 8_000, () => JSON.stringify(["s-key", "s-address", "s-gone"].map((id) => stopOf(w, id))))
      const words = { "s-key": "The provider refused its key. Correct that first.", "s-address": "On the provider's own site, find the address it gives for this agent, and enter that one.", "s-gone": "Add its provider again, or pick another for it: the old one was removed here." }
      for (const [sessionId, says] of Object.entries(words)) await each(w, [["session.go_on", { sessionId, action: "now" }, "busy", says]])
    })
  } finally {
    await p.close()
  }
  const account: [string, string, string, { apiError?: string }?][] = [
    ["Please run /login · API Error: 401 Invalid authentication credentials", "sign_in", "The sign-in was turned down. Sign in first."],
    ["Write to them: https://claude.example/hold.", "hold", "Write to the agent's maker about this account: it was closed at their end, and nothing done here opens it.", { apiError: "account_on_hold" }],
  ]
  for (const [text, first, says, more] of account) await inWorld(makeWorld(), async (w) => {
    await session(w, "s-1", [failed(w.time.now(), text, { error: "authentication_failed", status: 401, ...more })], { terminal: "not_running" })
    await until(() => stopOf(w, "s-1")?.whatNext?.first === first, 8_000, () => JSON.stringify(stopOf(w, "s-1")))
    await each(w, [["session.go_on", { sessionId: "s-1", action: "now" }, "busy", says]])
  })
})

test("session.go_on: once the way is clear \"when it is\" is too late; and nothing is arranged that can't be written down", LIMIT, async () => {
  const disk = new TrickDisk()
  await inWorld(makeWorld({ disk }), async (w) => {
    const at = w.time.now()
    await session(w, "s-1", [limited(at, at + HOUR)], { terminal: "not_running" })
    await until(() => stopOf(w, "s-1")?.whatNext?.kind === "by_itself", 30_000, "goes on")
    disk.fullAfter = disk.steps
    await each(w, [["session.go_on", { sessionId: "s-1", action: "leave_it" }, "busy", "It couldn't be written down on the computer, so nothing was arranged."]])
    disk.fullAfter = Infinity
    assert.ok((await askToGoOn(w, "s-1", "leave_it")).ok)
    assert.equal(offered(w, "s-1"), "if_arranged")
    disk.fullAfter = disk.steps
    await each(w, [["session.go_on", { sessionId: "s-1", action: "when_clear" }, "busy", "It couldn't be written down on the computer, so nothing was arranged."]])
    disk.fullAfter = Infinity
    assert.ok((await askToGoOn(w, "s-1", "when_clear")).ok)
    assert.ok((await askToGoOn(w, "s-1", "leave_it")).ok)
    await session(w, "s-2", [limited(at, at + HOUR)], { terminal: "not_running" })
    await until(() => stopOf(w, "s-2")?.whatNext?.kind === "by_itself", 30_000, "goes on")
    // The computer slept past the moment, and past the time in which it would still go by itself.
    w.time.jump(10 * HOUR)
    await w.time.advance(MIN)
    await until(() => offered(w, "s-2") === "cleared", 8_000, () => JSON.stringify(stopOf(w, "s-2")))
    await each(w, [["session.go_on", { sessionId: "s-2", action: "when_clear" }, "busy", "The way is clear. Say that it shall go on now."]])
  })
})
