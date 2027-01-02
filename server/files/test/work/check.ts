/**
 * What `git fsck --strict` and `git apply` would say, written for the tests from the formats' documentation alone: nothing
 * of `src/` is used, so a mistake there isn't repeated here. Real git does the same in `real-git.test.ts` where it may run.
 */
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import * as zlib from "node:zlib"

const sha1 = (...b: Uint8Array[]): string => b.reduce((h, x) => h.update(x), createHash("sha1")).digest("hex")
const KINDS = ["", "commit", "tree", "blob", "tag"]

export interface Obj {
  kind: string
  data: Buffer
}

/** Every object of a repository, each checked against its id; packs against their own sums and lists. */
export function objectsOf(git: string): Map<string, Obj> {
  const out = new Map<string, Obj>()
  const add = (id: string, kind: string, data: Buffer): void => {
    if (sha1(Buffer.from(`${kind} ${data.length}\0`), data) !== id) throw new Error(`object ${id} isn't what it says`)
    out.set(id, { kind, data })
  }
  for (const d of fs.readdirSync(path.join(git, "objects"))) {
    if (!/^[0-9a-f]{2}$/.test(d)) continue
    for (const f of fs.readdirSync(path.join(git, "objects", d))) {
      if (!/^[0-9a-f]{38}$/.test(f)) throw new Error(`left lying: objects/${d}/${f}`)
      const all = zlib.inflateSync(fs.readFileSync(path.join(git, "objects", d, f)))
      const nul = all.indexOf(0)
      const [kind, size] = all.toString("latin1", 0, nul).split(" ")
      if (Number(size) !== all.length - nul - 1) throw new Error("a loose object's size is wrong")
      add(d + f, kind!, all.subarray(nul + 1))
    }
  }
  for (const f of fs.readdirSync(path.join(git, "objects", "pack"))) {
    if (!f.endsWith(".pack")) {
      if (!/^pack-[0-9a-f]{40}\.idx$/.test(f)) throw new Error(`left lying: ${f}`)
      continue
    }
    const pack = fs.readFileSync(path.join(git, "objects", "pack", f))
    const idx = fs.readFileSync(path.join(git, "objects", "pack", f.replace(/pack$/, "idx")))
    const sum = pack.subarray(-20).toString("hex")
    if (sha1(pack.subarray(0, -20)) !== sum || f !== `pack-${sum}.pack`) throw new Error("a pack's sum is wrong")
    if (sha1(idx.subarray(0, -20)) !== idx.subarray(-20).toString("hex") || idx.subarray(-40, -20).toString("hex") !== sum) throw new Error("a list's sum is wrong")
    if (pack.toString("latin1", 0, 4) !== "PACK" || pack.readUInt32BE(4) !== 2) throw new Error("no pack")
    const n = pack.readUInt32BE(8)
    if (idx.readUInt32BE(8 + 255 * 4) !== n) throw new Error("the list has another count")
    const ids = Array.from({ length: n }, (_, i) => idx.subarray(1032 + i * 20, 1052 + i * 20).toString("hex"))
    ids.forEach((id, i) => {
      if (i > 0 && ids[i - 1]! >= id) throw new Error("the list isn't in order")
      const first = parseInt(id.slice(0, 2), 16)
      if (!(i < idx.readUInt32BE(8 + first * 4) && (first === 0 || i >= idx.readUInt32BE(8 + (first - 1) * 4)))) throw new Error("the fan is wrong")
    })
    const at = ids.map((id, i) => ({ id, crc: idx.readUInt32BE(1032 + n * 20 + i * 4), at: idx.readUInt32BE(1032 + n * 24 + i * 4) })).sort((a, b) => a.at - b.at)
    at.forEach((e, i) => {
      const row = pack.subarray(e.at, at[i + 1]?.at ?? pack.length - 20)
      if (zlib.crc32(row) !== e.crc) throw new Error("a sum in the list is wrong")
      let k = 0
      let c = row[k++]!
      const kind = KINDS[(c >> 4) & 7]
      let size = c & 15
      for (let m = 16; c & 0x80; m *= 128) size += ((c = row[k++]!) & 0x7f) * m
      if (!kind) throw new Error("a kind of entry this doesn't know")
      const data = zlib.inflateSync(row.subarray(k))
      if (data.length !== size) throw new Error("an entry's size is wrong")
      add(e.id, kind, data)
    })
  }
  return out
}

export interface Row {
  mode: string
  name: string
  id: string
}
export function treeRows(data: Buffer): Row[] {
  const out: Row[] = []
  for (let i = 0; i < data.length; ) {
    const nul = data.indexOf(0, i)
    const [mode, ...name] = data.toString("latin1", i, nul).split(" ")
    out.push({ mode: mode!, name: name.join(" "), id: data.subarray(nul + 1, nul + 21).toString("hex") })
    i = nul + 21
  }
  return out
}

const refsOf = (git: string): Record<string, string> => {
  const out: Record<string, string> = {}
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(path.join(git, d), { withFileTypes: true })) {
      const p = `${d}/${e.name}`
      if (e.isDirectory()) walk(p)
      else out[p] = fs.readFileSync(path.join(git, p), "latin1").trim()
    }
  }
  walk("refs")
  return out
}

/** Throws at the first thing git would call broken. Gives every reference. */
export function fsck(git: string): Record<string, string> {
  const all = objectsOf(git)
  const refs = refsOf(git)
  const shallow = new Set(fs.existsSync(path.join(git, "shallow")) ? fs.readFileSync(path.join(git, "shallow"), "latin1").trim().split("\n") : [])
  const seen = new Set<string>()
  const need = (id: string, kind: string): Buffer => {
    const o = all.get(id)
    if (!o || o.kind !== kind) throw new Error(`missing ${kind} ${id}`)
    return o.data
  }
  const tree = (id: string): void => {
    if (seen.has(id)) return
    seen.add(id)
    const rows = treeRows(need(id, "tree"))
    const key = (r: Row): Buffer => Buffer.from(r.mode === "40000" ? `${r.name}/` : r.name, "latin1")
    rows.forEach((r, i) => {
      if (!["100644", "100755", "120000", "160000", "40000"].includes(r.mode)) throw new Error(`mode ${r.mode}`)
      if (r.name === "" || r.name.includes("/") || r.name === "." || r.name === ".." || r.name.toLowerCase() === ".git") throw new Error(`name ${r.name}`)
      if (i > 0 && Buffer.compare(key(rows[i - 1]!), key(r)) >= 0) throw new Error("a tree isn't in order")
      if (r.mode === "40000") tree(r.id)
      else if (r.mode !== "160000") need(r.id, "blob")
    })
  }
  const commit = (id: string): void => {
    if (seen.has(id)) return
    seen.add(id)
    const text = need(id, "commit").toString("latin1")
    const m = /^tree ([0-9a-f]{40})\n((?:parent [0-9a-f]{40}\n)*)author ([^<>\n]*) <([^<>\n]*)> \d+ [+-]\d{4}\ncommitter ([^<>\n]*) <([^<>\n]*)> \d+ [+-]\d{4}\n((?:[a-z].*\n(?: .*\n)*)*)\n/.exec(text)
    if (!m) throw new Error(`a commit git wouldn't read: ${text}`)
    tree(m[1]!)
    if (!shallow.has(id)) for (const p of m[2]!.match(/[0-9a-f]{40}/g) ?? []) commit(p)
  }
  const head = fs.readFileSync(path.join(git, "HEAD"), "latin1").trim()
  for (const id of [...Object.values(refs), ...(head.startsWith("ref: ") ? [] : [head])]) commit(id)
  return refs
}

/** All files of a commit: mode and contents, by path. */
export function filesOf(git: string, id: string): Record<string, string> {
  const all = objectsOf(git)
  const out: Record<string, string> = {}
  const walk = (t: string, dir: string): void => {
    for (const r of treeRows(all.get(t)!.data)) {
      if (r.mode === "40000") walk(r.id, `${dir}${r.name}/`)
      else out[Buffer.from(dir + r.name, "latin1").toString()] = `${r.mode} ${r.mode === "160000" ? r.id : all.get(r.id)!.data.toString()}`
    }
  }
  walk(all.get(id)!.data.toString("latin1", 5, 45), "")
  return out
}

// ---------------------------------------------------------------------------------------------------------------------

const LETTERS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~"

function unquote(s: string): string {
  if (!s.startsWith('"')) return s.replace(/\t$/, "")
  const plain: Record<string, string> = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" }
  return s.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, c: string) => (c.length === 3 ? String.fromCharCode(parseInt(c, 8)) : (plain[c] ?? c)))
}

/** Applies a patch to files on the disk as `git apply` does: every line of what was there must fit exactly. */
export function apply(root: string, patch: Buffer): void {
  const lines = patch.toString("latin1").split("\n")
  if (lines.pop() !== "") throw new Error("the patch's last line has no end")
  const at = (p: string): Buffer => Buffer.from(path.join(root, "x").slice(0, -1) + p, "latin1")
  let i = 0
  const next = (): string => {
    if (i >= lines.length) throw new Error("the patch ends too early")
    return lines[i++]!
  }
  while (i < lines.length) {
    const first = next()
    const name = /^diff --git ("a\/(?:[^"\\]|\\.)*"|a\/.*) ("b\/(?:[^"\\]|\\.)*"|b\/.*)$/.exec(first)
    if (!name) throw new Error(`not a file's beginning: ${first}`)
    // With spaces in it only the half of the line can tell: both sides are the same name.
    const both = first.slice(11)
    const a = name[1]!.startsWith('"') ? unquote(name[1]!) : both.slice(0, (both.length - 1) / 2)
    const p = a.slice(2)
    let made = false
    let gone = false
    let mode: string | undefined
    let ids: RegExpExecArray | null = null
    for (; i < lines.length && !/^(diff --git|--- |GIT binary)/.test(lines[i]!); i++) {
      const l = lines[i]!
      let m
      if ((m = /^new file mode (\d{6})$/.exec(l))) (made = true), (mode = m[1])
      else if (/^deleted file mode \d{6}$/.test(l)) gone = true
      else if ((m = /^new mode (\d{6})$/.exec(l))) mode = m[1]
      else if ((m = /^index ([0-9a-f]{40})\.\.([0-9a-f]{40})( (\d{6}))?$/.exec(l))) ids = m
      else if (!/^old mode \d{6}$/.test(l)) throw new Error(`a line git doesn't know: ${l}`)
    }
    const st = fs.lstatSync(at(p), { throwIfNoEntry: false })
    if (made === (st !== undefined)) throw new Error(`${p}: ${made ? "is there already" : "isn't there"}`)
    const isLink = st?.isSymbolicLink() === true
    const was = !st ? Buffer.alloc(0) : isLink ? fs.readlinkSync(at(p), { encoding: "buffer" }) : fs.readFileSync(at(p))
    const id = (b: Buffer): string => sha1(Buffer.from(`blob ${b.length}\0`), b)
    if (ids && !made && ids[1] !== id(was)) throw new Error(`${p}: isn't what the patch was made against`)
    let now: Buffer = was
    if (lines[i]?.startsWith("GIT binary")) {
      i++
      const part = (): Buffer => {
        const size = Number(/^literal (\d+)$/.exec(next())![1])
        const out: Buffer[] = []
        for (let l; (l = next()) !== ""; ) {
          const c = l.charCodeAt(0)
          const n = c <= 90 ? c - 64 : c - 96 + 26
          const b = Buffer.alloc(((l.length - 1) / 5) * 4)
          for (let g = 0; g * 5 < l.length - 1; g++) {
            let v = 0
            for (let k = 0; k < 5; k++) v = v * 85 + LETTERS.indexOf(l[1 + g * 5 + k]!)
            b.writeUInt32BE(v, g * 4)
          }
          out.push(b.subarray(0, n))
        }
        const b = zlib.inflateSync(Buffer.concat(out))
        if (b.length !== size) throw new Error("a binary part's size is wrong")
        return b
      }
      now = part()
      if (!part().equals(was)) throw new Error("the way back isn't what was there")
    } else if (lines[i]?.startsWith("--- ")) {
      const from = unquote(next().slice(4))
      const to = unquote(next().slice(4))
      if (from !== (made ? "/dev/null" : `a/${p}`) || to !== (gone ? "/dev/null" : `b/${p}`)) throw new Error(`names: ${from} ${to}`)
      const old = was.toString("latin1").split(/(?<=\n)/).filter((x) => x !== "")
      const out: string[] = []
      let o = 0
      for (let m; i < lines.length && (m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i]!)); ) {
        i++
        let [nA, nB] = [Number(m[2] ?? 1), Number(m[4] ?? 1)]
        const start = nA > 0 ? Number(m[1]) - 1 : Number(m[1])
        while (o < start) out.push(old[o++]!)
        if (out.length !== (nB > 0 ? Number(m[3]) - 1 : Number(m[3]))) throw new Error("a hunk begins elsewhere than it says")
        while (nA > 0 || nB > 0) {
          const l = next()
          let text = `${l.slice(1)}\n`
          if (lines[i]?.startsWith("\\ ")) (text = l.slice(1)), i++
          if (l[0] !== "+") {
            if (old[o++] !== text) throw new Error(`${p}: line ${o} isn't what the patch says`)
            nA--
          }
          if (l[0] !== "-") {
            out.push(text)
            nB--
          }
          if (!" +-".includes(l[0] ?? "?")) throw new Error(`a line of no kind: ${l}`)
        }
      }
      while (o < old.length) out.push(old[o++]!)
      now = Buffer.from(out.join(""), "latin1")
    }
    if (ids && !gone && ids[2] !== id(now)) throw new Error(`${p}: became something else than the patch says`)
    if (gone) {
      if (now.length !== 0) throw new Error(`${p}: taken away with something in it`)
      fs.unlinkSync(at(p))
      continue
    }
    const link = mode !== undefined ? mode === "120000" : isLink
    fs.mkdirSync(path.dirname(at(p).toString("latin1")), { recursive: true })
    fs.rmSync(at(p), { force: true })
    if (link) fs.symlinkSync(now, at(p))
    else {
      const exec = mode !== undefined ? mode === "100755" : ((st?.mode ?? 0) & 0o100) !== 0
      fs.writeFileSync(at(p), now)
      fs.chmodSync(at(p), exec ? 0o755 : 0o644)
    }
  }
}
