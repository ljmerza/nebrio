/**
 * Reads the pairing code from the text a terminal shows, for the tests. Written from ISO/IEC 18004 and nothing else,
 * without a look at `src/`, so that a mistake there isn't repeated here. It knows only what the way in makes, level L
 * in byte mode, and whatever doesn't fit is an `Error` that names it.
 *
 * On the way from picture to words it makes sure of each part: the quiet zone; the patterns that are always there;
 * the format, twice, a valid BCH word and saying L; from version 7 on the version, twice, valid and right for the size.
 * Then it takes off the mask, follows the zigzag, sorts the codewords into the blocks of Table 9, finds no error in any
 * (Reed–Solomon), and reads mode, count, bytes, end and padding. By the way it counts the penalty of all eight masks,
 * to say which should have been chosen.
 */

export interface ReadBack {
  text: string
  bytes: Uint8Array
  version: number
  mask: number
  /** The mask the standard would choose, by our own count over the symbol: fewest penalty points, and of equals the first. */
  ruleMask: number
}

// ISO/IEC 18004 Annex E: alignment pattern centres, versions 2–40.
const ANNEX_E: Record<number, number[]> = {
  2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
  7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50], 11: [6, 30, 54], 12: [6, 32, 58], 13: [6, 34, 62],
  14: [6, 26, 46, 66], 15: [6, 26, 48, 70], 16: [6, 26, 50, 74], 17: [6, 30, 54, 78], 18: [6, 30, 56, 82],
  19: [6, 30, 58, 86], 20: [6, 34, 62, 90],
  21: [6, 28, 50, 72, 94], 22: [6, 26, 50, 74, 98], 23: [6, 30, 54, 78, 102], 24: [6, 28, 54, 80, 106],
  25: [6, 32, 58, 84, 110], 26: [6, 30, 58, 86, 114], 27: [6, 34, 62, 90, 118],
  28: [6, 26, 50, 74, 98, 122], 29: [6, 30, 54, 78, 102, 126], 30: [6, 26, 52, 78, 104, 130],
  31: [6, 30, 56, 82, 108, 134], 32: [6, 34, 60, 86, 112, 138], 33: [6, 30, 58, 86, 114, 142],
  34: [6, 34, 62, 90, 118, 146],
  35: [6, 30, 54, 78, 102, 126, 150], 36: [6, 24, 50, 76, 102, 128, 154], 37: [6, 28, 54, 80, 106, 132, 158],
  38: [6, 32, 58, 84, 110, 136, 162], 39: [6, 26, 54, 82, 110, 138, 166], 40: [6, 30, 58, 86, 114, 142, 170],
}

// ISO/IEC 18004 Table 9, level L: "count x (codewords in the block, data codewords in it)", versions 1–40.
const TABLE_9_L = [
  "1x(26,19)", "1x(44,34)", "1x(70,55)", "1x(100,80)", "1x(134,108)", "2x(86,68)", "2x(98,78)", "2x(121,97)",
  "2x(146,116)", "2x(86,68) 2x(87,69)", "4x(101,81)", "2x(116,92) 2x(117,93)", "4x(133,107)",
  "3x(145,115) 1x(146,116)", "5x(109,87) 1x(110,88)", "5x(122,98) 1x(123,99)", "1x(135,107) 5x(136,108)",
  "5x(150,120) 1x(151,121)", "3x(141,113) 4x(142,114)", "3x(135,107) 5x(136,108)", "4x(144,116) 4x(145,117)",
  "2x(139,111) 7x(140,112)", "4x(151,121) 5x(152,122)", "6x(147,117) 4x(148,118)", "8x(132,106) 4x(133,107)",
  "10x(142,114) 2x(143,115)", "8x(152,122) 4x(153,123)", "3x(147,117) 10x(148,118)", "7x(146,116) 7x(147,117)",
  "5x(145,115) 10x(146,116)", "13x(145,115) 3x(146,116)", "17x(145,115)", "17x(145,115) 1x(146,116)",
  "13x(145,115) 6x(146,116)", "12x(151,121) 7x(152,122)", "6x(151,121) 14x(152,122)", "17x(152,122) 4x(153,123)",
  "4x(152,122) 18x(153,123)", "20x(147,117) 4x(148,118)", "19x(148,118) 6x(149,119)",
]

function blocksOf(version: number): Array<{ total: number; data: number }> {
  const out: Array<{ total: number; data: number }> = []
  for (const m of TABLE_9_L[version - 1]!.matchAll(/(\d+)x\((\d+),(\d+)\)/g)) {
    for (let i = 0; i < Number(m[1]); i++) out.push({ total: Number(m[2]), data: Number(m[3]) })
  }
  return out
}

/** Codewords in all, and data codewords, by Table 9's rows for a version, for the tests to compare with. */
export function table9Codewords(version: number): { total: number; data: number } {
  const b = blocksOf(version)
  return { total: b.reduce((s, x) => s + x.total, 0), data: b.reduce((s, x) => s + x.data, 0) }
}

// --- GF(2) polynomials (BCH): a word is valid when the generator divides it. --------------------------------------

function gf2Mod(word: number, generator: number): number {
  const bitLength = (x: number): number => 32 - Math.clz32(x)
  const gLen = bitLength(generator)
  let w = word
  while (bitLength(w) >= gLen) w ^= generator << (bitLength(w) - gLen)
  return w
}
const FORMAT_GENERATOR = 0x537 // x^10 + x^8 + x^5 + x^4 + x^2 + x + 1
const FORMAT_XOR = 0x5412
const VERSION_GENERATOR = 0x1f25 // x^12 + x^11 + x^10 + x^9 + x^8 + x^5 + x^2 + 1

/** The format word for level L and a mask, found by searching for the one remainder that makes it divisible. */
const formatWords = new Map<number, number>()
export function formatFor(mask: number): number {
  const known = formatWords.get(mask)
  if (known !== undefined) return known
  const top = ((0b01 << 3) | mask) << 10
  for (let r = 0; r < 1024; r++) {
    if (gf2Mod(top | r, FORMAT_GENERATOR) === 0) {
      formatWords.set(mask, (top | r) ^ FORMAT_XOR)
      return (top | r) ^ FORMAT_XOR
    }
  }
  throw new Error("no format word")
}

/** The version word, likewise. */
export function versionInfoFor(version: number): number {
  const top = version << 12
  for (let r = 0; r < 4096; r++) if (gf2Mod(top | r, VERSION_GENERATOR) === 0) return top | r
  throw new Error("no version word")
}

// --- Counting in GF(256): shift, and bring back below 256 with 0x11D. ---

function mul(a: number, b: number): number {
  let p = 0
  while (b > 0) {
    if (b & 1) p ^= a
    a <<= 1
    if (a & 0x100) a ^= 0x11d
    b >>= 1
  }
  return p
}

/** r(α^i) for i = 0…n−1, codewords highest power first; all zero for a codeword of the RS code. */
function syndromes(block: number[], n: number): number[] {
  const out: number[] = []
  let alphaI = 1
  for (let i = 0; i < n; i++) {
    let s = 0
    for (const c of block) s = mul(s, alphaI) ^ c
    out.push(s)
    alphaI = mul(alphaI, 2)
  }
  return out
}

// --- The symbol. --------------------------------------------------------------------------------------------------

class Grid {
  readonly n: number
  readonly cells: boolean[][] // true = dark
  constructor(n: number, cells: boolean[][]) {
    this.n = n
    this.cells = cells
  }
  get(r: number, c: number): boolean {
    return this.cells[r]![c]!
  }
  copy(): Grid {
    return new Grid(this.n, this.cells.map((row) => row.slice()))
  }
}

/** Text → dark/light, checking the half-block characters, the even width and the four-wide light quiet zone. */
function modulesFromText(text: string): Grid {
  const lines = text.split("\n")
  const width = [...lines[0]!].length
  if (lines.some((l) => [...l].length !== width)) throw new Error("ragged lines")
  if (lines.length !== Math.ceil(width / 2)) throw new Error(`${lines.length} lines for width ${width}`)
  const lit: boolean[][] = []
  for (const l of lines) {
    const top: boolean[] = []
    const bottom: boolean[] = []
    for (const ch of l) {
      const pair = ({ "█": [true, true], "▀": [true, false], "▄": [false, true], " ": [false, false] } as Record<string, [boolean, boolean]>)[ch]
      if (!pair) throw new Error(`unexpected character ${JSON.stringify(ch)}`)
      top.push(pair[0])
      bottom.push(pair[1])
    }
    lit.push(top, bottom)
  }
  if (lit.length === width + 1) {
    if (lit[width]!.some(Boolean)) throw new Error("the half row below the symbol is lit")
    lit.pop()
  }
  const n = width - 8
  for (let r = 0; r < width; r++) {
    for (let c = 0; c < width; c++) {
      const inside = r >= 4 && c >= 4 && r < width - 4 && c < width - 4
      if (!inside && !lit[r]![c]) throw new Error(`quiet zone dark at ${r},${c}`)
    }
  }
  const cells = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => !lit[r + 4]![c + 4]))
  return new Grid(n, cells)
}

/** Which modules are function patterns or information areas, and what the patterns must look like. */
function functionMap(version: number, n: number): { isFunction: boolean[][]; expected: Array<[number, number, boolean]> } {
  const isFunction = Array.from({ length: n }, () => new Array<boolean>(n).fill(false))
  const expected: Array<[number, number, boolean]> = []
  const mark = (r: number, c: number, dark?: boolean): void => {
    isFunction[r]![c] = true
    if (dark !== undefined) expected.push([r, c, dark])
  }
  // Finder: 7×7 drawn out, then the separator ring.
  const FINDER = ["#######", "#.....#", "#.###.#", "#.###.#", "#.###.#", "#.....#", "#######"]
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]] as const) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const R = r0 + r
        const C = c0 + c
        if (R < 0 || C < 0 || R >= n || C >= n) continue
        const inPattern = r >= 0 && c >= 0 && r < 7 && c < 7
        mark(R, C, inPattern ? FINDER[r]![c] === "#" : false)
      }
    }
  }
  for (let k = 8; k <= n - 9; k++) {
    mark(6, k, k % 2 === 0)
    mark(k, 6, k % 2 === 0)
  }
  const centres = ANNEX_E[version] ?? []
  for (const r of centres) {
    for (const c of centres) {
      const overFinder = (r < 9 && c < 9) || (r < 9 && c > n - 10) || (r > n - 10 && c < 9)
      if (overFinder) continue
      const AP = ["#####", "#...#", "#.#.#", "#...#", "#####"]
      for (let dr = 0; dr < 5; dr++) for (let dc = 0; dc < 5; dc++) mark(r - 2 + dr, c - 2 + dc, AP[dr]![dc] === "#")
    }
  }
  for (const [r, c] of [...formatCopyA(), ...formatCopyB(n)]) mark(r, c)
  mark(n - 8, 8, true)
  if (version >= 7) for (const [r, c] of [...versionCopyBottomLeft(n), ...versionCopyTopRight(n)]) mark(r, c)
  return { isFunction, expected }
}

/** Where bit i of the format stands beside the finder at the top left (Figure 25), 0 being the lowest. */
function formatCopyA(): Array<[number, number]> {
  const at: Array<[number, number]> = []
  for (let i = 0; i < 15; i++) {
    if (i <= 5) at.push([i, 8])
    else if (i === 6) at.push([7, 8])
    else if (i === 7) at.push([8, 8])
    else if (i === 8) at.push([8, 7])
    else at.push([8, 14 - i])
  }
  return at
}
/** The second copy: bits 0–7 along row 8 from the right edge, bits 8–14 down column 8 to the bottom. */
function formatCopyB(n: number): Array<[number, number]> {
  const at: Array<[number, number]> = []
  for (let i = 0; i < 15; i++) at.push(i < 8 ? [8, n - 1 - i] : [n - 15 + i, 8])
  return at
}
/** Version bit i (0 = least significant): Figure 27. */
function versionCopyBottomLeft(n: number): Array<[number, number]> {
  return Array.from({ length: 18 }, (_, i) => [n - 11 + (i % 3), Math.floor(i / 3)] as [number, number])
}
function versionCopyTopRight(n: number): Array<[number, number]> {
  return Array.from({ length: 18 }, (_, i) => [Math.floor(i / 3), n - 11 + (i % 3)] as [number, number])
}

function readWord(g: Grid, places: Array<[number, number]>): number {
  return places.reduce((w, [r, c], i) => w | ((g.get(r, c) ? 1 : 0) << i), 0)
}
function writeWord(g: Grid, places: Array<[number, number]>, word: number): void {
  places.forEach(([r, c], i) => (g.cells[r]![c] = ((word >> i) & 1) === 1))
}

function maskFlips(mask: number, i: number, j: number): boolean {
  switch (mask) {
    case 0: return ((i + j) & 1) === 0
    case 1: return (i & 1) === 0
    case 2: return j % 3 === 0
    case 3: return (i + j) % 3 === 0
    case 4: return ((Math.trunc(i / 2) + Math.trunc(j / 3)) & 1) === 0
    case 5: return (i * j) % 6 === 0
    case 6: return ((((i * j) & 1) + ((i * j) % 3)) & 1) === 0
    case 7: return ((((i + j) & 1) + ((i * j) % 3)) & 1) === 0
  }
  throw new Error("mask")
}

/** Data module positions in reading order: Figure 22's two-wide columns, right to left, up and down in turn. */
function readingOrder(n: number, isFunction: boolean[][]): Array<[number, number]> {
  const columns: number[] = []
  for (let c = n - 1; c >= 0; c--) if (c !== 6) columns.push(c)
  const out: Array<[number, number]> = []
  for (let p = 0; p * 2 < columns.length; p++) {
    const right = columns[2 * p]!
    const left = columns[2 * p + 1]!
    const rows = Array.from({ length: n }, (_, k) => (p % 2 === 0 ? n - 1 - k : k))
    for (const r of rows) for (const c of [right, left]) if (!isFunction[r]![c]) out.push([r, c])
  }
  return out
}

// --- Penalty (§7.8.3), by run lengths. -----------------------------------------------------------------------------

/**
 * The run lengths of a line with four light quiet-zone modules added at each end. As the padded line starts light,
 * even-numbered runs are light and odd-numbered ones dark. Returns how many runs there are.
 */
function paddedRuns(line: boolean[], n: number, out: Int32Array): number {
  let count = 0
  let colour = false
  let len = 4
  for (let k = 0; k < n; k++) {
    if (line[k] === colour) len++
    else {
      out[count++] = len
      colour = !colour
      len = 1
    }
  }
  if (colour) {
    out[count++] = len
    len = 0
  }
  out[count++] = len + 4
  return count
}

function penaltyOf(g: Grid): number {
  const n = g.n
  const cells = g.cells
  const rl = new Int32Array(n + 2)
  let n1 = 0
  let n3 = 0
  for (let line = 0; line < 2 * n; line++) {
    const count = paddedRuns(line < n ? cells[line]! : cells.map((row) => row[line - n]!), n, rl)
    for (let i = 0; i < count; i++) {
      const inside = rl[i]! - (i === 0 ? 4 : 0) - (i === count - 1 ? 4 : 0)
      if (inside >= 5) n1 += 3 + (inside - 5)
    }
    // Dark 1, light 1, dark 3, light 1, dark 1 as whole runs (starting on an odd, dark, run), with a light run of at
    // least four right before or right after; the quiet zone counts as light.
    for (let i = 1; i + 5 < count; i += 2) {
      if (rl[i] === 1 && rl[i + 1] === 1 && rl[i + 2] === 3 && rl[i + 3] === 1 && rl[i + 4] === 1) {
        if (rl[i - 1]! >= 4 || rl[i + 5]! >= 4) n3 += 40
      }
    }
  }
  let n2 = 0
  for (let r = 0; r < n - 1; r++) {
    const up = cells[r]!
    const down = cells[r + 1]!
    for (let c = 0; c < n - 1; c++) {
      const v = up[c]
      if (up[c + 1] === v && down[c] === v && down[c + 1] === v) n2 += 3
    }
  }
  let dark = 0
  for (const row of cells) for (const m of row) if (m) dark++
  const percent = (dark * 100) / (n * n)
  let k = 0
  while (Math.abs(percent - 50) >= 5 * (k + 1)) k++
  return n1 + n2 + n3 + 10 * k
}

// --- Reading. -------------------------------------------------------------------------------------------------------

export function readQr(drawn: string): ReadBack {
  const g = modulesFromText(drawn)
  const n = g.n
  if (n < 21 || (n - 17) % 4 !== 0) throw new Error(`side ${n} is no QR version`)
  const version = (n - 17) / 4
  if (version > 40) throw new Error(`version ${version}`)

  const { isFunction, expected } = functionMap(version, n)
  for (const [r, c, dark] of expected) if (g.get(r, c) !== dark) throw new Error(`function pattern wrong at ${r},${c}`)

  const fa = readWord(g, formatCopyA())
  const fb = readWord(g, formatCopyB(n))
  if (fa !== fb) throw new Error("the two format copies differ")
  if (gf2Mod(fa ^ FORMAT_XOR, FORMAT_GENERATOR) !== 0) throw new Error("format information fails its BCH check")
  const formatData = (fa ^ FORMAT_XOR) >> 10
  if (formatData >> 3 !== 0b01) throw new Error(`error-correction level bits ${formatData >> 3}, not L`)
  const mask = formatData & 7

  if (version >= 7) {
    const va = readWord(g, versionCopyBottomLeft(n))
    const vb = readWord(g, versionCopyTopRight(n))
    if (va !== vb) throw new Error("the two version copies differ")
    if (gf2Mod(va, VERSION_GENERATOR) !== 0) throw new Error("version information fails its BCH check")
    if (va >> 12 !== version) throw new Error(`version information says ${va >> 12}, size says ${version}`)
  }

  const order = readingOrder(n, isFunction)
  const plain = g.copy()
  for (const [r, c] of order) if (maskFlips(mask, r, c)) plain.cells[r]![c] = !plain.cells[r]![c]

  const blocks = blocksOf(version)
  const totalCodewords = blocks.reduce((s, b) => s + b.total, 0)
  if (Math.floor(order.length / 8) !== totalCodewords) throw new Error("Table 9 and the module count disagree")
  for (const [r, c] of order.slice(totalCodewords * 8)) if (plain.get(r, c)) throw new Error("a remainder bit is set")
  const stream: number[] = []
  for (let k = 0; k < totalCodewords; k++) {
    let byte = 0
    for (let b = 0; b < 8; b++) {
      const [r, c] = order[k * 8 + b]!
      byte = (byte << 1) | (plain.get(r, c) ? 1 : 0)
    }
    stream.push(byte)
  }

  // De-interleave: data codewords column by column over the blocks (shorter blocks drop out), then the parity.
  const perBlock: number[][] = blocks.map(() => [])
  let at = 0
  const maxData = Math.max(...blocks.map((b) => b.data))
  for (let i = 0; i < maxData; i++) blocks.forEach((b, j) => i < b.data && perBlock[j]!.push(stream[at++]!))
  const ecLength = blocks[0]!.total - blocks[0]!.data
  for (let i = 0; i < ecLength; i++) blocks.forEach((_, j) => perBlock[j]!.push(stream[at++]!))
  perBlock.forEach((blk, j) => {
    if (syndromes(blk, ecLength).some((s) => s !== 0)) throw new Error(`block ${j} fails its Reed–Solomon check`)
  })
  const data = perBlock.flatMap((blk, j) => blk.slice(0, blocks[j]!.data))

  // The bit stream.
  let pos = 0
  const bits = data.length * 8
  const take = (w: number): number => {
    if (pos + w > bits) throw new Error("bit stream runs out")
    let v = 0
    for (let i = 0; i < w; i++, pos++) v = (v << 1) | ((data[pos >> 3]! >> (7 - (pos & 7))) & 1)
    return v
  }
  if (take(4) !== 0b0100) throw new Error("not byte mode")
  const count = take(version <= 9 ? 8 : 16)
  const bytes = new Uint8Array(count)
  for (let i = 0; i < count; i++) bytes[i] = take(8)
  const terminator = Math.min(4, bits - pos)
  if (take(terminator) !== 0) throw new Error("terminator not zero")
  if (pos % 8 !== 0 && take(8 - (pos % 8)) !== 0) throw new Error("padding bits not zero")
  for (let i = pos / 8, k = 0; i < data.length; i++, k++) {
    if (data[i] !== (k % 2 === 0 ? 0xec : 0x11)) throw new Error(`pad codeword ${i} is ${data[i]}`)
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)

  // Which mask the rules choose: put each mask on the unmasked data with its own format bits and score.
  let ruleMask = -1
  let best = Infinity
  for (let m = 0; m < 8; m++) {
    const trial = plain.copy()
    for (const [r, c] of order) if (maskFlips(m, r, c)) trial.cells[r]![c] = !trial.cells[r]![c]
    const f = formatFor(m)
    writeWord(trial, formatCopyA(), f)
    writeWord(trial, formatCopyB(n), f)
    const score = penaltyOf(trial)
    if (score < best) [best, ruleMask] = [score, m]
  }

  return { text, bytes, version, mask, ruleMask }
}
