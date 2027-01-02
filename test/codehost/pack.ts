/** Git's own forms, as far as a push needs them: lines with a length before them, packs, objects and their ids. */
import { createHash } from "node:crypto"
import { deflateSync, inflateSync } from "node:zlib"

export type Kind = "blob" | "commit" | "tag" | "tree"
export interface GitObject { kind: Kind; body: Buffer }
const KINDS: (Kind | undefined)[] = [undefined, "commit", "tree", "blob", "tag"]

export const idOf = (o: GitObject): string => createHash("sha1").update(`${o.kind} ${o.body.length}\0`).update(o.body).digest("hex")
export const NONE = "0".repeat(40)

export const line = (text: string | Buffer): Buffer => {
  const b = Buffer.from(text as string)
  return Buffer.concat([Buffer.from((b.length + 4).toString(16).padStart(4, "0")), b])
}
export const FLUSH = Buffer.from("0000")

/** The lines up to the first flush, and what stands behind it. */
export function lines(b: Buffer): { lines: Buffer[]; rest: Buffer } {
  const out: Buffer[] = []
  for (let at = 0; ; ) {
    const n = parseInt(b.toString("latin1", at, at + 4), 16)
    if (Number.isNaN(n) || at + n > b.length) throw new Error("not git's lines")
    if (n < 4) return { lines: out, rest: b.subarray(at + 4) }
    out.push(b.subarray(at + 4, at + n))
    at += n
  }
}

export function writePack(objects: GitObject[]): Buffer {
  const head = Buffer.alloc(12)
  head.write("PACK")
  head.writeUInt32BE(2, 4)
  head.writeUInt32BE(objects.length, 8)
  const parts = [head]
  for (const o of objects) {
    let n = o.body.length
    const bytes = [(KINDS.indexOf(o.kind) << 4) | (n & 15)]
    for (n = Math.floor(n / 16); n; n = Math.floor(n / 128)) {
      bytes[bytes.length - 1] |= 128
      bytes.push(n & 127)
    }
    parts.push(Buffer.from(bytes), deflateSync(o.body))
  }
  const all = Buffer.concat(parts)
  return Buffer.concat([all, createHash("sha1").update(all).digest()])
}

/** Reads a pack, also with its objects told as changes of others: of earlier ones, or of what `known` has. */
export function readPack(b: Buffer, known: (id: string) => GitObject | undefined): Map<string, GitObject> {
  if (b.toString("latin1", 0, 4) !== "PACK" || b.readUInt32BE(4) !== 2) throw new Error("not a pack")
  if (!createHash("sha1").update(b.subarray(0, -20)).digest().equals(b.subarray(-20))) throw new Error("the pack's sum is wrong")
  const byId = new Map<string, GitObject>()
  const byPlace = new Map<number, GitObject>()
  const late: { at: number; base: string; change: Buffer }[] = []
  const keep = (at: number, o: GitObject) => (byPlace.set(at, o), byId.set(idOf(o), o))
  let at = 12
  for (let left = b.readUInt32BE(8); left; left--) {
    const start = at
    let c = b[at++]
    const kind = (c >> 4) & 7
    while (c & 128) c = b[at++] // the size; the data says it as well
    let base: GitObject | undefined
    let baseId: string | undefined
    if (kind === 6) {
      c = b[at++]
      let back = c & 127
      while (c & 128) back = (back + 1) * 128 + ((c = b[at++]) & 127)
      base = byPlace.get(start - back)
      if (!base) throw new Error("a change of nothing")
    } else if (kind === 7) {
      baseId = b.toString("hex", at, at + 20)
      at += 20
      base = byId.get(baseId) ?? known(baseId)
    }
    const { buffer, engine } = inflateSync(b.subarray(at), { info: true } as object) as unknown as { buffer: Buffer; engine: { bytesWritten: number } }
    at += engine.bytesWritten
    if (kind < 5) keep(start, { kind: KINDS[kind]!, body: buffer })
    else if (base) keep(start, { kind: base.kind, body: change(base.body, buffer) })
    else late.push({ at: start, base: baseId!, change: buffer })
  }
  while (late.length) {
    const i = late.findIndex((x) => byId.has(x.base))
    if (i < 0) throw new Error("a change of an object nobody has")
    const [x] = late.splice(i, 1)
    const base = byId.get(x.base)!
    keep(x.at, { kind: base.kind, body: change(base.body, x.change) })
  }
  return byId
}
function change(base: Buffer, d: Buffer): Buffer {
  let at = 0
  const size = () => {
    let n = 0
    let shift = 1
    for (;;) {
      const c = d[at++]
      n += (c & 127) * shift
      shift *= 128
      if (!(c & 128)) return n
    }
  }
  if (size() !== base.length) throw new Error("a change of another object")
  const whole = size()
  const out: Buffer[] = []
  while (at < d.length) {
    const c = d[at++]
    if (c & 128) {
      let from = 0
      let n = 0
      for (let i = 0; i < 4; i++) if (c & (1 << i)) from += d[at++] * 256 ** i
      for (let i = 0; i < 3; i++) if (c & (16 << i)) n += d[at++] * 256 ** i
      out.push(base.subarray(from, from + (n || 65536)))
    } else out.push(d.subarray(at, (at += c)))
  }
  const got = Buffer.concat(out)
  if (got.length !== whole) throw new Error("a change of the wrong size")
  return got
}

// --- what objects say ------------------------------------------------------------------------------------------------

export function commit(o: { tree: string; parents?: string[]; title: string; name?: string; at?: number }): GitObject {
  const who = `${o.name ?? "Priya"} <priya@quaver.example> ${o.at ?? 1_797_152_400} +0000`
  return { kind: "commit", body: Buffer.from([`tree ${o.tree}`, ...(o.parents ?? []).map((p) => `parent ${p}`), `author ${who}`, `committer ${who}`, "", o.title, ""].join("\n")) }
}
export const readCommit = (o: GitObject): { tree: string; parents: string[]; message: string } => {
  const text = o.body.toString("utf8")
  const [head, ...rest] = text.split("\n\n")
  return { tree: /^tree (\w+)/m.exec(head)![1], parents: [...head.matchAll(/^parent (\w+)/gm)].map((m) => m[1]), message: rest.join("\n\n") }
}
export const tree = (entries: { mode: string; name: string; id: string }[]): GitObject => ({ kind: "tree", body: Buffer.concat([...entries].sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => [Buffer.from(`${e.mode} ${e.name}\0`), Buffer.from(e.id, "hex")])) })
export function readTree(o: GitObject): { mode: string; name: string; id: string }[] {
  const out = []
  for (let at = 0; at < o.body.length; ) {
    const end = o.body.indexOf(0, at)
    const [mode, ...name] = o.body.toString("utf8", at, end).split(" ")
    out.push({ mode, name: name.join(" "), id: o.body.toString("hex", end + 1, end + 21) })
    at = end + 21
  }
  return out
}
