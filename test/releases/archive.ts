/** Small `tar` archives, written and read in memory, for made-up releases: ordinary files, folders and links. */
import { gunzipSync, gzipSync } from "node:zlib"

export interface Entry { path: string; body?: Buffer | string; /** 0644 when left out; a folder ends in `/`. */ mode?: number; link?: string }

const BLOCK = 512
const octal = (n: number, size: number) => n.toString(8).padStart(size - 1, "0") + "\0"

export function tar(entries: Entry[]): Buffer {
  const out: Buffer[] = []
  for (const e of entries) {
    const body = Buffer.from((e.body ?? "") as string)
    const h = Buffer.alloc(BLOCK)
    if (Buffer.byteLength(e.path) > 100) throw new Error("a path in a made-up archive has at most 100 bytes")
    h.write(e.path, 0)
    h.write(octal(e.mode ?? (e.path.endsWith("/") ? 0o755 : 0o644), 8), 100)
    h.write(octal(0, 8), 108)
    h.write(octal(0, 8), 116)
    h.write(octal(body.length, 12), 124)
    h.write(octal(0, 12), 136)
    h.write(" ".repeat(8), 148)
    h.write(e.link !== undefined ? "2" : e.path.endsWith("/") ? "5" : "0", 156)
    if (e.link) h.write(e.link, 157)
    h.write("ustar\u000000", 257)
    h.write(octal(h.reduce((a, b) => a + b, 0), 7) + " ", 148)
    out.push(h, body, Buffer.alloc((BLOCK - (body.length % BLOCK)) % BLOCK))
  }
  return Buffer.concat([...out, Buffer.alloc(2 * BLOCK)])
}
export const tarGz = (entries: Entry[]): Buffer => gzipSync(tar(entries))

export function untar(packed: Buffer): Entry[] {
  const b = packed[0] === 0x1f ? gunzipSync(packed) : packed
  const out: Entry[] = []
  for (let at = 0; b[at]; ) {
    const text = (from: number, n: number) => b.toString("utf8", at + from, at + from + n).replace(/\0[\s\S]*$/, "")
    const size = parseInt(text(124, 12), 8)
    const link = text(157, 100)
    out.push({ path: text(0, 100), body: b.subarray(at + BLOCK, at + BLOCK + size), mode: parseInt(text(100, 8), 8), ...(link ? { link } : {}) })
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK
  }
  return out
}
