/**
 * The dialogs a command opens (recorded): the model picker, the effort slider, "Switch
 * model?" and "Change effort level?", with and without their footers, under either rule. A dialog is told by its own title and footer, never by the
 * rule alone, and words the model wrote that look like one are never read as one. Then the made-up agent draws them in a real berth.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { readScreen } from "../src/screen/read.ts"
import { lines, type Grid } from "../src/screen/grid.ts"
import { cutAt, gridFromText, mixAt } from "./drawn.ts"
import type { MenuRead, Reading } from "../src/screen/reading.ts"
import { createTerminals, type TerminalsServer } from "../src/terminals.ts"
import { createTypist } from "../src/typing.ts"
import type { HeldTerminal } from "../src/ports.ts"
import { SIZE_START } from "../src/numbers.ts"
import { summary } from "./summary.ts"
import { FAST, QUICK, conversation, endBerths, removeDir, startFake, tempDir, until, type Fake, it, mask } from "./helpers.ts"

const read = (g: Grid): Reading => readScreen("claude_code", g)
const readAsMenu = (g: Grid, what = ""): MenuRead => {
  const r = read(g)
  assert.equal(r.says.kind, "menu", `a menu ${what}: ${summary(r)}`)
  assert.ok(r.menu?.readable, `readable ${what}`)
  return r.menu!
}
const LIGHT = (cols: number): string => "─".repeat(cols)
const HEAVY = (cols: number): string => "▔".repeat(cols)
const LABELS = ["Default (recommended)", "Opus", "Fable", "Sonnet", "Haiku"]

/** Recorded: one new server of the project's own file, asked about at the start. */
const oneServer = (labels = ["Use this and all future MCP servers in this project", "Use this MCP server", "Continue without using this MCP server"]): string[] => [
  LIGHT(100), "  New MCP server found in this project: altos", "", "  MCP servers may execute code or access system resources.", "",
  ...labels.map((l, i) => `  ${i === labels.length - 1 ? "❯" : " "} ${i + 1}. ${l}`), "", "  Enter to confirm · Esc to cancel",
]

describe("the MCP servers of a project", () => {
  it("reads the question about one new server: three choices by their words, the mark at going on without it", () => {
    const m = readAsMenu(gridFromText(oneServer(), 100, SIZE_START.rows))
    assert.equal(m.which, "tool_servers")
    assert.deepEqual(m.options.map((o) => o.label), ["Use this and all future MCP servers in this project", "Use this MCP server", "Continue without using this MCP server"])
    assert.equal(m.cursor, 2)
    assert.match(m.question, /altos/)
  })

  it("only says that something waits when one of the three is missing or says something else", () => {
    for (const labels of [["Use this MCP server", "Continue without using this MCP server"], ["Use this and all future MCP servers", "Use this MCP server", "Continue without using this MCP server"]]) {
      assert.equal(summary(read(gridFromText(oneServer(labels), 100, SIZE_START.rows))), "menu tool_servers unreadable")
    }
  })

  it("reads those of /mcp that wait for a yes, after the others", () => {
    const rows = [HEAVY(100), "  MCP servers", "  1 server", "", "    Local MCPs (/home/ana/.claude.json [project: /srv/work/quarry])", "  ❯ ✔ tiny   2 tools", "",
      "    altos · ◯ from this project's .mcp.json", "", "  ↑/↓ to navigate · enter to view · esc to close"]
    const m = readAsMenu(gridFromText(rows, 100, SIZE_START.rows))
    assert.deepEqual(m.options.map((o) => [o.label, o.description]), [["tiny", "2 tools"], ["altos", "◯ from this project's .mcp.json"]])
  })
})

describe("the dialogs a command opens, drawn by hand", () => {
  it("reads Switch model? without a footer, as versions to 2.1.346 draw it", () => {
    const heavy = "▔".repeat(100)
    const rows = ["", heavy, "  Switch model?", "  Your next response will be slower and use more tokens", "",
      "  This conversation is cached for the current model. Switching to Opus 5.5 means the full", "  history gets re-read.", "",
      "  ❯ 1. Yes, switch to Opus 5.5", "    2. No, go back"]
    const m = readAsMenu(gridFromText(rows, 100, SIZE_START.rows))
    assert.equal(m.which, "model")
    assert.deepEqual(m.options.map((o) => o.label), ["Yes, switch to Opus 5.5", "No, go back"])
    // Only the first choice drawn yet: still not read.
    assert.notEqual(read(gridFromText(rows.slice(0, -1), 100, SIZE_START.rows)).says.kind, "menu")
  })

  it("reads Change effort level? with the same footer as an effort menu", () => {
    const rows = ["", "▔".repeat(100), "  Change effort level?", "  Your next response will be slower and use more tokens", "",
      "  This conversation is cached for the current effort level. Switching to low means the full", "  history gets re-read.", "",
      "  ❯ 1. Yes, switch to low", "    2. No, go back", "", "  enter to confirm · esc to cancel"]
    const m = readAsMenu(gridFromText(rows, 100, SIZE_START.rows))
    assert.equal(m.which, "effort")
    assert.deepEqual(m.options.map((o) => o.label), ["Yes, switch to low", "No, go back"])
    assert.equal(m.identity, readAsMenu(gridFromText(rows.slice(0, -2), 100, SIZE_START.rows)).identity)
  })

  it("never reads a footer it doesn't know, or rows between the choices and the footer", () => {
    const base = ["", "▔".repeat(100), "  Switch model?", "  Your next response will be slower and use more tokens", "",
      "  ❯ 1. Yes, switch to Opus 5.5", "    2. No, go back", ""]
    assert.equal(read(gridFromText([...base, "  enter to confirm · esc to cancel"], 100, SIZE_START.rows)).menu?.which, "model")
    assert.notEqual(read(gridFromText([...base, "  enter to switch · esc to cancel"], 100, SIZE_START.rows)).says.kind, "menu")
    assert.notEqual(read(gridFromText([...base, "  Something else here", "", "  enter to confirm · esc to cancel"], 100, SIZE_START.rows)).says.kind, "menu")
    // A third numbered row: not this dialog.
    const three = ["", "▔".repeat(100), "  Switch model?", "", "  ❯ 1. Yes, switch to Opus 5.5", "    2. No, go back", "    3. Maybe", "", "  enter to confirm · esc to cancel"]
    assert.notEqual(read(gridFromText(three, 100, SIZE_START.rows)).menu?.which, "model")
  })

  it("reads the 2.1.326 picker, whose footer also offers s", () => {
    const rows = ["", "▔".repeat(100), "   Select model",
      "   Switch between Claude models. Your pick becomes the default for new sessions. For other or", "   older models, use --model.", "",
      "   ❯ 1. Default (recommended) ✔  Use the default model (currently Opus 5.5) · $4/$20 per Mtok",
      "     2. Opus                     Opus 5.5 · Best for everyday, complex tasks · $4/$20 per Mtok",
      "     3. Fable                    Fable 5.2 · Most capable for your hardest and longest-running",
      "                                 tasks · $8/$40 per Mtok",
      "     4. Sonnet                   Sonnet 5.5 · Efficient for routine tasks · $2/$10 per Mtok",
      "     5. Haiku                    Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok",
      "                                 ($0.50/$2.50 for prompts over 100k)", "",
      "   ◐ High effort ←/→ to adjust", "",
      "   Enter to set as default · s to use this session only · Esc to cancel"]
    const m = readAsMenu(gridFromText(rows, 100, SIZE_START.rows))
    assert.deepEqual(m.options.map((o) => o.label), LABELS)
    assert.equal(m.options[2]!.description, "Fable 5.2 · Most capable for your hardest and longest-running tasks · $8/$40 per Mtok")
    assert.deepEqual(m.picker, { effort: { level: "high", isDefault: false }, sessionOnly: true })
  })

  it("says nothing of an effort row it can't read, and no 's' where the footer doesn't offer it", () => {
    const rows = ["", "▔".repeat(100), "  Select model", "",
      "  ❯ 1. Default (recommended) ✔  Use the default model", "    2. Opus                     Opus 5.5", "",
      "  ◐ Turbo effort ←/→ to adjust", "", "  ↑/↓ to navigate · enter to save · esc to cancel"]
    const m = readAsMenu(gridFromText(rows, 100, SIZE_START.rows))
    assert.deepEqual(m.picker, { sessionOnly: false })
  })

  it("reads the effort slider: five levels in order, the one under ▲ current, at every place of ▲", () => {
    for (const [i, level] of ["low", "medium", "high", "xhigh", "max"].entries()) {
      const m = readAsMenu(drawn(EFFORT, sliderAt(level)), level)
      assert.equal(m.which, "effort")
      assert.deepEqual(m.options.map((o) => [o.label, o.current]), ["low", "medium", "high", "xhigh", "max"].map((l) => [l, l === level]))
      assert.equal(m.cursor, i)
      assert.equal(m.keys, "slider", "← and → move it; nothing else does")
    }
  })

  it("doesn't guess which level is meant when ▲ stands half way between two", () => {
    const rows = sliderAt("low").map((r) => (r.includes("▲") ? r.replace("─▲─────", "──────▲") : r))
    assert.ok(rows.some((r) => r.includes("──────▲───")), "it stands five from low and five from medium")
    const m = read(gridFromText(rows, 100, SIZE_START.rows)).menu
    assert.ok(!m?.readable && !m?.options.some((o) => o.current), "no level is told")
  })
})

// ---- each dialog as rows, from its rule to its footer

interface Dialog { name: string; which: string; rows: string[]; cols: number; height: number }

const WORDS = "low     medium     high     xhigh      max"
function sliderAt(level: string): string[] {
  const at = WORDS.search(new RegExp(`(?<![a-z])${level}(?![a-z])`)) + Math.floor(level.length / 2)
  const bar = "─".repeat(42).split("")
  bar[at] = "▲"
  const pad = " ".repeat(19)
  return [HEAVY(100), "  Effort", "", pad + "Faster                             Smarter", pad + bar.join("") + "      Ultracode  off", pad + WORDS + "      tab to toggle", "", "",
    "  ←/→ to adjust · s to use this session only · enter to save · esc to cancel"]
}
const EFFORT: Dialog = { name: "the effort page", which: "effort", rows: sliderAt("medium"), cols: 100, height: SIZE_START.rows }
const DIALOGS: Dialog[] = [
  {
    name: "the picker", which: "model", cols: 100, height: SIZE_START.rows, rows: [HEAVY(100), "  Select model", "  Your pick is the default for new sessions. For other models, use --model.", "",
      "  ❯ 1. Default (recommended) ✔  Use the default model (currently Opus 5.5) · $4/$20 per Mtok", "    2. Opus                     Opus 5.5 · For complex work and everyday tasks",
      "    3. Sonnet                   Sonnet 5.5 · Most efficient for simpler tasks", "", "  ◐ Medium effort (default) ←/→ to adjust", "",
      "  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel"],
  },
  EFFORT,
  {
    name: "Switch model?", which: "model", cols: 100, height: SIZE_START.rows, rows: [HEAVY(100), "  Switch model?", "  Your next response will be slower and use more tokens", "",
      "  This conversation is cached for the current model. Switching to Opus 5.5 means the full", "  history gets re-read.", "", "  ❯ 1. Yes, switch to Opus 5.5", "    2. No, go back", "",
      "  enter to confirm · esc to cancel"],
  },
]

function drawn(d: Dialog, rows: string[], above: string[] = ["❯ go on", ""]): Grid {
  const all = [...above, ...rows]
  while (all.length < d.height) all.push("")
  return gridFromText(all.slice(-d.height), d.cols, d.height)
}

describe("a command's dialog is told by its own title and footer under either rule, never by the rule alone", () => {
  it("reads each the same under the light rule and the heavy one", () => {
    for (const d of DIALOGS) {
      const light = read(drawn(d, d.rows))
      const heavy = read(drawn(d, [HEAVY(d.cols), ...d.rows.slice(1)]))
      assert.equal(light.menu?.which, d.which, d.name)
      assert.equal(summary(heavy), summary(light), d.name)
      assert.equal(heavy.menu?.identity, light.menu?.identity, d.name)
    }
  })

  it("doesn't read one without its footer, under either rule (Switch model? to 2.1.346 has none, and stands under ▔)", () => {
    for (const d of DIALOGS) {
      // The footer is the rows after the last blank row.
      let f = d.rows.length - 1
      while (f > 0 && d.rows[f - 1]!.trim() !== "") f--
      const bare = d.rows.slice(0, f)
      for (const rule of [LIGHT(d.cols), HEAVY(d.cols)]) {
        const r = read(drawn(d, [rule, ...bare.slice(1)]))
        const footerless346 = d.name.startsWith("Switch model?") && rule.startsWith("▔")
        if (footerless346) {
          assert.equal(r.menu?.which, "model", `${d.name}: the 2.1.346 form, which has no footer`)
          continue
        }
        assert.ok(r.menu?.which !== d.which, `${d.name} without its footer under ${rule[0]}: ${summary(r)}`)
      }
    }
  })

  it("doesn't read one with another dialog's footer, under either rule", () => {
    const footers = ["enter to confirm · esc to cancel", "↑/↓ to navigate · enter to continue · esc to cancel", "esc to close", "enter to continue · esc to cancel", "↑/↓ to navigate · enter to select · esc to go back"]
    for (const d of DIALOGS) {
      let f = d.rows.length - 1
      while (f > 0 && d.rows[f - 1]!.trim() !== "") f--
      const own = d.rows.slice(f).map((t) => t.trim()).join(" ")
      for (const footer of footers) {
        if (own.includes(footer)) continue
        for (const rule of [LIGHT(d.cols), HEAVY(d.cols)]) {
          const r = read(drawn(d, [rule, ...d.rows.slice(1, f), `  ${footer}`]))
          assert.ok(r.menu?.which !== d.which, `${d.name} with "${footer}" under ${rule[0]}: ${summary(r)}`)
        }
      }
    }
  })

  it("doesn't read one whose title is another's, under either rule", () => {
    for (const d of DIALOGS) {
      const titleRow = d.rows.findIndex((t, i) => i > 0 && t.trim() !== "")
      const t = d.rows[titleRow]!
      const other = t.replace(/\S.*$/, "Notes for the orchard")
      for (const rule of [LIGHT(d.cols), HEAVY(d.cols)]) {
        const rows = [rule, ...d.rows.slice(1)]
        rows[titleRow] = other
        const r = read(drawn(d, rows))
        assert.ok(r.menu?.which !== d.which, `${d.name} retitled under ${rule[0]}: ${summary(r)}`)
      }
    }
  })
})

// The model's own words

/** A reply as Claude Code draws one: `● ` then the rest two columns in, cut to the window. */
function reply(rows: string[], cols: number, ruleAs: "dashes" | "rule"): string[] {
  return rows.map((t, i) => {
    const body = /^[─▔]{10,}$/.test(t) ? (ruleAs === "rule" ? t[0]!.repeat(cols - 2) : "---") : t
    return ((i === 0 ? "● " : "  ") + body).slice(0, cols)
  })
}

function boxBelow(cols: number, mode = "  ⏸ manual mode on · ? for shortcuts                      ✘ Auto-update failed · Run claude doctor"): string[] {
  return ["", "✻ Brewed for 0s · done 4:14 PM", "", LIGHT(cols), "❯  ", LIGHT(cols), mode.slice(0, cols)]
}

describe("words the model wrote that look like a command's dialog are never read as one", () => {
  for (const ruleAs of ["rule", "dashes"] as const) {
    it(`reads a reply holding each dialog, with its own ${ruleAs === "rule" ? "rule" : "--- line"}, as the box: whole, cut at every row, and drawn over the last screen`, () => {
      for (const d of DIALOGS) {
        for (const rule of [LIGHT(d.cols), HEAVY(d.cols)]) {
          const words = reply([rule, ...d.rows.slice(1)], d.cols, ruleAs)
          const rows = ["❯ show me the picker", "", ...words, ...boxBelow(d.cols)]
          const g = gridFromText([...Array(Math.max(0, d.height - rows.length)).fill(""), ...rows].slice(-d.height), d.cols, d.height)
          const whole = read(g)
          assert.equal(whole.says.kind, "box", `${d.name} in a reply: ${summary(whole)}`)
          for (let r = 0; r <= g.rows; r++) {
            const part = read(cutAt(g, r))
            assert.ok(part.says.kind !== "menu", `${d.name} in a reply, cut at ${r}: ${summary(part)}`)
            const mixed = read(mixAt(g, drawn(d, ["", ...boxBelow(d.cols)]), r))
            assert.ok(mixed.says.kind !== "menu", `${d.name} in a reply over the box at ${r}: ${summary(mixed)}`)
          }
        }
      }
    })
  }

  it("reads a reply that stops at a dialog's footer, with no box drawn yet, as no menu", () => {
    for (const d of DIALOGS) {
      const words = reply([LIGHT(d.cols), ...d.rows.slice(1)], d.cols, "rule")
      const g = gridFromText([...Array(Math.max(0, d.height - words.length - 2)).fill(""), "❯ show me", "", ...words].slice(-d.height), d.cols, d.height)
      const r = read(g)
      assert.ok(r.says.kind !== "menu", `${d.name}: ${summary(r)}`)
    }
  })
})

const SWITCH_QUESTION = "Switch model? Your next response will be slower and use more tokens This conversation is cached for the current model. Switching to Sonnet 5.5 means the full history gets re-read."
const MODELS = LABELS.map((l, i) => [l, i === 0])

type Menu = Extract<HeldTerminal["screen"], { kind: "menu" }>
type Choices = Extract<Menu["menu"], { kind: "choices" }>

describe("the made-up agent's dialogs in both looks", () => {
  let dir: string
  let t: TerminalsServer
  const fakes: Fake[] = []
  before(async () => {
    dir = tempDir("ordinary")
    t = createTerminals({ mask, dir, timing: FAST, rescanMs: 200 })
    await t.ready()
  })
  after(async () => {
    for (const f of fakes) f.close()
    t.stop()
    await endBerths()
    removeDir(dir)
  })

  async function agent(cols: number, rows: number, ordinary: boolean): Promise<{ id: string; fake: Fake }> {
    const { hello, fake } = await startFake(dir, { cols, rows })
    fakes.push(fake)
    fake.send({ do: "version", v: "2.1.347" })
    if (ordinary) fake.send({ do: "look", look: "ordinary" })
    await t.rescan()
    await until(() => t.get(hello.id)?.screen.kind === "box", 30_000, "the box")
    return { id: hello.id, fake }
  }
  async function menuShown(id: string, test: (m: Menu) => boolean): Promise<Menu> {
    await until(() => {
      const s = t.get(id)?.screen
      return s?.kind === "menu" && s.menu.kind === "choices" && test(s)
    }, 12_000, "the menu")
    return t.get(id)!.screen as Menu
  }
  const choices = (m: Menu): Choices => m.menu as Choices
  const texts = (id: string): string[] => lines(t.tracker(id)!.grid()).map((l) => l.text)
  const topRule = (id: string): string => {
    const ts = texts(id)
    const r = ts.findIndex((x) => /^[─▔]{10,}$/.test(x))
    return ts[r]![0]!
  }

  for (const [cols, rows] of [[100, SIZE_START.rows], [60, SIZE_START.rows], [46, SIZE_START.rows / 2]] as const) {
    it(`draws its dialogs under ─ and the effort at the mode row's end, and they read and press as under ▔ at ${cols} columns`, async () => {
      // One agent, its look switched in place: the two looks of the same screens, compared.
      const ord = await agent(cols, rows, true)
      const typist = createTypist(t, { conversation, timing: QUICK })
      const effortShown = (): boolean => texts(ord.id).some((x) => /mode on.*◐ medium · \/effort$/.test(x) || /^ +◐ medium · \/effort$/.test(x))

      // At rest: the effort stands at the right end of the mode's row (or under it), and the box reads as under ▔.
      await until(effortShown, 30_000, "the effort on the mode's row")
      const atRest = t.get(ord.id)!.screen
      ord.fake.send({ do: "look", look: "older" })
      await until(() => !texts(ord.id).some((x) => x.includes("/effort")), 30_000, "the older look, with no effort there")
      assert.deepEqual(t.get(ord.id)!.screen, atRest)
      ord.fake.send({ do: "look", look: "ordinary" })
      await until(effortShown, 30_000, "the ordinary look again")

      ord.fake.send({ do: "menu", menu: { kind: "model" } })
      const mo = await menuShown(ord.id, (x) => x.which === "model")
      assert.equal(topRule(ord.id), "─")
      assert.deepEqual(choices(mo).options.map((o) => [o.label.text, o.current]), MODELS)
      const picker = t.tracker(ord.id)?.showing?.menu.picker
      assert.deepEqual(picker, { effort: { level: "medium", isDefault: true }, sessionOnly: true })
      const identity = t.tracker(ord.id)?.showing?.menu.identity
      // The older look of the same picker: ▔ over it, and the very same menu.
      ord.fake.send({ do: "look", look: "older" })
      await until(() => topRule(ord.id) === "▔", 30_000, "the heavy rule")
      await until(() => t.tracker(ord.id)?.showing?.menu.which === "model", 30_000, "the picker read again")
      assert.equal(t.tracker(ord.id)?.showing?.menu.identity, identity)
      assert.deepEqual(t.tracker(ord.id)?.showing?.menu.picker, picker)
      ord.fake.send({ do: "look", look: "ordinary" })
      await until(() => topRule(ord.id) === "─", 30_000, "the light rule again")
      await menuShown(ord.id, (x) => x.which === "model")
      assert.deepEqual(await typist.press(ord.id, choices(mo).showingId, { kind: "pick", index: 3 }), { outcome: "done" })
      assert.deepEqual((await ord.fake.waitFor((e) => e.picked?.menu === "model")).picked, { menu: "model", index: 3, label: "Sonnet" })

      ord.fake.send({ do: "menu", menu: { kind: "effort" } })
      const eo = await menuShown(ord.id, (x) => x.which === "effort")
      assert.equal(topRule(ord.id), "─")
      assert.deepEqual(choices(eo).options.map((o) => [o.label.text, o.current]), [["low", false], ["medium", true], ["high", false], ["xhigh", false], ["max", false]])
      const mark = ord.fake.keys.length
      assert.deepEqual(await typist.press(ord.id, choices(eo).showingId, { kind: "pick", index: 4 }), { outcome: "done" })
      assert.deepEqual((await ord.fake.waitFor((e) => e.picked?.menu === "effort")).picked, { menu: "effort", index: 4, label: "max" })
      await until(() => ord.fake.keys.length >= mark + 10, 30_000, "the keys, told by a way of their own")
      assert.equal(ord.fake.keys.slice(mark), "\x1b[C\x1b[C\x1b[C\r", "only → and Enter")

      ord.fake.send({ do: "menu", menu: { kind: "switch", to: "Sonnet 5.5" } })
      const so = await menuShown(ord.id, (x) => x.which === "model" && choices(x).options.length === 2)
      assert.equal(topRule(ord.id), "─")
      assert.equal(t.tracker(ord.id)?.showing?.menu.question, SWITCH_QUESTION)
      assert.deepEqual(await typist.press(ord.id, choices(so).showingId, { kind: "pick", index: 1 }), { outcome: "done" })
      assert.deepEqual((await ord.fake.waitFor((e) => e.picked?.menu === "switch")).picked, { menu: "switch", index: 1, label: "No, go back" })
      ord.fake.close()
    })
  }

  it("moves its slider only with ← and →, toggles Ultracode with Tab, and takes s as this session only", async () => {
    const { id, fake } = await agent(100, SIZE_START.rows, false)
    fake.send({ do: "menu", menu: { kind: "effort" } })
    await menuShown(id, (x) => x.which === "effort")
    const current = (): number => choices(t.get(id)!.screen as Menu).options.findIndex((o) => o.current)
    fake.send({ do: "keys", data: "\x1b[B" })
    fake.send({ do: "keys", data: "\x1b[A" })
    fake.send({ do: "keys", data: "\t" })
    await until(() => (t.get(id)?.screen as Menu).menu.kind === "choices" && fake.events.some((e) => e.ultracode === true), 30_000, "Ultracode on")
    assert.equal(current(), 1, "↑ and ↓ didn't move it")
    fake.send({ do: "keys", data: "\x1b[D" })
    await until(() => current() === 0, 30_000, "← moved it")
    fake.send({ do: "keys", data: "s" })
    assert.deepEqual((await fake.waitFor((e) => e.picked?.menu === "effort")).picked, { menu: "effort", index: 0, label: "low", sessionOnly: true })

    fake.send({ do: "menu", menu: { kind: "model" } })
    await menuShown(id, (x) => x.which === "model")
    fake.send({ do: "keys", data: "\x1b[B" })
    fake.send({ do: "keys", data: "\x1b[C" })
    await until(() => t.tracker(id)?.showing?.menu.picker?.effort?.level === "medium" && t.tracker(id)?.showing?.menu.cursor === 1, 30_000, "the picker's effort moved")
    fake.send({ do: "keys", data: "s" })
    assert.deepEqual((await fake.waitFor((e) => e.picked?.menu === "model")).picked, { menu: "model", index: 1, label: "Opus", sessionOnly: true })
    fake.close()
  })
})
