/**
 * Writing git's own files (DESIGN §10.3): objects, folders of objects as one pack, the index, and the checks git
 * makes of what it is given. No git is started. What comes from a copy is checked as strictly as `git fsck --strict`
 * would, before any of it is put into the person's repository: a session could have written anything.
 */
import { createHash, type Hash } from "node:crypto"
import type * as fs from "node:fs"
import * as zlib from "node:zlib"
import { Stop } from "../changes/disk.ts"
import { FOLDER, LINK, readTree, SUBMODULE, type ObjectKind, type TreeEntry } from "../changes/objects.ts"
import { readConfig } from "../changes/repo.ts"
import { WORK } from "../values.ts"
import { randomWord, writeAll, type Hands } from "./hands.ts"

/** Git itself would call it broken, or it is made to mislead whoever checks it out. */
export class Unsound extends Error {
  constructor() {
    super("unsound")
    this.name = "Unsound"
  }
}

export const idOf = (kind: ObjectKind, data: Uint8Array): string => createHash("sha1").update(`${kind} ${data.length}\0`).update(data).digest("hex")

// ---- folders ----

const nameKey = (e: TreeEntry): Buffer => Buffer.from(e.mode === FOLDER ? `${e.name}/` : e.name, "latin1")

export function writeTree(rows: TreeEntry[]): Buffer {
  const sorted = rows.map((e) => ({ e, key: nameKey(e) })).sort((a, b) => Buffer.compare(a.key, b.key))
  return Buffer.concat(sorted.flatMap(({ e }) => [Buffer.from(`${e.mode.toString(8)} ${e.name}\0`, "latin1"), Buffer.from(e.id, "hex")]))
}

/** Characters some disks pass over in a name, so that `.g<one of them>it` is `.git` there. */
const PASSED_OVER = /[\u200c-\u200f\u202a-\u202e\u2060-\u2064\u206a-\u206f\ufeff]/g
const looksLike = (raw: string, name: string, short: string): boolean => {
  const n = Buffer.from(raw, "latin1").toString("utf8").replace(PASSED_OVER, "").toLowerCase()
  const head = n.split(/[:\\]/)[0]!.replace(/[ .]+$/, "")
  return head === name || new RegExp(`^${short}~[1-9]$`).test(head)
}
export const isGitsOwn = (raw: string): boolean => looksLike(raw, ".git", "git")
export const isModules = (raw: string): boolean => looksLike(raw, ".gitmodules", "gitmod")

const MODES = new Set([FOLDER, 0o100644, 0o100755, LINK, SUBMODULE])

/** A folder as git writes one: known kinds, in order, each name once, none of them git's own. */
export function checkTree(data: Buffer): TreeEntry[] {
  let rows: TreeEntry[]
  try {
    rows = readTree(data)
  } catch {
    throw new Unsound()
  }
  const names = new Set<string>()
  let before: Buffer | undefined
  for (const e of rows) {
    const key = nameKey(e)
    if (!MODES.has(e.mode) || names.has(e.name) || isGitsOwn(e.name) || /^0+$/.test(e.id)) throw new Unsound()
    if (e.mode === LINK && isModules(e.name)) throw new Unsound()
    if (before && Buffer.compare(before, key) >= 0) throw new Unsound()
    names.add(e.name)
    before = key
  }
  if (!writeTree(rows).equals(data)) throw new Unsound() // a mode written another way
  return rows
}

/** `.gitmodules` that would make git run something or write elsewhere when submodules are fetched. */
export function checkModules(name: string, data: Buffer): void {
  if (!isModules(name)) return
  for (const [k, v] of readConfig(data.toString("latin1"))) {
    const m = /^submodule\.(.*)\.([a-z0-9-]+)$/.exec(k)
    if (!m) continue
    if (m[1]!.split(/[/\\]/).includes("..")) throw new Unsound()
    if ((m[2] === "url" || m[2] === "path") && v.startsWith("-")) throw new Unsound()
    if (m[2] === "url" && /[\r\n]|%0a/i.test(v)) throw new Unsound()
    if (m[2] === "update" && v.startsWith("!")) throw new Unsound()
  }
}

// ---- commits ----

const PERSON = /^(author|committer) (?:[^<>\n]* )?<[^<>\n]*> (?:0|[1-9]\d{0,14}) [+-]\d{4}$/

/** A commit's lines before its message, each with what it goes on with; and the message, from its empty line on. */
function split(data: Buffer): { lines: string[]; rest: Buffer } {
  const end = data.indexOf("\n\n")
  const head = data.toString("latin1", 0, end < 0 ? data.length : end).replace(/\n$/, "")
  const lines: string[] = []
  for (const l of head.split("\n")) {
    if (l.startsWith(" ") && lines.length > 0) lines[lines.length - 1] += `\n${l}`
    else lines.push(l)
  }
  return { lines, rest: end < 0 ? Buffer.from("\n") : data.subarray(end + 1) }
}

export function checkCommit(data: Buffer): { tree: string; parents: string[] } {
  if (data.includes(0)) throw new Unsound()
  const { lines } = split(data)
  let i = 0
  const tree = /^tree ([0-9a-f]{40})$/.exec(lines[i++] ?? "")?.[1]
  const parents: string[] = []
  for (let m; (m = /^parent ([0-9a-f]{40})$/.exec(lines[i] ?? "")); i++) parents.push(m[1]!)
  const author = PERSON.exec(lines[i++] ?? "")?.[1]
  const committer = PERSON.exec(lines[i++] ?? "")?.[1]
  if (tree === undefined || author !== "author" || committer !== "committer") throw new Unsound()
  for (; i < lines.length; i++) if (!/^[a-z][a-z0-9-]*( |$)/.test(lines[i]!) || /^(tree|parent|author|committer) /.test(lines[i]!)) throw new Unsound()
  return { tree, parents }
}

/** The same commit over another folder or other parents: who and when and its words stay, a signature can't. */
export function remakeCommit(data: Buffer, tree: string, parents: string[]): Buffer {
  const { lines, rest } = split(data)
  const kept = lines.filter((l) => !/^(tree|parent|gpgsig|gpgsig-sha256|mergetag)( |$)/.test(l))
  return Buffer.concat([Buffer.from([`tree ${tree}`, ...parents.map((p) => `parent ${p}`), ...kept].join("\n") + "\n", "latin1"), rest])
}

/**
 * A commit's words as a person reads them, and whose names stand on it. `whole`: nothing else is said in it, so
 * that whoever read this has seen all there is: no other lines in its head (a signature is one: nobody can read it), and
 * every byte is a letter.
 */
export function wordsOf(data: Buffer): { message: string; people: string[]; whole: boolean } {
  const { lines, rest } = split(data)
  const more = lines.filter((l) => !/^(tree|parent|author|committer) /.test(l))
  const message = rest.toString("utf8").replace(/^\n/, "").replace(/\n+$/, "")
  const people = lines.flatMap((l) => /^(?:author|committer) (.*>)/s.exec(l)?.[1] ?? []).map((p) => Buffer.from(p, "latin1").toString("utf8").trim())
  const letters = Buffer.from(rest.toString("utf8")).equals(rest) && lines.every((l) => Buffer.from(Buffer.from(l, "latin1").toString("utf8")).equals(Buffer.from(l, "latin1")))
  return { message, people: [...new Set(people)], whole: letters && more.every((l) => /^encoding utf-?8$/i.test(l)) }
}

/** Exactly these words, on one parent. Without a name "Nebrio" stands there. */
export function wordedCommit(tree: string, parent: string, words: { title: string; text: string; author?: { name: string; email: string } }, atMs: number): Buffer {
  const { title, text, author } = words
  // As git itself does it: what would end a name or a line isn't in one.
  const name = (author?.name ?? "").replace(/[<>\u0000-\u001f\u007f]/g, "").trim()
  const email = (author?.email ?? "").replace(/[<>\s\u0000-\u001f\u007f]/g, "")
  const who = `${name === "" ? "Nebrio <>" : `${name} <${email}>`} ${Math.floor(atMs / 1000)} +0000`
  const message = text === "" ? title : `${title}\n\n${text}`
  return Buffer.from(`tree ${tree}\nparent ${parent}\nauthor ${who}\ncommitter ${who}\n\n${message}${message.endsWith("\n") ? "" : "\n"}`)
}
/** Words a commit can hold as they are. */
export const canBeSaid = (title: string, text: string): boolean => title.trim() !== "" && !/[\r\n\0\u0085\u2028\u2029]/.test(title) && !text.includes("\0") && title.isWellFormed() && text.isWellFormed()

/** The commit for what wasn't committed. Its author has no address and isn't the person. */
export function extraCommit(tree: string, parent: string, atMs: number): Buffer {
  const who = `Isolated session <> ${Math.floor(atMs / 1000)} +0000`
  return Buffer.from(`tree ${tree}\nparent ${parent}\nauthor ${who}\ncommitter ${who}\n\nWhat the isolated session had not committed\n`)
}

// ---- names of branches ----

/** `git check-ref-format --branch`: whether git takes it as a branch's name. */
export function goodBranch(name: string): boolean {
  if (name === "" || Buffer.byteLength(name) > WORK.branch || name.startsWith("-") || name === "HEAD" || name === "@") return false
  if (/[\u0000-\u0020\u007f~^:?*[\\]/.test(name) || name.includes("..") || name.includes("@{") || name.endsWith(".")) return false
  return name.split("/").every((p) => p !== "" && !p.startsWith(".") && !p.endsWith(".lock"))
}

// ---- objects one by one ----

/** Puts objects into a repository's own folder: each beside its place first, then there whole. What is there stays. */
export class LooseObjects {
  readonly #hands: Hands
  readonly #has: (id: string) => boolean
  readonly written = new Set<string>()

  /** `hands`: at the folder that holds `objects`. */
  constructor(hands: Hands, has: (id: string) => boolean) {
    this.#hands = hands
    this.#has = has
  }
  has(id: string): boolean {
    return this.written.has(id) || this.#has(id)
  }
  put(kind: ObjectKind, data: Buffer): string {
    const id = idOf(kind, data)
    if (this.has(id)) return id
    const packed = zlib.deflateSync(Buffer.concat([Buffer.from(`${kind} ${data.length}\0`), data]), { level: data.length > 1024 * 1024 ? 1 : 6 })
    this.#hands.in(`objects/${id.slice(0, 2)}`, 0o777, (h) => {
      const beside = `tmp_obj_${randomWord()}`
      try {
        h.create(beside, 0o444, (fd) => writeAll(fd, packed))
        if (!h.place(beside, id.slice(2))) h.unlink(beside)
        h.sync()
      } catch (e) {
        try {
          h.unlink(beside)
        } catch {
          // it never came to be
        }
        throw e
      }
    })
    this.written.add(id)
    return id
  }
}

// ---- many objects as one pack ----

const KIND_NO: Record<ObjectKind, number> = { commit: 1, tree: 2, blob: 3, tag: 4 }

/** Writes a pack as it goes and its list at the end. How many come must be known before the first. */
export class PackWriter {
  readonly #fd: number
  readonly #sum: Hash = createHash("sha1")
  readonly #rows: { id: string; at: number; crc: number }[] = []
  readonly #count: number
  bytes = 0

  constructor(fd: number, count: number) {
    this.#fd = fd
    this.#count = count
    const head = Buffer.alloc(12)
    head.write("PACK", 0, "latin1")
    head.writeUInt32BE(2, 4)
    head.writeUInt32BE(count, 8)
    this.#put(head)
  }
  #put(b: Buffer): void {
    writeAll(this.#fd, b)
    this.#sum.update(b)
    this.bytes += b.length
  }
  add(id: string, kind: ObjectKind, data: Buffer): void {
    const head: number[] = []
    let b = (KIND_NO[kind] << 4) | (data.length & 15)
    for (let rest = Math.floor(data.length / 16); rest > 0; rest = Math.floor(rest / 128)) {
      head.push(b | 0x80)
      b = rest & 0x7f
    }
    head.push(b)
    const row = Buffer.concat([Buffer.from(head), zlib.deflateSync(data, { level: 1 })])
    this.#rows.push({ id, at: this.bytes, crc: zlib.crc32(row) })
    this.#put(row)
  }
  /** Ends the pack; gives its name's middle and the list that goes beside it. */
  end(): { name: string; list: Buffer } {
    if (this.#rows.length !== this.#count) throw new Stop("repository_unsupported")
    const sum = this.#sum.digest()
    writeAll(this.#fd, sum)
    this.bytes += sum.length
    const rows = this.#rows.sort((a, b) => (a.id < b.id ? -1 : 1))
    const fan = Buffer.alloc(1024)
    const first = new Uint32Array(256)
    for (const r of rows) first[parseInt(r.id.slice(0, 2), 16)]!++
    for (let i = 0, n = 0; i < 256; i++) fan.writeUInt32BE((n += first[i]!), i * 4)
    const crc = Buffer.alloc(rows.length * 4)
    const near = Buffer.alloc(rows.length * 4)
    const far: Buffer[] = []
    rows.forEach((r, i) => {
      crc.writeUInt32BE(r.crc, i * 4)
      if (r.at < 0x80000000) near.writeUInt32BE(r.at, i * 4)
      else {
        near.writeUInt32BE(0x80000000 + far.length, i * 4)
        const f = Buffer.alloc(8)
        f.writeBigUInt64BE(BigInt(r.at))
        far.push(f)
      }
    })
    const list = Buffer.concat([Buffer.from([0xff, 0x74, 0x4f, 0x63, 0, 0, 0, 2]), fan, Buffer.from(rows.map((r) => r.id).join(""), "hex"), crc, near, ...far, sum])
    return { name: sum.toString("hex"), list: Buffer.concat([list, createHash("sha1").update(list).digest()]) }
  }
}

// ---- the index ----

export interface IndexRow {
  path: string
  mode: number
  id: string
  st?: fs.BigIntStats
}

/** Version 2, with each file's times and size, so that whoever looks next needn't read them all. */
export function writeIndex(rows: IndexRow[]): Buffer {
  const parts: Buffer[] = []
  const head = Buffer.alloc(12)
  head.write("DIRC", 0, "latin1")
  head.writeUInt32BE(2, 4)
  head.writeUInt32BE(rows.length, 8)
  parts.push(head)
  const low = (n: bigint): number => Number(BigInt.asUintN(32, n))
  for (const r of [...rows].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const len = 62 + r.path.length
    const f = Buffer.alloc((len + 8) & ~7)
    if (r.st) {
      const s = r.st
      const n = [s.ctimeNs / 1_000_000_000n, s.ctimeNs % 1_000_000_000n, s.mtimeNs / 1_000_000_000n, s.mtimeNs % 1_000_000_000n, s.dev, s.ino]
      n.forEach((x, i) => f.writeUInt32BE(low(x), i * 4))
      f.writeUInt32BE(low(s.uid), 28)
      f.writeUInt32BE(low(s.gid), 32)
      f.writeUInt32BE(low(s.size), 36)
    }
    f.writeUInt32BE(r.mode, 24)
    f.write(r.id, 40, "hex")
    f.writeUInt16BE(Math.min(r.path.length, 0xfff), 60)
    f.write(r.path, 62, "latin1")
    parts.push(f)
  }
  const body = Buffer.concat(parts)
  return Buffer.concat([body, createHash("sha1").update(body).digest()])
}

