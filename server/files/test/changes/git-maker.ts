/**
 * Repositories for the tests, written as plain files: no `git` is ever run. Only what the format's documentation says:
 * loose objects, packs (whole objects, OFS and REF deltas) with their v2 lists, the index in versions 2, 3 and 4 with its
 * extensions, refs, packed refs, worktrees. Hostile ones are made by writing what git never would.
 */
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import * as zlib from "node:zlib"

export type Kind = "blob" | "commit" | "tag" | "tree"
const KIND_NO: Record<Kind, number> = { commit: 1, tree: 2, blob: 3, tag: 4 }

export function oid(kind: Kind, data: Uint8Array): string {
  return createHash("sha1").update(`${kind} ${data.length}\0`).update(data).digest("hex")
}
export const bytes = (s: string | Uint8Array): Buffer => (typeof s === "string" ? Buffer.from(s, "utf8") : Buffer.from(s))

/** A file as a commit holds it: text or bytes, or more said. */
export type Content = string | Uint8Array | { mode: number; data: string | Uint8Array } | { mode: number; id: string }
export type Files = Record<string, Content>

export interface IndexOptions {
  version?: 2 | 3 | 4
  /** Without the working files' times and sizes, as after a fresh read-tree: every file must be compared by content. */
  noStat?: boolean
  /** The `TREE` extension: folder ("" the root) to tree id. */
  cacheTree?: Record<string, string>
  /** Raw extensions, by their four letters. */
  extensions?: { name: string; data: Uint8Array }[]
  skipWorktree?: string[]
  intentToAdd?: string[]
  /** Conflicts: path to its stages. */
  stages?: Record<string, Content[]>
  noChecksum?: boolean
}

export class GitMaker {
  readonly root: string
  readonly git: string
  /** Where `HEAD` and the index are: the repository's own folder, or a worktree's. */
  readonly own: string
  #objects = new Map<string, { kind: Kind; data: Buffer }>()
  clock = 1_760_000_000

  constructor(root: string, o: { git?: string; own?: string } = {}) {
    this.root = root
    this.git = o.git ?? path.join(root, ".git")
    this.own = o.own ?? this.git
  }

  static init(root: string, o: { branch?: string; config?: string } = {}): GitMaker {
    const g = new GitMaker(root)
    fs.mkdirSync(path.join(g.git, "objects", "pack"), { recursive: true })
    fs.mkdirSync(path.join(g.git, "refs", "heads"), { recursive: true })
    fs.writeFileSync(path.join(g.git, "HEAD"), `ref: refs/heads/${o.branch ?? "main"}\n`)
    fs.writeFileSync(path.join(g.git, "config"), `[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n${o.config ?? ""}`)
    return g
  }

  // ---- objects ----

  object(kind: Kind, data: string | Uint8Array): string {
    const d = bytes(data)
    const id = oid(kind, d)
    this.#objects.set(id, { kind, data: d })
    const file = this.looseFile(id)
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, zlib.deflateSync(Buffer.concat([Buffer.from(`${kind} ${d.length}\0`), d])))
    }
    return id
  }
  looseFile(id: string): string {
    return path.join(this.git, "objects", id.slice(0, 2), id.slice(2))
  }

  #entry(c: Content): { mode: number; id: string } {
    if (typeof c === "string" || c instanceof Uint8Array) return { mode: 0o100644, id: this.object("blob", c) }
    if ("id" in c) return { mode: c.mode, id: c.id }
    return { mode: c.mode, id: this.object("blob", c.data) }
  }

  /** Writes the trees of `files`; gives each folder's tree id, the root's under "". */
  trees(files: Files): Record<string, string> {
    const out: Record<string, string> = {}
    const build = (prefix: string, names: string[]): string => {
      const here = new Map<string, string[]>()
      for (const n of names) {
        const rest = n.slice(prefix.length)
        const slash = rest.indexOf("/")
        const key = slash < 0 ? rest : rest.slice(0, slash) + "/"
        here.set(key, [...(here.get(key) ?? []), n])
      }
      const rows: { sort: Buffer; row: Buffer }[] = []
      for (const [key, ns] of here) {
        const dir = key.endsWith("/")
        const name = dir ? key.slice(0, -1) : key
        const e = dir ? { mode: 0o40000, id: build(prefix + key, ns) } : this.#entry(files[ns[0]!]!)
        rows.push({ sort: Buffer.from(key), row: Buffer.concat([Buffer.from(`${e.mode.toString(8)} ${name}\0`), Buffer.from(e.id, "hex")]) })
      }
      rows.sort((a, b) => Buffer.compare(a.sort, b.sort))
      const id = this.object("tree", Buffer.concat(rows.map((r) => r.row)))
      out[prefix.replace(/\/$/, "")] = id
      return id
    }
    build("", Object.keys(files))
    return out
  }

  commit(files: Files, message: string, o: { parents?: string[]; at?: number; ref?: string | null; tree?: string } = {}): string {
    const tree = o.tree ?? this.trees(files)[""]!
    const at = o.at ?? (this.clock += 60)
    const parents = o.parents ?? (this.headId() ? [this.headId()!] : [])
    const body = `tree ${tree}\n${parents.map((p) => `parent ${p}\n`).join("")}author Priya <priya@quaver.example> ${at} +0000\ncommitter Priya <priya@quaver.example> ${at} +0000\n\n${message}\n`
    const id = this.object("commit", body)
    if (o.ref !== null) {
      if (o.ref) this.ref(o.ref, id)
      else this.moveHead(id)
    }
    return id
  }

  // ---- refs ----

  ref(name: string, id: string): void {
    const f = path.join(this.git, name)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, `${id}\n`)
  }
  headId(): string | undefined {
    const h = fs.readFileSync(path.join(this.own, "HEAD"), "utf8").trim()
    if (!h.startsWith("ref: ")) return h
    try {
      return fs.readFileSync(path.join(this.git, h.slice(5)), "utf8").trim()
    } catch {
      return undefined
    }
  }
  moveHead(id: string): void {
    const h = fs.readFileSync(path.join(this.own, "HEAD"), "utf8").trim()
    if (h.startsWith("ref: ")) this.ref(h.slice(5), id)
    else fs.writeFileSync(path.join(this.own, "HEAD"), `${id}\n`)
  }
  packedRefs(refs: Record<string, string>): void {
    const lines = Object.keys(refs).sort().map((r) => `${refs[r]} ${r}\n`)
    fs.writeFileSync(path.join(this.git, "packed-refs"), `# pack-refs with: peeled fully-peeled sorted \n${lines.join("")}`)
  }
  config(more: string): void {
    fs.appendFileSync(path.join(this.git, "config"), more)
  }

  // ---- the working files and the index ----

  /** Writes the files on disk as a checkout would. */
  checkout(files: Files): void {
    for (const [p, c] of Object.entries(files)) {
      const full = path.join(this.root, p)
      if (typeof c === "object" && !(c instanceof Uint8Array) && "id" in c) {
        fs.mkdirSync(full, { recursive: true })
        continue
      }
      fs.mkdirSync(path.dirname(full), { recursive: true })
      const plain = typeof c === "string" || c instanceof Uint8Array
      const data = plain ? c : c.data
      fs.rmSync(full, { force: true })
      if (!plain && c.mode === 0o120000) fs.symlinkSync(bytes(data).toString(), full)
      else fs.writeFileSync(full, data, { mode: !plain && c.mode === 0o100755 ? 0o755 : 0o644 })
    }
  }

  /** Writes the index for `files` as they stand on disk. */
  index(files: Files, o: IndexOptions = {}): void {
    const version = o.version ?? (o.skipWorktree || o.intentToAdd ? 3 : 2)
    const rows: { name: Buffer; stage: number; mode: number; id: string }[] = []
    for (const [p, c] of Object.entries(files)) rows.push({ name: Buffer.from(p), stage: 0, ...this.#entry(c) })
    for (const [p, cs] of Object.entries(o.stages ?? {})) cs.forEach((c, i) => rows.push({ name: Buffer.from(p), stage: i + 1, ...this.#entry(c) }))
    rows.sort((a, b) => Buffer.compare(a.name, b.name) || a.stage - b.stage)
    const parts: Buffer[] = []
    const head = Buffer.alloc(12)
    head.write("DIRC", 0, "latin1")
    head.writeUInt32BE(version, 4)
    head.writeUInt32BE(rows.length, 8)
    parts.push(head)
    let before: Buffer = Buffer.alloc(0)
    for (const r of rows) {
      const name = r.name.toString()
      const f = Buffer.alloc(62)
      let st: fs.BigIntStats | undefined
      if (!o.noStat && r.stage === 0) {
        try {
          st = fs.lstatSync(path.join(this.root, name), { bigint: true })
        } catch {
          // not on disk
        }
      }
      if (st) {
        f.writeUInt32BE(Number(st.ctimeNs / 1_000_000_000n), 0)
        f.writeUInt32BE(Number(st.ctimeNs % 1_000_000_000n), 4)
        f.writeUInt32BE(Number(st.mtimeNs / 1_000_000_000n), 8)
        f.writeUInt32BE(Number(st.mtimeNs % 1_000_000_000n), 12)
        f.writeUInt32BE(Number(BigInt.asUintN(32, st.dev)), 16)
        f.writeUInt32BE(Number(BigInt.asUintN(32, st.ino)), 20)
        f.writeUInt32BE(Number(BigInt.asUintN(32, st.uid)), 28)
        f.writeUInt32BE(Number(BigInt.asUintN(32, st.gid)), 32)
        f.writeUInt32BE(Number(BigInt.asUintN(32, st.size)), 36)
      }
      f.writeUInt32BE(r.mode, 24)
      Buffer.from(r.id, "hex").copy(f, 40)
      const more = (o.skipWorktree?.includes(name) ? 0x4000 : 0) | (o.intentToAdd?.includes(name) ? 0x2000 : 0)
      f.writeUInt16BE((more ? 0x4000 : 0) | (r.stage << 12) | Math.min(r.name.length, 0xfff), 60)
      const extra = Buffer.alloc(more ? 2 : 0)
      if (more) extra.writeUInt16BE(more, 0)
      if (version === 4) {
        let same = 0
        while (same < before.length && same < r.name.length && before[same] === r.name[same]) same++
        parts.push(f, extra, offsetNumber(before.length - same), r.name.subarray(same), Buffer.from([0]))
        before = r.name
      } else {
        const len = 62 + extra.length + r.name.length
        parts.push(f, extra, r.name, Buffer.alloc(8 - (len % 8)))
      }
    }
    if (o.cacheTree) parts.push(extension("TREE", cacheTree(o.cacheTree, rows.map((r) => r.name.toString()))))
    for (const e of o.extensions ?? []) parts.push(extension(e.name, e.data))
    const body = Buffer.concat(parts)
    const sum = o.noChecksum ? Buffer.alloc(20) : createHash("sha1").update(body).digest()
    fs.writeFileSync(path.join(this.own, "index"), Buffer.concat([body, sum]))
  }

  /**
   * Files, a commit of them and the index, all agreeing. The files are dated a minute back, so that nothing has to be
   * compared by content just because it was written in the index's own moment.
   */
  begin(files: Files, message = "Begin", o: IndexOptions & { at?: number } = {}): string {
    this.checkout(files)
    this.age(files)
    const id = this.commit(files, message, o.at !== undefined ? { at: o.at } : {})
    this.index(files, o)
    return id
  }
  age(files: Files, seconds = 60): void {
    const t = Date.now() / 1000 - seconds
    for (const p of Object.keys(files)) fs.lutimesSync(path.join(this.root, p), t, t)
  }

  // ---- packs ----

  /** Puts every object written so far into one pack and takes the loose ones away. `delta`: blobs as deltas of one another. */
  pack(o: { delta?: "ofs" | "ref"; only?: string[] } = {}): void {
    const list = [...this.#objects].filter(([id]) => !o.only || o.only.includes(id))
    const head = Buffer.alloc(12)
    head.write("PACK", 0, "latin1")
    head.writeUInt32BE(2, 4)
    head.writeUInt32BE(list.length, 8)
    const parts: Buffer[] = [head]
    let at = 12
    const placed: { id: string; at: number; crc: number }[] = []
    let base: { id: string; at: number; data: Buffer } | undefined
    for (const [id, { kind, data }] of list) {
      const start = at
      let row: Buffer
      if (o.delta && kind === "blob" && base) {
        const d = delta(base.data, data)
        const ref = o.delta === "ofs" ? offsetNumber(start - base.at) : Buffer.from(base.id, "hex")
        row = Buffer.concat([packHead(o.delta === "ofs" ? 6 : 7, d.length), ref, zlib.deflateSync(d)])
      } else row = Buffer.concat([packHead(KIND_NO[kind], data.length), zlib.deflateSync(data)])
      if (kind === "blob") base = { id, at: start, data }
      placed.push({ id, at: start, crc: zlib.crc32(row) })
      parts.push(row)
      at += row.length
    }
    this.writePack(Buffer.concat(parts), placed)
    for (const [id] of list) fs.rmSync(this.looseFile(id), { force: true })
  }

  writePack(body: Buffer, placed: { id: string; at: number; crc?: number }[]): string {
    const sum = createHash("sha1").update(body).digest()
    const pack = Buffer.concat([body, sum])
    const sorted = [...placed].sort((a, b) => (a.id < b.id ? -1 : 1))
    const fan = Buffer.alloc(1024)
    for (let i = 0; i < 256; i++) fan.writeUInt32BE(sorted.filter((p) => parseInt(p.id.slice(0, 2), 16) <= i).length, i * 4)
    const crc = Buffer.alloc(sorted.length * 4)
    const offs = Buffer.alloc(sorted.length * 4)
    sorted.forEach((p, i) => {
      crc.writeUInt32BE(p.crc ?? 0, i * 4)
      offs.writeUInt32BE(p.at, i * 4)
    })
    const idx = Buffer.concat([Buffer.from([0xff, 0x74, 0x4f, 0x63, 0, 0, 0, 2]), fan, Buffer.concat(sorted.map((p) => Buffer.from(p.id, "hex"))), crc, offs, sum])
    const name = path.join(this.git, "objects", "pack", `pack-${sum.toString("hex")}`)
    fs.writeFileSync(`${name}.pack`, pack)
    fs.writeFileSync(`${name}.idx`, Buffer.concat([idx, createHash("sha1").update(idx).digest()]))
    return name
  }

  // ---- worktrees ----

  worktree(folder: string, o: { name?: string; branch: string; at: string }): GitMaker {
    const own = path.join(this.git, "worktrees", o.name ?? path.basename(folder))
    fs.mkdirSync(own, { recursive: true })
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, ".git"), `gitdir: ${own}\n`)
    fs.writeFileSync(path.join(own, "gitdir"), `${path.join(folder, ".git")}\n`)
    fs.writeFileSync(path.join(own, "commondir"), "../..\n")
    fs.writeFileSync(path.join(own, "HEAD"), `ref: refs/heads/${o.branch}\n`)
    this.ref(`refs/heads/${o.branch}`, o.at)
    return new GitMaker(folder, { git: this.git, own })
  }
}

function extension(name: string, data: Uint8Array): Buffer {
  const h = Buffer.alloc(8)
  h.write(name, 0, "latin1")
  h.writeUInt32BE(data.length, 4)
  return Buffer.concat([h, data])
}

function cacheTree(ids: Record<string, string>, names: string[]): Buffer {
  const row = (dir: string): Buffer => {
    const inside = names.filter((n) => dir === "" || n.startsWith(dir + "/"))
    const subs = [...new Set(inside.map((n) => (dir === "" ? n : n.slice(dir.length + 1))).filter((n) => n.includes("/")).map((n) => n.slice(0, n.indexOf("/"))))].sort()
    const id = ids[dir]
    return Buffer.concat([
      Buffer.from(`${path.basename(dir)}\0${id ? inside.length : -1} ${subs.length}\n`), ...(id ? [Buffer.from(id, "hex")] : []),
      ...subs.map((s) => row(dir === "" ? s : `${dir}/${s}`)),
    ])
  }
  return row("")
}

/** The number written in packs before an OFS delta's base, and in index v4 before a name. */
export function offsetNumber(n: number): Buffer {
  const out = [n & 0x7f]
  while ((n = Math.floor(n / 128)) > 0) {
    n--
    out.unshift(0x80 | (n & 0x7f))
  }
  return Buffer.from(out)
}

export function packHead(type: number, size: number): Buffer {
  const out: number[] = []
  let b = (type << 4) | (size & 0x0f)
  let rest = Math.floor(size / 16)
  while (rest > 0) {
    out.push(b | 0x80)
    b = rest & 0x7f
    rest = Math.floor(rest / 128)
  }
  out.push(b)
  return Buffer.from(out)
}

/** A size as it stands at the head of a delta (gitformat-pack, "Size encoding"): seven bits a byte, the lowest first. */
export function deltaSize(n: number): Buffer {
  const out: number[] = []
  for (; n >= 128; n = Math.floor(n / 128)) out.push((n % 128) | 0x80)
  return Buffer.from([...out, n])
}

/** A delta: the same beginning, new bytes, the same end. */
export function delta(base: Buffer, to: Buffer): Buffer {
  let a = 0
  while (a < base.length && a < to.length && base[a] === to[a]) a++
  let z = 0
  while (z < base.length - a && z < to.length - a && base[base.length - 1 - z] === to[to.length - 1 - z]) z++
  const out: Buffer[] = [deltaSize(base.length), deltaSize(to.length)]
  const copy = (off: number, len: number) => {
    while (len > 0) {
      const n = Math.min(len, 0xffff)
      out.push(Buffer.from([0x80 | 0x0f | 0x30, off & 0xff, (off >> 8) & 0xff, (off >> 16) & 0xff, (off >>> 24) & 0xff, n & 0xff, (n >> 8) & 0xff]))
      off += n
      len -= n
    }
  }
  copy(0, a)
  for (let i = a; i < to.length - z; i += 127) {
    const part = to.subarray(i, Math.min(i + 127, to.length - z))
    out.push(Buffer.from([part.length]), part)
  }
  copy(base.length - z, z)
  return Buffer.concat(out)
}
