/**
 * Comparing two texts line by line, for the counts and for the page. The same comparison gives both, so a file's
 * numbers in the list are those of its page. What would take too long is compared more roughly (a stretch taken as
 * replaced whole), never wrongly: every answer is a true way from the one text to the other.
 */
import type { DiffHunk } from "../../../codec/src/index.ts"
import { clean } from "../guard.ts"
import { LOOK, REPO } from "../values.ts"
import { firstCharacters } from "../view.ts"
import { Stop, type Budget } from "./disk.ts"

/** Where each line of a text begins, with the end last. */
export function lineStarts(b: Uint8Array): Uint32Array {
  let n = 0
  for (let i = 0; i < b.length; i++) if (b[i] === 10) n++
  if (b.length > 0 && b[b.length - 1] !== 10) n++
  const out = new Uint32Array(n + 1)
  let k = 1
  for (let i = 0; i < b.length; i++) if (b[i] === 10) out[k++] = i + 1
  out[n] = b.length
  return out
}

export const countLines = (b: Uint8Array): number => lineStarts(b).length - 1

/** A stretch that differs: lines `a0…a1` of the one became `b0…b1` of the other. */
export type Change = [a0: number, a1: number, b0: number, b1: number]

export interface Compared {
  a: Uint8Array
  b: Uint8Array
  aLines: Uint32Array
  bLines: Uint32Array
  changes: Change[]
  added: number
  removed: number
}

/** `rough`: when the time is up, what is left is taken as replaced whole instead of stopping. */
export function compare(a: Uint8Array, b: Uint8Array, budget: Budget, rough = false): Compared {
  const la = lineStarts(a)
  const lb = lineStarts(b)
  const na = la.length - 1
  const nb = lb.length - 1
  const same = (i: number, j: number): boolean => {
    const s = la[i]!
    const t = lb[j]!
    const n = la[i + 1]! - s
    if (lb[j + 1]! - t !== n) return false
    for (let k = 0; k < n; k++) if (a[s + k] !== b[t + k]) return false
    return true
  }
  let p = 0
  while (p < na && p < nb && same(p, p)) {
    p++
    if (!rough) budget.tick()
  }
  let z = 0
  while (z < na - p && z < nb - p && same(na - 1 - z, nb - 1 - z)) {
    z++
    if (!rough) budget.tick()
  }
  const changes: Change[] = []
  const ma = na - p - z
  const mb = nb - p - z
  if (ma > 0 || mb > 0) {
    if (ma === 0 || mb === 0 || ma + mb > REPO.roughLines) changes.push([p, na - z, p, nb - z])
    else {
      try {
        finely()
      } catch (e) {
        if (!rough || !(e instanceof Stop)) throw e
        changes.length = 0
        changes.push([p, na - z, p, nb - z])
      }
    }
    function finely(): void {
      const ids = new Map<string, number>()
      const number = (from: Uint8Array, starts: Uint32Array, count: number): Int32Array => {
        const buf = Buffer.from(from.buffer, from.byteOffset, from.length)
        const out = new Int32Array(count)
        for (let i = 0; i < count; i++) {
          budget.tick()
          const s = buf.toString("latin1", starts[p + i]!, starts[p + i + 1]!)
          let id = ids.get(s)
          if (id === undefined) ids.set(s, (id = ids.size))
          out[i] = id
        }
        return out
      }
      const A = number(a, la, ma)
      const B = number(b, lb, mb)
      new Way(A, B, budget, (a0, a1, b0, b1) => {
        const last = changes[changes.length - 1]
        if (last && last[1] === a0 + p && last[3] === b0 + p) {
          last[1] = a1 + p
          last[3] = b1 + p
        } else changes.push([a0 + p, a1 + p, b0 + p, b1 + p])
      }).between(0, ma, 0, mb)
    }
  }
  let added = 0
  let removed = 0
  for (const [a0, a1, b0, b1] of changes) {
    removed += a1 - a0
    added += b1 - b0
  }
  return { a, b, aLines: la, bLines: lb, changes, added, removed }
}

class Way {
  readonly #a: Int32Array
  readonly #b: Int32Array
  readonly #budget: Budget
  readonly #out: (a0: number, a1: number, b0: number, b1: number) => void

  constructor(a: Int32Array, b: Int32Array, budget: Budget, out: (a0: number, a1: number, b0: number, b1: number) => void) {
    this.#a = a
    this.#b = b
    this.#budget = budget
    this.#out = out
  }

  between(a0: number, a1: number, b0: number, b1: number): void {
    const A = this.#a
    const B = this.#b
    while (a0 < a1 && b0 < b1 && A[a0] === B[b0]) {
      a0++
      b0++
    }
    while (a0 < a1 && b0 < b1 && A[a1 - 1] === B[b1 - 1]) {
      a1--
      b1--
    }
    if (a0 === a1 && b0 === b1) return
    if (a0 === a1 || b0 === b1) return this.#out(a0, a1, b0, b1)
    if (a1 - a0 + (b1 - b0) > REPO.splitLines && this.#split(a0, a1, b0, b1)) return
    if (this.#shortest(a0, a1, b0, b1)) return
    if (this.#split(a0, a1, b0, b1)) return
    this.#out(a0, a1, b0, b1)
  }

  /** Splits at lines that stand once in both, in the longest run that is in the same order. */
  #split(a0: number, a1: number, b0: number, b1: number): boolean {
    const once = new Map<number, number>()
    for (let i = a0; i < a1; i++) once.set(this.#a[i]!, once.has(this.#a[i]!) ? -1 : i)
    const inB = new Map<number, number>()
    for (let j = b0; j < b1; j++) inB.set(this.#b[j]!, inB.has(this.#b[j]!) ? -1 : j)
    const pairs: { i: number; j: number; before: number }[] = []
    const tails: number[] = []
    for (let j = b0; j < b1; j++) {
      this.#budget.tick()
      const v = this.#b[j]!
      const i = once.get(v)
      if (i === undefined || i < 0 || inB.get(v) !== j) continue
      let lo = 0
      let hi = tails.length
      while (lo < hi) {
        const m = (lo + hi) >> 1
        if (pairs[tails[m]!]!.i < i) lo = m + 1
        else hi = m
      }
      pairs.push({ i, j, before: lo > 0 ? tails[lo - 1]! : -1 })
      tails[lo] = pairs.length - 1
    }
    if (tails.length === 0) return false
    const run: { i: number; j: number }[] = []
    for (let k = tails[tails.length - 1]!; k >= 0; k = pairs[k]!.before) run.push(pairs[k]!)
    run.reverse()
    let i = a0
    let j = b0
    for (const r of run) {
      this.between(i, r.i, j, r.j)
      i = r.i + 1
      j = r.j + 1
    }
    this.between(i, a1, j, b1)
    return true
  }

  /** Myers' shortest way, up to `REPO.edits` edits; false when there are more. */
  #shortest(a0: number, a1: number, b0: number, b1: number): boolean {
    const A = this.#a
    const B = this.#b
    const n = a1 - a0
    const m = b1 - b0
    const max = Math.min(n + m, REPO.edits)
    const trail: Int32Array[] = []
    let v = new Int32Array(3)
    for (let d = 0; d <= max; d++) {
      this.#budget.check()
      // v holds the furthest x on each diagonal -d-1 … d+1, at index k + d + 1.
      const next = new Int32Array(2 * d + 5)
      let done = false
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[k - 1 + d + 1]! < v[k + 1 + d + 1]!) ? v[k + 1 + d + 1]! : v[k - 1 + d + 1]! + 1
        let y = x - k
        while (x < n && y < m && A[a0 + x] === B[b0 + y]) {
          x++
          y++
        }
        next[k + d + 2] = x
        if (x === n && y === m) {
          done = true
          break
        }
      }
      trail.push(v)
      v = next
      if (!done) continue
      // Back along the trail.
      const back: Change[] = []
      let x = n
      let y = m
      for (let e = d; e > 0; e--) {
        const w = trail[e]!
        const k = x - y
        const down = k === -e || (k !== e && w[k - 1 + e + 1]! < w[k + 1 + e + 1]!)
        const pk = down ? k + 1 : k - 1
        const px = w[pk + e + 1]!
        const py = px - pk
        back.push(down ? [a0 + px, a0 + px, b0 + py, b0 + py + 1] : [a0 + px, a0 + px + 1, b0 + py, b0 + py])
        x = px
        y = py
      }
      for (let i = back.length - 1; i >= 0; i--) this.#out(...back[i]!)
      return true
    }
    return false
  }
}

// ---------------------------------------------------------------------------------------------------------------------

/** Whether every line ends as Windows ends them. */
function allCr(b: Uint8Array, starts: Uint32Array): boolean {
  for (let i = 1; i < starts.length; i++) {
    const e = starts[i]!
    if (b[e - 1] === 10 && (e < 2 || b[e - 2] !== 13)) return false
  }
  return true
}

const UNSEEN = /[\r\u2028\u2029]/g
/** A line as it is shown: as the file has it, with what can't be seen or turns the reading round made visible. */
function shownLine(text: string): string {
  return clean(text.replace(UNSEEN, (c) => `⟨U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}⟩`), "text").text
}

/** A hunk: changes with the lines around them, `a0…a1` of the one text and `b0…b1` of the other. */
export interface Group {
  changes: Change[]
  a0: number
  a1: number
  b0: number
  b1: number
}

/** The changes with `LOOK.around` lines around each; those whose lines around meet stand together. */
export function groupsOf(c: Compared): Group[] {
  const na = c.aLines.length - 1
  const out: Group[] = []
  for (const ch of c.changes) {
    const [from, to, , end] = ch
    const last = out.at(-1)
    const near = last && from - last.changes.at(-1)![1] <= 2 * LOOK.around
    const before = Math.min(LOOK.around, from)
    const g: Group = near ? last : { changes: [], a0: from - before, a1: 0, b0: ch[2] - before, b1: 0 }
    if (!near) out.push(g)
    g.changes.push(ch)
    // After the last change as many lines follow in the one as in the other.
    g.a1 = Math.min(na, to + LOOK.around)
    g.b1 = end + (g.a1 - to)
  }
  return out
}

/** Where a hunk begins as its head says it: counted from 1, and from 0 when it has no lines there (POSIX, `diff -u`). */
export const startOf = (from: number, to: number): number => (to > from ? from + 1 : from)

/** The comparison as it is sent: `LOOK.around` lines around each change, at most `LOOK.diffLines` lines and `LOOK.diffCharacters` characters. */
export function hunksOf(c: Compared): { hunks: DiffHunk[]; cut: boolean; totalLines: number; added: number; removed: number } {
  const plainEnds = !(allCr(c.a, c.aLines) && allCr(c.b, c.bLines))
  const line = (b: Uint8Array, starts: Uint32Array, i: number, room: number): string => {
    let e = starts[i + 1]!
    const s = starts[i]!
    if (e > s && b[e - 1] === 10) e--
    if (!plainEnds && e > s && b[e - 1] === 13) e--
    const text = Buffer.from(b.buffer, b.byteOffset + s, Math.min(e - s, 4 * room + 4)).toString("utf8")
    return shownLine(text)
  }
  const hunks: DiffHunk[] = []
  let shown = 0
  let size = 0
  let added = 0
  let removed = 0
  let cut = false
  let total = 0
  for (const { changes, a0, a1, b0, b1 } of groupsOf(c)) {
    total += a1 - a0
    for (const ch of changes) total += ch[3] - ch[2]
    if (cut) continue
    if (hunks.length >= LOOK.diffHunks) {
      cut = true
      continue
    }
    const lines: string[] = []
    const put = (sign: " " | "+" | "-", b: Uint8Array, starts: Uint32Array, from: number, to: number): void => {
      for (let i = from; i < to && !cut; i++) {
        if (shown >= LOOK.diffLines) {
          cut = true
          return
        }
        const text = sign + line(b, starts, i, LOOK.diffCharacters - size)
        if (size + text.length > LOOK.diffCharacters) {
          cut = true
          // One line longer than all there is room for: its beginning, so that something is seen.
          if (shown > 0) return
          lines.push(`${firstCharacters(text, LOOK.diffCharacters - 1)}…`)
        } else lines.push(text)
        size += text.length
        shown++
        if (sign === "+") added++
        if (sign === "-") removed++
      }
    }
    let at = a0
    for (const ch of changes) {
      put(" ", c.a, c.aLines, at, ch[0])
      put("-", c.a, c.aLines, ch[0], ch[1])
      put("+", c.b, c.bLines, ch[2], ch[3])
      at = ch[1]
    }
    put(" ", c.a, c.aLines, at, a1)
    if (lines.length > 0) hunks.push({ oldStart: startOf(a0, a1), newStart: startOf(b0, b1), lines })
  }
  return { hunks, cut, totalLines: total, added: cut ? added : c.added, removed: cut ? removed : c.removed }
}
