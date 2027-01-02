/** The files of the tree as the checks see them: on the disk, or as they would be once something is added. */
import { lstatSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { AROUND } from "./parts.ts"

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

export type Tree = {
  /** Path from the root, with `/`, to what is in it. */
  readonly files: ReadonlyMap<string, () => Buffer>
  /** What is neither a file nor a folder: a link leads out of the tree, or somewhere else on another computer. */
  readonly links: readonly string[]
  /** Files and folders (these end in `/`) that `.gitignore` keeps from being committed. */
  readonly ignored: readonly string[]
}

/** git's own: a folder in a clone, a file in a second working tree of one. It is no file of ours, and no commit takes it in. */
const GIT = ".git"

/** The lines of `.gitignore`, which is kept to names, `*`, and `/` at the end for a folder. */
export function ignores(gitignore: string): (name: string, folder: boolean) => boolean {
  const rules = gitignore
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const name = line.replace(/\/$/, "")
      if (/[/!?[\]\\]/.test(name)) throw new Error(`.gitignore: "${line}" is more than a name with *, and the checks can't read that`)
      const pattern = name.split("*").map((s) => s.replace(/[.+^${}()|]/g, "\\$&")).join(".*")
      return { matches: new RegExp(`^${pattern}$`), onlyFolders: line.endsWith("/") }
    })
  return (name, folder) => rules.some((r) => (folder || !r.onlyFolders) && r.matches.test(name))
}

/** Every file under `folder`, or of what `start` names in it; nothing that is ignored is opened or gone into. */
export function readTree(folder: string, isIgnored: (name: string, folder: boolean) => boolean, start: readonly string[] = [""]): Tree {
  const files = new Map<string, () => Buffer>()
  const links: string[] = []
  const ignored: string[] = []
  const look = (path: string): void => {
    for (const entry of readdirSync(join(folder, path), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name === GIT) continue
      const inside = path ? `${path}/${entry.name}` : entry.name
      if (isIgnored(entry.name, entry.isDirectory())) ignored.push(entry.isDirectory() ? `${inside}/` : inside)
      else if (entry.isDirectory()) look(inside)
      else if (entry.isFile()) files.set(inside, () => readFileSync(join(folder, inside)))
      else links.push(inside)
    }
  }
  for (const s of start) {
    const there = lstatSync(join(folder, s), { throwIfNoEntry: false })
    if (there?.isDirectory()) look(s)
    else if (there?.isFile()) files.set(s, () => readFileSync(join(folder, s)))
    else if (there) links.push(s)
  }
  return { files, links, ignored }
}

/** The server's tree under `root`: its own folders, and the files that lie directly in the root. */
export function serverTree(root: string = ROOT): Tree {
  const isIgnored = ignores(readFileSync(join(root, ".gitignore"), "utf8"))
  const tree = readTree(root, isIgnored, [...AROUND.map((p) => p.name), "contract", "server", "test", "tools"])
  const files = new Map(tree.files)
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && entry.name !== GIT && !isIgnored(entry.name, false)) files.set(entry.name, () => readFileSync(join(root, entry.name)))
  }
  return { ...tree, files }
}

/** What a commit of the whole tree takes in, by the two .gitignore files alone: the top's lines hold everywhere, the app's from its folder on, as git reads them. */
export function wholeTree(root: string = ROOT): Tree {
  const rulesOf = (path: string): ReturnType<typeof ignores> => ignores(readFileSync(join(root, path), "utf8"))
  const [whole, app] = [rulesOf(".gitignore"), rulesOf("app/.gitignore")]
  // The app's own folder alone is read by its own lines too; another of that name (test/app) is one like any.
  const beside = readdirSync(root, { withFileTypes: true }).filter((e) => e.name !== "app" && e.name !== GIT && !whole(e.name, e.isDirectory())).map((e) => e.name)
  const top = readTree(root, whole, beside)
  const its = readTree(join(root, "app"), (name, folder) => whole(name, folder) || app(name, folder))
  return { files: new Map([...top.files, ...[...its.files].map(([p, read]) => [`app/${p}`, read] as const)]), links: [...top.links, ...its.links.map((l) => `app/${l}`)], ignored: [] }
}
