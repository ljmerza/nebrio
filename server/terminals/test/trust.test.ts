/**
 * Claude Code's question about a folder (from 2.1.353 `Trust this folder?`, `Trust this repository?`, the mark on `No, exit`). Here: what it reads as, at every width and cut at every row; a path that is wrapped, cut, or holds the question's own words;
 * the screen left after a refusal; a conversation that quotes all of it; and the made-up agent's question pressed under a real berth.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { trustDigest } from "../../codec/src/index.ts"
import { listSamples, loadSample } from "../../codec/src/testing/index.ts"
import { clean } from "../src/guard.ts"
import { readScreen } from "../src/screen/read.ts"
import type { Grid } from "../src/screen/grid.ts"
import { charWidth, cutAt, gridFromText, mixAt } from "./drawn.ts"
import type { MenuRead, Reading } from "../src/screen/reading.ts"
import { createTerminals, type TerminalsServer } from "../src/terminals.ts"
import { createTypist } from "../src/typing.ts"
import type { HeldTerminal } from "../src/ports.ts"
import { SIZE_START } from "../src/numbers.ts"
import { FACT_SCREENS, draw } from "./facts-screens.ts"
import { FAST, QUICK, conversation, endBerths, removeDir, startFake, tempDir, until, type Fake, it, mask } from "./helpers.ts"
import { allowedPart, summary } from "./summary.ts"

const ORCHARD = "/w/home/projects/orchard"
const BODY = "Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions"
const REFUSED = ["Claude Code didn't start because this folder isn't trusted.", "Run claude again and choose Yes, or run it in another folder."]
type What = "folder" | "repository"

const widthOf = (t: string): number => [...t].reduce((n, ch) => n + charWidth(ch), 0)
/** Rows of at most `width` columns: broken at spaces, a word longer than a row broken where the row ends. */
function wrap(text: string, width: number): string[] {
  const out: string[] = []
  let row = ""
  for (const word of text.split(" ")) {
    if (row && widthOf(row) + 1 + widthOf(word) > width) {
      out.push(row)
      row = ""
    }
    row += (row ? " " : "") + word
    while (widthOf(row) > width) {
      let k = ""
      for (const ch of row) {
        if (widthOf(k + ch) > width) break
        k += ch
      }
      out.push(k)
      row = row.slice(k.length)
    }
  }
  out.push(row)
  return out
}

interface Drawn { cols?: number; what?: What; path?: string; mark?: 0 | 1; gaps?: boolean; right?: number; pathRows?: string[]; under?: string[] }
/** The question's rows, as drawn in a window of `cols` columns; `right` columns are left free at the right. */
function rowsOf(o: Drawn = {}): string[] {
  const { cols = 100, what = "folder", mark = 0, gaps = false, right = 0 } = o
  const text = (t: string, indent = 1): string[] => wrap(t, cols - indent - right).map((r) => " ".repeat(indent) + r)
  const choice = (t: string, i: number): string[] => text(t, 3).map((r, k) => (k === 0 && i === mark ? " ❯ " + r.slice(3) : r))
  const gap = gaps ? [""] : []
  return [
    "─".repeat(cols), ...text(`Trust this ${what}?`), ...gap, ...(o.pathRows ?? text(o.path ?? ORCHARD)), ...gap, ...text(BODY), ...gap,
    ...choice("No, exit", 0), ...choice(`Yes, I trust this ${what}`, 1), ...gap, ...text("enter to confirm · esc to cancel"), ...(o.under ?? []),
  ]
}
const grid = (rows: string[], cols = 100, height: number = SIZE_START.rows): Grid => gridFromText(rows, cols, height)
const read = (g: Grid, folder?: string): Reading => readScreen("claude_code", g, folder)
const ask = (o: Drawn = {}, folder?: string): Reading => read(grid(rowsOf(o), o.cols), folder)
/** Nothing here can be pressed: neither this question nor any other. */
const nothingToPress = (r: Reading, why: string): void => assert.ok(!r.menu?.readable, `${why}: ${summary(r)} ${r.menu?.question ?? ""}`)

function isTrust(r: Reading, o: { what?: What; path?: string; mark?: number }, why = ""): MenuRead {
  const { what = "folder", path: p = ORCHARD, mark = 0 } = o
  assert.equal(summary(r), `menu trust cursor=${mark} [No, exit|Yes, I trust this ${what}]`, why)
  // One line for each run of rows, the choices and the keys left out; the same at every width (PROTOCOL §11.17).
  const { words, ...trust } = r.menu!.trust!
  assert.deepEqual(trust, { no: 0, yes: 1, place: { what, path: p } }, why)
  assert.deepEqual(words.split(/\n/).join(" "), `Trust this ${what}? ${clean(p).text} ${BODY}`, why)
  assert.equal(r.menu!.question, `Trust this ${what}? ${p} ${BODY}`, why)
  return r.menu!
}

describe("Claude Code 2.1.353: the trust question in its newer words", () => {
  it("reads the screen as it was seen: the folder, the choices, which is which, the mark", () => {
    const seen = [
      "────────────────────────────────────────────────────────────────────────────────────────────────────",
      " Trust this folder?", " /w/home/projects/orchard",
      " Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions",
      " ❯ No, exit", "   Yes, I trust this folder", " enter to confirm · esc to cancel",
    ]
    assert.deepEqual(rowsOf(), seen)
    isTrust(read(grid(seen)), {})
  })

  it("reads folder and repository, with and without empty lines, the mark on either, at the top and at the foot of the screen", () => {
    for (const what of ["folder", "repository"] as const) for (const gaps of [false, true]) for (const mark of [0, 1] as const) {
      const rows = rowsOf({ what, gaps, mark })
      isTrust(read(grid(rows)), { what, mark })
      isTrust(read(grid([...Array(SIZE_START.rows - rows.length).fill(""), ...rows])), { what, mark })
    }
  })

  it("reads a path of one row at every width from 34 to 200 columns as one and the same menu", () => {
    const seen = new Set<string>()
    for (let cols = 34; cols <= 200; cols++) for (const right of [0, 1]) for (const gaps of [false, true]) {
      seen.add(isTrust(ask({ cols, right, gaps }), {}, `at ${cols}`).identity)
    }
    assert.equal(seen.size, 1)
    assert.notEqual(isTrust(ask({ path: "/w/home/projects/meadow" }), { path: "/w/home/projects/meadow" }).identity, [...seen][0])
  })

  it("its words are one line for each run of rows, the choices left out, hidden characters to be seen: the same at every width (PROTOCOL §11.17)", () => {
    for (const cols of [34, 46, 100]) {
      assert.equal(ask({ cols, gaps: true }).menu!.trust!.words, `Trust this folder?\n${ORCHARD}\n${BODY}`)
      assert.equal(ask({ cols }).menu!.trust!.words, `Trust this folder? ${ORCHARD} ${BODY}`)
    }
    const old = read(draw(FACT_SCREENS.find((s) => s.name === "trusting a folder (§5.2)")!, 100)).menu!.trust!.words
    assert.doesNotMatch(old, /\n\n|No, exit|Yes, I trust|esc to cancel/)
    assert.match(old, /^Accessing workspace:\n/)
  })

  it("its words are as the samples have them, and the samples' digest is over the folder and exactly those (PROTOCOL §11.17)", () => {
    const samples = listSamples().map((s) => loadSample(s.name).value as any).map((v) => v.refused?.trust).filter((t) => t !== undefined)
    assert.ok(samples.length >= 4)
    let older = 0
    for (const s of samples) {
      assert.equal(s.digest, trustDigest(s.folder, s.words))
      assert.doesNotMatch(s.words, /\n\n|^\s*$|No, exit|Yes, I trust|to confirm/)
      // The older question's rows can be read whatever they say: drawn with choices, keys and empty rows, they come out as the sample has them.
      if (!s.words.startsWith("Do you trust the files")) continue
      older++
      const rows = ["─".repeat(100), ...s.words.split("\n").flatMap((l: string) => [` ${l}`, ""]), " ❯ 1. Yes, proceed", "   2. No, exit", "", " Enter to confirm · Esc to cancel"]
      assert.equal(read(grid(rows)).menu!.trust!.words, s.words)
    }
    assert.ok(older > 0)
  })

  it("keeps the menu while the mark moves", () => {
    const a = ask({ mark: 0 }).menu!, b = ask({ mark: 1 }).menu!
    assert.equal(a.identity, b.identity)
    assert.notEqual(a.full, b.full)
  })

  it("tells the yes by its words, not by its place", () => {
    const rows = rowsOf()
    const turned = [...rows.slice(0, 4), " ❯ Yes, I trust this folder", "   No, exit", rows[6]!]
    const r = read(grid(turned))
    assert.equal(summary(r), "menu trust cursor=0 [Yes, I trust this folder|No, exit]")
    assert.deepEqual(r.menu!.trust, { yes: 0, no: 1, words: `Trust this folder? ${ORCHARD} ${BODY}`, place: { what: "folder", path: ORCHARD } })
  })

  it("cut at any row, or drawn over another folder's question at any row, is itself or nothing", () => {
    for (const cols of [100, 46, 34]) for (const gaps of [false, true]) {
      const g = grid(rowsOf({ cols, gaps }), cols)
      const whole = read(g)
      const other = grid(rowsOf({ cols, gaps: !gaps, path: "/w/b", mark: 1 }), cols)
      const old = grid(draw(FACT_SCREENS.find((s) => s.name === "trusting a folder (§5.2)")!, 100).cells.map((r) => r.map((c) => c.ch).join("")), cols)
      for (let r = 0; r <= g.rows; r++) {
        assert.ok(allowedPart(read(cutAt(g, r)), [whole]), `cut at ${r}`)
        for (const [a, b] of [[g, other], [other, g], [g, old], [old, g]] as const) {
          const m = read(mixAt(a, b, r)).menu
          if (m?.trust?.place) assert.ok([ORCHARD, "/w/b"].includes(m.trust.place.path), `at ${r}: ${m.trust.place.path}`)
        }
      }
    }
  })

  it("isn't read when any part is missing, doubled or another's", () => {
    const rows = rowsOf()
    for (let i = 0; i < rows.length; i++) nothingToPress(read(grid(rows.filter((_, k) => k !== i))), `without row ${i}`)
    const swap = (i: number, t: string): Reading => read(grid(rows.map((r, k) => (k === i ? t : r))))
    nothingToPress(swap(5, "   Yes, I trust this repository"), "the yes of a repository for a folder")
    nothingToPress(swap(5, " ❯ Yes, I trust this folder"), "two marks")
    nothingToPress(swap(4, "   No, exit"), "no mark")
    nothingToPress(swap(5, "   Yes, I trust this folder and every other"), "other words in the yes")
    nothingToPress(swap(3, " Files here"), "other words under the path")
    nothingToPress(swap(2, " orchard"), "no whole path")
    nothingToPress(read(grid([...rows.slice(0, 6), "   Yes, I trust this folder", rows[6]!])), "a third choice")
    nothingToPress(swap(5, "   No, exit"), "two noes and no yes")
    nothingToPress(swap(5, "     Yes, I trust this folder"), "a choice out of its column")
    nothingToPress(swap(1, "  Trust this folder?"), "a title out of its column")
  })
})

describe("the path of the newer trust question: read right or not at all", () => {
  const LONG = "/w/home/projects/orchard-of-the-north-side/with-a-very-long-name-that-goes-on/and-on-until-it-no-longer-fits/pears"

  it("reads a wrapped path at every width when it is the folder the terminal was started in", () => {
    for (const p of [LONG, "/w/my old projects/the pears and plums/of the north side", "/w/緑の門/とても長い名前のフォルダ/梨"]) {
      const seen = new Set<string>()
      for (let cols = 12; cols <= 160; cols++) for (const right of [0, 1, 2]) {
        const r = ask({ cols, right, path: p }, p)
        // Too narrow for the title on one row: not read. Above that, always.
        if (cols - right < 19) nothingToPress(r, `at ${cols}`)
        else seen.add(isTrust(r, { path: p }, `${p} at ${cols}, ${right} free`).identity)
      }
      assert.equal(seen.size, 1)
    }
  })

  it("reads a wrapped repository's top when the terminal was started in it or below it", () => {
    for (const below of ["", "/src", "/src/deep down/er"]) for (const cols of [40, 46, 60, 80]) {
      isTrust(ask({ what: "repository", cols, path: LONG }, LONG + below), { what: "repository", path: LONG })
    }
    nothingToPress(ask({ what: "folder", cols: 60, path: LONG }, LONG + "/src"), "a folder's question names the folder itself")
  })

  it("never reads a wrapped path that isn't the terminal's folder, or when that isn't known", () => {
    for (const cols of [30, 46, 60, 100]) {
      nothingToPress(ask({ cols, path: LONG }), "not known")
      nothingToPress(ask({ cols, path: LONG }, "/w/home"), "another")
      nothingToPress(ask({ cols, path: LONG }, LONG + "s"), "one letter more")
      nothingToPress(ask({ cols, path: LONG }, LONG.slice(0, -1)), "one letter less")
      nothingToPress(ask({ what: "repository", cols, path: LONG }, LONG + "s/src"), "beside it")
    }
  })

  it("never drops or adds a space where a path was wrapped", () => {
    // The space falls exactly at the row's end: `my projects` and `myprojects` are drawn alike.
    const rows = [" /w/home/orchards/my", " projects"]
    for (const p of ["/w/home/orchards/my  projects", "/w/home/orchards/my projects", "/w/home/orchards/myprojects"]) {
      isTrust(ask({ cols: 34, pathRows: rows }, p), { path: p })
    }
    nothingToPress(ask({ cols: 34, pathRows: rows }), "either")
  })

  it("never reads a path that is cut", () => {
    for (const pathRows of [[" /w/home/…/orchard"], [" /w/home/projects/orch…"], [" …/projects/orchard"], [" /w/home/.../orchard"]]) {
      nothingToPress(ask({ pathRows }), pathRows[0]!)
      nothingToPress(ask({ pathRows }, ORCHARD), pathRows[0]!)
      nothingToPress(ask({ pathRows, what: "repository" }, ORCHARD), pathRows[0]!)
    }
    // Cut by the window's edge, where it happens to be the name of a folder above.
    const cols = 34
    const p = "/w/home/projects/orchards-of-pear"
    assert.equal(p.length, cols - 1)
    const pathRows = [" " + p]
    nothingToPress(ask({ cols, pathRows }), "to the edge, folder not known")
    nothingToPress(ask({ cols, pathRows }, p + "/north"), "to the edge, another folder")
    nothingToPress(ask({ cols, pathRows, what: "repository" }, p + "/north"), "to the edge, perhaps cut at a /")
    isTrust(ask({ cols, pathRows }, p), { path: p })
  })

  it("reads a path that holds words of the question, on one row and wrapped", () => {
    const names = [
      "/w/Trust this folder?", "/w/Trust this repository? /w/b", "/w/No, exit", "/w/❯ Yes, I trust this folder", "/w/enter to confirm · esc to cancel",
      "/w/Accessing workspace:/x", "/w/Do you trust the files in this folder?", "/w/Do you want to go?", "/w/Welcome to Claude Code", `/w/${BODY.replaceAll("/", ":")}`, "/w/Claude Code didn't start because",
      `/w/a ${BODY} ❯ No, exit   Yes, I trust this folder enter to confirm · esc to cancel`,
    ]
    for (const p of names) for (const what of ["folder", "repository"] as const) for (let cols = 24; cols <= 220; cols++) {
      const why = `${p} at ${cols}`
      isTrust(ask({ cols, what, path: p }, p), { what, path: p }, why)
      const blind = ask({ cols, what, path: p })
      if (blind.menu?.readable) isTrust(blind, { what, path: p }, `${why}, folder not known`)
    }
    isTrust(ask({ path: names[0]! }), { path: names[0]! })
  })

  it("doesn't take a row of a wrapped path for a row of the question", () => {
    const pathRows = [" /w/a", " " + BODY, " ❯ No, exit", "   Yes, I trust this folder", " enter to confirm · esc to cancel", " Trust this folder?", " /w/b"]
    nothingToPress(ask({ pathRows }), "a path in rows like the question's")
    nothingToPress(ask({ pathRows }, "/w/b"), "the last row alone")
    nothingToPress(ask({ pathRows }, "/w/a"), "the first row alone")
    nothingToPress(ask({ pathRows: [" /w/home/projects", "", " /orchard"] }, ORCHARD), "an empty row in the path")
  })
})

describe("what only looks like the newer trust question", () => {
  it("is no question after a refusal, in the newer words or the older ones", () => {
    const old = draw(FACT_SCREENS.find((s) => s.name === "trusting a folder (§5.2)")!, 100).cells.map((r) => r.map((c) => c.ch).join("").trimEnd())
    while (old.at(-1) === "") old.pop()
    while (old[0] === "") old.shift()
    assert.equal(read(grid(old)).menu?.which, "trust")
    for (const gap of [[], [""], ["", ""]]) for (const indent of ["", " ", "  "]) for (const cols of [100, 60, 46]) {
      const said = REFUSED.flatMap((t) => wrap(t, cols - indent.length).map((r) => indent + r))
      for (const what of ["folder", "repository"] as const) {
        const rows = rowsOf({ cols, what, under: [...gap, ...said] })
        for (let n = 0; n < said.length; n++) assert.equal(read(grid(rows.slice(0, rows.length - n), cols), ORCHARD).says.kind, "unreadable", `${cols} columns, ${n} rows less`)
      }
      if (cols === 100) for (let n = 0; n < said.length; n++) {
        assert.equal(read(grid([...old, ...gap, ...said.slice(0, said.length - n)])).says.kind, "unreadable", "the older words")
      }
    }
  })

  it("is only words in a conversation that quotes the whole screen, whoever wrote them", () => {
    for (const cols of [100, 60, 46]) for (const first of ["  ", "  ⎿  ", "● ", "❯ "]) for (const what of ["folder", "repository"] as const) {
      const pad = " ".repeat(Math.max(2, first.length))
      const quote = rowsOf({ cols: cols - pad.length, what }).map((r, i) => (i === 0 ? first : pad) + r)
      const box = ["", "─".repeat(cols), "❯ ", "─".repeat(cols), "  ⏸ manual mode on"]
      const g = grid(["❯ what did it ask?", "", ...quote, ...box], cols)
      assert.equal(read(g, ORCHARD).says.kind, "box")
      for (let r = 0; r <= g.rows; r++) nothingToPress(read(cutAt(g, r), ORCHARD), `cut at ${r}`)
      // Last on the screen, under a rule of the program's own that spans the window.
      nothingToPress(read(grid(["─".repeat(cols), ...quote], cols), ORCHARD), "under a rule, with its own")
      nothingToPress(read(grid(["─".repeat(cols), ...quote.slice(1)], cols), ORCHARD), "under a rule")
    }
  })

  it("quoted above a real question, leaves only the real one", () => {
    const quote = rowsOf({ cols: 98, path: "/w/quoted" }).map((r, i) => (i === 0 ? "● " : "  ") + r)
    isTrust(read(grid([...quote, "", ...rowsOf()])), {})
    const old = FACT_SCREENS.find((s) => s.name === "trusting a folder (§5.2)")!.text.split("\n").map((r) => "  " + r)
    isTrust(read(grid([...old, "", ...rowsOf()], 100, 44)), {})
  })

  it("that can't be read isn't read as the older question above it either", () => {
    nothingToPress(read(grid(["─".repeat(100), " Accessing workspace:", "", " /w/quoted", ...rowsOf({ pathRows: [" /w/home/…/orchard"] })])), "two at once")
  })

  it("isn't taken for a box that stands above it with words in it", () => {
    const rows = ["─".repeat(100), "❯ something", ...rowsOf()]
    isTrust(read(grid(rows)), {})
  })
})

describe("the older words go on being read", () => {
  it("says which choice is the yes there too", () => {
    for (const s of FACT_SCREENS.filter((x) => x.name.startsWith("trusting"))) {
      const { words, ...choices } = readScreen("claude_code", draw(s, 100)).menu!.trust!
      assert.deepEqual(choices, { no: 0, yes: 1 }, s.name)
      assert.ok(words && words.length > 0, s.name)
    }
    const yesFirst = ["─".repeat(100), " Do you trust the files in this folder?", "", " /w/a", "", " ❯ 1. Yes, proceed", "   2. No, exit", "", " Enter to confirm · Esc to cancel"]
    const { yes, no } = read(grid(yesFirst)).menu!.trust!
    assert.deepEqual({ yes, no }, { yes: 0, no: 1 })
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Under a real berth

type Shown = Extract<HeldTerminal["screen"], { kind: "menu" }>

describe("the newer trust question under a real berth", () => {
  let dir: string
  let t: TerminalsServer
  const fakes: Fake[] = []
  before(async () => {
    // Longer than 46 columns wherever the system keeps such folders, short enough for a socket in it, and with spaces.
    dir = path.join(fs.realpathSync(tempDir("t353")), "the north orchard behind the wall")
    fs.mkdirSync(dir, { mode: 0o700 })
    t = createTerminals({ mask, dir, timing: FAST, rescanMs: 200 })
    await t.ready()
  })
  after(async () => {
    for (const f of fakes) f.close()
    t.stop()
    await endBerths()
    removeDir(path.dirname(dir))
  })

  async function asked(cols: number, menu: object = {}): Promise<{ id: string; fake: Fake; menu: MenuRead; showingId: string }> {
    const { hello, fake } = await startFake(dir, { cols })
    fakes.push(fake)
    fake.send({ do: "version", v: "2.1.353" })
    fake.send({ do: "menu", menu: { kind: "trust", ...menu } })
    await t.rescan()
    await until(() => {
      const s = t.get(hello.id)?.screen
      return s?.kind === "menu" && s.which === "trust" && s.menu.kind === "choices"
    }, 12_000, "the trust question")
    return { id: hello.id, fake, menu: t.tracker(hello.id)!.showing!.menu, showingId: (t.get(hello.id)!.screen as Shown).menu.showingId }
  }

  for (const cols of [100, 46]) {
    it(`reads its own folder${cols < 100 ? ", wrapped," : ""} at ${cols} columns, and the yes found by what it is is pressed`, async () => {
      const { id, fake, menu, showingId } = await asked(cols)
      assert.deepEqual(menu.trust?.place, { what: "folder", path: dir })
      if (cols < 100) assert.ok(dir.length > cols, "the path is longer than a row")
      const typist = createTypist(t, { conversation, timing: QUICK })
      assert.deepEqual(await typist.press(id, showingId, { kind: "pick", index: menu.trust!.yes }), { outcome: "done" })
      assert.deepEqual((await fake.waitFor((e) => e.picked)).picked, { menu: "trust", index: 1, label: "Yes, I trust this folder" })
      await until(() => fake.keys.length >= 4, 30_000, "the keys, told by a way of their own")
      assert.equal(fake.keys, "\x1b[B\r")
      await until(() => t.get(id)?.screen.kind === "box", 30_000, "the box")
    })
  }

  it("reads a repository's top above the terminal's folder, and a no leaves nothing to press", async () => {
    const top = path.dirname(dir)
    const { id, fake, menu, showingId } = await asked(46, { repository: true, path: top })
    assert.deepEqual(menu.trust?.place, { what: "repository", path: top })
    const typist = createTypist(t, { conversation, timing: QUICK })
    await typist.press(id, showingId, { kind: "pick", index: menu.trust!.no })
    await fake.waitFor((e) => e.refused === true)
    await until(() => t.get(id)?.screen.kind !== "menu", 30_000, "the question to go")
    assert.equal((await typist.press(id, showingId, { kind: "pick", index: menu.trust!.yes })).outcome, "not_done")
    await until(() => fake.keys.length >= 1, 30_000, "the keys, told by a way of their own")
    assert.equal(fake.keys, "\r")
  })
})
