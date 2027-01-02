/** A small git repository written as plain files: no program is run for it. */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { deflateSync } from "node:zlib"

/** One commit with these files at the top, `main` checked out, nothing changed since. */
export function makeRepo(dir: string, files: Record<string, string>): void {
  const git = path.join(dir, ".git")
  for (const d of ["info", "objects", "refs/heads", "refs/tags"]) fs.mkdirSync(path.join(git, d), { recursive: true })
  const put = (kind: string, data: Buffer): string => {
    const all = Buffer.concat([Buffer.from(`${kind} ${data.length}\0`), data])
    const id = createHash("sha1").update(all).digest("hex")
    fs.mkdirSync(path.join(git, "objects", id.slice(0, 2)), { recursive: true })
    fs.writeFileSync(path.join(git, "objects", id.slice(0, 2), id.slice(2)), deflateSync(all), { mode: 0o444 })
    return id
  }
  const names = Object.keys(files).sort()
  const rows = names.map((n) => {
    fs.writeFileSync(path.join(dir, n), files[n]!)
    return { n, id: put("blob", Buffer.from(files[n]!)) }
  })
  const tree = put("tree", Buffer.concat(rows.map((r) => Buffer.concat([Buffer.from(`100644 ${r.n}\0`), Buffer.from(r.id, "hex")]))))
  const who = "Priya <priya@quaver.example> 1760000000 +0000"
  const commit = put("commit", Buffer.from(`tree ${tree}\nauthor ${who}\ncommitter ${who}\n\none\n`))
  fs.writeFileSync(path.join(git, "HEAD"), "ref: refs/heads/main\n")
  fs.writeFileSync(path.join(git, "refs", "heads", "main"), `${commit}\n`)
  fs.writeFileSync(path.join(git, "config"), "[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n")
  // The index, version 2: one row per file, the times and sizes as they are now.
  const parts = rows.map((r) => {
    const s = fs.statSync(path.join(dir, r.n))
    const b = Buffer.alloc(62)
    const secs = [Math.floor(s.ctimeMs / 1000), 0, Math.floor(s.mtimeMs / 1000), 0, s.dev, s.ino, 0o100644, s.uid, s.gid, s.size]
    secs.forEach((v, i) => b.writeUInt32BE(v % 2 ** 32, i * 4))
    Buffer.from(r.id, "hex").copy(b, 40)
    b.writeUInt16BE(Buffer.byteLength(r.n), 60)
    const row = Buffer.concat([b, Buffer.from(r.n)])
    return Buffer.concat([row, Buffer.alloc(8 - (row.length % 8))])
  })
  const head = Buffer.alloc(12)
  head.write("DIRC")
  head.writeUInt32BE(2, 4)
  head.writeUInt32BE(rows.length, 8)
  const body = Buffer.concat([head, ...parts])
  fs.writeFileSync(path.join(git, "index"), Buffer.concat([body, createHash("sha1").update(body).digest()]))
}
