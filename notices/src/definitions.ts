/** The files under products/ and by-hand/: what each thing we ship is made of, and what only a person can say about a part. */
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { KINDS, BY_HAND_ONLY, type Kind } from "./kinds.ts"
import { isObject } from "./parts.ts"
import { readPom, type Pom } from "./pom.ts"

/** Files that are ours, or that the build makes out of ours and the resolved parts (`made`; those aren't searched for others' words). */
export type Own = { readonly paths: readonly string[]; readonly kinds: readonly Kind[]; readonly made: boolean; readonly why: string }
export type LeaveOut = { readonly paths: readonly string[]; readonly why: string }

export type Product = {
  /** The things that are made of the same, by the names of the release's files without number and ending. */
  readonly ids: readonly string[]
  readonly title: string
  readonly lists: readonly ("gradle" | "npm" | "system")[]
  /** The folder in it that gets the notices. */
  readonly notices: string
  /** The folder under which `node_modules/` lies. */
  readonly npmAt: string
  readonly own: readonly Own[]
  readonly leaveOut: readonly LeaveOut[]
  /** Names of files in by-hand/. */
  readonly byHand: readonly string[]
  /** For an image: the system's packages somebody asked for, and why. */
  readonly system: ReadonlyMap<string, string>
  /** Those of them that are there on some processors and not on others. */
  readonly systemOnSome: ReadonlySet<string>
}

export type Cover = {
  readonly paths: readonly string[]
  /** The files' sums. Empty: not noted yet. Undefined: a whole folder that comes as one, judged by its place. */
  readonly sha256?: readonly string[]
  /** A file of the npm package this entry is for, from its folder: ours must be the same to the byte. */
  readonly sameAs?: string
  /** Words (a pattern) by which such a file is told from one of ours that lies at the same place. */
  readonly holds?: string
}

/** A text: a file in by-hand/texts/, or files of the product itself, whole or from one line to another. */
export type Text =
  | { readonly file: string }
  | { readonly in: string; readonly from?: string; readonly to?: string; readonly ifThere: boolean }

export type ByHand = {
  readonly id: string
  /** Stands beside a part that a list names (`npm:ws@*`), or is a thing of its own. */
  readonly for?: string
  readonly name: string
  /** Written down, or read out of the product: the groups of `matches`, joined by dots. */
  readonly version: string | { readonly in: string; readonly matches: string }
  readonly from: string
  readonly licence: string
  /** Why a person had to say it. */
  readonly why: string
  readonly covers: readonly Cover[]
  readonly texts: readonly Text[]
  readonly copyright: readonly string[]
  /** What the licence asks to be said besides. */
  readonly note: string
  /** What somebody still has to look at before a release. */
  readonly open: string
  /** The product isn't whole without it; `release`: nothing is published without it, and until then it may be missing. */
  readonly expected: boolean | "release"
}

/** A licence whose text is the same for everybody, so it may stand in where a part names it and doesn't bring it. */
export type Standard = { readonly name: string; readonly file: string; readonly means: readonly string[]; readonly open: string }

/** Nebrio's own licence. `null` until the owner has chosen. */
export type OwnLicence = { readonly name: string; readonly file: string } | null

export type Definitions = {
  readonly products: ReadonlyMap<string, Product>
  readonly byHand: ReadonlyMap<string, ByHand>
  readonly standard: readonly Standard[]
  readonly ownLicence: OwnLicence
  /** A file of by-hand/texts/, or undefined if it isn't there yet. */
  readonly text: (file: string) => Buffer | undefined
  /** A POM as its maker published it, `by-hand/poms/<group>/<name>-<version>.pom`, for parts whose own files and whose list name no licence. */
  readonly pom: (group: string, name: string, version: string) => Pom | undefined
}

class Reader {
  readonly file: string
  readonly value: Record<string, unknown>
  readonly #seen = new Set<string>()
  constructor(file: string, value: unknown) {
    if (!isObject(value)) throw new Error(`${file}: isn't an object`)
    this.file = file
    this.value = value
  }
  bad(what: string): never {
    throw new Error(`${this.file}: ${what}`)
  }
  has(name: string): boolean {
    this.#seen.add(name)
    return this.value[name] !== undefined
  }
  str(name: string, otherwise?: string): string {
    if (!this.has(name) && otherwise !== undefined) return otherwise
    const v = this.value[name]
    return typeof v === "string" && v ? v : this.bad(`"${name}" must be words`)
  }
  /** Words that may be missing only if `mayMiss`, and empty as long as nobody knows them. */
  maybe(name: string, mayMiss: boolean): string {
    return this.has(name) && this.value[name] === "" ? "" : this.str(name, mayMiss ? "" : undefined)
  }
  strs(name: string, otherwise?: readonly string[]): readonly string[] {
    if (!this.has(name) && otherwise) return otherwise
    const v = this.value[name]
    return Array.isArray(v) && v.every((s): s is string => typeof s === "string" && s !== "") ? v : this.bad(`"${name}" must be a list of words`)
  }
  yes(name: string): boolean {
    if (!this.has(name)) return false
    return this.value[name] === true || this.bad(`"${name}" is true or left out`)
  }
  each<T>(name: string, read: (r: Reader) => T): T[] {
    if (!this.has(name)) return []
    const v = this.value[name]
    if (!Array.isArray(v)) return this.bad(`"${name}" must be a list`)
    return v.map((one, i) => {
      const r = new Reader(`${this.file}, ${name} ${i + 1}`, one)
      const out = read(r)
      r.end()
      return out
    })
  }
  /** A field nobody read is a mistake in writing, and would be believed to count. */
  end(): void {
    for (const name of Object.keys(this.value)) if (!this.#seen.has(name)) this.bad(`"${name}" isn't known`)
  }
}

const under = (at: string, paths: readonly string[]): string[] => paths.map((p) => (at ? `${at}/${p}` : p))

export function readDefinitions(root: string): Definitions {
  const json = (path: string): unknown => {
    try {
      return JSON.parse(readFileSync(join(root, path), "utf8"))
    } catch (e) {
      throw new Error(`${path}: can't be read (${(e as Error).message})`)
    }
  }
  const names = (folder: string): string[] => readdirSync(join(root, folder)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -".json".length)).sort()

  const byHand = new Map<string, ByHand>()
  for (const id of names("by-hand")) {
    const r = new Reader(`by-hand/${id}.json`, json(`by-hand/${id}.json`))
    const beside = r.has("for")
    let version: ByHand["version"] = ""
    if (isObject(r.value.version)) {
      r.has("version")
      const v = new Reader(`${r.file}, version`, r.value.version)
      version = { in: v.str("in"), matches: v.str("matches") }
      v.end()
    } else version = r.maybe("version", beside)
    byHand.set(id, {
      id,
      ...(beside ? { for: r.str("for") } : {}),
      name: r.str("name", beside ? "" : undefined),
      version,
      from: r.maybe("from", beside),
      licence: r.str("licence", beside ? "" : undefined),
      why: r.str("why"),
      covers: r.each("covers", (c) => ({
        paths: c.strs("paths"),
        ...(c.has("sha256") ? { sha256: c.strs("sha256") } : {}),
        ...(c.has("sameAs") ? { sameAs: c.str("sameAs") } : {}),
        ...(c.has("holds") ? { holds: c.str("holds") } : {}),
      })),
      texts: r.each("texts", (t): Text => {
        if (t.has("file")) return { file: t.str("file") }
        return { in: t.str("in"), ifThere: t.yes("ifThere"), ...(t.has("from") ? { from: t.str("from") } : {}), ...(t.has("to") ? { to: t.str("to") } : {}) }
      }),
      copyright: r.strs("copyright", []),
      note: r.maybe("note", true),
      open: r.str("open", ""),
      expected: r.has("expected") && r.value.expected === "release" ? "release" : r.yes("expected"),
    })
    r.end()
  }

  const products = new Map<string, Product>()
  const files = new Map(names("products").map((name) => [name, new Reader(`products/${name}.json`, json(`products/${name}.json`))]))
  const read = (name: string, on: readonly string[]): Product => {
    const known = files.get(name)
    if (!known) throw new Error(`products/${name}.json isn't there, and ${on.at(-1)} is made of it`)
    if (on.includes(name)) throw new Error(`products/${name}.json is made of itself`)
    const r = new Reader(known.file, known.value)
    const inner = r.each("madeOf", (m) => ({ product: read(m.str("product"), [...on, name]), at: m.str("at") }))
    if (inner.length > 1) r.bad("is made of one other product at most")
    const own = r.each("own", (o): Own => {
      const kinds = o.strs("kinds", ["text"]).map((k) => KINDS.find((known) => known === k) ?? o.bad(`"${k}" is no kind`))
      const never = kinds.find((k) => BY_HAND_ONLY.includes(k))
      if (never) o.bad(`a ${never} is never ours by its place alone; write an entry in by-hand/`)
      return { paths: o.strs("paths"), kinds, made: o.yes("made"), why: o.str("why") }
    })
    const lists = r.strs("lists", []).map((l) => (l === "npm" || l === "gradle" || l === "system" ? l : r.bad(`"${l}" is no list`)))
    const system = new Map<string, string>()
    const systemOnSome = new Set<string>()
    if (r.has("system")) {
      if (!isObject(r.value.system)) r.bad(`"system" must name packages, each with its reason`)
      const s = new Reader(`${r.file}, system`, r.value.system)
      for (const p of Object.keys(s.value)) system.set(p, s.str(p))
    }
    if (r.has("systemOnSome")) {
      if (!isObject(r.value.systemOnSome)) r.bad(`"systemOnSome" must name packages, each with its reason`)
      const s = new Reader(`${r.file}, systemOnSome`, r.value.systemOnSome)
      for (const p of Object.keys(s.value)) systemOnSome.add(p), system.set(p, s.str(p))
    }
    const product: Product = {
      ids: r.strs("ids"),
      title: r.str("title"),
      lists: [...new Set([...inner.flatMap((i) => i.product.lists), ...lists])],
      notices: r.str("notices", ""),
      npmAt: inner[0]?.at ?? "",
      own: [...own, ...inner.flatMap((i) => i.product.own.map((o) => ({ ...o, paths: under(i.at, o.paths) })))],
      leaveOut: [...r.each("leaveOut", (l) => ({ paths: l.strs("paths"), why: l.str("why") })), ...inner.flatMap((i) => i.product.leaveOut.map((l) => ({ ...l, paths: under(i.at, l.paths) })))],
      byHand: [...new Set([...r.strs("byHand", []), ...inner.flatMap((i) => i.product.byHand)])].sort(),
      system,
      systemOnSome,
    }
    for (const id of product.byHand) if (!byHand.has(id)) r.bad(`by-hand/${id}.json isn't there`)
    r.end()
    return product
  }
  for (const name of files.keys()) {
    const product = read(name, [])
    for (const id of product.ids) {
      if (products.has(id)) throw new Error(`products/${name}.json: "${id}" is another product's name already`)
      products.set(id, product)
    }
  }

  const s = new Reader("standard-texts.json", json("standard-texts.json"))
  const standard = s.each("texts", (t) => ({ name: t.str("name"), file: t.str("file"), means: t.strs("means"), open: t.str("open", "") }))
  s.end()
  const o = new Reader("own-licence.json", json("own-licence.json"))
  o.has("about")
  const chosen = o.has("name") && o.value.name !== null
  if (!chosen && o.has("file") && o.value.file !== null) o.bad("has a text and no name")
  const ownLicence = chosen ? { name: o.str("name"), file: o.str("file") } : null
  o.end()
  return {
    products, byHand, standard, ownLicence,
    text: (file) => {
      const path = join(root, "by-hand", "texts", file)
      return existsSync(path) ? readFileSync(path) : undefined
    },
    pom: (group, name, version) => {
      const path = `by-hand/poms/${group}/${name}-${version}.pom`
      return existsSync(join(root, path)) ? readPom(readFileSync(join(root, path), "utf8"), path) : undefined
    },
  }
}
