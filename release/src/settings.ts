/**
 * The few values no program can find out, each written in one place by the owner.
 * - Where the project lives: `server/upkeep/releases.json` has the repository's name and number, for the server and the
 * installers alike.
 * - Who releases: `release/owner.json` has `commitAddress` for the commits, and the SHA-256 of the certificate the phone app
 * is signed with, in this release and every later one (`phoneCertificate`, as `keytool -list -v` prints it, without its
 * colons and in small letters).
 * - What is packed: `package/maker.json` names whom the packages are from, `package/node.json` their Node,
 * `notices/own-licence.json` the project's licence.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

export interface Settings {
  repository: string
  number: number
  commitAddress: string
  phoneCertificate: string
  maintainer: string
  node: string
  licence: string
}

export const RELEASES = "server/upkeep/releases.json"
export const OWNER = "release/owner.json"

/** What is there, and a line for each thing that isn't. */
export function readSettings(root: string): { settings: Settings; missing: string[] } {
  const missing: string[] = []
  const read = (path: string): Record<string, unknown> => {
    try {
      const v: unknown = JSON.parse(readFileSync(join(root, path), "utf8"))
      if (typeof v === "object" && v !== null) return v as Record<string, unknown>
    } catch {}
    missing.push(`${path} can't be read`)
    return {}
  }
  const text = (from: Record<string, unknown>, name: string, right: RegExp, says: string): string => {
    const v = from[name]
    if (typeof v === "string" && right.test(v)) return v
    missing.push(says)
    return ""
  }
  const above0 = (from: Record<string, unknown>, name: string, says: string): number => {
    const v = from[name]
    if (Number.isSafeInteger(v) && (v as number) > 0) return v as number
    missing.push(says)
    return 0
  }
  const releases = read(RELEASES)
  const owner = read(OWNER)
  const settings: Settings = {
    repository: text(releases, "repository", /^[\w.-]+\/[\w.-]+$/, `${RELEASES}: "repository" is empty; the owner says which repository the releases are in, as owner/name`),
    number: above0(releases, "number", `${RELEASES}: "number" is empty; it is the "id" that api.github.com/repos/<owner>/<name> answers`),
    commitAddress: text(owner, "commitAddress", /^[^\s@]+@[^\s@]+$/, `${OWNER}: "commitAddress" is empty; the owner says which address commits carry`),
    phoneCertificate: text(owner, "phoneCertificate", /^[0-9a-f]{64}$/, `${OWNER}: "phoneCertificate" holds no SHA-256 of a certificate. Put in that of the key the phone app is signed with, in small letters without colons`),
    maintainer: text(read("package/maker.json"), "maintainer", /^[^<>\n,]+ <[^<>\s@]+@[^<>\s@]+>$/, `package/maker.json: names nobody who looks after the packages, as Name <address>`),
    node: text(read("package/node.json"), "version", /^\d+\.\d+\.\d+$/, `package/node.json: names no Node; run node package/src/node-copy.ts pin`),
    licence: text(read("notices/own-licence.json"), "name", /./, `notices/own-licence.json: names no licence, and nothing is published without one`),
  }
  return { settings, missing }
}
