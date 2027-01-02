/** The server of this tree as an archive or a checkout holds it, under another number: nothing in it is made up. */
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { shipped } from "../../src/ports.ts"

export const tree = fileURLToPath(new URL("../../..", import.meta.url))
/** The tests, what only the Kotlin side reads, and what of the packages is for the work on them or for Windows. */
const STAYS = /^server\/[^/]+\/test$|^contract\/(fixtures|kotlin)$|^node_modules\/(\.|node-pty\/(deps|third_party)$)/

export function layServer(to: string, version: string): void {
  const { packages } = JSON.parse(readFileSync(join(tree, "package-lock.json"), "utf8")) as { packages: Record<string, { dev?: boolean }> }
  const goes = (path: string): boolean => {
    const inside = path.slice(tree.length)
    const one = /^node_modules\/(?:@[^/]+\/)?[^/@]+$/.exec(inside)?.[0]
    return !STAYS.test(inside) && (one === undefined || (packages[one] !== undefined && packages[one].dev !== true))
  }
  for (const part of shipped) if (existsSync(join(tree, part))) cpSync(join(tree, part), join(to, part), { recursive: true, filter: goes })
  writeFileSync(join(to, "version.json"), `{ "version": "${version}" }\n`)
}
