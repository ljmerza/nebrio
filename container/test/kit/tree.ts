/** Where things lie: this folder, the tree it is in, and a place for a test's files. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs"
import path from "node:path"
import type { TestContext } from "node:test"
import { fileURLToPath } from "node:url"
import { PLACE as SCRATCH } from "../../../test/place.ts"

export const CONTAINER = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "")
export const TREE = path.dirname(CONTAINER)

/** Short, since sockets lie in it; gone with the test. */
export function folder(t: Pick<TestContext, "after">): string {
  mkdirSync(SCRATCH, { recursive: true })
  const made = mkdtempSync(path.join(SCRATCH, "c-"))
  t.after(() => rmSync(made, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }))
  return made
}
/** The tree, as an image is built from it. */
export function wholeTree(to: string): string {
  // Name by name, as the place it goes to lies in the tree too.
  for (const n of readdirSync(TREE)) if (n !== "node_modules" && n !== "scratch") cpSync(path.join(TREE, n), path.join(to, n), { recursive: true })
  // What `npm ci` brings in a real build: found beside it, as Node looks upwards for it.
  const beside = path.join(path.dirname(to), "node_modules")
  if (!existsSync(beside)) symlinkSync(path.join(TREE, "node_modules"), beside)
  return to
}
