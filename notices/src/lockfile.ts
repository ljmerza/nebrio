/** npm's lockfile, version 3, as "package-lock.json" in npm's documentation tells. */
import { isObject, type List, type Part } from "./parts.ts"

export type NpmPart = Part & {
  /** Where it is installed, from the top: `node_modules/a/node_modules/b`. */
  readonly place: string
  /** npm leaves out what doesn't fit the system. */
  readonly optional: boolean
  /** Only for the work on the product: it must not be shipped. */
  readonly onlyForWork: boolean
}

const MARK = "node_modules/"

export function readLockfile(text: string): List<NpmPart> {
  const lock: unknown = JSON.parse(text)
  if (!isObject(lock) || lock.lockfileVersion !== 3 || !isObject(lock.packages)) throw new Error("the lockfile isn't one of version 3; write it anew with npm 7 or later")
  const packages = new Map(Object.entries(lock.packages).filter((e): e is [string, Record<string, unknown>] => isObject(e[1])))
  const wrong: string[] = []
  const nameOf = (place: string): string => {
    const named = packages.get(place)?.name
    return typeof named === "string" ? named : place.slice(place.lastIndexOf(MARK) + MARK.length)
  }
  /** Node looks beside whoever asks, then one folder further out each time ("Loading from node_modules folders"). */
  const find = (from: string, name: string): string | undefined => {
    for (let at = from; ; at = at.slice(0, Math.max(0, at.lastIndexOf(MARK) - 1))) {
      const place = `${at ? `${at}/` : ""}${MARK}${name}`
      if (packages.has(place)) return place
      if (!at) return undefined
    }
  }
  const neededBy = new Map<string, Set<string>>()
  for (const [place, entry] of packages) {
    const optional = isObject(entry.peerDependenciesMeta) ? entry.peerDependenciesMeta : {}
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      const needs = entry[field]
      if (!isObject(needs)) continue
      for (const name of Object.keys(needs)) {
        const found = find(place, name)
        const may = field === "optionalDependencies" || (field === "peerDependencies" && isObject(optional[name]) && optional[name].optional === true)
        if (!found) {
          if (!may) wrong.push(`the lockfile: ${place ? nameOf(place) : "the product"} needs ${name}, and it isn't in the list; write the lockfile anew`)
        } else if (place) neededBy.set(found, (neededBy.get(found) ?? new Set()).add(nameOf(place)))
      }
    }
  }
  const parts: NpmPart[] = []
  for (const [place, entry] of packages) {
    if (!place) continue
    if (entry.link === true || !place.includes(MARK)) {
      wrong.push(`the lockfile: ${place} is a folder of this computer and no published package`)
      continue
    }
    const name = nameOf(place)
    const version = typeof entry.version === "string" ? entry.version : ""
    if (!version) wrong.push(`the lockfile: ${name} has no version`)
    parts.push({
      key: `npm:${name}@${version}`,
      name,
      version,
      from: `https://www.npmjs.com/package/${name}/v/${version}`,
      licence: typeof entry.license === "string" ? entry.license : "",
      neededBy: [...(neededBy.get(place) ?? [])].sort(),
      place,
      optional: entry.optional === true || entry.devOptional === true,
      onlyForWork: entry.dev === true,
    })
  }
  return { parts, wrong }
}
