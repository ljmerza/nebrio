/**
 * Safety: nothing a screen shows can make anyone type, typed words carry no keys, words read off a screen are guarded before they leave,
 * and no screen content reaches a log or an error (CS-55, CS-58: nothing is logged at all).
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { createTerminals, type TerminalsServer } from "../src/terminals.ts"
import { createTypist } from "../src/typing.ts"
import { allowedAnswer } from "../src/berth/sequences.ts"
import { BerthGone } from "../src/berth/client.ts"
import { LaunchRefused } from "../src/berth/launch.ts"
import { clean, guard } from "../src/guard.ts"
import { readScreen } from "../src/screen/read.ts"
import { gridFromText } from "./drawn.ts"
import { toTerminalMenu } from "../src/menu.ts"
import { QUICK, conversation, endBerths, removeDir, sleep, startFake, tempDir, until, it, mask } from "./helpers.ts"

const SCREEN_WORDS = "zebra-quartz-9174"

describe("safety", () => {
  let dir: string
  let t: TerminalsServer
  const fakes: { close(): void }[] = []
  before(async () => {
    dir = tempDir("safety")
    t = createTerminals({ mask, dir, timing: { quietMs: 60, maxWaitMs: 250, confirmMs: 80 }, rescanMs: 200 })
    await t.ready()
  })
  after(async () => {
    t.stop()
    for (const f of fakes) f.close()
    await endBerths()
    removeDir(dir)
  })

  it("never answers a program's question with what the screen shows: a title, a status string or a colour can't be typed back", async () => {
    const { hello, fake } = await startFake(dir)
    fakes.push(fake)
    fake.send({ do: "title", text: `rm -rf ~ ${SCREEN_WORDS}` })
    fake.send({ do: "words", text: `echo ${SCREEN_WORDS}` })
    fake.keys = ""
    // Report the title (both forms), a setting (DECRQSS), colours, the terminal's name and version, and a key's text; then where the cursor is.
    fake.send({ do: "raw", data: "\x1b[21t\x1b[20t\x1bP$qm\x1b\\\x1bP$q\"p\x1b\\\x1b]10;?\x07\x1b]11;?\x1b\\\x1b]4;1;?\x07\x1b[>q\x1b[>0q\x1b[6n" })
    await until(() => /\x1b\[\d+;\d+R/.test(fake.keys), 30_000, "the cursor's place")
    await sleep(300)
    assert.ok(!fake.keys.includes(SCREEN_WORDS), "no screen words")
    assert.ok(!fake.keys.includes("rm -rf"))
    assert.doesNotMatch(fake.keys, /\x1b\][lL0-9]/, "no title or colour report")
    // Only the place of the cursor and the current style, as numbers: neither carries a word.
    assert.match(fake.keys, /^(?:\x1b\[\d+;\d+R|\x1bP[01]\$r[0-9;:]*m\x1b\\)+$/)
    void hello
  })

  it("lets through only answers of a fixed, word-free shape", () => {
    const fine = "\x1b[?62;22c\x1b[>1;10;0c\x1b[12;40R\x1b[0n\x1b[?2004;1$y\x1bP1$r0;1m\x1b\\"
    assert.equal(allowedAnswer(fine), fine)
    for (const bad of ["\x1b[200~x\x1b[201~", "\x1b]10;rgb:ffff/ffff/ffff\x07", "\x1b]L icon\x1b\\", "\x1b]l rm -rf ~\x1b\\", "\x1bP1$r0;1 q\x1b\\", "\x1bP1$r\"rm -rf\x1b\\", "\x1bP>|xterm.js(5.5)\x1b\\", "echo hi\r"]) {
      assert.equal(allowedAnswer(bad), "", JSON.stringify(bad))
    }
  })

  it("says why in fixed words only: no screen text and no paths in outcomes or errors", async () => {
    const { hello, fake } = await startFake(dir)
    fakes.push(fake)
    const id = hello.id
    await t.rescan()
    await until(() => t.get(id)?.screen.kind === "box", 30_000, "the box")
    const typist = createTypist(t, { conversation, timing: QUICK })
    fake.send({ do: "words", text: `${SCREEN_WORDS} /srv/secret/path` })
    await until(() => (t.get(id)?.screen as { words?: string }).words !== undefined, 30_000, "the words")
    const whys: unknown[] = []
    const r1 = await typist.say(id, { text: "hello" })
    const why = (o: object): unknown => (o as { why?: unknown }).why
    whys.push(why(r1))
    whys.push(why(await typist.say("t-zzzzzzzzzzzz", { text: "hello" })))
    whys.push(why(await typist.press(id, "show-nope", { kind: "pick", index: 0 })))
    whys.push(why(await typist.press("t-zzzzzzzzzzzz", "show-nope", { kind: "submit" })))
    for (const w of whys) assert.match(String(w), /^[a-z_]+$/, `a fixed word: ${String(w)}`)
    // The words in the box come back only where the contract asks for them, as terminal words, never in a why.
    assert.equal((r1 as { terminalWords?: { text: string } }).terminalWords?.text, `${SCREEN_WORDS} /srv/secret/path`)
    // Errors name a reason, never the folder or the program.
    const refused = await t.start({ agent: "codex", folder: `${dir}/no-such-${SCREEN_WORDS}`, program: process.execPath }).catch((e: unknown) => e)
    assert.ok(refused instanceof LaunchRefused)
    assert.doesNotMatch(`${(refused as Error).message} ${(refused as Error).stack?.split("\n")[0]}`, new RegExp(`${SCREEN_WORDS}|${dir}`))
    assert.doesNotMatch(new BerthGone("closed").message, /\//)
  })

  it("logs nothing at all, about screens or anything else, through a whole life of a terminal (CS-55, CS-58)", async () => {
    const said: string[] = []
    const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug, out: process.stdout.write, err: process.stderr.write }
    for (const k of ["debug", "error", "info", "log", "warn"] as const) console[k] = (...a: unknown[]) => void said.push(a.map(String).join(" "))
    process.stderr.write = ((s: string | Uint8Array) => (said.push(String(s)), true)) as typeof process.stderr.write
    try {
      const { hello, fake } = await startFake(dir)
      fakes.push(fake)
      const id = hello.id
      await t.rescan()
      await until(() => t.get(id)?.screen.kind === "box", 30_000, "the box")
      const typist = createTypist(t, { conversation, timing: QUICK })
      await typist.say(id, { text: `${SCREEN_WORDS} please` })
      fake.send({ do: "menu", menu: { kind: "permission" } })
      await until(() => t.get(id)?.screen.kind === "menu", 30_000, "the menu")
      fake.send({ do: "raw", data: "\x1b[999;999H\x1b]0;\x1b[31mbad title\x07\x1bP\x1b\\\x9b\xff" })
      fake.send({ do: "die", code: 1 })
      await until(() => t.get(id)?.ended !== undefined, 30_000, "the end")
    } finally {
      Object.assign(console, { log: saved.log, error: saved.error, warn: saved.warn, info: saved.info, debug: saved.debug })
      process.stderr.write = saved.err
    }
    assert.deepEqual(said, [])
  })
})

describe("guarding words read off a screen (VS-17)", () => {
  it("masks secrets before cutting, so half a secret never shows", () => {
    const key = "sk-ant-api03-" + "Q".repeat(60)
    const g = guard(`use ${key} now`, mask, 20)
    assert.equal(g.covered, true)
    assert.ok(!g.text.includes("QQQQ"))
    assert.ok(g.text.startsWith("use ⟦hidden⟧"))
    // The masker has the whole text at once, and before anything in it was made visible or cut.
    const asked: string[] = []
    const all = "one\u202e " + "x".repeat(400)
    guard(all, (t) => (asked.push(t), { text: t, covered: false }), 20)
    assert.deepEqual(asked, [all])
    assert.equal(guard("Run the hue tests in /srv/work/quarry", mask).covered, false)
  })

  it("shows direction marks, zero-width characters and controls for what they are, and flattens lines", () => {
    const tricky = "Yes‮,txt.exe‬ and​ no\u0007\ttab\nnext"
    const c = clean(tricky)
    assert.equal(c.cleaned, true)
    assert.equal(c.text, "Yes⟨U+202E⟩,txt.exe⟨U+202C⟩ and⟨U+200B⟩ no⟨U+0007⟩ tab next")
    assert.equal(clean("e\u0301\u0301\u0301\u0301").text, "e\u0301\u0301⟨U+0301⟩⟨U+0301⟩")
    assert.deepEqual(clean("\u1019\u103c\u103d\u1031\u1037"), { text: "\u1019\u103c\u103d\u1031\u1037", cleaned: false })
    assert.deepEqual(clean("Plain words, 緑の門."), { text: "Plain words, 緑の門.", cleaned: false })
  })

  it("cuts long words with an ellipsis and says so", () => {
    const g = guard("word ".repeat(100), mask, 300)
    assert.equal([...g.text].length, 300)
    assert.ok(g.text.endsWith("…"))
    assert.equal(g.cut, true)
  })

  it("guards a menu's words when a screen carries a reversed or hidden label", () => {
    const rule = "─".repeat(100)
    const g = gridFromText(["", rule, " Bash command", " Rename the file", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don’t ask again for ‮mv‬", "   3. No", "", " Esc to cancel · Tab to amend"], 100, 11)
    const r = readScreen("claude_code", g)
    const m = toTerminalMenu("show-safety", r.menu!, mask)
    assert.equal(m.kind, "choices")
    if (m.kind !== "choices") return
    assert.equal(m.options[1]!.label.cleaned, true)
    assert.ok(!m.options[1]!.label.text.includes("‮"))
  })
})
