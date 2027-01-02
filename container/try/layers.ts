/**
 * Looks through every layer of an image, also at what a later layer takes away again, for what must never be in one (DESIGN §11.6: no identity, no
 * key, no sign-in): `docker save <image> | node layers.ts`. Ends with 1 and a line for each thing found.
 *
 * A file that a package of the system brought and nobody changed is no finding, whatever is in it: `libgnutls.so` holds keys for trying itself. Which
 * files those are, Debian's own lists in the image say, each with its fingerprint.
 *
 * It reads the archive as `docker save` writes it: a tar whose files are the layers (tars themselves, packed or not) and JSON about the image.
 */
import { createHash } from "node:crypto"
import { buffer } from "node:stream/consumers"
import { gunzipSync, zstdDecompressSync } from "node:zlib"

export interface Entry { path: string; body: Buffer; folder: boolean }

const BLOCK = 512

/** What is in a tar archive; GNU's long names and pax's `path` are followed. */
export function* entriesOf(tar: Buffer): Generator<Entry> {
  let long: string | undefined
  for (let at = 0; at + BLOCK <= tar.length && tar[at] !== 0; ) {
    const head = tar.subarray(at, at + BLOCK)
    const text = (from: number, n: number): string => head.toString("utf8", from, from + n).replace(/\0[\s\S]*$/, "")
    // A size too large for its octal digits has the first bit set, and is binary.
    const size = head[124]! & 0x80 ? Number(head.readBigUInt64BE(128)) : parseInt(text(124, 12).trim() || "0", 8)
    if (!Number.isSafeInteger(size) || size < 0) throw new Error("this isn't a tar archive")
    const type = String.fromCharCode(head[156]!)
    const body = tar.subarray(at + BLOCK, at + BLOCK + size)
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK
    if (type === "L") long = body.toString("utf8").replace(/\0+$/, "")
    else if (type === "x") long = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString("utf8"))?.[1] ?? long
    else if (type !== "g") {
      const prefix = text(257, 5) === "ustar" ? text(345, 155) : ""
      yield { path: (long ?? (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100))).replace(/^\.?\//, ""), body, folder: type === "5" }
      long = undefined
    }
  }
}

function unpacked(b: Buffer): Buffer {
  if (b[0] === 0x1f && b[1] === 0x8b) return gunzipSync(b)
  return b.length > 4 && b.readUInt32LE(0) === 0xfd2fb528 ? zstdDecompressSync(b) : b
}
const isTar = (b: Buffer): boolean => b.length >= BLOCK && b.toString("latin1", 257, 262) === "ustar"

/** Files that hold a key, a sign-in or somebody's settings, by the names their programs give them. */
const NAMES = /(^|\/)(\.claude\.json|\.credentials\.json|\.env|\.git\/config|\.netrc|\.bash_history|auth\.json|server\.key|settings\.key|next\.key|devices\.json|server-id|id_(dsa|ecdsa|ed25519|rsa)|ssh_host_[a-z0-9]+_key)$/
/** A key in a file, with something behind its first line: programs that read keys have that line alone in them. */
const KEY = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/]{40}/
/** A variable of the image, or a word of a build step, with a secret in it. */
const SECRET = /[A-Z_]*(?:API_KEY|PASSWORD|SECRET|TOKEN)[A-Z_]*=[^\s"\\]+/

/** One name for a file, wherever `/lib` is a link to `/usr/lib` (Debian's lists have the old names, the layers the new). */
const plain = (p: string): string => p.replace(/^\/?(usr\/)?/, "")
/** Debian's lists: what each package brought (`dpkg/info/<package>.md5sums`) and its settings files (`Conffiles` in `dpkg/status`), with MD5. */
const LISTS = /^var\/lib\/dpkg\/(?:info\/[^/]+\.md5sums|status)$/
function* listed(e: Entry): Generator<[file: string, md5: string]> {
  for (const line of e.body.toString("utf8").split("\n")) {
    const m = e.path.endsWith("/status") ? /^ (\/\S.*?) ([0-9a-f]{32})(?: obsolete)?$/.exec(line) : /^([0-9a-f]{32}) {2}(.+)$/.exec(line)
    if (m) yield e.path.endsWith("/status") ? [m[1]!, m[2]!] : [m[2]!, m[1]!]
  }
}

export interface Looked { layers: number; files: number; found: string[] }

export function lookThrough(archive: Buffer): Looked {
  const found: string[] = []
  /** What would be a finding if no package had brought it. */
  const suspects: { path: string; md5: string; says: string }[] = []
  const brought = new Map<string, Set<string>>()
  let layers = 0
  let files = 0
  for (const outer of entriesOf(archive)) {
    if (outer.folder) continue
    const body = unpacked(outer.body)
    if (!isTar(body)) {
      const secret = SECRET.exec(body.toString("utf8"))
      if (secret) found.push(`the image's own description: ${secret[0].split("=")[0]} has a value`)
      continue
    }
    layers++
    for (const e of entriesOf(body)) {
      if (!e.folder) files++
      if (!e.folder && LISTS.test(e.path)) for (const [file, md5] of listed(e)) brought.set(plain(file), (brought.get(plain(file)) ?? new Set()).add(md5))
      const suspect = (says: string): void => void suspects.push({ path: e.path, md5: createHash("md5").update(e.body).digest("hex"), says })
      if (/^data\/./.test(e.path)) found.push(`/${e.path}: the volume's place has something in it`)
      else if (e.folder) continue
      else if (NAMES.test(e.path)) suspect("by its name a key, a sign-in or somebody's settings")
      else if (KEY.test(e.body.toString("latin1"))) suspect("a private key")
    }
  }
  for (const s of suspects) if (!brought.get(plain(s.path))?.has(s.md5)) found.push(`/${s.path}: ${s.says}`)
  return { layers, files, found }
}

if (import.meta.main) {
  const l = lookThrough(await buffer(process.stdin))
  for (const f of l.found) console.log(f)
  // An archive that couldn't be followed isn't a clean image.
  if (l.layers === 0 || l.files === 0) console.log("no layer was found in this archive")
  else console.log(`${l.layers} layers with ${l.files} files were looked through`)
  process.exitCode = l.found.length || l.layers === 0 || l.files === 0 ? 1 : 0
}
