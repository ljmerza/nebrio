/** Made-up trees, on the disk and in memory. */
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { TestContext } from "node:test"
import { ROOT, serverTree, type Tree } from "../tree.ts"
import { PLACE } from "../../test/place.ts"

export type Files = Readonly<Record<string, string>>

export function place(t: TestContext): string {
  const folder = mkdtempSync(join(PLACE, "test-"))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

export function write(folder: string, files: Files): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  return folder
}

/** What of tools/ leans on test/ and the parts: left out where those are. */
const LEANS = /(^|\/)tools\/(try-real[^/]*|test\/try-real[^/]*)$/

const ROOT_FILES = [".gitattributes", ".gitignore", ".npmrc", "LICENSE", "package-lock.json", "package.json", "tsconfig.json", "version.json"]

/** The tree without its parts, as a checkout would bring it, with a handful of the samples. */
export function checkout(folder: string, installed: boolean): string {
  for (const name of [...ROOT_FILES, "contract/ts", "contract/fixtures/tick.json", "test/place.ts", "tools"]) cpSync(join(ROOT, name), join(folder, name), { recursive: true, filter: (from) => !LEANS.test(from) })
  if (installed) symlinkSync(join(ROOT, "node_modules"), join(folder, "node_modules"))
  return folder
}

/** The tree as it is but for its parts and most samples, with files changed or added in memory; `null` takes one out. */
export function treeWith(files: Readonly<Record<string, string | Buffer | null>>): Tree {
  const real = serverTree()
  const all = new Map([...real.files].filter(([path]) => !/^(container|install|package|server|test|contract\/fixtures)\//.test(path) && !LEANS.test(path) || ["contract/fixtures/tick.json", "test/place.ts"].includes(path)))
  for (const [path, text] of Object.entries(files)) {
    if (text === null) all.delete(path)
    else all.set(path, () => Buffer.from(text))
  }
  return { files: all, links: [], ignored: [] }
}

/** The environment for a program a test starts: without what the test runner hands down, which would make a run inside it silent. */
export function plainEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_|NODE_)/i.test(name)))
}
