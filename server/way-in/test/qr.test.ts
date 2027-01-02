/**
 * Is the pairing code one that any reader can read? `qr-reader.ts` was written from the standard and knows nothing of
 * `src/qr.ts`; it reads every version we make (1–40, level L) and must find the function patterns, format and version
 * in place, the mask taken off, no error in any block, and the text we put in.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { pairingLink } from "../src/link.ts"
import { pairingQrText } from "../src/qr.ts"
import { readQr, formatFor, versionInfoFor, table9Codewords } from "./qr-reader.ts"

/** ISO/IEC 18004 Table 7: bytes held in byte mode at level L, versions 1–40. */
const BYTES_AT_L = [
  17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367, 425, 458, 520, 586, 644, 718, 792, 858,
  929, 1003, 1091, 1171, 1273, 1367, 1465, 1528, 1628, 1732, 1840, 1952, 2068, 2188, 2303, 2431, 2563, 2699, 2809, 2953,
]

const PREFIX = "https://192.168.6.41:6327/join#speaks=1&code=KZI3X-HAM7F-MVRA6-KMRIL-3RMQW&proof="
const FILLER = "0123456789abcdef[fd7a::2]:6327,10.61.0.7:6327&paired=nas.home.example:443~-_.%2F"

/** A link-like ASCII string of exactly `length` bytes, varied by `seed` so that different lengths differ throughout. */
function linkOf(length: number, seed: number): string {
  let s = PREFIX
  let k = seed
  while (s.length < length) s += FILLER[(k++ * 7) % FILLER.length]
  return s.slice(0, length)
}

const versionFor = (bytes: number): number => BYTES_AT_L.findIndex((cap) => bytes <= cap) + 1

test("the reader's own tables agree with the standard's capacities and known information words", () => {
  for (let v = 1; v <= 40; v++) {
    const { data } = table9Codewords(v)
    assert.equal(Math.floor((data * 8 - 4 - (v < 10 ? 8 : 16)) / 8), BYTES_AT_L[v - 1], `version ${v}`)
  }
  assert.equal(table9Codewords(1).total, 26)
  assert.equal(table9Codewords(40).total, 3706)
  assert.equal(formatFor(0), 0b111011111000100) // level L, mask 0 (Annex C)
  assert.equal(formatFor(7), 0b110100101110110)
  assert.equal(versionInfoFor(7), 0x07c94) // Annex D
  assert.equal(versionInfoFor(40), 0x28c69)
})

test("for each version, texts of the least, a middling and the greatest length: none gets a bigger version than it needs, the mask is the one the rules pick, and what is read back is what went in", () => {
  // The lengths between them make the same version another way only by their filling; six links of ordinary length cover all its forms.
  const lengths = new Set([200, 201, 202, 203, 290, 291])
  BYTES_AT_L.forEach((most, i) => {
    const least = (BYTES_AT_L[i - 1] ?? 0) + 1
    for (const n of [least, (least + most) >> 1, most]) lengths.add(n)
  })
  const seen = new Set<number>()
  for (const length of lengths) {
    const link = linkOf(length, length)
    const r = readQr(pairingQrText(link))
    assert.equal(r.text, link, `length ${length}`)
    assert.equal(r.version, versionFor(length), `length ${length}`)
    assert.equal(r.mask, r.ruleMask, `length ${length}: mask ${r.mask}, the rules choose ${r.ruleMask}`)
    seen.add(r.version)
  }
  assert.equal(seen.size, 40)
})

test("beyond version 40 the link is refused, clearly", () => {
  assert.throws(() => pairingQrText(linkOf(2954, 0)), (e: unknown) => {
    assert.ok(e instanceof RangeError)
    assert.match(e.message, /2954 bytes.*at most 2953/)
    return true
  })
})

test("links with any characters: UTF-8 names and every byte value as a percent-escape", () => {
  const link = "https://[fd7a:115c:a1e0::2]:6327/join#speaks=1&proof=" + "ab".repeat(32) + "&code=KZI3X-HAM7F-MVRA6-KMRIL-3RMQW&at=192.168.6.41:6327,[fd7a::2]:6327&name=" + encodeURIComponent("Café → Küche ✓ 🏠")
  for (const l of [link, link.replace("Caf", "Café→"), "é→✓🏠".repeat(40)]) {
    const r = readQr(pairingQrText(l))
    assert.equal(r.text, l)
    assert.equal(r.mask, r.ruleMask)
  }
  const every = Array.from({ length: 256 }, (_, b) => String.fromCodePoint(b)).join("")
  const r = readQr(pairingQrText(every))
  assert.equal(r.text, every)
  assert.equal(r.bytes.length, new TextEncoder().encode(every).length)
})

test("a pairing link's code fits a terminal's window whole, whatever the computer has and is called; the likeliest address is never left out", () => {
  const direct = ["192.168.184.112", "100.101.102.103", "fdae:9db2:db54:680a:22fb:a1bb:682:a1d7", "fdae:9db2:db54:680b:5d83:7c9e:8751:7bab", "10.31.7.4", "10.31.8.4"].map((host) => ({ host, port: 16327 }))
  const stated = { host: "attic-workshop.quaver-choir.example", port: 16327 }
  const most = (name: string, d = direct, s: typeof stated | null = stated): URLSearchParams => {
    const link = pairingLink({ proof: "ab".repeat(32), code: "KZI3X-HAM7F-MVRA6-KMRIL-3RMQW", direct: d, stated: s, name })!
    const width = pairingQrText(link).split("\n")[0]!.length
    assert.ok(width <= 80, `${link.length} characters make ${width} columns`)
    return new URLSearchParams(link.split("#")[1])
  }
  assert.equal(most("attic-box").get("at")!.split(",").length, 4)
  assert.equal(most("attic-box").get("name"), "attic-box")
  const long = most("Яблоневый сад у старой колокольни".repeat(2))
  assert.equal(long.get("at")!.split(",")[0], "192.168.184.112:16327")
  assert.match(long.get("name")!, /^Ябл[а-я ]*$/, "cut between two letters")
  assert.deepEqual([...most("attic-box", [], stated).keys()], ["speaks", "proof", "code", "paired", "name"])
})

test("as text for a terminal: half blocks, light modules lit, a four-module light quiet zone", () => {
  const t = pairingQrText("https://192.168.6.41:6327/join#speaks=1")
  const lines = t.split("\n")
  const side = 21 + 4 * (readQr(t).version - 1)
  const width = side + 8
  assert.equal(lines.length, Math.ceil(width / 2))
  assert.ok(lines.every((l) => [...l].length === width))
  assert.ok(/^[█▀▄ ]+$/u.test(lines.join("")))
  assert.equal(lines[0], "█".repeat(width))
  assert.equal(lines[1], "█".repeat(width))
  assert.equal(lines[lines.length - 1], "▀".repeat(width), "the last quiet row, with nothing below it")
  assert.ok(lines.slice(2, -2).every((l) => l.startsWith("████") && l.endsWith("████")))
})

test("a damaged symbol is not read: the reader really checks", () => {
  const t = pairingQrText(linkOf(200, 1))
  const lines = t.split("\n")
  // Flip one data-area module pair near the bottom right: a Reed–Solomon block fails.
  const row = lines.length - 4
  const chars = [...lines[row]!]
  const col = chars.length - 6
  chars[col] = chars[col] === "█" ? " " : chars[col] === " " ? "█" : chars[col] === "▀" ? "▄" : "▀"
  lines[row] = chars.join("")
  assert.throws(() => readQr(lines.join("\n")), /Reed–Solomon|function pattern|format/)
  // A finder corner turned light.
  const broken = t.split("\n")
  broken[2] = "█████" + [...broken[2]!].slice(5).join("")
  assert.throws(() => readQr(broken.join("\n")))
})
