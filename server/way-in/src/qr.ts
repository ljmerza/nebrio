/**
 * The pairing link as a QR code (ISO/IEC 18004) drawn for a terminal.
 *
 * Only what a pairing link needs is here: byte mode, error-correction level L, versions 1–40. A link longer than
 * version 40-L can hold (2953 bytes) is refused with a `RangeError`; ours keep to `LINK_CHARS_MOST`. Level L, since a
 * screen has no dirt on it and a smaller symbol is easier to scan.
 *
 * The parts, in the order a symbol is made:
 *   1. `levelL`         the standard's numbers for level L (error-correction codewords per block, number of blocks);
 *   2. `Skeleton`       the function patterns of a version, from which the codeword count is counted, not looked up;
 *   3. `bitStream` / `withErrorCorrection`   the message, its padding, its Reed–Solomon blocks, interleaved;
 *   4. `fillData`       the codewords laid in the two-module-wide upward/downward columns;
 *   5. `chooseMask`     the eight masks tried and scored by the standard's four penalty rules;
 *   6. `drawForTerminal` two module rows per text line in half blocks, with the four-module quiet zone.
 */

/** The only export: the link in, the text for a terminal out (light modules lit, for a dark terminal). */
export function pairingQrText(link: string): string {
  const message = new TextEncoder().encode(link)
  const version = smallestVersionFor(message.length)
  const skeleton = Skeleton.of(version)
  const codewords = withErrorCorrection(bitStream(message, version), version)
  const unmasked = fillData(skeleton, codewords)
  return drawForTerminal(chooseMask(skeleton, unmasked))
}

// ---------------------------------------------------------------------------------------------------------------
// 1. Level L: the standard's table (ISO/IEC 18004:2015 Table 9), only the two numbers per version that can't be worked
//    out. Everything else (codewords in all, data codewords, how the blocks split) follows from the symbol itself.
// ---------------------------------------------------------------------------------------------------------------

const LAST_VERSION = 40

/** Light modules around the symbol, on every side. */
const QUIET = 4

/** From the standard's table for level L, version v at v−1: [codewords for correction in a block, blocks]. */
const levelL: ReadonlyArray<readonly [number, number]> = [
  [7, 1], [10, 1], [15, 1], [20, 1], [26, 1], [18, 2], [20, 2], [24, 2], [30, 2], [18, 4],
  [20, 4], [24, 4], [26, 4], [30, 4], [22, 6], [24, 6], [28, 6], [30, 6], [28, 7], [28, 8],
  [28, 8], [28, 9], [30, 9], [30, 10], [26, 12], [28, 12], [30, 12], [30, 13], [30, 14], [30, 15],
  [30, 16], [30, 17], [30, 18], [30, 19], [30, 19], [30, 20], [30, 21], [30, 22], [30, 24], [30, 25],
]

/** Level L's two-bit indicator in the format information (L = 01). */
const LEVEL_L_BITS = 0b01

const sideOf = (version: number): number => 17 + 4 * version

/** How many bits the byte count takes in byte mode: 8 up to version 9, then 16. */
const lengthFieldBits = (version: number): number => (version < 10 ? 8 : 16)

function dataCodewordsOf(version: number): number {
  const [perBlock, blocks] = levelL[version - 1]!
  return Skeleton.of(version).codewordCount - perBlock * blocks
}

/** Bytes a version holds: mode indicator (4 bits) and count, then eight bits a byte. */
function bytesHeldBy(version: number): number {
  return Math.floor((dataCodewordsOf(version) * 8 - 4 - lengthFieldBits(version)) / 8)
}

function smallestVersionFor(length: number): number {
  for (let v = 1; v <= LAST_VERSION; v++) if (length <= bytesHeldBy(v)) return v
  throw new RangeError(
    `The pairing link is ${length} bytes; a QR code at level L holds at most ${bytesHeldBy(LAST_VERSION)} (version 40).`,
  )
}

// ---------------------------------------------------------------------------------------------------------------
// 2. The function patterns of a version. `dark` holds their colours, `fixed` marks every module that isn't data
//    (format and version areas included, so that the rest is exactly where codewords go).
// ---------------------------------------------------------------------------------------------------------------

class Skeleton {
  static #made = new Map<number, Skeleton>()
  static of(version: number): Skeleton {
    let s = Skeleton.#made.get(version)
    if (!s) Skeleton.#made.set(version, (s = new Skeleton(version)))
    return s
  }

  readonly version: number
  readonly side: number
  readonly dark: Uint8Array
  readonly fixed: Uint8Array
  /** Data modules in reading order, as row * side + column. */
  readonly path: Int32Array
  /** Whole codewords the data modules hold (the bits left over are remainder bits, light). */
  readonly codewordCount: number

  private constructor(version: number) {
    this.version = version
    this.side = sideOf(version)
    this.dark = new Uint8Array(this.side * this.side)
    this.fixed = new Uint8Array(this.side * this.side)
    this.#finders()
    this.#timing()
    this.#alignment()
    this.#reserveInformation()
    this.path = this.#readingPath()
    this.codewordCount = Math.floor(this.path.length / 8)
  }

  #set(row: number, col: number, isDark: boolean): void {
    const at = row * this.side + col
    this.fixed[at] = 1
    this.dark[at] = isDark ? 1 : 0
  }

  /** The three finders, each with its light separator: rings at Chebyshev distance 0–1 and 3 dark, 2 and 4 light. */
  #finders(): void {
    const far = this.side - 7
    for (const [top, left] of [[0, 0], [0, far], [far, 0]] as const) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const row = top + dr
          const col = left + dc
          if (row < 0 || col < 0 || row >= this.side || col >= this.side) continue
          const ring = Math.max(Math.abs(dr - 3), Math.abs(dc - 3))
          this.#set(row, col, ring !== 2 && ring !== 4)
        }
      }
    }
  }

  /** Row 6 and column 6 between the finders: dark on even positions. */
  #timing(): void {
    for (let i = 8; i < this.side - 8; i++) {
      this.#set(6, i, i % 2 === 0)
      this.#set(i, 6, i % 2 === 0)
    }
  }

  #alignment(): void {
    const centres = alignmentCentres(this.version)
    const last = centres.length - 1
    centres.forEach((row, i) => {
      centres.forEach((col, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return // under a finder
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) this.#set(row + dr, col + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1)
        }
      })
    })
  }

  /** Modules no data may use: the format information, twice; the one that is always dark; and, from version 7, the version, twice. */
  #reserveInformation(): void {
    for (const [row, col] of formatPlaces(this.side).flat()) this.#set(row, col, false)
    this.#set(this.side - 8, 8, true)
    if (this.version >= 7) for (const [row, col] of versionPlaces(this.side).flat()) this.#set(row, col, false)
  }

  /**
   * From the bottom-right corner, two columns at a time leftwards, going up then down in turn; in each row the right
   * column before the left. Column 6 (vertical timing) is passed over, so pairs left of it start one column earlier.
   */
  #readingPath(): Int32Array {
    const out: number[] = []
    let upward = true
    for (let right = this.side - 1; right > 0; right -= 2) {
      if (right === 6) right = 5
      for (let step = 0; step < this.side; step++) {
        const row = upward ? this.side - 1 - step : step
        for (const col of [right, right - 1]) if (!this.fixed[row * this.side + col]) out.push(row * this.side + col)
      }
      upward = !upward
    }
    return Int32Array.from(out)
  }
}

/**
 * Alignment centres (the same list for rows and columns). The rule behind the standard's Annex E: from version 2 there
 * are ⌊v/7⌋ + 2 of them, the first at 6 and the last at side − 7, and the others spaced equally back from the last by
 * the smallest even step that reaches 6 or beyond. Version 32 is the standard's one exception, at a step of 26.
 */
function alignmentCentres(version: number): number[] {
  if (version === 1) return []
  const count = Math.floor(version / 7) + 2
  const last = sideOf(version) - 7
  let step = Math.ceil((last - 6) / (count - 1))
  if (step % 2 === 1) step++
  if (version === 32) step = 26
  const centres = [6]
  for (let k = count - 2; k >= 0; k--) centres.push(last - k * step)
  return centres
}

/**
 * Where the format information's 15 bits go, bit 14 (most significant) first, for each copy.
 * Copy one wraps the top-left finder: along row 8 from column 0 (skipping the timing column 6), then up column 8
 * (skipping the timing row 6). Copy two runs up column 8 from the bottom (bits 14–8), then along row 8 to the right
 * edge (bits 7–0).
 */
function formatPlaces(side: number): [Array<[number, number]>, Array<[number, number]>] {
  const first: Array<[number, number]> = []
  for (const col of [0, 1, 2, 3, 4, 5, 7, 8]) first.push([8, col])
  for (const row of [7, 5, 4, 3, 2, 1, 0]) first.push([row, 8])
  const second: Array<[number, number]> = []
  for (let k = 0; k < 7; k++) second.push([side - 1 - k, 8])
  for (let k = 0; k < 8; k++) second.push([8, side - 8 + k])
  return [first, second]
}

/**
 * Where the version information's 18 bits go, bit 0 (least significant) first, for each copy. Bit i sits in a block
 * six wide and three deep: above the bottom-left finder at row side−11+(i mod 3), column ⌊i/3⌋; and the mirror image
 * left of the top-right finder.
 */
function versionPlaces(side: number): [Array<[number, number]>, Array<[number, number]>] {
  const bottomLeft: Array<[number, number]> = []
  const topRight: Array<[number, number]> = []
  for (let i = 0; i < 18; i++) {
    const across = side - 11 + (i % 3)
    const down = Math.floor(i / 3)
    bottomLeft.push([across, down])
    topRight.push([down, across])
  }
  return [bottomLeft, topRight]
}

// ---------------------------------------------------------------------------------------------------------------
// BCH codes for the format and version information, as remainders of polynomial division over GF(2).
// ---------------------------------------------------------------------------------------------------------------

function remainderGF2(value: number, generator: number): number {
  const degree = 31 - Math.clz32(generator)
  let r = value << degree
  for (let bit = 31 - Math.clz32(r); bit >= degree; bit--) if ((r >>> bit) & 1) r ^= generator << (bit - degree)
  return r
}

/** (15,5) BCH, generator x¹⁰+x⁸+x⁵+x⁴+x²+x+1, then XOR 101010000010010 so it is never all light. */
function formatWord(mask: number): number {
  const data = (LEVEL_L_BITS << 3) | mask
  return ((data << 10) | remainderGF2(data, 0b10100110111)) ^ 0b101010000010010
}

/** (18,6) BCH, generator x¹²+x¹¹+x¹⁰+x⁹+x⁸+x⁵+x²+1. */
function versionWord(version: number): number {
  return (version << 12) | remainderGF2(version, 0b1111100100101)
}

// ---------------------------------------------------------------------------------------------------------------
// 3. The message and its error correction.
// ---------------------------------------------------------------------------------------------------------------

/** Mode 0100 (byte), the count, the bytes, up to four 0s, 0s to a byte boundary, then 11101100 / 00010001 in turn. */
function bitStream(message: Uint8Array, version: number): Uint8Array {
  const room = dataCodewordsOf(version)
  const out = new Uint8Array(room)
  let filled = 0 // bits written
  const put = (value: number, width: number): void => {
    for (let b = width - 1; b >= 0; b--, filled++) if ((value >>> b) & 1) out[filled >> 3]! |= 0x80 >> (filled & 7)
  }
  put(0b0100, 4)
  put(message.length, lengthFieldBits(version))
  for (const byte of message) put(byte, 8)
  filled = Math.min(filled + 4, room * 8) // the terminator: its zeros are already there
  let next = Math.ceil(filled / 8)
  for (let alternate = 0; next < room; next++, alternate ^= 1) out[next] = alternate ? 0x11 : 0xec
  return out
}

/** GF(2⁸) with the field polynomial x⁸+x⁴+x³+x²+1; powers of α = 2 and their logarithms. */
const power = new Uint8Array(255)
const logOf = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i++) {
  power[i] = x
  logOf[x] = i
  x <<= 1
  if (x & 0x100) x ^= 0x11d
}
const times = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : power[(logOf[a]! + logOf[b]!) % 255]!)

/** The generator ∏(x − αⁱ), i = 0…n−1, highest power first and without its leading 1. */
const generators = new Map<number, Uint8Array>()
function generatorOf(n: number): Uint8Array {
  let g = generators.get(n)
  if (g) return g
  let poly = [1]
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(poly.length + 1).fill(0)
    poly.forEach((c, k) => {
      next[k] ^= c
      next[k + 1] ^= times(c, power[i]!)
    })
    poly = next
  }
  generators.set(n, (g = Uint8Array.from(poly.slice(1))))
  return g
}

/** The remainder of data·xⁿ divided by the generator, by a shift register. */
function parityOf(data: Uint8Array, n: number): Uint8Array {
  const g = generatorOf(n)
  const reg = new Uint8Array(n)
  for (const d of data) {
    const lead = d ^ reg[0]!
    reg.copyWithin(0, 1)
    reg[n - 1] = 0
    if (lead !== 0) for (let k = 0; k < n; k++) reg[k]! ^= times(g[k]!, lead)
  }
  return reg
}

/**
 * Cut the data into the version's blocks (the later blocks one data codeword longer when it doesn't divide evenly),
 * add each block's parity, and interleave: the i-th data codeword of every block in turn, then the parity likewise.
 */
function withErrorCorrection(data: Uint8Array, version: number): Uint8Array {
  const [n, blocks] = levelL[version - 1]!
  const short = Math.floor(data.length / blocks)
  const longOnes = data.length % blocks
  const pieces: Uint8Array[] = []
  for (let b = 0, from = 0; b < blocks; b++) {
    const len = short + (b >= blocks - longOnes ? 1 : 0)
    pieces.push(data.subarray(from, from + len))
    from += len
  }
  const parities = pieces.map((p) => parityOf(p, n))
  const out: number[] = []
  for (let i = 0; i <= short; i++) for (const p of pieces) if (i < p.length) out.push(p[i]!)
  for (let i = 0; i < n; i++) for (const p of parities) out.push(p[i]!)
  return Uint8Array.from(out)
}

// ---------------------------------------------------------------------------------------------------------------
// 4–5. Data in place, then the mask.
// ---------------------------------------------------------------------------------------------------------------

function fillData(s: Skeleton, codewords: Uint8Array): Uint8Array {
  const grid = s.dark.slice()
  s.path.forEach((at, k) => {
    if (k < codewords.length * 8) grid[at] = (codewords[k >> 3]! >> (7 - (k & 7))) & 1
  })
  return grid
}

/** The eight data mask conditions (Table 10), i = row, j = column: where true, a data module is flipped. */
const maskConditions: ReadonlyArray<(i: number, j: number) => boolean> = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (_, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0,
]

interface Finished {
  side: number
  dark: Uint8Array
}

function masked(s: Skeleton, unmasked: Uint8Array, mask: number): Finished {
  const dark = unmasked.slice()
  const flip = maskConditions[mask]!
  for (const at of s.path) if (flip(Math.floor(at / s.side), at % s.side)) dark[at]! ^= 1
  const format = formatWord(mask)
  for (const copy of formatPlaces(s.side)) copy.forEach(([r, c], k) => (dark[r * s.side + c] = (format >> (14 - k)) & 1))
  if (s.version >= 7) {
    const v = versionWord(s.version)
    for (const copy of versionPlaces(s.side)) copy.forEach(([r, c], i) => (dark[r * s.side + c] = (v >> i) & 1))
  }
  return { side: s.side, dark }
}

/** Each mask scored by the four rules of §7.8.3; the lowest score wins, the lower mask number on a tie. */
function chooseMask(s: Skeleton, unmasked: Uint8Array): Finished {
  let best: Finished | null = null
  let bestScore = Infinity
  for (let mask = 0; mask < 8; mask++) {
    const candidate = masked(s, unmasked, mask)
    const score = penalty(candidate)
    if (score < bestScore) [best, bestScore] = [candidate, score]
  }
  return best!
}

/**
 * N1 = 3, N2 = 3, N3 = 40, N4 = 10.
 * - Runs of five or more alike in a row or column: 3, plus 1 for each module past five.
 * - Every 2×2 square of one colour (overlapping squares each count): 3.
 * - Every dark-light-dark-dark-dark-light-dark (1:1:3:1:1 at one module a unit) in a row or column, alone (light on
 *   both sides) and with four light modules before it or after it, the quiet zone counting as light: 40, once.
 * - The share of dark modules: 10 for every whole 5 % it is away from half.
 */
function penalty(f: Finished): number {
  const { side, dark } = f
  let score = 0
  // Each row and column copied into a line with QUIET light modules on either side.
  const line = new Uint8Array(side + 2 * QUIET)
  for (let index = 0; index < 2 * side; index++) {
    for (let k = 0; k < side; k++) line[QUIET + k] = index < side ? dark[index * side + k]! : dark[k * side + index - side]!
    score += runsScore(line, side) + finderLikeScore(line, side)
  }
  for (let r = 0; r + 1 < side; r++) {
    for (let c = 0; c + 1 < side; c++) {
      const a = dark[r * side + c]!
      if (a === dark[r * side + c + 1] && a === dark[(r + 1) * side + c] && a === dark[(r + 1) * side + c + 1]) score += 3
    }
  }
  let darkCount = 0
  for (const m of dark) darkCount += m
  score += 10 * Math.floor(Math.abs(20 * darkCount - 10 * side * side) / (side * side))
  return score
}

/** Over the symbol's own modules (QUIET … QUIET + side − 1) of a padded line. */
function runsScore(line: Uint8Array, side: number): number {
  let score = 0
  let run = 1
  for (let k = QUIET + 1; k <= QUIET + side; k++) {
    if (k < QUIET + side && line[k] === line[k - 1]) {
      run++
      continue
    }
    if (run >= 5) score += run - 2
    run = 1
  }
  return score
}

const FINDER_LIKE = [0, 1, 0, 1, 1, 1, 0, 1, 0] // the 1:1:3:1:1 core with a light module either side

/** The core may start anywhere in the symbol; the padding supplies the light quiet zone around it. */
function finderLikeScore(line: Uint8Array, side: number): number {
  let score = 0
  for (let start = QUIET; start + 7 <= QUIET + side; start++) {
    if (line[start] !== 1 || line[start + 2] !== 1) continue
    let alike = true
    for (let k = 0; k < 9 && alike; k++) alike = line[start - 1 + k] === FINDER_LIKE[k]
    if (!alike) continue
    const lightBefore = (line[start - 4]! | line[start - 3]! | line[start - 2]! | line[start - 1]!) === 0
    const after = start + 7
    const lightAfter = (line[after]! | line[after + 1]! | line[after + 2]! | line[after + 3]!) === 0
    if (lightBefore || lightAfter) score += 40
  }
  return score
}

// ---------------------------------------------------------------------------------------------------------------
// 6. The terminal text.
// ---------------------------------------------------------------------------------------------------------------

/**
 * A terminal's text is light on dark, so a light module is drawn lit. Each line shows two module rows: lit above
 * only "▀", below only "▄", both "█", neither " ". The quiet zone is light; below the last row there is nothing (unlit).
 */
function drawForTerminal(f: Finished): string {
  const width = f.side + 2 * QUIET
  const lit = (row: number, col: number): boolean => {
    if (row >= width) return false
    const r = row - QUIET
    const c = col - QUIET
    if (r < 0 || c < 0 || r >= f.side || c >= f.side) return true
    return f.dark[r * f.side + c] === 0
  }
  const lines: string[] = []
  for (let row = 0; row < width; row += 2) {
    let line = ""
    for (let col = 0; col < width; col++) {
      const up = lit(row, col)
      const down = lit(row + 1, col)
      line += up ? (down ? "█" : "▀") : down ? "▄" : " "
    }
    lines.push(line)
  }
  return lines.join("\n")
}
