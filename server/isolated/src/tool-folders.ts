/**
 * Unpacked packages in an ended copy (DESIGN §10.18): `node_modules`, `.venv` and `target` beside a lock file are no
 * work, and come again. One is taken out only when all of it holds: it is a plain folder beside a plain lock file; the tool's
 * own mark lies in it; the project itself ignored it in the commit the copy began at, and had nothing there; and nothing the
 * session changed lies in it. Whether the work is back is the same before and after.
 */
import fs from "node:fs"
import path from "node:path"
import { Budget, Place } from "../../files/src/changes/disk.ts"
import { ignored, readIgnore, type Rules } from "../../files/src/changes/ignore.ts"
import { ObjectCache, FOLDER, readTree } from "../../files/src/changes/objects.ts"
import { findRepository, Repository } from "../../files/src/changes/repo.ts"
import { type Copies, type CopyWork } from "./copies.ts"
import { plainDir } from "../../box/src/small-files.ts"

/** The lock files whose packages the server keeps, and the folder their tools unpack into. */
const LOCKS: Record<string, string> = {
  "package-lock.json": "node_modules", "pnpm-lock.yaml": "node_modules", "yarn.lock": "node_modules", "uv.lock": ".venv", "poetry.lock": ".venv", "requirements.txt": ".venv", "Cargo.lock": "target",
}
/** What the tools themselves leave at the top of theirs. */
const MARKS: Record<string, string[]> = {
  node_modules: [".package-lock.json", ".modules.yaml", ".yarn-integrity", ".yarn-state.yml"], ".venv": ["pyvenv.cfg"], target: ["CACHEDIR.TAG", ".rustc_info.json"],
}
/** Of a large project, and how deep a package of it lies. */
const FOLDERS_MAX = 20_000
const DEEP = 12
/** One look into the commit: at most half a second, and no list of files of more than this. */
const LOOK_MS = 500
const OBJECT_BYTES = 1024 * 1024

/** How many went; undefined: it can't be told whose they are, so none did. */
export async function clearToolFolders(o: { work: CopyWork["work"]; copies: Copies; keep: string }): Promise<number | undefined> {
  const { work, copies, keep } = o
  const rec = copies.sharing(keep)[0]
  const top = copies.rootOf(keep)
  if (!rec?.copy || !plainDir(top)) return undefined
  const found = await beside(top)
  if (found.length === 0) return 0
  const read = await work.read(copies.where(rec)).catch(() => null)
  // Without the whole of its work nobody can say that none of it lies there.
  if (read?.r !== "read" || read.incomplete || read.files.length < read.filesTotal) return undefined
  let passed: (rel: string) => boolean
  try {
    passed = passedBy(rec.copy.real, rec.copy.beganAtCommit)
  } catch {
    return undefined
  }
  let went = 0
  for (const rel of found) {
    let theirs = false
    try {
      theirs = passed(rel)
    } catch {
      /* it can't be told: it stays */
    }
    if (!theirs || read.files.some((f) => [f.path, f.from].some((p) => p !== undefined && (p === rel || p.startsWith(`${rel}/`))))) continue
    if (plainDir(path.join(top, rel)) && (await work.remove(path.join(top, rel))).r === "removed") went++
  }
  return went
}

const plainFile = (p: string): boolean => {
  try {
    return fs.lstatSync(p).isFile()
  } catch {
    return false
  }
}

/** Folders of these names beside a lock file, by their path in the copy; no link followed. */
async function beside(top: string): Promise<string[]> {
  const out: string[] = []
  const todo = [{ rel: "", deep: 0 }]
  for (let n = 0; todo.length > 0 && n < FOLDERS_MAX; n++) {
    const { rel, deep } = todo.shift()!
    const rows = await fs.promises.readdir(path.join(top, rel), { withFileTypes: true }).catch(() => [])
    const wanted = new Set(rows.filter((e) => e.isFile() && Object.hasOwn(LOCKS, e.name)).map((e) => LOCKS[e.name]!))
    for (const e of rows) {
      if (!e.isDirectory() || e.name === ".git") continue
      const at = rel === "" ? e.name : `${rel}/${e.name}`
      if (Object.hasOwn(MARKS, e.name)) {
        if (wanted.has(e.name) && MARKS[e.name]!.some((m) => plainFile(path.join(top, at, m)))) out.push(at)
      } else if (deep < DEEP) todo.push({ rel: at, deep: deep + 1 })
    }
  }
  return out
}

/** Whether the project ignored a folder in this commit, and had nothing in it. Read from the real repository, as data. */
function passedBy(real: string, commit: string): (rel: string) => boolean {
  const may = (p: string): boolean => p === real || p.startsWith(`${real}/`)
  const found = findRepository(Place.of(real), may)
  if (!found) throw new Error("no repository")
  const repo = new Repository(found, may, new Budget(LOOK_MS), new ObjectCache(), { objectMax: OBJECT_BYTES })
  type Row = ReturnType<typeof readTree>[number]
  const treeAt = (id: string): Row[] => readTree(repo.objects.need(id, "tree"))
  const top = repo.commit(commit).tree
  return (rel) => {
    const parts = Buffer.from(rel).toString("latin1").split("/")
    const lists: Rules[] = []
    let rows: Row[] | undefined = treeAt(top)
    for (const [i, name] of parts.entries()) {
      const dir = parts.slice(0, i).join("/")
      const list = rows?.find((e) => e.name === ".gitignore" && (e.mode === 0o100644 || e.mode === 0o100755))
      if (list) lists.push(readIgnore(repo.objects.need(list.id, "blob").toString("latin1"), dir))
      const here: Row | undefined = rows?.find((e) => e.name === name)
      if (i === parts.length - 1 && here) return false
      if (ignored(parts.slice(0, i + 1).join("/"), true, lists)) return i === parts.length - 1 || !here
      rows = here?.mode === FOLDER ? treeAt(here.id) : undefined
    }
    return false
  }
}
