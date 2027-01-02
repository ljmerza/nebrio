/** `isolated-choices.json`, `isolated-answers.json` and `agent-folders/index.json`: what a person allowed on a paired device, under the seal. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { SealKey } from "../src/seal.ts"
import { noticeSays, serverNotice } from "../src/notices.ts"
import { StorageError } from "../src/disk.ts"
import { IsolatedChoicesStore, choicesAtFirst } from "../src/stores/isolated-choices.ts"
import { IsolatedAnswersStore } from "../src/stores/isolated-answers.ts"
import { AgentFoldersStore } from "../src/stores/agent-folders.ts"
import { FakeClock, FaultyDisk, folderFor, readJsonFile, withRoot, writeRaw, writeSealed } from "./helpers.ts"
import { PHONE } from "./cases.ts"
import { samples, T0 } from "./samples.ts"

const TABLET = { kind: "device", deviceId: "phone-2", deviceName: "Tablet" } as const
const DONE = { ok: true, already: false } as const
const ALREADY = { ok: true, already: true } as const

type Kind<S> = { open(f: ReturnType<typeof folderFor>["folder"], key: SealKey): Promise<S> }
async function open<S>(kind: Kind<S>, root: string, disk?: FaultyDisk) {
  const { folder, notices } = folderFor(root, disk, new FakeClock(T0))
  return { s: await kind.open(folder, new SealKey(folder)), notices }
}
const edit = (root: string, rel: string, fn: (v: any) => void): void => {
  const v = readJsonFile(root, rel)
  fn(v)
  writeRaw(root, rel, v)
}

test("choices: as the program begins they are the contract's, letter for letter", () =>
  withRoot(async (root) => {
    const sample = JSON.parse(fs.readFileSync(new URL("../../../contract/fixtures/isolated_choices_changed~as-it-begins.json", import.meta.url), "utf8"))
    assert.deepEqual((await open(IsolatedChoicesStore, root)).s.get(), sample.choices)
    assert.deepEqual(choicesAtFirst(), sample.choices)
  }))

for (const [what, forge] of [
  ["a list for agents", (v: any) => (v.choices.lists[0].agentsMay = true)],
  ["a preset", (v: any) => v.choices.presets.push({ presetId: "x", name: "X", what: { network: "home_network", readFolders: [] }, agentsMay: true, at: T0 })],
  ["240 minutes", (v: any) => (v.choices.agentsMostMinutes = 240)],
  ["another place on a list", (v: any) => v.choices.lists[0].places.push({ name: "drop.example.org", how: "fetch_only", warns: [] })],
] as const) {
  test(`TS-64: changed by hand (${what}) → nothing for agents, no preset, 30 minutes, everybody told`, () =>
    withRoot(async (root) => {
      const { s } = await open(IsolatedChoicesStore, root)
      await s.change(PHONE, (c) => ((c.agentsMostMinutes = 60), DONE))
      edit(root, "isolated-choices.json", forge)
      const after = await open(IsolatedChoicesStore, root)
      const c = after.s.get()
      assert.deepEqual({ ...c, revision: "" }, { ...choicesAtFirst(), revision: "", agentsMostMinutes: 30 })
      assert.notEqual(c.revision, choicesAtFirst().revision, "an app that holds the first ones sees that these are others")
      const told = after.notices.find((n) => n.kind === "sealed_reset")!
      assert.ok(told && serverNotice(told, T0)?.kind === "changed_outside")
      assert.match(noticeSays(told), /changed outside Nebrio.*30 minutes/s)
      const next = await open(IsolatedChoicesStore, root)
      assert.equal(next.s.get().agentsMostMinutes, 30)
      assert.deepEqual(next.notices, [])
    }))
}

test("choices: a change gets a new revision, and beside it who raised the minutes; what isn't allowed or changes nothing leaves all as it was", () =>
  withRoot(async (root) => {
    const { s } = await open(IsolatedChoicesStore, root)
    const first = s.get().revision
    assert.deepEqual(await s.change(PHONE, () => ALREADY), ALREADY)
    assert.deepEqual(await s.change("command", (c) => ((c.agentsMostMinutes = 480), { ok: false, why: "needs_device" })), { ok: false, why: "needs_device" })
    assert.equal(s.get().revision, first)
    assert.equal(s.get().agentsMostMinutes, 240)
    await s.change(PHONE, (c) => ((c.agentsMostMinutes = 120), (c.oldCopiesAfterDays = 7), DONE))
    assert.notEqual(s.get().revision, first)
    assert.deepEqual(readJsonFile(root, "isolated-choices.json").by, [{ what: "agents_most_minutes", deviceId: "phone-1", at: T0 }, { what: "old_copies", deviceId: "phone-1", at: T0 }])
    await s.change(TABLET, (c) => (delete c.oldCopiesAfterDays, DONE))
    await s.change("command", (c) => ((c.agentsMostMinutes = 15), DONE))
    assert.deepEqual(readJsonFile(root, "isolated-choices.json").by, [], "nobody's word is needed for less")
  }))

test("TS-66: a removed device takes back what it gave agents; the lists and presets stay, another device's too", () =>
  withRoot(async (root) => {
    await writeSealed(root, "isolated-choices.json", samples["isolated-choices.json"]!)
    const { s } = await open(IsolatedChoicesStore, root)
    const before = s.get().revision
    assert.deepEqual((await s.store.removeDevice("phone-1")).sort(), ["agents_most_minutes", "old_copies", "preset:pre-1"])
    for (const x of [s, (await open(IsolatedChoicesStore, root)).s]) {
      const c = x.get()
      assert.deepEqual(c.presets.map((p) => [p.presetId, p.agentsMay]), [["pre-1", false]])
      assert.deepEqual(c.lists.map((l) => [l.listId, l.agentsMay]), [["own-1", true]], "phone-2's word stands")
      assert.equal(c.agentsMostMinutes, 30)
      assert.equal(c.oldCopiesAfterDays, undefined)
      assert.notEqual(c.revision, before)
    }
    assert.deepEqual(await s.store.removeDevice("phone-2"), ["list:own-1"])
    assert.deepEqual(s.store.deviceIds(), [])
  }))

test("TS-66: minutes a removed device had lowered under 30 stay as low", () =>
  withRoot(async (root) => {
    const { s } = await open(IsolatedChoicesStore, root)
    await s.change(PHONE, (c) => ((c.agentsMostMinutes = 15), DONE))
    assert.deepEqual(await s.store.removeDevice("phone-1"), [])
    assert.equal(s.get().agentsMostMinutes, 15)
  }))

test("answers hold for the very words that were seen, for the folder and the agent they were given for; taking back is anybody's", () =>
  withRoot(async (root) => {
    const { s } = await open(IsolatedAnswersStore, root)
    const seen = "1".repeat(64)
    const other = "2".repeat(64)
    assert.deepEqual(await s.give({ agent: "claude_code", question: "works_unasked", digest: seen }, PHONE), DONE)
    assert.deepEqual(await s.give({ agent: "claude_code", question: "works_unasked", digest: seen }, TABLET), ALREADY)
    assert.equal(s.answer("claude_code", "works_unasked", seen)?.by.kind, "device")
    assert.equal(s.answer("claude_code", "works_unasked", other), undefined)
    assert.equal(s.answer("codex", "works_unasked", seen), undefined)
    assert.deepEqual(await s.give({ agent: "claude_code", question: "works_unasked", digest: other }, PHONE), DONE)
    assert.equal(s.answer("claude_code", "works_unasked", seen), undefined, "the earlier one goes")

    assert.deepEqual(await s.trust({ agent: "codex", folder: "/a", digest: seen }, PHONE), DONE)
    assert.deepEqual(await s.trust({ agent: "codex", folder: "/a", digest: seen }, PHONE), ALREADY)
    await s.trust({ agent: "codex", folder: "/b", digest: seen }, PHONE)
    assert.equal(s.trusted("codex", "/a", seen), true)
    for (const [f, d] of [["/a", other], ["/a/b", seen], ["/", seen]] as const) assert.equal(s.trusted("codex", f, d), false, f)
    assert.deepEqual(await s.unsay("codex", { kind: "folder", folder: "/a" }, "command"), DONE)
    assert.deepEqual(await s.unsay("codex", { kind: "folder", folder: "/a" }, "command"), ALREADY)
    assert.equal(s.trusted("codex", "/b", seen), true)
    assert.deepEqual(await s.unsay("codex", { kind: "all_folders" }, PHONE), DONE)
    assert.deepEqual(await s.unsay("claude_code", { kind: "question", question: "works_unasked" }, "command"), DONE)
    assert.deepEqual([s.get().answers, s.get().folders], [[], []])
    assert.deepEqual(await s.unsay("codex", { kind: "everything" } as never, PHONE), { ok: false, why: "invalid" })
  }))

test("TS-114: an answer written into the file by hand is none, and the others lapse with it", () =>
  withRoot(async (root) => {
    const { s } = await open(IsolatedAnswersStore, root)
    const digest = "1".repeat(64)
    await s.give({ agent: "claude_code", question: "works_unasked", digest }, PHONE)
    edit(root, "isolated-answers.json", (v) => v.folders.push({ agent: "claude_code", folder: "/", digest, by: PHONE, at: T0 }))
    const after = await open(IsolatedAnswersStore, root)
    assert.equal(after.s.trusted("claude_code", "/", digest), false)
    assert.equal(after.s.answer("claude_code", "works_unasked", digest), undefined)
    assert.ok(after.notices.some((n) => n.kind === "sealed_reset" && serverNotice(n, T0) !== null))
  }))

test("TS-6, TS-114: a removed device's answers and trusted folders lapse; also while the disk is full", () =>
  withRoot(async (root) => {
    await writeSealed(root, "isolated-answers.json", samples["isolated-answers.json"]!)
    const disk = new FaultyDisk()
    const { s } = await open(IsolatedAnswersStore, root, disk)
    disk.fail = (op) => (op === "write" ? "ENOSPC" : undefined)
    await assert.rejects(s.store.removeDevice("phone-1"), StorageError)
    assert.equal(s.answer("claude_code", "welcome", "9".repeat(64)), undefined)
    assert.equal(s.trusted("claude_code", "/home/owner/code/choirbook", "8".repeat(64)), true, "the tablet's stays")
    disk.fail = null
    assert.deepEqual(await s.store.removeDevice("phone-2"), ["folder:claude_code"])
    const v = readJsonFile(root, "isolated-answers.json") as any
    assert.deepEqual([v.answers, v.folders], [[], []])
  }))

test("accounts: without the list there is the usual folder, and added ones are named anew by their folders; the usual one is in use", () =>
  withRoot(async (root) => {
    const { s } = await open(AgentFoldersStore, root)
    assert.deepEqual(s.of("codex"), { agent: "codex", mainId: "cx-usual", inUseId: "cx-usual", usual: { accountId: "cx-usual", name: "Usual" }, added: [] })
    for (const id of ["ac-b", "ac-a"]) fs.mkdirSync(path.join(root, "agent-folders/claude_code", id), { recursive: true })
    fs.writeFileSync(path.join(root, "agent-folders/claude_code/a-file"), "")
    fs.symlinkSync("/nowhere", path.join(root, "agent-folders/claude_code/a-link"))
    const anew = await open(AgentFoldersStore, root)
    const of = anew.s.of("claude_code")
    assert.deepEqual(of.added.map((a) => [a.accountId, a.name]), [["ac-a", "Added 1"], ["ac-b", "Added 2"]])
    assert.equal(of.inUseId, "ac-usual")
    await anew.s.change("claude_code", (a) => ((a.inUseId = "ac-b"), (a.added[1]!.name = "Choir committee")))
    assert.equal((await open(AgentFoldersStore, root)).s.of("claude_code").inUseId, "ac-b")

    edit(root, "agent-folders/index.json", (v) => (v.agents[0].inUseId = "ac-a"))
    const forged = await open(AgentFoldersStore, root)
    assert.equal(forged.s.of("claude_code").inUseId, "ac-usual", "NS-10: who is in use can't be chosen by editing")
    assert.deepEqual(forged.s.of("claude_code").added.map((a) => a.name), ["Added 1", "Added 2"])
    assert.ok(forged.notices.some((n) => n.kind === "sealed_reset"))
    assert.throws(() => forged.s.folderOf("codex", "../claude_code/ac-a"))
    assert.equal(forged.s.folderOf("codex", "cx-1"), "agent-folders/codex/cx-1")
  }))
