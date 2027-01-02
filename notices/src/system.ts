/** The packages of a Debian or Ubuntu that lies in an image, as dpkg's own books tell (dpkg(1), deb-control(5), Debian Policy §12.5). */
import { follow, type Files } from "./files.ts"
import { readText } from "./legal.ts"
import type { List, Part } from "./parts.ts"

export type SystemPart = Part & {
  readonly files: readonly string[]
  /** Its `copyright` file, and those it points at among the licences the system holds once for all. */
  readonly texts: readonly string[]
  /** Comes with every such system: Essential, or of the priority "required" or "important". */
  readonly base: boolean
}

/**
 * A pointer of Debian's own that leads nowhere, and the text it means: gzip's file calls its licence GFDL-1.3 and points at a GFDL-3 (seen in Debian 13).
 * It is followed only where the file names the meant one itself.
 */
const MEANT: Readonly<Record<string, string>> = { "GFDL-3": "GFDL-1.3" }

const STATUS = "var/lib/dpkg/status"

export const hasSystem = (files: Files): boolean => files.has(STATUS)

export function readSystem(files: Files): List<SystemPart> {
  const status = files.get(STATUS)
  if (!status) return { parts: [], wrong: [] }
  const wrong: string[] = []
  const packages = readText(status.read())
    .split(/\n\n+/)
    .filter((block) => /^Status: \S+ \S+ installed$/m.test(block))
    .map((block) => {
      const fields = new Map([...block.matchAll(/^([\w-]+): *(.*(?:\n[ \t].*)*)/gm)].map((m) => [m[1]!.toLowerCase(), m[2]!]))
      const field = (name: string): string => fields.get(name) ?? ""
      const names = (list: string): string[][] => list.split(",").map((one) => one.split("|").map((o) => o.trim().split(/[\s(:]/)[0]!).filter(Boolean)).filter((one) => one.length)
      return {
        name: field("package"),
        arch: field("architecture"),
        version: field("version"),
        base: field("essential") === "yes" || ["required", "important"].includes(field("priority")),
        needs: names([field("depends"), field("pre-depends")].filter(Boolean).join(",")),
        gives: [field("package"), ...names(field("provides")).flat()],
      }
    })
  const givenBy = new Map<string, string[]>()
  for (const p of packages) for (const g of p.gives) givenBy.set(g, [...(givenBy.get(g) ?? []), p.name])
  const neededBy = new Map<string, Set<string>>()
  for (const p of packages) for (const alternatives of p.needs) for (const n of alternatives) for (const by of givenBy.get(n) ?? []) if (by !== p.name) neededBy.set(by, (neededBy.get(by) ?? new Set()).add(p.name))
  const parts = packages.map((p): SystemPart => {
    const list = files.get(`var/lib/dpkg/info/${p.name}.list`) ?? files.get(`var/lib/dpkg/info/${p.name}:${p.arch}.list`)
    if (!list) wrong.push(`${p.name}: dpkg's list of its files is missing in the image`)
    const own = follow(files, `usr/share/doc/${p.name}/copyright`)
    const texts: string[] = []
    if (own && files.has(own)) {
      texts.push(own)
      const says = readText(files.get(own)!.read())
      const held = (name: string): string | undefined => {
        const at = follow(files, `usr/share/common-licenses/${name}`)
        return at && files.has(at) ? at : undefined
      }
      for (const [, name] of says.matchAll(/\/usr\/share\/common-licenses\/([\w.+-]*\w)/g)) {
        const meant = MEANT[name!]
        const common = held(name!) ?? (meant && says.includes(`License: ${meant}`) ? held(meant) : undefined)
        if (common) texts.push(common)
        else wrong.push(`${p.name}: it points at the licence ${name}, which isn't in the image`)
      }
    }
    return {
      key: `system:${p.name}@${p.version}`,
      name: p.name,
      version: p.version,
      from: "the system's package source",
      licence: "",
      neededBy: [...(neededBy.get(p.name) ?? [])].sort(),
      // dpkg names a file by the path the package gave, which may lead over a link (`/lib` to `/usr/lib`).
      files: (list ? readText(list.read()).split("\n") : []).map((path) => follow(files, path.replace(/^\/+/, ""))).filter((path): path is string => Boolean(path)),
      texts: [...new Set(texts)],
      base: p.base,
    }
  })
  return { parts, wrong }
}
