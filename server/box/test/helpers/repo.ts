/** Repositories written as plain files: no git is run. */
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { idOf, writeIndex, writeTree, type IndexRow } from "../../../files/src/work/gitwrite.ts"

type Kind = "blob" | "tree" | "commit"
function put(git: string, kind: Kind, data: Buffer): string {
  const id = idOf(kind, data)
  const at = path.join(git, "objects", id.slice(0, 2), id.slice(2))
  if (!fs.existsSync(at)) {
    fs.mkdirSync(path.dirname(at), { recursive: true })
    fs.writeFileSync(at, zlib.deflateSync(Buffer.concat([Buffer.from(`${kind} ${data.length}\0`), data])), { mode: 0o444 })
  }
  return id
}

/** The commit checked out. */
export function head(dir: string): string | undefined {
  const git = path.join(dir, ".git")
  const h = fs.readFileSync(path.join(git, "HEAD"), "utf8").trim()
  if (!h.startsWith("ref: ")) return h
  const ref = h.slice(5)
  if (fs.existsSync(path.join(git, ref))) return fs.readFileSync(path.join(git, ref), "utf8").trim()
  const packed = path.join(git, "packed-refs")
  return fs.existsSync(packed) ? fs.readFileSync(packed, "utf8").split("\n").find((l) => l.endsWith(` ${ref}`))?.slice(0, 40) : undefined
}

/** Commits everything in the folder as it is now. */
export function commit(dir: string, words: string, at = 1_797_000_000): string {
  const git = path.join(dir, ".git")
  const rows: IndexRow[] = []
  const tree = (rel: string): string => {
    const out: { mode: number; name: string; id: string }[] = []
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (rel === "" && e.name === ".git") continue
      const p = path.join(rel, e.name)
      const full = path.join(dir, p)
      const name = Buffer.from(e.name).toString("latin1")
      if (e.isDirectory()) out.push({ mode: 0o040000, name, id: tree(p) })
      else {
        const mode = e.isSymbolicLink() ? 0o120000 : fs.statSync(full).mode & 0o100 ? 0o100755 : 0o100644
        const id = put(git, "blob", e.isSymbolicLink() ? Buffer.from(fs.readlinkSync(full)) : fs.readFileSync(full))
        out.push({ mode, name, id })
        rows.push({ path: Buffer.from(p).toString("latin1"), mode, id, st: fs.lstatSync(full, { bigint: true }) })
      }
    }
    return put(git, "tree", writeTree(out as never))
  }
  const top = tree("")
  const parent = head(dir)
  const who = `Priya <priya@example.org> ${at} +0000`
  const id = put(git, "commit", Buffer.from(`tree ${top}\n${parent ? `parent ${parent}\n` : ""}author ${who}\ncommitter ${who}\n\n${words}\n`))
  const h = fs.readFileSync(path.join(git, "HEAD"), "utf8").trim()
  const ref = h.startsWith("ref: ") ? path.join(git, h.slice(5)) : path.join(git, "HEAD")
  fs.mkdirSync(path.dirname(ref), { recursive: true })
  fs.writeFileSync(ref, `${id}\n`)
  fs.writeFileSync(path.join(git, "index"), writeIndex(rows))
  return id
}

export type Files = Record<string, string | null | { link: string } | { exec: string }>
/** Writes files (null: takes one away) below a folder. */
export function lay(dir: string, files: Files): void {
  for (const [p, v] of Object.entries(files)) {
    const f = path.join(dir, p)
    if (v === null || typeof v === "object") fs.rmSync(f, { recursive: true, force: true })
    if (v === null) continue
    fs.mkdirSync(path.dirname(f), { recursive: true })
    if (typeof v === "string") fs.writeFileSync(f, v)
    else if ("link" in v) fs.symlinkSync(v.link, f)
    else fs.writeFileSync(f, v.exec, { mode: 0o755 })
  }
}
export function repository(dir: string, files: Files): string {
  fs.mkdirSync(path.join(dir, ".git", "objects"), { recursive: true })
  fs.mkdirSync(path.join(dir, ".git", "hooks"), { recursive: true })
  fs.writeFileSync(path.join(dir, ".git", "HEAD"), "ref: refs/heads/main\n")
  fs.writeFileSync(path.join(dir, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n")
  lay(dir, files)
  return commit(dir, "Begin")
}

/** Everything below a folder: each file's words, each link's target; `.git` too unless left out. */
export function all(dir: string, git = false): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (rel: string): void => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (rel === "" && e.name === ".git" && !git) continue
      const p = path.join(rel, e.name)
      const f = path.join(dir, p)
      if (e.isDirectory()) walk(p)
      else out[p] = e.isSymbolicLink() ? `-> ${fs.readlinkSync(f)}` : `${fs.statSync(f).mode & 0o100 ? "x " : ""}${fs.readFileSync(f, "utf8")}`
    }
  }
  walk("")
  return out
}
