/**
 * Publishes what `gather` put together, and trusts nothing it is handed: the files are compared with their list, the list with the marks of what was
 * installed, and the number once more with what is published by now.
 *
 * It goes out as a draft that nobody sees, is compared there, and becomes a release in one step. What breaks off before leaves only a draft, which the next run
 * takes away. Nothing that is published is changed or deleted here.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { readReleaseManifest } from "../../contract/ts/cli.ts"
import { newContext } from "../../contract/ts/read.ts"
import { MAIN } from "./begin.ts"
import { MANIFEST, olderTakes, readVersion, releaseFiles, SUMS, tagOf, versionCode } from "./files.ts"
import { FILES, NOTES, sumOf, TRIED, untried } from "./gather.ts"
import { hostFromEnvironment, whyNotNext } from "./host.ts"
import { readSettings } from "./settings.ts"

/** Everything that is wrong with a folder that should go out. */
export function judge(folder: string, version: string): string[] {
  const wrong: string[] = []
  const files = join(folder, FILES)
  const m = readReleaseManifest(JSON.parse(readFileSync(join(files, MANIFEST), "utf8")), "$", newContext())
  if (m.version !== version || m.versionCode !== versionCode(version)) wrong.push(`${MANIFEST} is of ${m.version}, and version.json says ${version}`)
  const known = releaseFiles(version)
  const named = [...m.files.map((f) => f.name), MANIFEST, SUMS].sort()
  if (JSON.stringify(readdirSync(files).sort()) !== JSON.stringify(named)) wrong.push(`the files aren't those that ${MANIFEST} names`)
  for (const f of m.files) {
    const is = known.find((k) => k.name === f.name)
    const at = join(files, f.name)
    if (!is || is.kind !== f.kind) wrong.push(`${f.name} is no file of a release`)
    else if (!lstatSync(at, { throwIfNoEntry: false })?.isFile() || lstatSync(at).size !== f.size || sumOf(at) !== f.sha256) wrong.push(`${f.name} isn't the file that ${MANIFEST} names`)
    else for (const on of untried(is, f.sha256, join(folder, TRIED))) wrong.push(`${f.name} was never installed on ${on}, and nothing goes out that no test has installed`)
  }
  for (const k of known) if (!m.files.some((f) => f.name === k.name)) {
    if (k.needed) wrong.push(`${k.name} is missing, and without it there is no release`)
    else if (!m.leftOut.some((l) => l.name === k.name)) wrong.push(`${k.name} is missing, and ${MANIFEST} doesn't say why`)
  }
  if (readFileSync(join(files, SUMS), "utf8") !== m.files.map((f) => `${f.sha256}  ${f.name}\n`).join("")) wrong.push(`${SUMS} doesn't say what ${MANIFEST} says`)
  const taken = olderTakes(version, named)
  if (taken.length > 0) wrong.push(`the older program's updater would take these up by itself: ${taken.join(", ")}`)
  return wrong
}

export async function publish(root: string, folder: string, say: (line: string) => void, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const version = readVersion(join(root, "version.json"))
  const { settings, missing } = readSettings(root)
  const wrong = [...missing, ...judge(folder, version)]
  if (env.GITHUB_REF !== MAIN) wrong.push(`this is ${env.GITHUB_REF}; a release is published from the main branch only`)
  const commit = env.GITHUB_SHA ?? ""
  if (!/^[0-9a-f]{40}$/.test(commit)) wrong.push("GITHUB_SHA names no commit")
  if (wrong.length > 0) throw new Error(`Nothing was published:\n${wrong.map((w) => `- ${w}`).join("\n")}`)

  const host = hostFromEnvironment(settings.number, env)
  const tag = tagOf(version)
  const late = await whyNotNext(host, version, tag, versionCode)
  if (late.length > 0) throw new Error(`Nothing was published:\n${late.map((w) => `- ${w}`).join("\n")}`)
  for (const r of await host.releases()) if (r.draft && r.tag_name === tag) {
    say(`a draft of ${tag} is left from a run that broke off; it goes`)
    await host.deleteDraft(r.id)
  }

  const draft = await host.draft({ tag, commit, name: `Nebrio ${version}`, notes: readFileSync(join(folder, NOTES), "utf8") })
  const files = join(folder, FILES)
  for (const name of readdirSync(files).sort()) {
    await host.upload(draft, name, join(files, name))
    say(`${name} is up`)
  }
  const up = await host.assets(draft.id)
  const other = readdirSync(files).filter((name) => {
    const a = up.find((x) => x.name === name)
    return !a || a.state !== "uploaded" || a.size !== lstatSync(join(files, name)).size || (a.digest != null && a.digest !== `sha256:${sumOf(join(files, name))}`)
  })
  if (other.length > 0 || up.length !== readdirSync(files).length) throw new Error(`the code host holds something else than was sent (${other.join(", ") || "more files"}); it stays a draft, and nothing was published`)
  const out = await host.publish(draft.id)
  if (out.draft || out.tag_name !== tag) throw new Error(`the code host didn't publish ${tag}`)
  say(`Nebrio ${version} is out.`)
}
