/** The server's side: finding the berths again, reading what each shows, telling it, starting and ending one, and two servers at once. */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createTerminals, sizeOwnerOf, type TerminalsServer } from "../src/terminals.ts"
import { createTypist, wordsDigest } from "../src/typing.ts"
import { BerthClient } from "../src/berth/client.ts"
import { LaunchRefused } from "../src/berth/launch.ts"
import { socketPath } from "../src/folder.ts"
import { PROTOCOL } from "../src/berth/protocol.ts"
import type { HeldTerminal } from "../src/ports.ts"
import { SIZE_START } from "../src/numbers.ts"
import { FAST, conversation, FAKE, Fake, alive, endBerths, removeDir, sleep, startFake, tempDir, track, until, it, mask } from "./helpers.ts"
import { hungBerth, otherBerth, staleSocket } from "./other-berth.ts"

function shownNow(t: TerminalsServer, id: string): HeldTerminal["screen"] | undefined {
  return t.get(id)?.screen
}

describe("the server side", () => {
  let dir: string
  const servers: TerminalsServer[] = []
  const serve = (o: Partial<Parameters<typeof createTerminals>[0]> = {}): TerminalsServer => {
    const t = createTerminals({ mask, dir, timing: FAST, rescanMs: 300, ...o })
    servers.push(t)
    return t
  }
  before(() => {
    dir = tempDir("serve")
  })
  after(async () => {
    for (const t of servers) t.stop()
    await endBerths()
    removeDir(dir)
  })

  it("finds a held terminal and says what it shows: agent, folder, process, size and its box", async () => {
    const { hello, fake } = await startFake(dir)
    const t = serve()
    await t.ready()
    await until(() => shownNow(t, hello.id)?.kind === "box", 30_000, "the box")
    const held = t.get(hello.id)!
    assert.equal(held.agent, "claude_code")
    assert.equal(held.folder, fs.realpathSync(dir))
    assert.equal(held.pid, hello.pid)
    assert.equal(held.cols, 100)
    assert.equal(held.rows, SIZE_START.rows)
    assert.deepEqual(held.screen, { kind: "box", working: false, mode: "default" })
    fake.send({ do: "words", text: "the pears are" })
    await until(() => (shownNow(t, hello.id) as { words?: string }).words === "the pears are", 30_000, "the words (A-5: the server reads the box)")
    fake.send({ do: "work", on: true, word: "Musing" })
    await until(() => (shownNow(t, hello.id) as { working?: boolean }).working === true, 30_000, "working")
    t.stop()
    fake.close()
  })

  it("tells each change at most ten times a second, with the latest", async () => {
    const { hello, fake } = await startFake(dir)
    const t = serve({ tellEveryMs: 100 })
    await t.ready()
    await until(() => shownNow(t, hello.id)?.kind === "box", 30_000, "the box")
    const told: number[] = []
    let last: HeldTerminal | null = null
    t.onChange((id, now) => {
      if (id !== hello.id) return
      told.push(Date.now())
      last = now
    })
    for (let i = 0; i < 40; i++) {
      fake.send({ do: "words", text: `word ${i}` })
      await sleep(15)
    }
    await sleep(800)
    for (let i = 1; i < told.length; i++) assert.ok(told[i]! - told[i - 1]! >= 90, `told twice within ${told[i]! - told[i - 1]!} ms`)
    assert.equal((last as unknown as HeldTerminal).screen.kind, "box")
    assert.equal(((last as unknown as HeldTerminal).screen as { words?: string }).words, "word 39")
    t.stop()
    fake.close()
  })

  it("keeps a menu's showing id while it stays the same menu, and gives another showing a new one", async () => {
    const { hello, fake } = await startFake(dir)
    const t = serve()
    await t.ready()
    await until(() => shownNow(t, hello.id)?.kind === "box", 30_000, "the box")
    fake.send({ do: "menu", menu: { kind: "permission" } })
    await until(() => shownNow(t, hello.id)?.kind === "menu", 30_000, "the menu")
    const first = shownNow(t, hello.id) as Extract<HeldTerminal["screen"], { kind: "menu" }>
    assert.equal(first.which, "permission")
    assert.equal(first.menu.kind, "choices")
    const id1 = first.menu.showingId
    // The cursor moves: the same showing.
    const shell = await BerthClient.connect(socketPath(dir, hello.id), { role: "shell", who: "computer", output: true })
    shell.start()
    shell.input("\x1b[B")
    await until(() => fake.keys.includes("\x1b[B"), 30_000, "the arrow")
    await sleep(400)
    const moved = shownNow(t, hello.id) as Extract<HeldTerminal["screen"], { kind: "menu" }>
    assert.equal(moved.menu.showingId, id1)
    // Closed and opened again: a new showing.
    fake.send({ do: "close" })
    await until(() => shownNow(t, hello.id)?.kind === "box", 30_000, "the box again")
    fake.send({ do: "menu", menu: { kind: "permission" } })
    await until(() => shownNow(t, hello.id)?.kind === "menu", 30_000, "the menu again")
    const again = shownNow(t, hello.id) as Extract<HeldTerminal["screen"], { kind: "menu" }>
    assert.notEqual(again.menu.showingId, id1)
    shell.close()
    t.stop()
    fake.close()
  })

  it("says starting while the agent hasn't drawn its box, and unreadable once it should have", async () => {
    const { hello, fake } = await startFake(dir, { extraEnv: { FAKE_SILENT: "1" } })
    // The start-up time counts from the berth's start. On a busy computer starting it can take a while,
    // so the time given is what has gone already plus 1.5 s.
    const t = serve({ timing: { ...FAST, startupMs: Date.now() - hello.startedAt + 1_500 } })
    await t.ready()
    await sleep(300)
    assert.equal(shownNow(t, hello.id)?.kind, "starting")
    await until(() => shownNow(t, hello.id)?.kind === "unreadable", 30_000, "unreadable after the start-up time")
    fake.send({ do: "unshow" })
    await until(() => shownNow(t, hello.id)?.kind === "box", 30_000, "the box once drawn")
    t.stop()
    fake.close()
  })

  it("never believes a menu drawn in two halves without synchronised output: never half of each", async () => {
    const { hello, fake } = await startFake(dir)
    const t = serve()
    await t.ready()
    await until(() => shownNow(t, hello.id)?.kind === "box", 30_000, "the box")
    const seen = new Set<string>()
    t.onChange((id, now) => {
      if (id !== hello.id || !now || now.screen.kind !== "menu" || now.screen.menu.kind !== "choices") return
      seen.add(JSON.stringify([now.screen.menu.question.text, now.screen.menu.options.map((o) => o.label.text)]))
    })
    fake.send({ do: "sync", on: false })
    fake.send({ do: "half", ms: 50 })
    const a = { kind: "question", steps: [{ title: "Colour", question: "Which colour should the gate be?", options: [{ label: "Green", description: "Blends in" }, { label: "Red", description: "Stands out" }] }] }
    const b = { kind: "question", steps: [{ title: "Trees", question: "Which trees do you want?", options: [{ label: "Oak", description: "Slow" }, { label: "Ash", description: "Quick" }, { label: "Elm", description: "Rare" }] }] }
    for (let i = 0; i < 12; i++) {
      fake.send({ do: "menu", menu: i % 2 ? b : a })
      await sleep(i % 3 === 0 ? 500 : 90)
    }
    await sleep(600)
    const allowed = new Set([
      JSON.stringify(["Which colour should the gate be?", ["Green", "Red"]]),
      JSON.stringify(["Which trees do you want?", ["Oak", "Ash", "Elm"]]),
    ])
    assert.ok(seen.size > 0)
    for (const s of seen) assert.ok(allowed.has(s), `a menu that was never shown: ${s}`)
    t.stop()
    fake.close()
  })

  it("among watchers of different sizes, has that of the one who works in it", async () => {
    const { hello, fake } = await startFake(dir)
    const t = serve()
    await t.ready()
    await until(() => t.get(hello.id) !== undefined, 30_000, "listed")
    const sock = socketPath(dir, hello.id)
    const a = await BerthClient.connect(sock, { role: "view", who: "device:a", output: true })
    const b = await BerthClient.connect(sock, { role: "view", who: "device:b", output: true })
    a.start()
    b.start()
    a.size(60, 20, true)
    await until(() => t.get(hello.id)?.cols === 60 && t.get(hello.id)?.rows === 20, 30_000, "a's size")
    await until(() => t.sizeOwner(hello.id) === "a", 30_000, "a owns the size")
    b.size(140, 45, true)
    await until(() => t.get(hello.id)?.cols === 140 && t.get(hello.id)?.rows === 45, 30_000, "b's size")
    await until(() => t.sizeOwner(hello.id) === "b", 30_000, "b owns the size (for server-model's terminal.sizeOwner)")
    assert.equal(sizeOwnerOf("computer"), "computer")
    assert.equal(sizeOwnerOf("device:d-1"), "d-1")
    assert.equal(sizeOwnerOf("server"), undefined)
    assert.equal(sizeOwnerOf(undefined), undefined)
    await until(() => shownNow(t, hello.id)?.kind === "box", 30_000, "the box at b's size")
    a.close()
    b.close()
    t.stop()
    fake.close()
  })

  it("starts a terminal for a phone, and refuses plainly when the program or the folder is missing", async () => {
    const t = serve()
    await t.ready()
    const fake = new Fake(dir, "phone")
    const held = await t.start({ agent: "claude_code", folder: dir, program: process.execPath, args: [FAKE, "claude"], env: { FAKE_CONTROL: fake.socketPath }, lingerMs: 300 })
    track(t.tracker(held.terminalId)!.client.info)
    await fake.waitFor((e) => e.ready === true)
    assert.equal(held.agent, "claude_code")
    await until(() => shownNow(t, held.terminalId)?.kind === "box", 30_000, "the box")
    await assert.rejects(t.start({ agent: "codex", folder: dir, program: "surely-no-such-program-here", baseEnv: { PATH: "/nonexistent" } }), (e: unknown) => e instanceof LaunchRefused && e.why === "program_missing")
    await assert.rejects(t.start({ agent: "codex", folder: path.join(dir, "gone"), program: process.execPath }), (e: unknown) => e instanceof LaunchRefused && e.why === "folder_gone")
    // Ending it: the program ends, everyone is told, and once the berth goes it is told gone.
    const gone = new Promise<void>((resolve) => t.onChange((id, now) => id === held.terminalId && now === null && resolve()))
    assert.equal(t.end(held.terminalId), true)
    await until(() => t.get(held.terminalId)?.ended !== undefined, 30_000, "ended")
    await gone
    assert.equal(t.end(held.terminalId), false)
    fake.close()
  })

  it("lives on when the server is killed half way through typing, and a new server finds it working (V-28, C-36)", async () => {
    const fake = new Fake(dir, "restart")
    after(() => fake.close())
    const child = spawn(process.execPath, [fileURLToPath(new URL("./server-child.ts", import.meta.url)), dir, fake.socketPath, FAKE], { stdio: ["ignore", "pipe", "inherit"] })
    let out = ""
    child.stdout!.on("data", (d) => (out += d))
    await until(() => out.includes("locked"), 30_000, "the child server to start a terminal and begin typing")
    const info = JSON.parse(out.split("\n")[0]!) as { id: string; pid: number; berthPid: number }
    track(info)
    await fake.waitFor((e) => e.ready === true)
    fake.send({ do: "work", on: true, word: "Brewing" })
    child.kill("SIGKILL")
    await new Promise((r) => child.once("exit", r))
    await sleep(300)
    assert.ok(alive(info.pid), "the agent lives on")
    assert.ok(alive(info.berthPid), "its berth lives on")
    const t = serve()
    await t.ready()
    await until(() => (shownNow(t, info.id) as { working?: boolean } | undefined)?.working === true, 30_000, "the new server to see it working")
    // The dead server's lock went with it, and its half paste was ended for it: typing works at once and lands whole.
    fake.send({ do: "work", on: false })
    const typist = createTypist(t, { conversation, timing: { settleMs: 1_000 } })
    await until(() => shownNow(t, info.id)?.kind === "box" && !(shownNow(t, info.id) as { working: boolean }).working, 30_000, "rest")
    const words = (shownNow(t, info.id) as { words?: string }).words
    const done = await typist.type(info.id, { text: "fresh words", ...(words ? { replace: wordsDigest(words) } : {}) })
    assert.deepEqual(done, { outcome: "done" })
    await until(() => (shownNow(t, info.id) as { words?: string }).words === "fresh words", 30_000, "the words, whole and not pasted into the old paste")
    fake.close()
  })

  it("passes over words it doesn't know, and skips a berth of another number, a hung one and a dead socket without waiting on them, removing only a long dead one", async () => {
    const box = `\x1b[?2004h\x1b[2J\x1b[${SIZE_START.rows - 3};1H` + "─".repeat(100) + "\r\n❯ \r\n" + "─".repeat(100) + "\r\n  "
    const known = otherBerth(socketPath(dir, "t-knownmooring"), { id: "t-knownmooring", screen: box + "⏵⏵ auto mode on" })
    // Another number means other things by the same words: it is left alone, and its socket too.
    const newer = otherBerth(socketPath(dir, "t-newermooring"), { id: "t-newermooring", protocol: PROTOCOL + 1, screen: box + "⏸ manual mode on" })
    const hung = hungBerth(socketPath(dir, "t-mutelistener"))
    after(() => {
      known.close()
      newer.close()
      hung.close()
    })
    await staleSocket(socketPath(dir, "t-emptymooring"))
    const old = new Date(Date.now() - 60_000)
    fs.utimesSync(socketPath(dir, "t-emptymooring"), old, old)
    // A socket nobody listens on yet, just made: perhaps a berth still starting. It is left alone.
    await staleSocket(socketPath(dir, "t-freshmooring"))
    const started = Date.now()
    const t = serve({ berthAnswersMs: 800 })
    await t.ready()
    assert.ok(Date.now() - started < 3_000)
    await until(() => shownNow(t, "t-knownmooring")?.kind === "box", 30_000, "it is read")
    assert.equal((shownNow(t, "t-knownmooring") as { mode?: string }).mode, "auto")
    assert.equal(t.get("t-mutelistener"), undefined)
    assert.equal(t.get("t-newermooring"), undefined)
    assert.equal(fs.existsSync(socketPath(dir, "t-newermooring")), true)
    assert.equal(fs.existsSync(socketPath(dir, "t-emptymooring")), false, "a dead berth's socket is cleared away")
    assert.equal(fs.existsSync(socketPath(dir, "t-freshmooring")), true, "a fresh one may be a berth starting: kept")
    fs.rmSync(socketPath(dir, "t-freshmooring"))
  })

  it("lets two servers watch the same terminals at once, and their typing never mixes", async () => {
    const { hello, fake } = await startFake(dir)
    const t1 = serve()
    const t2 = serve()
    await Promise.all([t1.ready(), t2.ready()])
    await until(() => shownNow(t1, hello.id)?.kind === "box" && shownNow(t2, hello.id)?.kind === "box", 30_000, "both see the box")
    const p1 = createTypist(t1, { conversation })
    const p2 = createTypist(t2, { conversation })
    const [a, b] = await Promise.all([
      p1.say(hello.id, { text: "first message from one server" }),
      p2.say(hello.id, { text: "second message from the other" }),
    ])
    const sent = fake.events.filter((e) => typeof e.sent === "string").map((e) => e.sent as string)
    // Each went in whole, one after the other; the one that found words already there was refused, not mixed in.
    for (const s of sent) assert.ok(s === "first message from one server" || s === "second message from the other", `mixed: ${s}`)
    const outcomes = [a.outcome, b.outcome]
    assert.ok(outcomes.includes("done"))
    assert.equal(sent.length, outcomes.filter((o) => o === "done").length)
    fake.close()
  })
})
