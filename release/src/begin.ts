/**
 * The first look: whether there may be a release at all. It changes nothing, and names everything that is wrong at once, so that nobody mends one thing and
 * waits an hour for the next.
 */
import { execFileSync } from "node:child_process"
import { join } from "node:path"
import { olderTakes, readVersion, releaseFiles, tagOf, versionCode } from "./files.ts"
import { hostFromEnvironment, whyNotNext } from "./host.ts"
import { readNotes } from "./notes.ts"
import { readSettings } from "./settings.ts"

/** The code host's own, for what is merged on its pages. It says nothing about anybody. */
const HOSTS_OWN = "noreply@github.com"
export const MAIN = "refs/heads/main"

export async function begin(root: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const version = readVersion(join(root, "version.json"))
  const { settings, missing } = readSettings(root)
  const wrong = [...missing]
  if (env.GITHUB_REF !== MAIN) wrong.push(`this is ${env.GITHUB_REF}; a release is made from the main branch only`)
  if (settings.repository && settings.repository.toLowerCase() !== env.GITHUB_REPOSITORY?.toLowerCase()) wrong.push(`this runs in ${env.GITHUB_REPOSITORY}, and servers look for releases in ${settings.repository}`)
  if (settings.number && String(settings.number) !== env.GITHUB_REPOSITORY_ID) wrong.push(`this repository has the number ${env.GITHUB_REPOSITORY_ID}, and servers take only releases of number ${settings.number}`)
  try {
    readNotes(root, version)
  } catch (e) {
    wrong.push((e as Error).message)
  }
  const taken = olderTakes(version, releaseFiles(version).map((f) => f.name))
  if (taken.length > 0) wrong.push(`the older program's updater would take these up by itself: ${taken.join(", ")}`)
  if (settings.commitAddress) {
    const said = execFileSync("git", ["log", "--format=%ae%n%ce"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 }).split("\n").filter((l) => l !== "")
    const others = [...new Set(said)].filter((a) => a !== settings.commitAddress && a !== HOSTS_OWN)
    // The addresses themselves aren't written into a log that everybody can read.
    if (others.length > 0) wrong.push(`commits carry ${others.length} other address${others.length === 1 ? "" : "es"} than the owner's; git log --format='%h %ae %ce' shows where`)
  }
  if (settings.number && String(settings.number) === env.GITHUB_REPOSITORY_ID) wrong.push(...(await whyNotNext(hostFromEnvironment(settings.number, env), version, tagOf(version), versionCode)))
  if (wrong.length > 0) throw new Error(`There is no release ${version}:\n${wrong.map((w) => `- ${w}`).join("\n")}`)
  return version
}
