/** The comparison: true whatever the texts, short where it can be, and cut as the contract says. */
import { describe, test, before, after } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import type { DiffHunk } from "../../../codec/src/index.ts"
import { Budget } from "../../src/changes/disk.ts"
import { FILES } from "../../src/values.ts"
import { compare, countLines, hunksOf, type Compared } from "../../src/changes/lines.ts"
import { bench, type Bench } from "./kit.ts"
import { GitMaker } from "./git-maker.ts"

const B = (s: string): Buffer => Buffer.from(s)
const c = (a: string, b: string): Compared => compare(B(a), B(b), new Budget(60_000))
const linesOf = (s: string): string[] => (s === "" ? [] : s.replace(/\n$/, "").split("\n"))

/** Follows the changes from the one text to the other. */
function follow(r: Compared, a: string, b: string): void {
  const x = a.split(/(?<=\n)/).filter((l) => l !== "")
  const y = b.split(/(?<=\n)/).filter((l) => l !== "")
  const out: string[] = []
  let i = 0
  let j = 0
  for (const [a0, a1, b0, b1] of r.changes) {
    assert.equal(a0 - i, b0 - j)
    out.push(...x.slice(i, a0), ...y.slice(b0, b1))
    i = a1
    j = b1
  }
  out.push(...x.slice(i))
  assert.equal(out.join(""), b)
  assert.equal(r.added, r.changes.reduce((n, q) => n + q[3] - q[2], 0))
  assert.equal(r.removed, r.changes.reduce((n, q) => n + q[1] - q[0], 0))
}

/** The hunks say the same as the texts at the numbers they give. */
function held(h: DiffHunk[], a: string, b: string): void {
  const x = linesOf(a)
  const y = linesOf(b)
  for (const k of h) {
    let i = k.oldStart - (k.lines.some((l) => l[0] !== "+") ? 1 : 0)
    let j = k.newStart - (k.lines.some((l) => l[0] !== "-") ? 1 : 0)
    for (const l of k.lines) {
      if (l[0] !== "+") assert.equal(l.slice(1), x[i++])
      if (l[0] !== "-") assert.equal(l.slice(1), y[j++])
    }
  }
}

/** The fewest lines there can be, the slow way. */
function fewest(a: string[], b: string[]): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = a[i - 1] === b[j - 1] ? row[j - 1]! : 1 + Math.min(row[j]!, next[j - 1]!)
    row = next
  }
  return row[b.length]!
}

describe("comparing texts", { timeout: 120_000 }, () => {
  test("random texts: always a true way from one to the other, and the shortest for short ones", () => {
    let seed = Number(process.env.LINES_SEED ?? Date.now() % 1_000_000)
    console.log(`lines seed ${seed}`)
    // The generator that ISO C (7.24.2) gives as its example of `rand`: a run can be had again by its seed.
    const rnd = (n: number): number => ((seed = (seed * 1103515245 + 12345) % 2147483648) >> 8) % n
    for (let k = 0; k < 1500; k++) {
      const words = 1 + rnd(12)
      const one = Array.from({ length: rnd(40) }, () => `w${rnd(words)}`)
      const two = rnd(3) === 0 ? Array.from({ length: rnd(40) }, () => `w${rnd(words)}`) : one.flatMap((l) => (rnd(6) === 0 ? [] : rnd(6) === 0 ? [l, `n${rnd(9)}`] : [l]))
      const a = one.join("\n") + (one.length && rnd(4) ? "\n" : "")
      const b = two.join("\n") + (two.length && rnd(4) ? "\n" : "")
      const r = c(a, b)
      follow(r, a, b)
      const h = hunksOf(r)
      held(h.hunks, a, b)
      assert.equal(r.added + r.removed, fewest(a.split(/(?<=\n)/).filter(Boolean), b.split(/(?<=\n)/).filter(Boolean)))
    }
  })

  test("large and quite different texts are compared roughly but truly, and soon", () => {
    const a = Array.from({ length: 60_000 }, (_, i) => `a${i % 5000} ${i % 7 === 0 ? i : ""}`).join("\n")
    const b = Array.from({ length: 60_000 }, (_, i) => `a${(i * 3) % 5000} ${i % 5 === 0 ? i : ""}`).join("\n")
    const t = performance.now()
    follow(c(a, b), a, b)
    assert.ok(performance.now() - t < 8000)
    const huge = "x\n".repeat(2_000_000)
    const r = c(huge, `y\n${huge}`)
    assert.deepEqual([r.added, r.removed], [1, 0])
  })

  test("out of time: the page takes what is left as replaced, the list says that it stopped", () => {
    const a = Array.from({ length: 50_000 }, (_, i) => `a${i}`).join("\n")
    const b = Array.from({ length: 50_000 }, (_, i) => `b${i}`).join("\n")
    assert.throws(() => compare(B(a), B(b), new Budget(0)), /time/)
    const r = compare(B(`same\n${a}`), B(`same\n${b}`), new Budget(0), true)
    assert.deepEqual([r.changes, r.added], [[[1, 50_001, 1, 50_001]], 50_000])
  })

  test("N-1.2: hunks have three lines around, near ones are one, and the numbers are the files' own", () => {
    const a = Array.from({ length: 30 }, (_, i) => `l${i + 1}`)
    const b = [...a]
    b[4] = "five"
    b.splice(10, 0, "new")
    b.splice(28, 1)
    const h = hunksOf(c(a.join("\n") + "\n", b.join("\n") + "\n"))
    assert.deepEqual(h.hunks.map((k) => [k.oldStart, k.newStart, k.lines.length]), [[2, 2, 14], [25, 26, 6]])
    assert.deepEqual(h.hunks[0]!.lines, [" l2", " l3", " l4", "-l5", "+five", " l6", " l7", " l8", " l9", " l10", "+new", " l11", " l12", " l13"])
    assert.deepEqual([h.cut, h.added, h.removed], [false, 2, 2])
    assert.deepEqual(hunksOf(c("", "a\nb")).hunks, [{ oldStart: 0, newStart: 1, lines: ["+a", "+b"] }])
    assert.deepEqual(hunksOf(c("a\n", "")).hunks, [{ oldStart: 1, newStart: 0, lines: ["-a"] }])
    assert.deepEqual(hunksOf(c("", "")).hunks, [])
  })

  test("N-1.2: cut at 5,000 lines or 100,000 characters, and it says how many there are", () => {
    const h = hunksOf(c("", "x\n".repeat(250_000)))
    assert.deepEqual([h.cut, h.totalLines, h.added, h.hunks[0]!.lines.length], [true, 250_000, 5000, 5000])
    const w = hunksOf(c("", `${"é".repeat(1000)}\n`.repeat(1000)))
    assert.deepEqual([w.cut, w.totalLines, w.added], [true, 1000, 99])
    const one = hunksOf(c("", "é".repeat(1_000_000)))
    assert.ok(one.cut && one.hunks[0]!.lines[0]!.endsWith("é…") && one.hunks[0]!.lines[0]!.length <= 100_002)
    const many = Array.from({ length: 24_000 }, (_, i) => `${i}`)
    const m = hunksOf(c(many.join("\n"), many.map((l, i) => (i % 8 === 0 ? `c${l}` : l)).join("\n")))
    assert.ok(m.cut && m.hunks.length <= 1000 && m.hunks.reduce((n, k) => n + k.lines.length, 0) <= 5000)
  })

  test("NS-5: what can't be seen or turns the reading round is made visible; line ends only where they differ", () => {
    assert.deepEqual(hunksOf(c("", "if (a\u202e) {\u200b\n\tb\u0007\n")).hunks[0]!.lines, ["+if (a⟨U+202E⟩) {⟨U+200B⟩", "+\tb⟨U+0007⟩"])
    assert.deepEqual(hunksOf(c("a\r\nb\r\n", "a\r\nc\r\n")).hunks[0]!.lines, [" a", "-b", "+c"])
    assert.deepEqual(hunksOf(c("a\nb\n", "a\nb\r\n")).hunks[0]!.lines, [" a", "-b", "+b⟨U+000D⟩"])
    assert.deepEqual(hunksOf(c("", "one\rtwo\u2028three\n")).hunks[0]!.lines, ["+one⟨U+000D⟩two⟨U+2028⟩three"])
  })

  test("counting lines", () => {
    assert.deepEqual(["", "a", "a\n", "a\nb", "\n\n"].map((s) => countLines(B(s))), [0, 1, 1, 2, 2])
  })
})

describe("one file's page", { timeout: 120_000 }, () => {
  let b: Bench
  let g: GitMaker
  const png = (n: number): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n, 7)])
  before(async () => {
    b = await bench()
    g = GitMaker.init(path.join(b.code, "p"))
  })
  after(() => b.done())

  test("N-1.1, N-1.2: text, moved, a picture before and after, binary, too large, unchanged, of a commit", () => {
    const text = Array.from({ length: 23 }, (_, i) => `verse ${i}`).join("\n") + "\n"
    const files = { "hymn.txt": text, "psalm.txt": `${text}Amen\n`, "organ.png": png(10), "bell.png": png(11), "bellows.raw": Buffer.from([0xa6, 0x00, 0x4d, 0x13, 0xfe]), "choir.png": "four voices, no picture\n" }
    const id = g.begin(files)
    const d = (p: string, side: "uncommitted" | string = "uncommitted") => b.diff(g.root, p, side === "uncommitted" ? { kind: "uncommitted" } : { kind: "commit", commit: side })
    const view = (r: ReturnType<typeof d>): any => (r.r === "view" ? r.view : r)
    assert.deepEqual(view(d("hymn.txt")), { kind: "unchanged", path: "hymn.txt" })
    assert.deepEqual(view(d("silence.txt")), { kind: "unchanged", path: "silence.txt" })
    fs.writeFileSync(path.join(g.root, "hymn.txt"), text.replace("verse 8\nverse 9\n", "verse 8, hummed\n"))
    fs.rmSync(path.join(g.root, "psalm.txt"))
    fs.writeFileSync(path.join(g.root, "round.txt"), `${text}Encore\n`)
    fs.writeFileSync(path.join(g.root, "organ.png"), png(20))
    fs.rmSync(path.join(g.root, "bell.png"))
    fs.writeFileSync(path.join(g.root, "bellows.raw"), Buffer.from([0xa6, 0x00, 0x4d, 0x4d, 0x00, 0x13, 0xfe]))
    fs.writeFileSync(path.join(g.root, "choir.png"), png(3))
    assert.deepEqual(view(d("hymn.txt")), {
      kind: "text", path: "hymn.txt", how: "changed", added: 1, removed: 2, cut: false, hunks: [{ oldStart: 6, newStart: 6, lines: [" verse 5", " verse 6", " verse 7", "-verse 8", "-verse 9", "+verse 8, hummed", " verse 10", " verse 11", " verse 12"] }],
    })
    const m = view(d("round.txt"))
    assert.deepEqual([m.how, m.from, m.added, m.removed], ["moved", "psalm.txt", 1, 1])
    assert.equal(view(d("psalm.txt")).kind, "unchanged") // it is shown where it went
    const pic = d("organ.png")
    assert.ok(pic.r === "picture")
    assert.deepEqual([pic.before!.mime, pic.before!.bytes.length, pic.after!.bytes.length], ["image/png", 18, 28])
    const gone = d("bell.png")
    assert.ok(gone.r === "picture" && gone.after === undefined && gone.before!.bytes.length === 19)
    assert.deepEqual(view(d("bellows.raw")), { kind: "binary", path: "bellows.raw", how: "changed", sizeBefore: 5, sizeAfter: 7 })
    // One side a picture, the other words: neither page would be the whole truth.
    assert.deepEqual(view(d("choir.png")), { kind: "binary", path: "choir.png", how: "changed", mime: "image/png", sizeBefore: 24, sizeAfter: 11 })
    fs.writeFileSync(path.join(g.root, "hymn.txt"), Buffer.alloc(FILES.viewBytes + 1, 10))
    assert.deepEqual(view(d("hymn.txt")), { kind: "too_big", path: "hymn.txt", how: "changed", sizeBefore: text.length, sizeAfter: FILES.viewBytes + 1, limit: FILES.viewBytes })
    const made = view(d("hymn.txt", id))
    assert.deepEqual([made.kind, made.how, made.added, made.hunks[0].oldStart], ["text", "made", 23, 0])
    assert.deepEqual(d("hymn.txt", "9".repeat(40)), { r: "gone", what: "commit" })
    assert.deepEqual(d("hymn.txt", g.trees(files)[""]!), { r: "gone", what: "commit" })
    assert.deepEqual(view(d("rests.txt", id)), { kind: "unchanged", path: "rests.txt" })
  })
})
