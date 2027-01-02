/** How much of the disk an isolated session may take, what becomes of one that took it, and what the computer keeps for itself (DESIGN §10.33; SAFETY TS-152, TS-158, TS-159). */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { SAYS } from "../../box/src/words.ts"
import { AGENT, follow, refused, resting, running } from "./helpers/commands.ts"
import { sample, SESSION, SESSION2, settle, until, World } from "./helpers/world.ts"
import { NO_INTERNET } from "./helpers/shelf.ts"

const LIMIT = { timeout: 60_000 }
const MB = 1024 ** 2
const GB = 1024 ** 3
/** A size's gigabyte is a hundred kilobytes here, so that real files can fill it: 10 GB are a megabyte. */
const SMALL = { room: { gb: MB / 10, filesPerGb: 40 } }
const agent = (w: World, id = SESSION) => w.docker.containers.get(`nebrio-box-${id}`)
const runs = (w: World, id = SESSION): boolean => agent(w, id) !== undefined
const room = (w: World, id = SESSION): any => w.parts.get(id)?.sealedRun?.room
/** So many seconds, each with all that comes of it. */
async function seconds(w: World, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    w.h.move(1000)
    await settle(4)
  }
  await w.storage.idle()
  await settle(4)
}
async function ended(w: World, id = SESSION): Promise<any> {
  for (let i = 0; i < 60 && runs(w, id); i++) await seconds(w, 1)
  await until(() => !runs(w, id) && w.record(id).look !== undefined && w.record(id).look.kind !== "looking" && w.parts.get(id)?.sealedEnd !== undefined)
  return w.parts.get(id)!.sealedEnd
}
const put = (dir: string, name: string, bytes: number): void => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
  fs.writeFileSync(path.join(dir, name), Buffer.alloc(bytes, 1))
}

test("TS-159: one that wrote all it may is held still, then ended; everything it had is there, and with more room it goes on in the same copy with the same conversation", LIMIT, async (t) => {
  const w = await World.make(t, { extra: SMALL })
  const { folder } = await w.begin({ onCopy: true, sessionId: SESSION })
  const talk = (): string => path.join(w.docker.source(`nebrio-box-${SESSION}`, "/home/sealed/.claude/projects"), folder.replace(/[^A-Za-z0-9]/g, "-"), `${SESSION}.jsonl`)
  const said = `${JSON.stringify({ type: "user", message: { content: "Write the tenor part" } })}\n`
  fs.mkdirSync(path.dirname(talk()), { recursive: true })
  fs.writeFileSync(talk(), said)
  // In the middle of a commit: what lies in there half-made is as good as anything else.
  fs.writeFileSync(path.join(folder, "main.ts"), "console.log(2)\n")
  fs.writeFileSync(path.join(folder, ".git", "index.lock"), "half")
  put(folder, "build/recordings/a.wav", 0.83 * MB)
  await seconds(w, 40)
  assert.ok(runs(w), "it hasn't written all yet")
  assert.deepEqual([room(w).near, room(w).disk, room(w).most[0].where.text], [true, { kind: "up_to", gb: 10 }, "build"])
  put(folder, "build/recordings/b.wav", 0.4 * MB)
  const order: string[] = []
  w.docker.before = (a) => void (["pause", "rm"].includes(a[0]!) && a.at(-1) === `nebrio-box-${SESSION}` && order.push(a[0]!))
  const end = await ended(w)
  assert.deepEqual([end.how, w.record().overBecause], ["room_used_up", "room_used_up"])
  assert.deepEqual(order, ["pause", "rm"], "nothing in there writes on while it is ended")
  assert.ok(w.docker.volumes.has(`nebrio-box-home-${SESSION}`), "its own files")
  const all = ["main.ts", ".git/index.lock", "build/recordings/a.wav", "build/recordings/b.wav"]
  assert.deepEqual(all.map((f) => fs.existsSync(path.join(folder, f))), all.map(() => true))
  assert.equal(w.record().written.bytes > MB, true)

  const no = await w.back()
  assert.ok(!no.ok)
  const want = sample("session.pick_up.answer~no-room").refused
  assert.deepEqual([no.refused.cause, no.refused.says, no.refused.retry, no.refused.field], [want.cause, want.says, want.retry, want.field])
  const less = await w.no("sealed.more_room", { sessionId: SESSION, disk: { kind: "up_to", gb: 10 } })
  assert.deepEqual([less.cause, less.field], ["invalid", "disk"])
  assert.match(less.says, /^It has written 1\.\d MB already\. Choose more than that\.$/)
  assert.deepEqual(await w.ok("sealed.more_room", { sessionId: SESSION, disk: { kind: "up_to", gb: 20 } }), { done: true, already: false })
  assert.deepEqual(await w.ok("sealed.more_room", { sessionId: SESSION, disk: { kind: "up_to", gb: 20 } }), { done: true, already: true })
  assert.deepEqual(room(w).disk, { kind: "up_to", gb: 20 })
  assert.equal(runs(w), false, "it starts nothing")

  const back = await w.back()
  assert.ok(back.ok, JSON.stringify(back))
  assert.equal(back.folder, folder)
  assert.ok(back.terminal.args.includes("--resume"))
  assert.deepEqual(all.map((f) => fs.existsSync(path.join(folder, f))), all.map(() => true))
  assert.equal(fs.readFileSync(talk(), "utf8"), said, "what was said lies where the agent reads it")
  assert.ok(w.box().run.some((a) => a.includes(`src=nebrio-box-home-${SESSION}`)), "in the same volume")
  await seconds(w, 40)
  assert.ok(runs(w))
})

test("near its size the session hears it once, with what takes the most, and once more at 90 %", LIMIT, async (t) => {
  const w = await World.make(t, { extra: SMALL })
  const { folder } = await w.begin({ onCopy: true })
  w.cards.set(SESSION, resting({ id: SESSION }))
  put(folder, "node_modules/x/y.js", 0.74 * MB)
  await seconds(w, 40)
  await until(async () => (await seconds(w, 1), w.told.length === 1))
  assert.match(w.told[0]!.words, /^You have written [0-9.]+ MB of the 10 GB this session may take on the disk; .* Most of it: node_modules \([0-9.]+ MB\)/)
  await seconds(w, 60)
  assert.equal(w.told.length, 1, "told one time")
  put(folder, "node_modules/z", 0.13 * MB)
  await seconds(w, 40)
  const heard = JSON.stringify((await w.hook(SESSION, "PostToolUse", { tool_name: "Bash" })).body)
  assert.match(heard, /You have written [0-9.]+ MB of the 10 GB/, "one at work hears it with its next step")
  assert.doesNotMatch(JSON.stringify((await w.hook(SESSION, "PostToolUse", { tool_name: "Bash" })).body), /You have written/)
})

test("of a folder it works in itself only what came to it counts, for as long as it goes on, also after a restart of the server", LIMIT, async (t) => {
  const w = await World.make(t, { extra: SMALL })
  put(w.folder, "old.bin", 5 * MB)
  await w.begin()
  await seconds(w, 40)
  assert.ok(runs(w))
  assert.ok(room(w).usedBytes < 0.2 * MB, String(room(w).usedBytes))
  await w.restart()
  put(w.folder, "new.bin", 0.4 * MB)
  await seconds(w, 40)
  assert.ok(room(w).usedBytes > 0.4 * MB && room(w).usedBytes < 0.6 * MB, String(room(w).usedBytes))
  await w.end()
  // What the person puts there while nothing runs isn't told from its own any more: it counts, and that is never too little.
  const back = await w.back()
  assert.ok(back.ok)
  await seconds(w, 40)
  put(w.folder, "more.bin", 1.2 * MB)
  assert.equal((await ended(w)).how, "room_used_up")
  assert.ok(fs.existsSync(path.join(w.folder, "old.bin")) && fs.existsSync(path.join(w.folder, "more.bin")))
})

test("what it keeps with Docker counts, and files count as well as bytes", LIMIT, async (t) => {
  for (const du of [{ bytes: 1.1 * MB, inodes: 10 }, { bytes: 4096, inodes: 500 }]) {
    const w = await World.make(t, { extra: SMALL })
    await w.begin()
    await seconds(w, 2)
    w.docker.du = du
    await until(async () => (await seconds(w, 5), !runs(w)))
    assert.equal((await ended(w)).how, "room_used_up")
  }
})

test("a size chosen for this one holds instead of the server's, and none at all is told as that", LIMIT, async (t) => {
  const w = await World.make(t, { extra: SMALL })
  const five = await w.begin({ onCopy: true, disk: { kind: "up_to", gb: 5 } })
  const all = await w.begin({ onCopy: true, folder: w.project(1), sessionId: SESSION2, disk: { kind: "no_limit" } })
  for (const { folder } of [five, all]) put(folder, "big.bin", 0.7 * MB)
  await ended(w)
  await seconds(w, 40)
  assert.ok(runs(w, SESSION2))
  assert.deepEqual([room(w, SESSION2).disk, room(w, SESSION2).near, w.record(SESSION2).disk], [{ kind: "no_limit" }, false, { kind: "no_limit" }])
})

test("a smaller size for all holds at once, but never for less than one has written already and a tenth more", LIMIT, async (t) => {
  const w = await World.make(t, { extra: SMALL })
  const { folder } = await w.begin({ onCopy: true })
  put(folder, "big.bin", 0.72 * MB)
  await seconds(w, 40)
  assert.deepEqual(await w.ok("isolated_room.set", { change: { kind: "disk", size: { kind: "up_to", gb: 5 } } }), { done: true, already: false })
  assert.deepEqual(w.settingsTold, ["dev-77"], "every device hears of it")
  await seconds(w, 40)
  assert.ok(runs(w))
  assert.deepEqual(w.record().disk, { kind: "up_to", gb: Math.ceil((room(w).usedBytes * 1.1) / SMALL.room.gb) })
})

test("a count that stands still is made anew once, and then ends the session: what can't be counted isn't taken for little", LIMIT, async (t) => {
  const w = await World.make(t)
  await w.begin()
  await seconds(w, 2)
  const name = `nebrio-box-${SESSION}-count`
  // The counter died: another one takes its place, and the session goes on.
  w.docker.containers.delete(name)
  put(w.folder, "x.bin", 6 * MB)
  w.docker.du = { bytes: 7 * MB, inodes: 5 }
  w.free -= 6 * MB
  await seconds(w, 60)
  assert.ok(w.docker.containers.has(name) && runs(w))
  w.docker.counts = false
  w.free -= 6 * MB
  const end = await ended(w)
  assert.deepEqual([end.how, end.says], ["failed", SAYS.stoppedFor.not_counted])
  assert.ok(w.docker.volumes.has(`nebrio-box-home-${SESSION}`))
})

test("where the counter can't be started, or doesn't answer before the session's first word, nothing is started", LIMIT, async (t) => {
  const w = await World.make(t, { extra: { room: { stillMs: 600 } } })
  for (const breaks of [() => (w.docker.failWhen = (a) => a[0] === "run" && a.some((x) => x.endsWith("-count"))), () => ((w.docker.failWhen = null), (w.docker.counts = false))]) {
    breaks()
    for (const o of [{}, { network: "less" as const, less: NO_INTERNET }]) {
      const r = await w.start({ ...o, sessionId: randomUUID() })
      assert.ok(!r.ok)
      assert.deepEqual([r.refused.cause, r.refused.retry], ["busy", "later"])
      assert.doesNotMatch(r.refused.says, /internet|network/)
      assert.deepEqual(w.docker.names(), [])
    }
  }
})

test("the shared file with the sign-in is held to a size: whoever filled it ends, and it is made anew", LIMIT, async (t) => {
  const w = await World.make(t)
  await w.begin()
  await seconds(w, 2)
  w.docker.signin = 90 * MB
  w.free -= 5 * MB
  w.agent.signOut()
  assert.match((await ended(w)).says, /filled with something else.*sign the isolated sessions in anew/s)
  assert.ok(w.docker.volumes.has(`nebrio-box-home-${SESSION}`), "its own folder did nothing")
  w.docker.signin = 400
  await w.sealed.isolatedBox.ask("claude_code", 1000)
  const r = await w.start({ sessionId: SESSION2, folder: w.other })
  assert.equal(!r.ok && r.refused.says, SAYS.signInEmptied)
})

test("TS-158: whatever the sizes say, the computer keeps room for itself: under half of it all are held, the one that writes the most is ended, and the others go on", LIMIT, async (t) => {
  const w = await World.make(t)
  await w.ok("isolated_room.set", { change: { kind: "disk", size: { kind: "no_limit" } } })
  const ids = [SESSION, SESSION2, randomUUID()]
  for (const [i, sessionId] of ids.entries()) await w.begin({ sessionId, folder: w.project(i) })
  await seconds(w, 2)
  // The second one writes without end.
  w.free = 12 * GB
  w.docker.duOf.set(SESSION2, { bytes: 50 * GB, inodes: 9 })
  await seconds(w, 12)
  assert.ok(ids.every((id) => runs(w, id)), "nothing is ended while what is kept is there by half")
  w.free = 4 * GB
  await seconds(w, 1)
  assert.deepEqual(ids.map((id) => agent(w, id)!.paused === true), [true, true, true])
  assert.equal((await ended(w, SESSION2)).how, "computer_full")
  assert.ok(fs.existsSync(w.project(1)) && w.docker.volumes.has(`nebrio-box-home-${SESSION2}`))
  // Not enough came free of that: the others stand still, and none of them is ended for what it didn't do.
  await seconds(w, 30)
  assert.deepEqual([ids.map((id) => runs(w, id)), agent(w)!.paused], [[true, false, true], true])
  w.free = 60 * GB
  await seconds(w, 10)
  assert.deepEqual([agent(w)!.paused, agent(w, ids[2])!.paused], [false, false])
})

test("with less free than is kept nothing starts or is picked up, in the contract's words, and it is a no only for now", LIMIT, async (t) => {
  const w = await World.make(t)
  await w.begin()
  await w.end()
  w.free = 8.4 * GB
  const calls = w.docker.calls.length
  for (const r of [await w.start({ sessionId: SESSION2 }), await w.back()]) {
    assert.ok(!r.ok)
    assert.deepEqual([r.refused.cause, r.refused.retry, r.refused.field], ["no_room", "later", undefined])
    assert.equal(r.refused.says, "Nothing was started: the disk has 8.4 GB free, and 10 GB are kept free for the computer.")
  }
  assert.ok(!w.docker.calls.slice(calls).some((c) => c[0] === "run"))
  assert.match((await w.no("sealed.image.build", {})).says, /the disk has 8\.4 GB free/)
  const read = await w.ok("isolated_room.read")
  assert.deepEqual([read.roomForOne, read.disk.freeBytes, read.disk.keptFreeBytes, read.says], [false, Math.floor(8.4 * GB), 10 * GB, "Nothing starts: the disk has 8.4 GB free, and 10 GB are kept free for the computer."])
  const more = await w.no("sealed.more_room", { sessionId: SESSION, disk: { kind: "up_to", gb: 50 } })
  assert.deepEqual([more.cause, more.says], ["no_room", "The disk has 8.4 GB free, and 10 GB are kept free for the computer."])
})

test("another size for one that isn't there any more, or whose copy was removed, is refused as that", LIMIT, async (t) => {
  const w = await World.make(t)
  const disk = { kind: "no_limit" }
  assert.deepEqual([(await w.no("sealed.more_room", { sessionId: SESSION, disk })).cause], ["gone"])
  await w.begin({ onCopy: true })
  await w.end()
  await w.ok("sealed.kept.discard", { sessionIds: [SESSION] }, { yes: ["discard_copies"] }).catch(() => fs.rmSync(path.join(w.state, "copies", SESSION), { recursive: true, force: true }))
  fs.rmSync(path.join(w.state, "copies", SESSION), { recursive: true, force: true })
  assert.deepEqual(await w.no("sealed.more_room", { sessionId: SESSION, disk }), sample("sealed.more_room.answer~gone").refused)
})

test("a size is written as it is chosen, and one of which not even one fits can't be", LIMIT, async (t) => {
  const w = await World.make(t)
  w.memory = { totalBytes: 16 * GB, freeBytes: 11 * GB }
  const no = await w.no("isolated_room.set", { change: { kind: "memory", size: { kind: "up_to", gb: 16 } } })
  assert.deepEqual(no, sample("isolated_room.set.answer~invalid").refused)
  assert.deepEqual(await w.ok("isolated_room.set", { change: { kind: "memory", size: { kind: "up_to", gb: 8 } } }), { done: true, already: false })
  assert.deepEqual(await w.ok("isolated_room.set", { change: { kind: "memory", size: { kind: "up_to", gb: 8 } } }), { done: true, already: true })
  const { memory, says, roomForOne } = await w.ok("isolated_room.read")
  assert.deepEqual({ ...memory, takenBytes: 0 }, { ...sample("isolated_room.read.answer").ok.memory, takenBytes: 0 })
  assert.deepEqual([says, roomForOne], [sample("isolated_room.read.answer").ok.says, true])
  await w.begin()
  const args = w.box().run
  assert.deepEqual([args[args.indexOf("--memory") + 1], args[args.indexOf("--memory-swap") + 1]], ["8g", "8g"], "without swap beside it")
})

test("the counter beside a session has no network, nothing it could change, and two rights: to look into folders, and at what the session holds open", LIMIT, async (t) => {
  const w = await World.make(t)
  await w.begin()
  const a = w.docker.runs.get(`nebrio-box-${SESSION}-count`)!
  const all = (k: string): string[] => a.flatMap((x, i) => (a[i - 1] === k ? [x] : []))
  assert.deepEqual([all("--network"), all("--cap-drop"), all("--cap-add"), a.includes("--read-only")], [["none"], ["ALL"], ["DAC_READ_SEARCH", "SYS_PTRACE"], true])
  assert.deepEqual([all("--pid"), a.at(-1), a.includes("--init")], [[`container:nebrio-box-${SESSION}`], "open=/proc", false], "it sees the session's own programs, and no others of this computer")
  assert.deepEqual(all("--mount").filter((m) => !m.includes("readonly")).map((m) => /dst=([^,]+)/.exec(m)![1]), ["/run/count"])
  assert.ok(all("--mount").filter((m) => m.includes("nebrio-box-signin")).every((m) => m.includes("volume-subpath=.credentials.json")))
})

test("twelve at rest are never counted, and at work each no oftener than twice a minute", LIMIT, async (t) => {
  const w = await World.make(t)
  const ids = Array.from({ length: 12 }, () => randomUUID())
  for (const [i, sessionId] of ids.entries()) await w.begin({ sessionId, folder: w.project(i) })
  for (const id of ids) await w.hook(id, "Stop")
  const first = w.docker.counted
  await seconds(w, 300)
  assert.equal(w.docker.counted - first, 0, "nothing goes on in them and nothing was written")
  for (const id of ids) await w.hook(id, "UserPromptSubmit", { prompt: "go" })
  await seconds(w, 300)
  const each = (w.docker.counted - first) / ids.length
  assert.ok(each >= 5 && each <= 11, String(each))
})

test("PROTOCOL §11.10: one a command started and that was ended for its disk goes on with `nebrio sealed tell` once it may write more: the same session, followed on, in a place of its own", LIMIT, async (t) => {
  const w = await World.make(t, { extra: SMALL })
  const { command } = w.sealed
  w.typing = async () => {
    const b = await w.back(id)
    return b.ok ? { ok: true } : { ok: false, says: b.refused.says }
  }
  const id = await running(w, 1, { onCopy: true })
  const folder = w.record(id).writeFolder!
  put(folder, "recording.wav", 1.2 * MB)
  assert.equal((await ended(w, id)).how, "room_used_up")
  assert.deepEqual((command.status(id) as any).sessions.map((s: any) => [s.state, s.how]), [["ended", "room_used_up"]])
  assert.match(refused(await command.tell(id, "Now the plums too", AGENT), 1, "other"), /has written/, "not before it may write more")
  assert.equal(runs(w, id), false)
  assert.equal(refused(await command.tell(id, "Now the plums too", { kind: "session", sessionId: SESSION2 }), 1, "other"), SAYS.command.ended, "another session's")
  assert.deepEqual(await command.moreRoom(id, { kind: "up_to", gb: 20 }, { kind: "computer" }), { ok: true, already: false })
  const other = await running(w, 2)
  assert.match(refused(await command.tell(id, "Now the plums too", AGENT), 1, "places_taken"), /^1 isolated session is running and 1 may\. Write to it again/)
  await command.stop(other, AGENT)
  await until(() => !runs(w, other))
  await until(async () => (await command.tell(id, "Now the plums too", AGENT)).ok)
  assert.deepEqual([runs(w, id), fs.existsSync(path.join(folder, "recording.wav")), w.told.at(-1)], [true, true, { sessionId: id, words: "Now the plums too" }])
  const heard = follow(w, id)
  assert.deepEqual([(command.status(id) as any).sessions[0].state, heard.some((l) => l.kind === "ended")], ["running", false])
  await command.stop(id, AGENT)
  await until(() => heard.at(-1)?.kind === "ended")
})
