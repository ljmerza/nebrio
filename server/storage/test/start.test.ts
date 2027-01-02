/** Checking the state folder at start, and opening everything. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { checkStateFolder, OUR_FOLDERS } from "../src/state-check.ts"
import { openServerStorage } from "../src/index.ts"
import { realDisk } from "../src/disk.ts"
import { DeviceNotices, noticeSays, noticeWords, serverNotice, type OwnerNotice } from "../src/notices.ts"
import { readServerNotice } from "../../../contract/ts/connection.ts"
import { newContext } from "../../../contract/ts/read.ts"
import { FILES } from "../src/files.ts"
import { PLAIN } from "../src/stores/settings.ts"
import { FaultyDisk, FakeClock, withRoot, writeRaw, writeSealed, exists, modeOf, listDir, collector, openAll } from "./helpers.ts"
import { cases, noteCases } from "./cases.ts"
import { notes, samples, wrongShape, T0 } from "./samples.ts"

test("a missing state folder is made 0700 (with missing folders above it)", () =>
  withRoot(async (root) => {
    const target = path.join(root, "a", "b", "nebrio")
    const r = await checkStateFolder(target, realDisk)
    assert.ok(r.ok && r.created)
    for (const p of ["a", "a/b", "a/b/nebrio"]) assert.equal(modeOf(root, p), 0o700)
  }))

test("refused: not absolute, a link, a file, another user's, writable by group or others", () =>
  withRoot(async (root) => {
    assert.deepEqual((await checkStateFolder("relative/state", realDisk)).ok, false)
    const link = path.join(path.dirname(root), "link")
    fs.symlinkSync(root, link)
    const l = await checkStateFolder(link, realDisk)
    assert.ok(!l.ok && l.why === "link")
    const file = path.join(path.dirname(root), "file")
    fs.writeFileSync(file, "")
    const f = await checkStateFolder(file, realDisk)
    assert.ok(!f.ok && f.why === "not_a_folder")
    const other = new FaultyDisk()
    other.uidValue = 4242
    const o = await checkStateFolder(root, other)
    assert.ok(!o.ok && o.why === "not_owner")
    for (const mode of [0o770, 0o702, 0o777, 0o720]) {
      fs.chmodSync(root, mode)
      const w = await checkStateFolder(root, realDisk)
      assert.ok(!w.ok && w.why === "writable_by_others", mode.toString(8))
      assert.match(w.ok ? "" : w.says, /chmod 700/)
    }
    fs.chmodSync(root, 0o700)
    // A folder of ours inside, writable by others.
    fs.mkdirSync(path.join(root, "identity"), { mode: 0o700 })
    fs.chmodSync(path.join(root, "identity"), 0o777)
    const i = await checkStateFolder(root, realDisk)
    assert.ok(!i.ok && i.why === "writable_by_others" && i.path.endsWith("identity"))
    // openServerStorage refuses the same way.
    const c = collector()
    const s = await openServerStorage({ root, disk: realDisk, clock: new FakeClock(), notify: c.notify, settings: { projectsFolder: "/p", phoneWayIn: true } })
    assert.ok(!s.ok && s.check.why === "writable_by_others")
  }))

test("tightened with a notice: a state folder readable by others → 0700; private files → 0600", () =>
  withRoot(async (root) => {
    fs.chmodSync(root, 0o755)
    writeRaw(root, "devices.json", samples["devices.json"]!, 0o644)
    writeRaw(root, "providers.json", samples["providers.json"]!, 0o640)
    writeRaw(root, "setup-history/codex.json", '{"format":1,"changes":[]}', 0o644)
    await writeSealed(root, "settings.json", samples["settings.json"]!, PLAIN)
    const { storage, notices } = await openAll(root)
    assert.equal(modeOf(root, ""), 0o700)
    assert.equal(modeOf(root, "devices.json"), 0o600)
    assert.equal(modeOf(root, "providers.json"), 0o600)
    assert.equal(modeOf(root, "setup-history/codex.json"), 0o600)
    assert.deepEqual(
      notices.map((n) => (n.kind === "permissions_tightened" ? [n.file, n.from, n.to] : n.kind)),
      [
        ["(state folder)", 0o755, 0o700],
        ["devices.json", 0o644, 0o600],
        ["providers.json", 0o640, 0o600],
        ["setup-history/codex.json", 0o644, 0o600],
      ],
    )
    assert.equal(storage.devices.list().length, 1)
    assert.equal(noticeWords(notices[1]!), "devices.json was 0644; it is now 0600.")
  }))

/** Every file as in the samples, sealed ones sealed. */
async function fill(root: string): Promise<void> {
  writeRaw(root, "devices.json", samples["devices.json"]!)
  for (const c of cases) {
    if (c.sealedBut) await writeSealed(root, c.file, samples[c.file]!, c.sealedBut)
    else writeRaw(root, c.file, samples[c.file]!, c.mode ?? 0o600)
  }
}

test("open everything: leftovers of stopped writes removed; every store usable; idle waits for writes", () =>
  withRoot(async (root) => {
    await fill(root)
    writeRaw(root, "devices.json.tmp-0123456789ab", "half")
    writeRaw(root, "app/offer.json.tmp-0123456789ab", "half")
    writeRaw(root, "identity/server.key.tmp-0123456789ab", "half")
    writeRaw(root, "not-ours.tmp-zz", "kept: not our pattern")
    const { storage, notices } = await openAll(root)
    assert.deepEqual(notices, [])
    assert.deepEqual(listDir(root).filter((n) => n.includes(".tmp-")), ["not-ours.tmp-zz"])
    assert.deepEqual(listDir(root, "app"), ["offer.json"])
    assert.deepEqual(listDir(root, "identity"), ["settings.key", "settings.mark"])
    assert.equal(storage.devices.origin, "file")
    assert.equal(storage.settings.get().projectsFolder, "/home/owner/code")
    assert.equal(storage.kept.list().length, 1)
    assert.equal((await storage.setupHistory("claude_code")).list().length, 1)
    assert.equal(await storage.setupHistory("claude_code"), await storage.setupHistory("claude_code"))
    const p = storage.sessionsState.takeOff("s-z", 1)
    await storage.idle()
    await p
  }))

test("every notice has fixed words that hold nothing read from a file", () => {
  const all: OwnerNotice[] = [
    { kind: "set_aside", file: "x.json", storedAs: "x.json.damaged-1", why: "damaged" },
    { kind: "set_aside", file: "x.json", storedAs: "x.json.damaged-1", why: "newer" },
    { kind: "left_in_place", file: "x.json", why: "unreadable" },
    { kind: "devices_from_prev", why: "damaged" },
    { kind: "devices_from_prev", why: "missing" },
    { kind: "devices_from_prev", why: "stale" },
    { kind: "devices_broken", why: "damaged" },
    { kind: "devices_broken", why: "newer" },
    { kind: "set_aside", file: "devices.json", storedAs: "devices.json.damaged-1", why: "reset" },
    ...([{ why: "damaged" }, { why: "newer" }, { why: "damaged", stays: true }, { why: "newer", stays: true }] as const).flatMap((how): OwnerNotice[] => [
      { kind: "settings_reset", ...how },
      { kind: "providers_lost", ...how },
      { kind: "kept_messages_lost", ...how },
      { kind: "list_lost", file: "schedules.json", lost: 2, ...how },
    ]),
    ...(["settings.json", "isolated-choices.json", "isolated-answers.json", "agent-folders/index.json"] as const).flatMap((file) => (["changed", "removed", "newer", "unreadable"] as const).map((why): OwnerNotice => ({ kind: "sealed_reset", file, why }))),
    { kind: "list_lost", file: "schedules.json", lost: 1, why: "damaged" },
    { kind: "list_lost", file: "sealed-line.json", why: "damaged" },
    { kind: "permissions_tightened", file: "devices.json", from: 0o644, to: 0o600 },
  ]
  for (const n of all) {
    const w = noticeWords(n)
    assert.ok(w.length > 10 && !w.includes("undefined"), w)
    assert.ok(w.startsWith(noticeSays(n)), "the computer and the devices hear the same sentence")
    const told = serverNotice(n, T0)
    if (n.kind === "permissions_tightened" || (n.kind === "set_aside" && n.why === "reset")) assert.equal(told, null)
    else assert.deepEqual(readServerNotice(told, "notice", newContext()), { kind: told!.kind, says: noticeSays(n), at: T0 })
  }
  assert.match(noticeWords({ kind: "devices_broken", why: "damaged" }), /repair it or reset pairing/)
})

test("the devices hear it in the contract's words", () => {
  const sample = JSON.parse(fs.readFileSync(new URL("../../../contract/fixtures/server_changed~changed-outside.json", import.meta.url), "utf8")).notices
  const ours = (
    [
      { kind: "sealed_reset", file: "settings.json", why: "changed" },
      { kind: "list_lost", file: "schedules.json", lost: 3, why: "damaged" },
      { kind: "set_aside", file: "packages/index.json", storedAs: "x", why: "newer" },
    ] as OwnerNotice[]
  ).map((n) => serverNotice(n, sample[0].at)!)
  assert.deepEqual(ours.slice(1), sample.slice(1))
  assert.equal(ours[0]!.kind, sample[0].kind)
  assert.ok(ours[0]!.says.startsWith(`${sample[0].says} `), "and says after it what else went back")
  assert.match(noticeWords({ kind: "set_aside", file: "a/b.json", storedAs: "a/b.json.damaged-1", why: "damaged" }), /a\/b\.json, kept as a\/b\.json\.damaged-1/, "at the computer with the file's place")
})

test("storage.notices(): each file once, by the sentence that says most of it; what is found while the server runs comes to it; each stays the same thing, so that it can be told once", () =>
  withRoot(async (root, clock) => {
    for (const f of ["redirects.json", "schedules.json", "settings.json"]) writeRaw(root, f, "{ cut")
    writeRaw(root, "session-use.json", { format: 2 })
    writeRaw(root, "providers.json", { format: 2 })
    writeRaw(root, "accounts.json", samples["accounts.json"]!, 0o644)
    writeRaw(root, "copies/s-1/brought.json", "{ cut")
    const { storage, notices } = await openAll(root, realDisk, clock)
    const first = storage.notices()
    assert.deepEqual(
      first.map((n) => [n.kind, n.says.slice(0, 32)]),
      [
        ["changed_outside", "The server's settings were chang"],
        ["set_aside", "The server's settings couldn't b"],
        ["set_aside", "The list of where conversations "],
        ["newer_version", "The list of providers was writte"],
        ["newer_version", "The list of what sessions used w"],
        ["set_aside", "The list of schedules couldn't b"],
      ],
    )
    assert.ok(notices.some((n) => n.kind === "permissions_tightened"), "that is the owner's alone")
    clock.advance(5)
    await storage.files.open(FILES.brought, "s-1")
    const then = storage.notices()
    assert.equal(then.length, 7)
    assert.deepEqual(then.slice(0, 6).map((n, i) => n === first[i]), Array(6).fill(true))
    assert.equal(then[6]!.at, T0 + 5)
    assert.ok(!then[6]!.says.includes("s-1"))
    assert.deepEqual((await openAll(root, realDisk, clock)).storage.notices(), [], "until the server stops")
  }))

test("a file set aside isn't told beside what follows from it, whichever came first; the same found again takes the first one's place; taken away is changed outside", () => {
  const of = (...ns: OwnerNotice[]) => {
    const d = new DeviceNotices(new FakeClock(T0))
    for (const n of ns) d.add(n)
    return d.list().map((n) => [n.kind, n.says])
  }
  const aside: OwnerNotice = { kind: "set_aside", file: "devices.json", storedAs: "x", why: "damaged" }
  const prev: OwnerNotice = { kind: "devices_from_prev", why: "damaged" }
  for (const both of [[aside, prev], [prev, aside]]) assert.deepEqual(of(...both), [["set_aside", noticeSays(prev)]])
  assert.equal(of(prev, prev, { ...aside, file: "a.json" }, { ...aside, file: "a.json" }).length, 2)
  assert.equal(of({ kind: "sealed_reset", file: "settings.json", why: "removed" })[0]![0], "changed_outside")
})

test("a device list that can't be used is told until it is mended or reset; that the owner reset it is no news to a device", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json", "{ cut")
    const { storage, notices } = await openAll(root)
    assert.deepEqual(storage.notices().map((n) => n.kind), ["set_aside"])
    writeRaw(root, "devices.json", samples["devices.json"]!)
    await storage.devices.reload()
    assert.deepEqual(storage.notices(), [])
    writeRaw(root, "devices.json", { format: 2 })
    await storage.devices.reload()
    assert.deepEqual(storage.notices().map((n) => n.kind), ["newer_version"])
    await storage.resetPairing()
    assert.deepEqual(storage.notices(), [])
    writeRaw(root, "devices.json.prev", samples["devices.json"]!)
    writeRaw(root, "devices.json", "{ cut")
    await storage.devices.reload()
    assert.match(storage.notices()[0]!.says, /previous copy is used/)
    await storage.resetPairing()
    assert.deepEqual(storage.notices(), [])
    assert.ok(notices.some((n) => n.kind === "set_aside" && n.why === "reset"), "the owner sees where the old one is")
  }))

test("the state folder never lies in an older program's folder, nor leads into one by a link above it", () =>
  withRoot(async (root) => {
    const base = path.dirname(root)
    const old = path.join(base, "older")
    fs.mkdirSync(old)
    fs.symlinkSync(old, path.join(base, "other-name"))
    fs.symlinkSync(root, path.join(base, "to-state"))
    for (const p of [old, path.join(old, "a/b"), path.join(base, "other-name", "new")]) {
      const r = await checkStateFolder(p, realDisk, [old])
      assert.ok(!r.ok && r.why === "older_program", p)
    }
    assert.deepEqual(listDir(base, "older"), [], "nothing was made there")
    const led = await checkStateFolder(root, realDisk, [path.join(base, "to-state")])
    assert.ok(!led.ok && led.why === "older_program", "the older one's folder may itself be a link")
    assert.ok((await checkStateFolder(root, realDisk, [old, path.join(base, "never-there")])).ok)
    assert.ok((await checkStateFolder(path.join(base, "older-not"), realDisk, [old])).ok, "a name that only begins the same")
    const c = collector()
    const s = await openServerStorage({ root: old, notIn: [old], disk: realDisk, clock: new FakeClock(), notify: c.notify, settings: { projectsFolder: "/p", phoneWayIn: true } })
    assert.ok(!s.ok && s.check.why === "older_program")
  }))

test("folders of ours: readable by others → private and told, speech stays readable; writable by others → refused, but an account's folder is put right", () =>
  withRoot(async (root) => {
    for (const d of OUR_FOLDERS) fs.mkdirSync(path.join(root, d))
    fs.mkdirSync(path.join(root, "agent-folders/codex/cx-1"), { recursive: true })
    for (const d of [...OUR_FOLDERS, "agent-folders/codex", "agent-folders/codex/cx-1"]) fs.chmodSync(path.join(root, d), 0o755)
    fs.chmodSync(path.join(root, "agent-folders/codex/cx-1"), 0o777)
    const r = await checkStateFolder(root, realDisk)
    assert.ok(r.ok)
    assert.equal(modeOf(root, "speech"), 0o755)
    for (const d of [...OUR_FOLDERS.filter((x) => x !== "speech"), "agent-folders/codex", "agent-folders/codex/cx-1"]) assert.equal(modeOf(root, d), 0o700, d)
    assert.equal(r.notices.length, OUR_FOLDERS.length + 1)
    for (const d of [...OUR_FOLDERS, "agent-folders/codex"]) {
      fs.chmodSync(path.join(root, d), 0o775)
      const w = await checkStateFolder(root, realDisk)
      assert.ok(!w.ok && w.why === "writable_by_others" && w.path.endsWith(d), d)
      fs.chmodSync(path.join(root, d), 0o700)
    }
  }))

test("the folders of what running isolated sessions need are private, too: their sockets lie there", () =>
  withRoot(async (root) => {
    fs.mkdirSync(path.join(root, "sealed/.runs"), { recursive: true })
    fs.chmodSync(path.join(root, "sealed"), 0o700)
    fs.chmodSync(path.join(root, "sealed/.runs"), 0o755)
    const r = await checkStateFolder(root, realDisk)
    assert.deepEqual(r.ok && r.notices, [{ kind: "permissions_tightened", file: "sealed/.runs", from: 0o755, to: 0o700 }])
    assert.equal(modeOf(root, "sealed/.runs"), 0o700)
  }))

test("every file has a name that a person knows", () => {
  for (const file of [...cases, ...noteCases].map((c) => c.file)) assert.doesNotMatch(noticeSays({ kind: "set_aside", file, storedAs: "x", why: "damaged" }), /^A file of the server's/, file)
})

test("at the start: half-fetched parts and doors from before go, in every folder; what is finished stays", () =>
  withRoot(async (root) => {
    const gone = ["copies/s-1/about.json.tmp-0123456789ab", "attachments/u-1/meta.json.tmp-0123456789ab", "sealed/s-1.json.tmp-0123456789ab", "sealed/.runs/s-1/settings.json.tmp-0123456789ab", "packages/part/x", "speech/part/y", "less-reach/box-1/door/sock"]
    const stays = ["copies/s-1/files/a.tmp-0123456789ab", "packages/sha512/x", "speech/files/model", "less-reach/box-1/rules", "sealed/.runs/s-1/settings.json"]
    for (const f of [...gone, ...stays]) writeRaw(root, f, "x")
    await openAll(root)
    for (const f of gone) assert.ok(!exists(root, f), f)
    for (const f of stays) assert.ok(exists(root, f), f)
    assert.ok(exists(root, "less-reach/box-1/door"), "the folder itself: a container may have it mounted")
  }))

test("which provider a session runs with: what isn't known is said as not known, never as the subscription", () =>
  withRoot(async (root) => {
    writeRaw(root, "session-providers.json", samples["session-providers.json"]!)
    const { storage } = await openAll(root)
    assert.equal(await storage.paidThrough("s-1"), "p-1")
    assert.equal(await storage.paidThrough("s-2"), null)
  }))

const MARK = "zq7marked"
/** The same with every free text marked. */
function marked(v: unknown): unknown {
  if (typeof v === "string") return `${MARK} ${v}`
  if (Array.isArray(v)) return v.map(marked)
  if (typeof v === "object" && v !== null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, marked(x)]))
  return v
}

test("nothing that stood in a file is in a notice, in its words or in an error", () =>
  withRoot(async (root) => {
    const all = [...cases.map((c) => c.file), ...noteCases.map((c) => c.file), "devices.json", "providers.json"]
    const words: string[] = []
    for (const make of [
      (f: string) => JSON.stringify({ ...(marked(wrongShape[f] ?? notes[f]) as object), format: 1 }),
      (f: string) => JSON.stringify({ ...(marked(samples[f] ?? notes[f]) as object), format: 1 }),
      (f: string) => JSON.stringify({ ...(marked(samples[f] ?? notes[f]) as object), format: 99 }),
      () => `{ "format": 1, "${MARK}": ${MARK}`,
    ]) {
      for (const f of all) writeRaw(root, f, make(f))
      const { storage, notices } = await openAll(root)
      for (const c of cases) await (await c.of(storage)).change().catch((e: Error) => words.push(e.message, String(e.stack), JSON.stringify(e)))
      for (const c of noteCases) await c.open(storage.files)
      await storage.devices.remove("phone-1").catch((e: Error) => words.push(e.message, JSON.stringify(e)))
      words.push(...notices.flatMap((n) => [JSON.stringify(n), noticeWords(n)]))
      assert.ok(notices.length > 5)
    }
    for (const w of words) assert.ok(!w.includes(MARK), w)
  }))
