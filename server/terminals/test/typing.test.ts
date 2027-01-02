/**
 * Typing into held terminals, end to end: the made-up agent under a real berth, a real `Terminals`, and the typist. Every case checks both
 * the outcome and what the agent really received.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { isStopped } from "../src/berth/stopped.ts"
import { createTerminals, type TerminalsServer } from "../src/terminals.ts"
import { MENU_GONE, boxHolds, cleanWords, createTypist, passesAsksLess, splitPaste, wordsDigest, type Typist } from "../src/typing.ts"
import { socketPath } from "../src/folder.ts"
import type { HeldTerminal } from "../src/ports.ts"
import { FAST, QUICK, conversation, type Fake, endBerths, removeDir, sleep, startFake, tempDir, until, it, mask } from "./helpers.ts"
import { otherBerth } from "./other-berth.ts"

type Menu = Extract<HeldTerminal["screen"], { kind: "menu" }>

/** The keys the agent got outside pastes, since `from` (an index into `fake.keys`). */
function keysOutsidePastes(fake: Fake, from = 0): string {
  return fake.keys.slice(from).replace(/\x1b\[200~[\s\S]*?\x1b\[201~/g, "")
}

/** Nothing runs and nothing waits. */
const quiet = (): boolean => true

describe("typing", () => {
  let dir: string
  let t: TerminalsServer
  before(async () => {
    dir = tempDir("typing")
    t = createTerminals({ mask, dir, timing: FAST, rescanMs: 200 })
    await t.ready()
  })
  after(async () => {
    t.stop()
    await endBerths()
    removeDir(dir)
  })

  async function agent(look: "claude" | "codex" = "claude", o: { stillShows?: (id: string) => boolean } = {}): Promise<{ id: string; fake: Fake; typist: Typist }> {
    const { hello, fake } = await startFake(dir, { look })
    await t.rescan()
    await until(() => t.get(hello.id)?.screen.kind === "box", 30_000, "the box")
    return { id: hello.id, fake, typist: createTypist(t, { conversation, timing: QUICK, ...(o.stillShows ? { stillShows: o.stillShows } : {}) }) }
  }
  const screen = (id: string): HeldTerminal["screen"] | undefined => t.get(id)?.screen
  const words = (id: string): string | undefined => (screen(id) as { words?: string } | undefined)?.words
  async function menuShown(id: string, test: (m: Menu) => boolean = () => true): Promise<Menu> {
    await until(() => {
      const s = screen(id)
      return s?.kind === "menu" && s.menu.kind === "choices" && test(s)
    }, 12_000, "the menu")
    return screen(id) as Menu
  }
  const choices = (m: Menu): Extract<Menu["menu"], { kind: "choices" }> => m.menu as Extract<Menu["menu"], { kind: "choices" }>

  it("types long words whole, in one paste, as words and never as keys, and sends them", async () => {
    const { id, fake, typist } = await agent()
    const text = "a long thought ".repeat(4_000).trim()
    assert.deepEqual(await typist.say(id, { text }), { outcome: "done" })
    const pastes = fake.events.filter((e) => typeof e.pasted === "string")
    assert.equal(pastes.length, 1)
    assert.equal(pastes[0]!.pasted, text)
    assert.equal(fake.events.find((e) => typeof e.sent === "string")?.sent, text)
    assert.equal(keysOutsidePastes(fake), "\r")
    fake.close()
  })

  it("types many lines and pasted markup whole, and nothing in them acts", async () => {
    const { id, fake, typist } = await agent()
    const text = [
      "# Plan", "", "1. Yes", "❯ 2. No", "```sh", "rm -rf ~/work && echo $(whoami)", "```", "<script>alert(1)</script>", "**bold** _it_ `code`",
      "| a | b |", "|---|---|", "/clear", "!ls", "line 14", "line 15",
    ].join("\n")
    assert.deepEqual(await typist.say(id, { text }), { outcome: "done" })
    assert.equal(fake.events.filter((e) => typeof e.pasted === "string").length, 1)
    assert.equal(fake.events.find((e) => typeof e.sent === "string")?.sent, text)
    fake.close()
  })

  it("takes escape sequences and control characters out of words, so none of them reaches the agent as a key", async () => {
    const { id, fake, typist } = await agent()
    const text = "go \x1b[B\x1b[B\r now\x03\x1a\x1b]0;a title\x07 and\x1b[201~ on \x1bP$qm\x1b\\end\x7f\ttab\u009b2J"
    const clean = cleanWords(text)
    assert.equal(clean, "go \n now and on end  tab2J")
    assert.deepEqual(await typist.say(id, { text }), { outcome: "done" })
    assert.equal(fake.events.find((e) => typeof e.sent === "string")?.sent, clean)
    assert.equal(keysOutsidePastes(fake), "\r", "only the Enter that sends")
    assert.ok(!fake.events.some((e) => e.interrupted || e.exiting))
    fake.close()
  })

  it("never wipes or sends words left in the box: it says what they are, and replaces exactly those when asked (V-18, VS-22, AS-28, A-5)", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "words", text: "check why the build" })
    await until(() => words(id) === "check why the build", 30_000, "the words")
    const mark = fake.keys.length
    const r = await typist.say(id, { text: "use the staging database instead" })
    assert.deepEqual(r, { outcome: "not_done", why: "terminal_has_words", words: "use the staging database instead", terminalWords: { text: "check why the build", digest: wordsDigest("check why the build") } })
    // A digest of other words is no permission.
    const wrong = await typist.say(id, { text: "use the staging database instead", replace: wordsDigest("check why") })
    assert.equal(wrong.outcome, "not_done")
    assert.equal(fake.keys.length, mark, "nothing was typed")
    assert.equal(words(id), "check why the build")
    assert.deepEqual(await typist.say(id, { text: "use the staging database instead", replace: wordsDigest("check why the build") }), { outcome: "done" })
    assert.equal(fake.events.filter((e) => typeof e.sent === "string").at(-1)?.sent, "use the staging database instead")
    await until(() => fake.keys.slice(mark).includes("\x15"), 30_000, "the keys, told by a way of their own")
    assert.ok(fake.keys.slice(mark).includes("\x15"), "cleared line by line with Ctrl+U, never Ctrl+C")
    assert.ok(!fake.keys.slice(mark).includes("\x03"))
    fake.close()
  })

  it("never types while a dialog shows, so no Enter can answer it (VS-7)", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "menu", menu: { kind: "permission" } })
    await menuShown(id)
    const mark = fake.keys.length
    assert.deepEqual(await typist.type(id, { text: "hello" }), { outcome: "not_done", why: "stale", words: "hello" })
    assert.deepEqual(await typist.send(id, wordsDigest("hello")), { outcome: "not_done", why: "stale" })
    assert.deepEqual(await typist.stop(id), { outcome: "not_done", why: "stale" })
    assert.equal(fake.keys.length, mark)
    assert.ok(!fake.events.some((e) => e.picked))
    fake.close()
  })

  it("a menu that can't be read is told as one that waits, under an id of its own kind (PROTOCOL §11.17), and no press reaches it", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "show", rows: ["─".repeat(100), "  New MCP server found in this project: altos", "", "  ❯ 1. Something else", "    2. Another", "", "  Enter to confirm · Esc to cancel"] })
    await until(() => screen(id)?.kind === "menu", 30_000, "the menu")
    const { menu } = screen(id) as Menu
    assert.equal(menu.kind, "unreadable")
    assert.match(menu.showingId, /^unreadable-[a-z2-7]{16}$/)
    // The id as an app has it, with the session's short id (PROTOCOL §11.17).
    assert.deepEqual(await typist.press(id, "unreadable-77aa", { kind: "pick", index: 0 }), { outcome: "not_done", why: "menu_changed", says: MENU_GONE })
    for (const press of [{ kind: "pick", index: 0 }, { kind: "submit" }, { kind: "toggle", index: 0 }, { kind: "step", index: 0 }, { kind: "allow", choice: "always", digest: "0".repeat(64) }] as const) {
      assert.deepEqual(await typist.press(id, menu.showingId, press), { outcome: "not_done", why: "menu_changed", says: MENU_GONE })
    }
    assert.equal(fake.keys, "")
    fake.close()
  })

  it("sends no Enter when a dialog opens between typing and sending, nor when one opens as the words go in (VS-7)", async () => {
    const { id, fake, typist } = await agent()
    assert.deepEqual(await typist.type(id, { text: "run the slow tests" }), { outcome: "done" })
    fake.send({ do: "menuLater", ms: 0, menu: { kind: "permission" } })
    await menuShown(id)
    const mark = fake.keys.length
    assert.deepEqual(await typist.send(id, wordsDigest("run the slow tests")), { outcome: "not_done", why: "stale" })
    assert.equal(fake.keys.length, mark)
    fake.send({ do: "close" })
    fake.send({ do: "words", text: "" })
    await until(() => screen(id)?.kind === "box" && words(id) === undefined, 30_000, "an empty box")
    // The agent changes its mind as the paste arrives: a dialog opens instead.
    fake.send({ do: "nextMenu", menu: { kind: "permission" } })
    const r = await typist.say(id, { text: "and then this" })
    assert.equal(r.outcome, "not_known")
    assert.ok(!keysOutsidePastes(fake).includes("\r"), "no Enter followed")
    assert.ok(!fake.events.some((e) => e.picked))
    fake.close()
  })

  it("presses only on the showing the caller was shown; a menu shown again is another showing (VS-4, V-30)", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "menu", menu: { kind: "permission" } })
    const first = choices(await menuShown(id)).showingId
    fake.send({ do: "close" })
    await until(() => screen(id)?.kind === "box", 30_000, "the box")
    fake.send({ do: "menu", menu: { kind: "permission" } })
    const second = await menuShown(id)
    assert.notEqual(choices(second).showingId, first)
    const mark = fake.keys.length
    assert.deepEqual(await typist.press(id, first, { kind: "pick", index: 2 }), { outcome: "not_done", why: "menu_changed", says: MENU_GONE })
    assert.equal(fake.keys.length, mark, "nothing pressed for an old showing")
    assert.deepEqual(choices(second).options.map((o) => o.label.text), ["Yes", "Yes, and don't ask again for this command", "No"])
    assert.deepEqual(await typist.press(id, choices(second).showingId, { kind: "pick", index: 2 }), { outcome: "done" })
    assert.deepEqual((await fake.waitFor((e) => e.picked)).picked, { menu: "permission", index: 2, label: "No" })
    // Pressed once: the same showing can't be pressed again.
    assert.deepEqual(await typist.press(id, choices(second).showingId, { kind: "pick", index: 0 }), { outcome: "not_done", why: "menu_changed", says: MENU_GONE })
    fake.close()
  })

  it("lets nothing land on a menu that changed while the cursor moved: only arrows went in, never Enter (V-30)", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "menu", menu: { kind: "permission" } })
    const shown = choices(await menuShown(id)).showingId
    fake.send({ do: "nextMenu", menu: { kind: "model" } })
    assert.deepEqual(await typist.press(id, shown, { kind: "pick", index: 2 }), { outcome: "not_done", why: "menu_changed", says: MENU_GONE })
    await fake.waitFor((e) => e.swapped)
    assert.ok(!fake.events.some((e) => e.picked), "nothing was picked")
    assert.ok(!fake.keys.includes("\r"))
    fake.close()
  })

  it("answers a question form: a choice, ticks, a step back and forth, submit, and the review", async () => {
    const { id, fake, typist } = await agent()
    fake.send({
      do: "menu", menu: {
        kind: "question", steps: [
          { title: "Colour", question: "Which colour should the gate be?", options: [{ label: "Green", description: "Blends in" }, { label: "Red", description: "Stands out" }] },
          { title: "Trees", question: "Which trees do you want?", multiple: true, options: [{ label: "Oak" }, { label: "Ash" }, { label: "Elm" }] },
        ],
      },
    })
    let m = await menuShown(id)
    assert.deepEqual(choices(m).steps, { index: 0, titles: ["Colour", "Trees", "Submit"] })
    assert.equal(choices(m).options[1]!.description?.text, "Stands out")
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "toggle", index: 0 }), { outcome: "not_done", why: "invalid" })
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "pick", index: 1 }), { outcome: "done" })
    m = await menuShown(id, (x) => choices(x).steps?.index === 1)
    assert.equal(choices(m).multiple, true)
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "toggle", index: 0 }), { outcome: "done" })
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "toggle", index: 2 }), { outcome: "done" })
    m = await menuShown(id, (x) => choices(x).options[2]?.checked === true)
    assert.deepEqual(choices(m).options.map((o) => o.checked), [true, false, true])
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "step", index: 0 }), { outcome: "done" })
    m = await menuShown(id, (x) => choices(x).steps?.index === 0)
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "step", index: 1 }), { outcome: "done" })
    m = await menuShown(id, (x) => choices(x).steps?.index === 1)
    assert.deepEqual(choices(m).options.map((o) => o.checked), [true, false, true], "the ticks stayed")
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "submit" }), { outcome: "done" })
    m = await menuShown(id, (x) => choices(x).steps?.index === 2)
    assert.deepEqual(choices(m).options.map((o) => o.label.text), ["Submit answers", "Cancel"])
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "pick", index: 0 }), { outcome: "done" })
    assert.deepEqual((await fake.waitFor((e) => e.answered)).answered, ["Red", ["Oak", "Elm"]])
    fake.close()
  })

  it("picks a model, an effort on the slider, and keeps the model at Claude Code's re-read warning (A-33, AS-31)", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "menu", menu: { kind: "model" } })
    let m = await menuShown(id)
    assert.equal(m.which, "model")
    assert.deepEqual(choices(m).options.map((o) => [o.label.text, o.current]), [["Default (recommended)", true], ["Opus", false], ["Fable", false], ["Sonnet", false], ["Haiku", false]])
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "pick", index: 3 }), { outcome: "done" })
    assert.deepEqual((await fake.waitFor((e) => e.picked?.menu === "model")).picked, { menu: "model", index: 3, label: "Sonnet" })
    fake.send({ do: "menu", menu: { kind: "effort" } })
    m = await menuShown(id, (x) => x.which === "effort")
    assert.deepEqual(choices(m).options.map((o) => o.current), [false, true, false, false, false])
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "pick", index: 4 }), { outcome: "done" })
    assert.deepEqual((await fake.waitFor((e) => e.picked?.menu === "effort")).picked, { menu: "effort", index: 4, label: "max" })
    fake.send({ do: "menu", menu: { kind: "switch" } })
    m = await menuShown(id, (x) => x.which === "model" && choices(x).options.length === 2)
    assert.deepEqual(choices(m).options.map((o) => o.label.text), ["Yes, switch to Haiku 5.5", "No, go back"])
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "pick", index: 1 }), { outcome: "done" })
    assert.deepEqual((await fake.waitFor((e) => e.picked?.menu === "switch")).picked, { menu: "switch", index: 1, label: "No, go back" })
    fake.close()
  })

  it("stops a working turn with one Esc, and sends nothing when it rests", async () => {
    const { id, fake, typist } = await agent()
    const mark = fake.keys.length
    assert.deepEqual(await typist.stop(id), { outcome: "not_done", why: "stale" })
    assert.equal(fake.keys.length, mark, "Esc at rest could pull the queue back or cancel a continue: not sent")
    fake.send({ do: "work", on: true, word: "Brewing" })
    await until(() => (screen(id) as { working?: boolean }).working === true, 30_000, "working")
    assert.deepEqual(await typist.stop(id), { outcome: "done" })
    assert.equal((await fake.waitFor((e) => e.interrupted)).interrupted, "esc")
    await until(() => fake.keys.length > mark, 30_000, "the keys, told by a way of their own")
    assert.equal(fake.keys.slice(mark), "\x1b")
    fake.close()
  })

  it("never types into a terminal that now shows another session (VS-23)", async () => {
    let same = false
    const { id, fake, typist } = await agent("claude", { stillShows: () => same })
    const mark = fake.keys.length
    assert.deepEqual(await typist.say(id, { text: "hello" }), { outcome: "not_done", why: "busy", words: "hello" })
    fake.send({ do: "menu", menu: { kind: "permission" } })
    const m = await menuShown(id)
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "pick", index: 0 }), { outcome: "not_done", why: "busy" })
    assert.equal(fake.keys.length, mark)
    same = true
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "pick", index: 0 }), { outcome: "done" })
    fake.close()
  })

  it("lets two callers of one server type one after the other: the second finds the first's words and leaves them", async () => {
    const { id, fake, typist } = await agent()
    const [a, b] = await Promise.all([typist.type(id, { text: "first caller" }), typist.type(id, { text: "second caller" })])
    assert.deepEqual(a, { outcome: "done" })
    assert.deepEqual(b, { outcome: "not_done", why: "terminal_has_words", words: "second caller", terminalWords: { text: "first caller", digest: wordsDigest("first caller") } })
    assert.equal(fake.events.filter((e) => typeof e.pasted === "string").length, 1)
    fake.close()
  })

  it("types into Codex and answers its approval", async () => {
    const { id, fake, typist } = await agent("codex")
    assert.deepEqual(await typist.say(id, { text: "count the trees\nslowly" }), { outcome: "done" })
    assert.equal(fake.events.find((e) => typeof e.sent === "string")?.sent, "count the trees\nslowly")
    fake.send({ do: "menu", menu: { kind: "approval" } })
    const m = await menuShown(id)
    assert.equal(m.which, "permission")
    assert.deepEqual(choices(m).options.map((o) => o.label.text), ["Yes, proceed", "Yes, and don't ask again for these commands", "No, and tell Codex what to do differently"])
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "pick", index: 1 }), { outcome: "done" })
    assert.equal((await fake.waitFor((e) => e.picked)).picked.index, 1)
    fake.close()
  })

  it("sends line ends as spaces when the agent has no bracketed paste, so half the words can't go alone", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "paste", on: false })
    await sleep(200)
    assert.deepEqual(await typist.say(id, { text: "plum\nfig" }), { outcome: "done" })
    assert.equal(fake.events.find((e) => typeof e.sent === "string")?.sent, "plum fig")
    assert.ok(!fake.keys.includes("\x1b[200~"))
    fake.close()
  })

  it("puts a long /command in two pastes, and a space after a mention at the end", async () => {
    const { id, fake, typist } = await agent()
    const rest = "to the harbour side ".repeat(31).trim()
    assert.deepEqual(await typist.say(id, { text: `/deploy ${rest}` }), { outcome: "done" })
    assert.deepEqual(fake.events.filter((e) => typeof e.pasted === "string").map((e) => e.pasted), ["/deploy ", rest])
    assert.equal(fake.events.find((e) => typeof e.sent === "string")?.sent, `/deploy ${rest}`)
    assert.deepEqual(await typist.say(id, { text: "look at @src/a.ts" }), { outcome: "done" })
    assert.equal(fake.events.filter((e) => typeof e.sent === "string").at(-1)?.sent, "look at @src/a.ts ")
    fake.close()
  })

  it("refuses empty words and stale digests without typing", async () => {
    const { id, fake, typist } = await agent()
    const mark = fake.keys.length
    assert.deepEqual(await typist.type(id, { text: "\x1b[A\x03  \n" }), { outcome: "not_done", why: "invalid", words: "\x1b[A\x03  \n" })
    assert.deepEqual(await typist.send(id, wordsDigest("nothing there")), { outcome: "not_done", why: "stale" })
    assert.deepEqual(await typist.type(id, { text: "x", replace: wordsDigest("gone words") }), { outcome: "not_done", why: "stale", words: "x" })
    assert.deepEqual(await typist.type("t-nosuchthread", { text: "x" }), { outcome: "not_done", why: "gone", words: "x" })
    assert.equal(fake.keys.length, mark)
    fake.close()
  })

  it("isn't held up by a berth that never answers its lock", async () => {
    const hung = otherBerth(socketPath(dir, "t-lockheldlong"), {
      id: "t-lockheldlong",
      screen: "\x1b[?2004h\x1b[2J\x1b[37;1H" + "─".repeat(100) + "\r\n❯ \r\n" + "─".repeat(100) + "\r\n  ⏸ manual mode on",
    })
    after(() => hung.close())
    await t.rescan()
    await until(() => screen("t-lockheldlong")?.kind === "box", 30_000, "its box")
    const typist = createTypist(t, { conversation, timing: { ...QUICK, turnMs: 2_000 } })
    const started = Date.now()
    assert.deepEqual(await typist.type("t-lockheldlong", { text: "hello" }), { outcome: "not_done", why: "busy", words: "hello" })
    assert.ok(Date.now() - started < 6_000)
    assert.deepEqual(hung.inputs, [], "nothing typed without the lock")
  })

  // ---- what goes wrong between two looks

  it("CS-26, AS-28: words the box didn't take whole are taken out again and given back, with no Enter", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "lose", chars: 4 })
    await sleep(100)
    assert.deepEqual(await typist.say(id, { text: "count the trees" }), { outcome: "not_done", why: "not_whole", words: "count the trees" })
    assert.ok(!keysOutsidePastes(fake).includes("\r"))
    await until(() => screen(id)?.kind === "box" && words(id) === undefined, 30_000, "an empty box")
    assert.equal(fake.events.find((e) => typeof e.sent === "string"), undefined)
    fake.close()
  })

  it("an Enter that does nothing is not taken for sent, and not pressed again", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "ignore", keys: ["\r"] })
    await sleep(100)
    assert.deepEqual(await typist.say(id, { text: "count the trees" }), { outcome: "not_known", why: "words_still_in_box", words: "count the trees" })
    assert.equal(keysOutsidePastes(fake), "\r")
    fake.close()
  })

  it("words that left the box and aren't in the conversation are not known to be sent; nor when the conversation can't be read", async () => {
    const { id, fake } = await agent()
    for (const [says, why] of [[0, "not_in_conversation"], [null, "conversation_not_read"]] as const) {
      const typist = createTypist(t, { conversation: { timesSaid: async () => says }, timing: { ...QUICK, conversationMs: 200 } })
      assert.deepEqual(await typist.say(id, { text: "count the trees" }), { outcome: "not_known", why, words: "count the trees" })
    }
    fake.close()
  })

  it("the same words said before don't count for these; words the agent queued while it works do", async () => {
    const { id, fake, typist } = await agent()
    assert.deepEqual(await typist.say(id, { text: "Now the plums too" }), { outcome: "done" })
    const stale = createTypist(t, { conversation: { timesSaid: async () => 1 }, timing: { ...QUICK, conversationMs: 200 } })
    assert.deepEqual(await stale.say(id, { text: "Now the plums too" }), { outcome: "not_known", why: "not_in_conversation", words: "Now the plums too" })
    fake.send({ do: "work", on: true, word: "Brewing" })
    await until(() => (screen(id) as { working?: boolean }).working === true, 30_000, "working")
    assert.deepEqual(await typist.say(id, { text: "and the bushes" }), { outcome: "done" })
    assert.equal((await fake.waitFor((e) => e.queued)).queued, "and the bushes")
    fake.close()
  })

  it("AS-28, VS-22: words somebody types into the box while ours stand there are never sent: no Enter, and nothing of theirs is wiped", async () => {
    const { id, fake } = await agent()
    // The other's word lands after our paste was seen and before Enter: at the moment the conversation is asked.
    const typist = createTypist(t, {
      conversation: { timesSaid: async () => {
        fake.send({ do: "words", text: "count the trees, no wait" })
        await until(() => words(id) === "count the trees, no wait", 30_000, "the other's words")
        return 0
      } }, timing: QUICK,
    })
    assert.deepEqual(await typist.say(id, { text: "count the trees" }), { outcome: "not_known", why: "words_left", words: "count the trees" })
    assert.equal(keysOutsidePastes(fake), "", "no Enter, no Ctrl+U")
    assert.equal(words(id), "count the trees, no wait")
    fake.close()
  })

  it("VS-7: a dialog that opens after the words were seen and before Enter gets no key", async () => {
    const { id, fake } = await agent()
    const typist = createTypist(t, {
      conversation: { timesSaid: async () => {
        fake.send({ do: "menu", menu: { kind: "permission" } })
        await menuShown(id)
        return 0
      } }, timing: QUICK,
    })
    assert.deepEqual(await typist.say(id, { text: "count the trees" }), { outcome: "not_known", why: "menu_opened", words: "count the trees" })
    assert.equal(keysOutsidePastes(fake), "")
    assert.ok(!fake.events.some((e) => e.picked))
    fake.close()
  })

  it("VS-23: a terminal that comes to show another session between two keys gets not one more", async () => {
    let keysLeft = 2
    const { id, fake, typist } = await agent("claude", { stillShows: () => keysLeft-- > 0 })
    fake.send({ do: "menu", menu: { kind: "permission" } })
    const m = await menuShown(id)
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "pick", index: 2 }), { outcome: "not_done", why: "busy" })
    await sleep(150)
    await until(() => fake.keys.length >= 3, 30_000, "the keys, told by a way of their own")
    assert.equal(fake.keys, "\x1b[B", "one arrow, which chooses nothing")
    fake.close()
  })

  it("an arrow that does nothing ends the way to a choice: no Enter where the mark isn't", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "menu", menu: { kind: "permission" } })
    const m = await menuShown(id)
    fake.send({ do: "ignore", keys: ["\x1b[B"] })
    await sleep(100)
    assert.deepEqual(await typist.press(id, choices(m).showingId, { kind: "pick", index: 1 }), { outcome: "not_done", why: "not_controllable" })
    await until(() => fake.keys.length >= 3, 30_000, "the keys, told by a way of their own")
    assert.equal(fake.keys, "\x1b[B")
    fake.close()
  })

  it("goes to a mode by Shift+Tab, one look for each, and says when the round hasn't it, with the mode unchanged", async () => {
    const { id, fake, typist } = await agent()
    const mode = (): string | undefined => (screen(id) as { mode?: string }).mode
    assert.deepEqual(await typist.mode(id, "plan", quiet), { outcome: "done" })
    await until(() => fake.keys.length >= 6, 30_000, "the keys, told by a way of their own")
    assert.equal(fake.keys, "\x1b[Z\x1b[Z")
    await until(() => mode() === "plan", 30_000, "plan")
    assert.deepEqual(await typist.mode(id, "plan", quiet), { outcome: "done" }, "there already: no key")
    assert.equal(fake.keys, "\x1b[Z\x1b[Z")
    assert.deepEqual(await typist.mode(id, "bypassPermissions", quiet), { outcome: "not_done", why: "not_offered" })
    await until(() => mode() === "plan", 30_000, "plan again")
    fake.send({ do: "menu", menu: { kind: "permission" } })
    await menuShown(id)
    assert.deepEqual(await typist.mode(id, "default", quiet), { outcome: "not_done", why: "stale" })
    fake.close()
  })

  /** From the one that asks most to the one that asks nothing. */
  const STRICTEST = ["plan", "default", "acceptEdits", "auto", "bypassPermissions"] as const
  const freedom = (m: string): number => (STRICTEST as readonly string[]).indexOf(m === "manual" ? "default" : m)
  const ROUNDS = {
    "with bypass": ["manual", "acceptEdits", "plan", "bypassPermissions", "auto"],
    "without bypass": ["manual", "acceptEdits", "plan", "auto"],
  }
  for (const [which, modes] of Object.entries(ROUNDS)) {
    it(`every pair of modes, ${which}: at rest it arrives; in a turn, and while something could begin, never through a mode that asks less than both`, async () => {
      const { id, fake, typist } = await agent()
      const now = (): string | undefined => (screen(id) as { mode?: string }).mode
      const working = (): boolean => (screen(id) as { working?: boolean }).working === true
      const name = (m: string): string => (m === "default" ? "manual" : m)
      fake.send({ do: "modes", modes })
      for (const when of ["at rest", "in a turn", "something could begin"] as const) for (const from of STRICTEST) for (const to of STRICTEST) {
        if (from === to || !modes.includes(name(from)) || !modes.includes(name(to))) continue
        const pair = `${from} to ${to}, ${when}`
        fake.send({ do: "mode", mode: name(from) })
        fake.send({ do: "work", on: when === "in a turn", word: "Brewing" })
        await until(() => now() === from && working() === (when === "in a turn"), 5_000, pair)
        const seen = fake.events.length
        const out = await typist.mode(id, to, when === "something could begin" ? () => false : () => true)
        const reported = (): string[] => fake.events.slice(seen).flatMap((e) => (typeof e.mode === "string" ? [e.mode] : []))
        // The agent reports by a way of its own, beside its screen: what the screen shows already may not have come yet.
        if (out.outcome === "done") await until(() => reported().at(-1) === name(to), 30_000, `${pair}: the agent's own report`)
        const passed = reported()
        if (when === "at rest") assert.deepEqual([out, passed.at(-1)], [{ outcome: "done" }, name(to)], pair)
        else {
          for (const m of passed) assert.ok(freedom(m) <= Math.max(freedom(from), freedom(to)), `${pair}: was in ${m}`)
          if (out.outcome === "done") assert.equal(passed.at(-1), name(to), pair)
          else assert.deepEqual([out, passed], [{ outcome: "not_done", why: "working" }, []], pair)
          assert.equal(out.outcome === "done", !passesAsksLess(from, to), pair)
        }
      }
      fake.close()
    })
  }

  it("which ways lead through less, as if bypass were always in the round", () => {
    const free = STRICTEST.flatMap((from) => STRICTEST.filter((to) => to !== from && !passesAsksLess(from, to)).map((to) => `${from} ${to}`))
    assert.deepEqual(free, [
      "plan bypassPermissions", "default acceptEdits", "default bypassPermissions", "acceptEdits plan", "acceptEdits bypassPermissions", "auto plan", "auto default",
      "auto acceptEdits", "auto bypassPermissions", "bypassPermissions plan", "bypassPermissions default", "bypassPermissions acceptEdits", "bypassPermissions auto",
    ])
    assert.equal(passesAsksLess("dontAsk", "plan"), true, "where the key leads from there nobody has recorded")
  })

  it("a turn that begins on the way out of bypass doesn't leave it there", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "modes", modes: ROUNDS["with bypass"] })
    fake.send({ do: "mode", mode: "plan" })
    await until(() => (screen(id) as { mode?: string }).mode === "plan", 30_000, "plan")
    let looks = 0
    // Quiet before the first key alone.
    assert.deepEqual(await typist.mode(id, "default", () => looks++ === 0), { outcome: "done" })
    assert.equal(looks, 1, "past auto too: the rest of the way needs no such word")
    fake.close()
  })

  it("from a mode that is in no round it ends once round, not after a number of keys", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "modes", modes: ["manual", "acceptEdits", "plan"] })
    assert.deepEqual(await typist.mode(id, "auto", quiet), { outcome: "not_done", why: "not_offered" })
    await until(() => fake.keys.length >= 9, 30_000, "the keys, told by a way of their own")
    assert.equal(fake.keys, "\x1b[Z\x1b[Z\x1b[Z")
    fake.close()
  })

  it("a stopped program is woken before keys go in, and what was typed is done", async () => {
    const { id, fake, typist } = await agent()
    const pid = t.get(id)!.pid!
    process.kill(pid, "SIGSTOP")
    // The signal takes hold when the program next gets the processor.
    await until(() => isStopped(pid), 30_000, "it to have stopped")
    assert.deepEqual(await typist.say(id, { text: "still there?" }), { outcome: "done" })
    assert.equal(fake.events.find((e) => typeof e.sent === "string")?.sent, "still there?")
    fake.close()
  })

  it("a program that ends while it is typed to is said to have gone, and gets nothing more", async () => {
    const { id, fake, typist } = await agent()
    fake.send({ do: "die", code: 0 })
    await until(() => t.get(id)?.ended !== undefined || !t.get(id), 30_000, "its end")
    assert.deepEqual(await typist.say(id, { text: "hello" }), { outcome: "not_done", why: "gone", words: "hello" })
    fake.close()
  })
})

describe("words made safe to type", () => {
  it("takes out every control character and escape, keeps line ends, makes tabs spaces", () => {
    assert.equal(cleanWords("a\r\nb\rc"), "a\nb\nc")
    assert.equal(cleanWords("x\x1b[31mred\x1b[0m"), "xred")
    assert.equal(cleanWords("\x1b]8;;https://e.x\x07link\x1b]8;;\x07"), "link")
    assert.equal(cleanWords("\x1b[200~inner\x1b[201~"), "inner")
    assert.equal(cleanWords("a\x00b\x07c\x08d\x7fe\x85f"), "abcdef")
    assert.equal(cleanWords("tab\there"), "tab  here")
    assert.equal(cleanWords("漢字 ✻ ❯ emoji 🚀"), "漢字 ✻ ❯ emoji 🚀")
  })

  it("splits a long /command from its words, and nothing else", () => {
    assert.deepEqual(splitPaste("/deploy now"), ["/deploy now"])
    assert.deepEqual(splitPaste("/deploy a\nb"), ["/deploy ", "a\nb"])
    assert.deepEqual(splitPaste("/srv/work/a.png " + "k".repeat(730)), ["/srv/work/a.png " + "k".repeat(730)], "a path is not a command")
    assert.deepEqual(splitPaste("/deploy " + "k".repeat(730)), ["/deploy ", "k".repeat(730)])
    assert.deepEqual(splitPaste("plain words " + "k".repeat(730)), ["plain words " + "k".repeat(730)])
  })

  it("sees the words in the box with spacing ignored, folded, or without the first !", () => {
    assert.equal(boxHolds("plum fig\npear", "plum fig pear"), true)
    const long = "every gate stands open\n".repeat(9).trim()
    assert.equal(boxHolds("[Pasted text #2 +9 lines]", long), true)
    assert.equal(boxHolds("/deploy [Pasted text #2 +9 lines]", `/deploy ${long}`), true, "the command beside its folded words")
    assert.equal(boxHolds("somebody's [Pasted text #2 +9 lines]", long), false, "what stands beside the fold isn't ours")
    assert.equal(boxHolds("[Pasted text #1 +6 lines][Pasted text #2 +9 lines]", long), false, "two pastes")
    assert.equal(boxHolds("[Pasted text #2 +9 lines]", "anything"), false, "never folded when short: another's paste")
    assert.equal(boxHolds("!ls -l", "!ls -l"), true)
    assert.equal(boxHolds("ls -l", "!ls -l"), true)
    assert.equal(boxHolds("other", "words"), false)
    assert.equal(boxHolds(undefined, "words"), false)
  })
})
