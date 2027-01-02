/**
 * A message that can't go until the person looks says why (PROTOCOL §6.3): words left in the terminal's box, a question about the folder, another
 * menu. With the made-up agent in a real pseudo-terminal, and over a restart with the real storage.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import type { HeldTerminal } from "../src/ports.ts"
import { makeRig, type RigOptions } from "./helpers/rig.ts"
import { terminalRig } from "./helpers/terminal-world.ts"
import { FakeTypist } from "./helpers/typist.ts"
import { tempDir, removeDir, sleep, until } from "./helpers/world.ts"
import { question } from "./helpers/held.ts"
import { hook } from "./helpers/hook-events.ts"

const SID = "df24ed20-e9f7-4f9d-a8b7-08d11a310d80"
const T = "t-orchard"
const TRUST = { rows: [" Accessing workspace:", "", " /w/orchard", "", " Quick safety check: Is this a project you created or one you trust?", ""], options: ["Yes, I trust this folder", "No, exit"] }

test("VS-22: words left in the terminal's box hold a kept message (words_in_terminal); it goes by itself once they are gone, and theirs are never touched", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    const { rig } = t
    const call = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    const ask = rig.sessions.get(SID)!.summary.asks[0] as any
    const kept = await rig.app.request("message.send", { sessionId: SID, messageId: "m1", text: "also the changelog", attachments: [] })
    assert.equal(kept.ok.delivered, "kept")
    t.drawn.send({ do: "words", text: "check why the build" })
    await until(() => (t.terminals.get(t.terminalId)!.screen as any).words === "check why the build")
    await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "refuse" }, via: "app" })
    await call.answer
    await rig.app.waitFor((f) => f.type === "session_changed" && f.session.queue[0]?.heldBecause === "words_in_terminal")
    await sleep(300)
    assert.equal((t.terminals.get(t.terminalId)!.screen as any).words, "check why the build")
    assert.ok(!t.drawn.events.some((e) => e.sent || e.pasted))
    const from = rig.app.frames.length
    t.drawn.send({ do: "words", text: "" })
    await t.drawn.waitFor((e) => e.sent === "also the changelog")
    await until(() => rig.sessions.get(SID)!.summary.queue.length === 0)
    // Its own words in the box while it is typed are nobody's left words: once the reason is gone it doesn't come back.
    // (A screen caught while it is redrawn may hold it a moment longer, as busy.)
    const told = rig.app.frames.slice(from).filter((f) => f.type === "session_changed").map((f) => f.session.queue[0]?.heldBecause)
    const gone = told.findIndex((w) => w !== "words_in_terminal")
    assert.ok(gone >= 0)
    assert.ok(!told.slice(gone).includes("words_in_terminal"), JSON.stringify(told))
  } finally {
    await t.close()
  }
})

test("a message for a session whose agent asks whether to trust the folder is held as trust_question, another menu as menu_open; it goes once trusted", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    const { rig } = t
    const menu = () => rig.sessions.get(SID)!.summary.menu as any
    t.drawn.send({ do: "menu", menu: TRUST })
    await until(() => menu()?.kind === "choices")
    const a = await rig.app.request("message.send", { sessionId: SID, messageId: "m1", text: "start with the pump", attachments: [] })
    assert.equal(a.ok?.delivered, "kept", JSON.stringify(a))
    await rig.app.waitFor((f) => f.type === "session_changed" && f.session.queue[0]?.heldBecause === "trust_question")
    t.drawn.send({ do: "menu", menu: question("Which model?", ["Large", "Small"]) })
    await until(() => rig.sessions.get(SID)?.summary.queue[0]?.heldBecause === "menu_open", 30_000, "menu_open")
    assert.ok(!t.drawn.events.some((e) => e.pasted || e.sent))
    t.drawn.send({ do: "close" })
    await t.drawn.waitFor((e) => e.sent === "start with the pump")
  } finally {
    await t.close()
  }
})

test("only the box changes, nothing of the session: that alone lets a message held by left words go", { timeout: 60_000 }, async () => {
  const typist = new FakeTypist()
  const held = { terminalId: T, agent: "claude_code", pid: 7, folder: "/w/orchard", startedAt: 1, cols: 80, rows: 24, screen: { kind: "box", words: "theirs" } } as HeldTerminal
  const told = new Set<(id: string, now: HeldTerminal | null) => void>()
  const terminals = { list: () => [held], onChange: (fn: (id: string, now: HeldTerminal | null) => void) => (told.add(fn), () => void told.delete(fn)), tracker: () => undefined }
  const rig = await makeRig({ typist: (stillShows) => ((typist.stillShows = stillShows), typist), terminals } as RigOptions)
  try {
    typist.words.set(T, "theirs")
    rig.sessions.add(SID, { terminalId: T })
    const call = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    const ask = rig.sessions.get(SID)!.summary.asks[0] as any
    await rig.app.request("message.send", { sessionId: SID, messageId: "m1", text: "also the changelog", attachments: [] })
    await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "refuse" }, via: "app" })
    await call.answer
    await until(() => rig.sessions.get(SID)!.summary.queue[0]?.heldBecause === "words_in_terminal")
    await rig.server.idle()
    typist.words.delete(T)
    await sleep(100)
    assert.equal(typist.said.length, 0)
    held.screen = { kind: "box" } as HeldTerminal["screen"]
    for (const fn of told) fn(T, held)
    await until(() => typist.said.length === 1)
    assert.equal(typist.said[0]!.text, "also the changelog")
  } finally {
    await rig.close()
  }
})

test("the reason survives a restart; once it is gone it isn't told again", { timeout: 60_000 }, async () => {
  const dir = tempDir("held")
  const typist = new FakeTypist()
  const state = path.join(dir, "state")
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  const old = { format: 1, messages: [{ sessionId: SID, deviceId: "dev-91c4e2", ordinal: 0, queued: { messageId: "m-old", text: "also the readme", attachments: [], writtenAt: 1, where: "kept_by_server", changeable: true, heldBecause: "ask_open" } }], pendingNames: [], laterSent: [] }
  fs.writeFileSync(path.join(state, "kept-messages.json"), JSON.stringify(old), { mode: 0o600 })
  const rig = await makeRig({ dir, typist: (stillShows) => ((typist.stillShows = stillShows), typist) })
  try {
    typist.words.set(T, "somebody's words")
    rig.sessions.add(SID, { terminalId: T })
    const why = () => rig.sessions.get(SID)!.summary.queue[0]?.heldBecause
    await until(() => why() === "words_in_terminal")
    await rig.restart()
    assert.equal(why(), "words_in_terminal")
    assert.equal(rig.storage.kept.lost, false)
    // The words went, and the terminal is only busy now: that isn't something to look at.
    typist.words.delete(T)
    typist.next = [{ outcome: "not_done", why: "busy" }]
    rig.sessions.partCalls.length = 0
    rig.sessions.setState(SID, { kind: "at_rest", outcome: "done" })
    await until(() => typist.said.length === 1 && !rig.sessions.get(SID)!.summary.queue?.length)
    const told = rig.sessions.partCalls.filter((c) => c.part === "queue").map((c) => (c.value as any)?.[0].heldBecause ?? null)
    assert.deepEqual(told.filter((w, i) => i === 0 || w !== told[i - 1]), ["turn_running", null])
    assert.equal(typist.said[0]!.text, "also the readme")
  } finally {
    await rig.close()
    removeDir(dir)
  }
})
