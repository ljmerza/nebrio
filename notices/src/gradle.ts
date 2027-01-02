/**
 * What Gradle resolved for one app, as a file that the app's build writes from Gradle's own result (`ResolutionResult` and `ArtifactCollection`
 * of the classpath that is shipped, and each part's POM):
 *
 *     {
 *       "form": "nebrio-resolved-1",
 *       "configuration": "releaseRuntimeClasspath",
 *       "parts": [
 *         {
 *           "group": "org.example", "name": "tide", "version": "1.2.0", "url": "https://tide.example",
 *           "licences": [{ "name": "Apache-2.0", "url": "https://www.apache.org/licenses/LICENSE-2.0" }],
 *           "needs": ["org.example:pebble:0.3.1"],
 *           "files": [{ "path": "files/tide-1.2.0.jar", "sha256": "…" }]
 *         }
 *       ]
 *     }
 *
 * `licences` and `url` are what the POM says; `url` may be missing. `needs` are the versions that were chosen, not those asked for. A part that is only a list of others (a BOM, a parent of several systems)
 * has no `files`. `path` is where Gradle keeps the file, from the root of the disk or from the report's own folder. A jar that is no published
 * part is named like the others, with the group `local`. An unknown field is refused, so that nothing is said in vain.
 */
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { isObject, type List, type Part } from "./parts.ts"

export const FORM = "nebrio-resolved-1"

export type GradlePart = Part & {
  readonly group: string
  /** Its name without the group. */
  readonly artifact: string
  readonly licences: readonly { readonly name: string; readonly url: string }[]
  readonly files: readonly { readonly path: string; readonly sha256: string; readonly read: () => Buffer }[]
}

export function readGradle(reportPath: string): List<GradlePart> {
  const bad = (what: string): never => {
    throw new Error(`Gradle's report: ${what}`)
  }
  const object = (value: unknown, where: string, must: readonly string[], may: readonly string[] = []): Record<string, unknown> => {
    if (!isObject(value)) return bad(`${where} isn't an object`)
    for (const field of must) if (!(field in value)) bad(`${where} has no "${field}"`)
    for (const field of Object.keys(value)) if (!must.includes(field) && !may.includes(field)) bad(`${where} has "${field}", which this form doesn't know`)
    return value
  }
  const word = (value: unknown, where: string): string => (typeof value === "string" && value ? value : bad(`${where} isn't a word`))
  const list = (value: unknown, where: string): unknown[] => (Array.isArray(value) ? value : bad(`${where} isn't a list`))

  const report: unknown = JSON.parse(readFileSync(reportPath, "utf8"))
  if (!isObject(report) || report.form !== FORM) return bad(`isn't of the form "${FORM}"`)
  object(report, "it", ["configuration", "form", "parts"])
  const wrong: string[] = []
  const read = list(report.parts, "parts").map((value, i) => {
    const where = `part ${i + 1}`
    const p = object(value, where, ["files", "group", "licences", "name", "needs", "version"], ["url"])
    const group = word(p.group, `${where}, group`)
    const name = word(p.name, `${where}, name`)
    const version = word(p.version, `${where}, version`)
    const id = `${group}:${name}:${version}`
    return {
      id, group, name, version,
      url: typeof p.url === "string" ? p.url : "",
      needs: list(p.needs, `${id}, needs`).map((n) => word(n, `${id}, needs`)),
      licences: list(p.licences, `${id}, licences`).map((l) => {
        const licence = object(l, `${id}, licences`, ["name"], ["url"])
        return { name: word(licence.name, `${id}, licences`), url: typeof licence.url === "string" ? licence.url : "" }
      }),
      files: list(p.files, `${id}, files`).map((f) => {
        const file = object(f, `${id}, files`, ["path", "sha256"])
        const path = resolve(dirname(reportPath), word(file.path, `${id}, path`))
        const sha256 = word(file.sha256, `${id}, sha256`).toLowerCase()
        return {
          path, sha256,
          read: () => {
            const bytes = readFileSync(path)
            if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error(`${id}: ${path} isn't the file Gradle resolved any more`)
            return bytes
          },
        }
      }),
    }
  })
  const ids = new Set(read.map((p) => p.id))
  if (ids.size !== read.length) bad("names a part twice")
  for (const p of read) for (const need of p.needs) if (!ids.has(need)) wrong.push(`Gradle's report: ${p.id} needs ${need}, and it isn't in the list; the report isn't whole`)
  return {
    wrong,
    parts: read
      // What has no file is only a list of others, and nothing of it is shipped.
      .filter((p) => p.files.length)
      .map((p) => ({
        group: p.group,
        artifact: p.name,
        key: `maven:${p.group}:${p.name}@${p.version}`,
        name: `${p.group}:${p.name}`,
        version: p.version,
        from: p.url,
        licence: p.licences.map((l) => l.name).join(", "),
        neededBy: read.filter((o) => o.needs.includes(p.id)).map((o) => `${o.group}:${o.name}`).sort(),
        licences: p.licences,
        files: p.files,
      })),
  }
}
