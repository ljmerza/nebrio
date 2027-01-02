/** The setup page with several accounts of an agent: it shows and changes the folder in use, and never another's. */
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import type { SharedPart } from "../../../codec/src/index.ts"
import { FakeAccounts } from "../../../upkeep/test/accounts-kit.ts"
import { sample } from "../../../upkeep/test/kit.ts"
import { change, fakeCtx, setupFor, view, type Setup } from "./setup-kit.ts"

const LIMIT = { timeout: 60_000 }
const WELSH = { kind: "set_setting", key: "language", value: "Welsh" }

async function accountsFor(t: Parameters<typeof setupFor>[0], codex?: string): Promise<Setup & { accounts: FakeAccounts; add(id: string, name: string, parts?: SharedPart[]): string }> {
  let accounts!: FakeAccounts
  const w = await setupFor(t, { link: false, ...(codex !== undefined ? { codex } : {}), extra: (h) => ((accounts = new FakeAccounts(h.root, h.places)), { accounts: () => accounts }) })
  const add = (id: string, name: string, parts: SharedPart[] = ["instructions", "skills"]): string => {
    const { folder } = accounts.add("claude_code", id, name, parts)
    writeFileSync(join(folder, "settings.json"), `{"theme":"light"}`)
    writeFileSync(join(folder, ".claude.json"), JSON.stringify({ mcpServers: { notes: { type: "http", url: "https://notes.quaver.example" } } }))
    return folder
  }
  return { ...w, accounts, add }
}
const user = (v: Awaited<ReturnType<typeof view>>) => v.files.find((f) => f.level === "user")!

test("AS-20: the page is that of the folder in use, says whose it is and what follows the usual one", LIMIT, async (t) => {
  const w = await accountsFor(t)
  assert.equal("accountName" in (await view(w)), false, "with one account there is nothing to say")
  const folder = w.add("ac-1", "Work")
  let v = await view(w)
  assert.deepEqual([v.accountName, "follows" in v], ["Usual", false])
  w.accounts.use("claude_code", "ac-1")
  v = await view(w)
  assert.deepEqual([v.accountName, v.follows, v.account], ["Work", sample("setup.read.answer~added-account").ok.follows, "Claude Max plan"])
  assert.equal(user(v).path, join(folder, "settings.json"))
  assert.deepEqual(v.settings.map((s) => [s.key, s.value]), [["theme", "light"]])
  assert.deepEqual(v.toolServers.filter((s) => s.name !== "db").map((s) => [s.name, s.definedAt]), [["notes", join(folder, ".claude.json")]])
  const text = (await w.s.text("claude_code", "user")) as any
  assert.deepEqual([text.ok.path, text.ok.revision], [user(v).path, user(v).revision])
})

test("a name in the list that no page could carry doesn't stop the page", LIMIT, async (t) => {
  const w = await accountsFor(t)
  w.add("ac-1", "x".repeat(300))
  w.accounts.use("claude_code", "ac-1")
  assert.equal("accountName" in (await view(w)), false)
})

test("a change goes into the folder in use alone, and is taken back there; from another account's page it can't be", LIMIT, async (t) => {
  const w = await accountsFor(t)
  const folder = w.add("ac-1", "Work")
  const usual = readFileSync(w.h.userSettings, "utf8")
  w.accounts.use("claude_code", "ac-1")
  const { a } = await change(w, WELSH)
  assert.equal(JSON.parse(readFileSync(join(folder, "settings.json"), "utf8")).language, "Welsh")
  assert.equal(readFileSync(w.h.userSettings, "utf8"), usual)
  w.accounts.use("claude_code", "ac-usual")
  assert.deepEqual((await view(w)).undo, { possible: false })
  const no = (await w.s.undo({ agent: "claude_code", basedOn: user(await view(w)).revision }, fakeCtx(true))) as any
  assert.equal(no.refused.cause, "gone")
  w.accounts.use("claude_code", "ac-1")
  assert.ok(((await w.s.undo({ agent: "claude_code", basedOn: a.ok.revision }, fakeCtx(true))) as any).ok)
  assert.equal(readFileSync(join(folder, "settings.json"), "utf8"), `{"theme":"light"}`)
})

test("a page of one account is stale once another is in use, though both files say the same", LIMIT, async (t) => {
  const w = await accountsFor(t)
  const one = w.add("ac-1", "Work")
  w.add("ac-2", "Home")
  writeFileSync(w.h.userSettings, readFileSync(join(one, "settings.json")))
  for (const [from, to] of [["ac-1", "ac-2"], ["ac-1", "ac-usual"], ["ac-usual", "ac-1"]] as const) {
    w.accounts.use("claude_code", from)
    const basedOn = user(await view(w)).revision
    w.accounts.use("claude_code", to)
    const r = (await w.s.change({ agent: "claude_code", level: "user", basedOn, change: WELSH as never }, fakeCtx(true))) as any
    assert.equal(r.refused?.cause, "stale", `${from} → ${to}`)
  }
})

test("another account in use: the devices hear that the files behind the pages changed", LIMIT, async (t) => {
  const w = await accountsFor(t)
  const folder = w.add("ac-1", "Work")
  await w.s.look()
  w.accounts.use("claude_code", "ac-1")
  await w.s.look()
  assert.deepEqual(w.told.map((x) => [x.agent, (x.files[0] as any).path]), [["claude_code", join(folder, "settings.json")]])
})

test("Codex's page is that of the folder its own server runs with", LIMIT, async (t) => {
  const w = await accountsFor(t, `model = "gpt-quince"\n`)
  const { folder } = w.accounts.add("codex", "ac-1", "Work", ["skills"])
  writeFileSync(join(folder, "config.toml"), `model = "gpt-quince-mini"\n`)
  const model = async () => (await view(w, "codex")).everyday[0]!.value
  assert.equal(await model(), "gpt-quince")
  w.accounts.use("codex", "ac-1")
  w.codex.serves = folder
  assert.equal(await model(), "gpt-quince-mini")
  assert.deepEqual((await view(w, "codex")).follows, ["skills"])
})
