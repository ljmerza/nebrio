/** Each store's limits and special rules. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { KeptMessagesStore } from "../src/stores/kept-messages.ts"
import { RedirectsStore, SessionsStateStore, RefusedCallsStore, type RefusedCall } from "../src/stores/sessions.ts"
import { ContinuationsStore, type Arrangement } from "../src/stores/continuations.ts"
import { AccountsStore, ProvidersStore, SessionUseStore } from "../src/stores/accounts.ts"
import { AppOfferStore, SetupHistoryStore, SelfUpdateStore, UpkeepStore } from "../src/stores/upkeep.ts"
import { StorageError } from "../src/disk.ts"
import { DAY, HOUR, MINUTE } from "../src/clock.ts"
import { FaultyDisk, withRoot, folderFor, readJsonFile, writeRaw } from "./helpers.ts"
import { queued, samples, T0 } from "./samples.ts"

test("kept messages: kept once, in order, taken only when sent or returned, never dropped by age", () =>
  withRoot(async (root, clock) => {
    const k = await KeptMessagesStore.open(folderFor(root, undefined, clock).folder)
    assert.equal(await k.keep({ sessionId: "s-1", deviceId: "d", queued: queued("m-1") }), 0)
    assert.equal(await k.keep({ sessionId: "s-2", deviceId: "d", queued: queued("m-2") }), 1)
    assert.equal(await k.keep({ sessionId: "s-1", deviceId: "d", queued: queued("m-3") }), 2)
    assert.equal(await k.keep({ sessionId: "s-1", deviceId: "d", queued: queued("m-1", "again") }), 0, "the same message isn't kept twice")
    assert.deepEqual(k.list("s-1").map((m) => m.queued.messageId), ["m-1", "m-3"])
    await k.change("s-1", "m-3", (q) => {
      q.heldBy = { deviceId: "d", deviceName: "Pantry phone", since: T0 }
    })
    assert.equal(k.find("s-1", "m-3")?.queued.heldBy?.deviceName, "Pantry phone")
    await assert.rejects(k.change("s-1", "nope", () => {}), /not kept/)

    await k.setReturnAt("s-1", T0 + 30_000)
    assert.deepEqual(k.dueForReturn(T0), [])
    assert.deepEqual(k.dueForReturn(T0 + 30_000).map((m) => m.queued.messageId), ["m-1", "m-3"])
    await k.setReturnAt("s-1", undefined)
    assert.deepEqual(k.dueForReturn(T0 + 60_000), [])

    assert.equal((await k.take("s-1", "m-1"))?.queued.messageId, "m-1")
    assert.equal(await k.take("s-1", "m-1"), null)

    await k.setPendingName("s-1", "First", T0)
    await k.setPendingName("s-1", "Second", T0 + 1)
    assert.deepEqual(readJsonFile(root, "kept-messages.json").pendingNames, [{ sessionId: "s-1", name: "Second", askedAt: T0 + 1 }])
    assert.equal(k.pendingName("s-1")?.name, "Second")
    assert.equal(k.pendingName("s-2"), undefined)

    await k.laterWent({ sessionId: "s-1", messageId: "m-9", sentAt: T0, heldBecause: "later" })
    clock.advance(8 * DAY)
    await k.keep({ sessionId: "s-3", deviceId: "d", queued: queued("m-4") })
    const after = readJsonFile(root, "kept-messages.json") as any
    assert.deepEqual(after.laterSent, [], "later-sent records: 7 days")
    assert.deepEqual(after.messages.map((m: any) => m.queued.messageId), ["m-2", "m-3", "m-4"], "kept messages never age out")
  }))

test("kept messages: damaged → set aside, the owner told the devices still hold them, `lost`", () =>
  withRoot(async (root, clock) => {
    writeRaw(root, "kept-messages.json", "{")
    const { folder, notices } = folderFor(root, undefined, clock)
    const k = await KeptMessagesStore.open(folder)
    assert.equal(k.lost, true)
    assert.ok(notices.some((n) => n.kind === "kept_messages_lost"))
    const ok = await KeptMessagesStore.open(folderFor(root, undefined, clock).folder)
    assert.equal(ok.lost, false)
  }))

test("kept messages: a keep that couldn't be written is not kept (caller told)", () =>
  withRoot(async (root, clock) => {
    const disk = new FaultyDisk()
    const k = await KeptMessagesStore.open(folderFor(root, disk, clock).folder)
    disk.fail = (op) => (op === "fsync" ? "EIO" : undefined)
    await assert.rejects(k.keep({ sessionId: "s", deviceId: "d", queued: queued("m") }), StorageError)
    assert.deepEqual(k.list(), [])
  }))

test("redirects: 90 days; chains followed; a loop stops", () =>
  withRoot(async (root, clock) => {
    const r = await RedirectsStore.open(folderFor(root, undefined, clock).folder)
    await r.add({ from: "a", move: { to: "b", how: "cleared", old: "still_there", at: T0 }, followUntil: T0 + 10 * MINUTE })
    await r.add({ from: "b", move: { to: "c", how: "went_back", old: "gone", at: T0 + DAY } })
    assert.deepEqual(r.chain("a").map((x) => x.move.to), ["b", "c"])
    await r.add({ from: "c", move: { to: "a", how: "copied", old: "still_there", at: T0 + DAY } })
    assert.deepEqual(r.chain("a").map((x) => x.move.to), ["b", "c", "a"])
    clock.advance(90 * DAY)
    await r.add({ from: "x", move: { to: "y", how: "moved_agent", old: "finished", at: clock.now() } })
    assert.deepEqual((readJsonFile(root, "redirects.json") as any).redirects.map((x: any) => x.from), ["b", "c", "x"])
  }))

test("sessions state: open three hours, cut off by a restart 14 days and at most thirty, reported seven days, taken off kept", () =>
  withRoot(async (root, clock) => {
    const s = await SessionsStateStore.open(folderFor(root, undefined, clock).folder)
    const file = () => readJsonFile(root, "sessions-state.json") as any
    await s.takeOff("t-1", T0)
    await s.takeOff("t-1", T0)
    await s.keepForRestart({ sessionId: "o-1", agent: "claude_code", folder: "/p", latestUseAt: T0, bootId: "b" })
    await Promise.all(Array.from({ length: 32 }, (_, i) => s.noteComputerWentDown(`c-${i}`, T0 + i)))
    await s.reported("r-1", "finished", T0)
    await s.setGoOnSwitch("k-1", false)
    assert.equal(file().computerWentDown.length, 30)
    assert.equal(file().computerWentDown[0].sessionId, "c-2", "the newest thirty")
    assert.equal(s.isTakenOff("t-1"), true)
    assert.equal(s.get().takenOff.length, 1)
    assert.equal(s.goOnSwitch("k-1"), false)

    clock.advance(3 * HOUR - 1)
    await s.reported("r-2", "failed", clock.now())
    assert.equal(file().open.length, 1)
    clock.advance(1)
    await s.reported("r-3", "failed", clock.now())
    assert.deepEqual(file().open, [])
    clock.t = T0 + 7 * DAY
    await s.setGoOnSwitch("k-1", undefined)
    assert.deepEqual(file().reported.map((r: any) => r.sessionId), ["r-2", "r-3"])
    assert.deepEqual(file().goOnSwitch, [])
    assert.equal(file().computerWentDown.length, 30)
    clock.t = T0 + 14 * DAY + 5
    await s.takeOff("t-2", clock.now())
    assert.deepEqual(file().computerWentDown.map((c: any) => c.sessionId), Array.from({ length: 26 }, (_, i) => `c-${i + 6}`))
    assert.deepEqual(file().takenOff.map((t: any) => t.sessionId), ["t-1", "t-2"], "until its file is gone")
    await s.forgetTakenOff(["t-1"])
    assert.equal(s.isTakenOff("t-1"), false)
  }))

test("who started a session is known a month after it left the list, and as long as it is there", () =>
  withRoot(async (root, clock) => {
    const s = await SessionsStateStore.open(folderFor(root, undefined, clock).folder)
    await s.update((d) => d.startedBy.push(...["s-1", "s-2", "s-3"].map((sessionId) => ({ sessionId, by: { kind: "computer" as const }, at: T0 }))))
    await s.listIs(["s-1", "s-3"], clock.now())
    clock.advance(30 * DAY)
    await s.listIs(["s-3"], clock.now())
    clock.advance(DAY - 1)
    await s.listIs(["s-3"], clock.now())
    const known = async () => (await SessionsStateStore.open(folderFor(root, undefined, clock).folder)).get().startedBy.map((x) => x.sessionId)
    assert.deepEqual(await known(), ["s-1", "s-2", "s-3"])
    clock.advance(1)
    assert.deepEqual(await known(), ["s-1", "s-3"], "s-2 left first")
    await s.listIs(["s-1", "s-3"], clock.now())
    clock.advance(30 * DAY)
    assert.deepEqual(await known(), ["s-1", "s-3"], "one that came back stays")
  }))

test("refused calls: fifty per session, seven days, newest first; dismissed and let through kept as long", () =>
  withRoot(async (root, clock) => {
    const r = await RefusedCallsStore.open(folderFor(root, undefined, clock).folder)
    const call = (s: string, i: number, at: number): RefusedCall => ({ sessionId: s, id: `c-${i}`, at, tool: "Bash", action: { kind: "run", command: "rm" }, reason: "r", by: "agent" })
    await Promise.all(Array.from({ length: 55 }, (_, i) => r.add(call("s-1", i, T0 + i))))
    await r.add(call("s-2", 0, T0))
    assert.equal(r.list("s-1").length, 50)
    assert.equal(r.list("s-1")[0]!.id, "c-54")
    assert.equal(r.list("s-1")[49]!.id, "c-5")
    assert.equal((readJsonFile(root, "refused-calls.json") as any).calls.length, 51)
    assert.equal(await r.dismiss("s-1", "c-54", T0 + 100), true)
    assert.equal(await r.dismiss("s-1", "c-54", T0 + 200), true)
    assert.equal(r.list("s-1")[0]!.dismissed, T0 + 100)
    assert.equal(await r.letThrough("s-1", "c-53", T0 + 100), true)
    assert.equal(await r.dismiss("s-9", "x", T0), false)
    clock.t = T0 + 7 * DAY + 53
    assert.deepEqual(r.list("s-1").map((c) => c.id), ["c-54"])
    await r.add(call("s-3", 0, clock.now()))
    assert.deepEqual((readJsonFile(root, "refused-calls.json") as any).calls.map((c: any) => c.sessionId), ["s-1", "s-3"])
  }))

const will = (sessionId: string, at: number, keepUntil = T0 + DAY): Arrangement => ({
  sessionId,
  stopId: `stop-${sessionId}`,
  wall: { kind: "account", agent: "claude_code", trouble: { kind: "wait", window: "short", endsAt: at } },
  whatNext: { kind: "by_itself", at, after: "limit" },
  continuedAt: [],
  keepUntil,
})

test("continuations: due only when its moment came; claimed once, on disk first; never twice, even after a restart", () =>
  withRoot(async (root, clock) => {
    const c = await ContinuationsStore.open(folderFor(root, undefined, clock).folder)
    await c.arrange(will("s-1", T0 + HOUR))
    await c.arrange({ ...will("s-2", T0), whatNext: { kind: "something_first", first: "pay" } })
    await c.arrange({ ...will("s-4", T0), whatNext: { kind: "ready", says: "Its time passed.", lapsesAt: T0 + DAY } })
    await c.arrange({ ...will("s-5", T0), whatNext: { kind: "if_arranged", says: "You switched it off." } })
    await c.arrange({ ...will("s-6", T0), whatNext: { kind: "not_from_here", agentSays: "The agent says it will go on at 11:00." } })
    for (const id of ["s-2", "s-4", "s-5", "s-6"]) assert.equal(await c.claim(id, `stop-${id}`, T0), false, `${id}: something is left for the person to do`)
    await c.arrange({ ...will("s-3", T0), whatNext: { kind: "by_itself", at: T0, after: "limit" }, agentDoes: true })
    assert.equal(await c.claim("s-3", "stop-s-3", T0), false, "what the agent does by itself isn't done by us too")
    assert.deepEqual(c.due(T0), [])
    assert.equal(await c.claim("s-1", "stop-s-1", T0), false, "not yet")
    clock.advance(HOUR)
    assert.deepEqual(c.due(clock.now()).map((a) => a.sessionId), ["s-1"])
    assert.equal(await c.claim("s-1", "stop-other", clock.now()), false, "another stop")
    assert.equal(await c.claim("s-1", "stop-s-1", clock.now()), true)
    assert.equal(await c.claim("s-1", "stop-s-1", clock.now() + 1), false, "at most one per stop")
    assert.deepEqual(c.due(clock.now()), [])
    const c2 = await ContinuationsStore.open(folderFor(root, undefined, clock).folder)
    assert.deepEqual(c2.due(clock.now()), [])
    assert.equal(await c2.claim("s-1", "stop-s-1", clock.now()), false)
    assert.ok(c2.get("s-1")!.keepUntil >= clock.now() + HOUR, "as long as it counts as going round in circles")

    // The same stop arranged again keeps its continuations; a new stop is due again.
    await c2.arrange(will("s-1", T0 + HOUR))
    assert.deepEqual(c2.get("s-1")!.continuedAt, [T0 + HOUR])
    assert.deepEqual(c2.due(clock.now()), [])
    await c2.arrange({ ...will("s-1", clock.now() + MINUTE), stopId: "stop-2", continuedAt: [T0 + HOUR] })
    clock.advance(MINUTE)
    assert.deepEqual(c2.due(clock.now()).map((a) => a.stopId), ["stop-2"])
    assert.equal(await c2.remove("s-1"), true)
    assert.equal(c2.get("s-1"), undefined)
  }))

test("continuations: one that goes on as soon as the way is clear is due at once, and claimed once for each stop", () =>
  withRoot(async (root, clock) => {
    const c = await ContinuationsStore.open(folderFor(root, undefined, clock).folder)
    const asSoonAs = { ...will("s-1", T0), whatNext: { kind: "by_itself", after: "sign_in" } } as Arrangement
    await c.arrange({ ...asSoonAs, continuedAt: [T0 - HOUR] })
    assert.deepEqual(c.due(T0).map((a) => a.sessionId), ["s-1"])
    assert.deepEqual(await Promise.all([c.claim("s-1", "stop-s-1", T0), c.claim("s-1", "stop-s-1", T0)]), [true, false])
    await c.arrange(asSoonAs)
    assert.deepEqual(c.due(T0), [])
    assert.equal(await (await ContinuationsStore.open(folderFor(root, undefined, clock).folder)).claim("s-1", "stop-s-1", T0 + 1), false)
  }))

test("continuations fail safe: a claim that can't be written means no continuation; damaged means none; unknown kinds never act", () =>
  withRoot(async (root, clock) => {
    const disk = new FaultyDisk()
    const c = await ContinuationsStore.open(folderFor(root, disk, clock).folder)
    await c.arrange(will("s-1", T0))
    disk.fail = (op) => (op === "rename" ? "ENOSPC" : undefined)
    await assert.rejects(c.claim("s-1", "stop-s-1", T0), StorageError)
    disk.fail = null
    assert.deepEqual(c.get("s-1")!.continuedAt, [])

    writeRaw(root, "continuations.json", "{ not json")
    const d = await ContinuationsStore.open(folderFor(root, undefined, clock).folder)
    assert.deepEqual(d.due(T0 + DAY), [])

    const odd = structuredClone(samples["continuations.json"]) as any
    odd.arrangements[0].whatNext = { kind: "by_itself_maybe", at: T0, by: "nebrio" }
    odd.arrangements[0].keepUntil = T0 + DAY
    writeRaw(root, "continuations.json", odd)
    const u = await ContinuationsStore.open(folderFor(root, undefined, clock).folder)
    assert.equal(u.store.origin, "file", "an unknown variant isn't damage")
    assert.deepEqual(u.due(T0 + HOUR), [])
    assert.equal(await u.claim("s-1", "stop-1", T0 + HOUR), false)
    await u.arrange(will("s-5", T0 + DAY * 2, T0 + DAY * 3))
    assert.equal((readJsonFile(root, "continuations.json") as any).arrangements[0].whatNext.kind, "by_itself_maybe", "kept")
  }))

test("continuations: kept until keepUntil; sign-in rounds once per session, a day", () =>
  withRoot(async (root, clock) => {
    const c = await ContinuationsStore.open(folderFor(root, undefined, clock).folder)
    await c.arrange(will("s-1", T0, T0 + 12 * HOUR))
    assert.equal(await c.claimSignInRound("occ-1", "s-1", T0), true)
    assert.equal(await c.claimSignInRound("occ-1", "s-1", T0), false)
    assert.equal(await c.claimSignInRound("occ-1", "s-2", T0), true)
    assert.equal(c.continuedAfterSignIn("occ-1", "s-2"), true)
    clock.advance(12 * HOUR)
    assert.equal(c.get("s-1"), undefined)
    clock.advance(12 * HOUR)
    await c.arrange(will("s-9", clock.now(), clock.now() + HOUR))
    const f = readJsonFile(root, "continuations.json") as any
    assert.deepEqual(f.arrangements.map((a: any) => a.sessionId), ["s-9"])
    assert.deepEqual(f.signInRounds, [])
  }))

test("accounts: per agent, made when first changed, trouble ends", () =>
  withRoot(async (root, clock) => {
    const a = await AccountsStore.open(folderFor(root, undefined, clock).folder)
    assert.equal(a.get("codex"), undefined)
    await a.setTrouble("codex", { trouble: { kind: "pay", errand: "balance" }, since: T0, occurrence: "o" })
    await a.change("codex", (x) => (x.lastAutoVersionCheckDay = "2026-12-14"))
    assert.equal(a.get("codex")?.trouble?.occurrence, "o")
    await a.setTrouble("codex", undefined)
    assert.deepEqual(readJsonFile(root, "accounts.json"), { format: 1, agents: [{ agent: "codex", lastAutoVersionCheckDay: "2026-12-14" }] })
  }))

test("providers: keys stay in the file (0600); removal leaves a tombstone without its key; damage → none, `lost`", () =>
  withRoot(async (root, clock) => {
    writeRaw(root, "providers.json", samples["providers.json"]!)
    const p = await ProvidersStore.open(folderFor(root, undefined, clock).folder)
    assert.equal(p.lost, false)
    await p.save({ ...(p.get("p-1") as any), name: "OpenRouter", futureProvider: undefined })
    assert.equal((readJsonFile(root, "providers.json") as any).providers[0].futureProvider, 1, "unknown fields kept through an edit")
    assert.equal(p.get("p-1")?.key, "sk-or-secret")
    assert.equal(await p.remove("p-1", T0), true)
    assert.equal(p.get("p-1")?.removedAt, T0)
    assert.equal(p.get("p-1")?.key, undefined)
    assert.deepEqual(p.active(), [])
    assert.equal(p.all().length, 1)
    assert.equal(await p.remove("nope", T0), false)
    assert.ok(!JSON.stringify(readJsonFile(root, "providers.json")).includes("sk-or-secret"))

    writeRaw(root, "providers.json", '{"format":1,"providers":[{"id":1}]}')
    const { folder, notices } = folderFor(root, undefined, clock)
    const lost = await ProvidersStore.open(folder)
    assert.equal(lost.lost, true)
    assert.deepEqual(lost.all(), [])
    assert.ok(notices.some((n) => n.kind === "providers_lost"))
  }))

test("session use: a week after last seen; not known otherwise", () =>
  withRoot(async (root, clock) => {
    const s = await SessionUseStore.open(folderFor(root, undefined, clock).folder)
    await s.record({ sessionId: "s-1", lastSeenAt: T0, tokens: { fresh: 1, written: 0, reread: 0, output: 0 }, saidByAgent: true })
    assert.equal(s.get("s-1")?.tokens.fresh, 1)
    clock.advance(7 * DAY)
    assert.equal(s.get("s-1"), undefined)
    await s.record({ sessionId: "s-2", lastSeenAt: clock.now(), tokens: { fresh: 2, written: 0, reread: 0, output: 0 }, saidByAgent: false })
    assert.deepEqual((readJsonFile(root, "session-use.json") as any).sessions.map((x: any) => x.sessionId), ["s-2"])
  }))

test("upkeep: nothing is known before a look; one update at a time, on disk before it begins; the last twenty kept, newest first", () =>
  withRoot(async (root, clock) => {
    const u = await UpkeepStore.open(folderFor(root, undefined, clock).folder)
    assert.equal(u.looked("codex"), false)
    await u.change("codex", (p) => ((p.checkedAt = T0), (p.newest = "2.0.0")))
    assert.equal(u.looked("codex"), true)
    const run = { from: "1.0.0", startedAt: T0, outputPath: "/x", how: "tap" } as const
    assert.deepEqual(await Promise.all([u.begin("codex", run), u.begin("codex", run)]), [true, false])
    assert.equal((readJsonFile(root, "upkeep.json") as any).programs[0].running.from, "1.0.0")
    for (let i = 0; i < 22; i++) await u.ended("codex", { from: `1.${i}.0`, to: `1.${i + 1}.0`, at: T0 + i, how: "tap", result: "changed" })
    const p = u.of("codex")!
    assert.equal(p.running, undefined)
    assert.equal(p.seen, "1.22.0")
    assert.deepEqual([p.history.length, p.history[0]!.to, p.history.at(-1)!.to], [20, "1.22.0", "1.3.0"])
    writeRaw(root, "upkeep.json", "{")
    assert.equal((await UpkeepStore.open(folderFor(root, undefined, clock).folder)).looked("codex"), false, "damaged: nothing by itself before the next look")
  }))

test("setup history: the last twenty, 0600; undo drops the newest", () =>
  withRoot(async (root, clock) => {
    const h = await SetupHistoryStore.open(folderFor(root, undefined, clock).folder, "claude_code")
    for (let i = 0; i < 23; i++) await h.add({ at: T0 + i, deviceId: "d", path: "/p", before: `v${i}`, afterSha256: "a".repeat(64), summary: "s" })
    assert.equal(h.list().length, 20)
    assert.equal(h.list()[0]!.before, "v3")
    assert.equal(h.last()?.before, "v22")
    assert.equal((await h.dropLast())?.before, "v22")
    assert.equal(h.last()?.before, "v21")
    await assert.rejects(SetupHistoryStore.open(folderFor(root).folder, "../x"))
  }))

test("app offer and self-update: set, withdraw, read back", () =>
  withRoot(async (root, clock) => {
    const a = await AppOfferStore.open(folderFor(root, undefined, clock).folder)
    await a.set({ version: "1.0.0", versionCode: 1_000_000, sha256: "c".repeat(64), source: "release" }, "nebrio-phone-1.0.0.apk")
    assert.equal((await AppOfferStore.open(folderFor(root).folder)).get().file, "nebrio-phone-1.0.0.apk")
    await a.set(null)
    assert.deepEqual(readJsonFile(root, "app/offer.json"), { format: 1, offer: null })
    const s = await SelfUpdateStore.open(folderFor(root, undefined, clock).folder)
    await s.update((d) => {
      d.inFlight = { from: "1.0.0", to: "1.1.0", startedAt: T0, previousInstall: "/opt/x" }
    })
    assert.equal((await SelfUpdateStore.open(folderFor(root).folder)).get().inFlight?.to, "1.1.0")
    // It failed before a release was known: that is no damage.
    await s.update((d) => (d.failure = { why: "bad_release", says: "x", at: T0, attempts: 1, nextTryAt: null }))
    const again = await SelfUpdateStore.open(folderFor(root).folder)
    assert.equal(again.store.origin, "file")
    assert.equal(again.get().failure?.why, "bad_release")
  }))
