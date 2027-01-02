/**
 * node src/main.ts make <product> --built <folder or archive> --version-file <version.json> --out <new folder> [lists]
 *     looks at everything in it and writes its notices
 * node src/main.ts check <product> --built <folder or archive> --version-file <version.json> [lists] [--release]
 *     looks again at what was built, and whether it carries just these notices
 * node src/main.ts bundle --version-file <version.json> --out <folder> [--left-out <product>]... <product>=<folder made>...
 *     writes NOTICES-<version>.tar.gz
 *
 * lists: --lock <package-lock.json> --packages <folder that holds node_modules/> --gradle <report> ; --at <folder in the archive that is its top>
 * for an image: --asked <package>... the system's packages its owner asked for (the build word PACKAGES of container/Dockerfile)
 *
 * Ends with 0 when all is well, 1 when something is wrong, 64 when it was called wrongly.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { account, type Account } from "./account.ts"
import { readDefinitions, type Definitions, type Product } from "./definitions.ts"
import { open, type Files } from "./files.ts"
import { readGradle } from "./gradle.ts"
import { clean, readText } from "./legal.ts"
import { readLockfile } from "./lockfile.ts"
import { isObject } from "./parts.ts"
import { bundle, isNotices, NOTICES, writeNotices } from "./write.ts"

/** The program's exit codes (PROTOCOL §10.7); 64 is EX_USAGE of sysexits.h. */
export const EXIT = { well: 0, wrong: 1, usage: 64 } as const

class Usage extends Error {}

const OPTIONS = {
  asked: { type: "string", multiple: true, default: [] as string[] },
  at: { type: "string", default: "" },
  built: { type: "string" },
  definitions: { type: "string", default: dirname(dirname(fileURLToPath(import.meta.url))) },
  gradle: { type: "string" },
  "left-out": { type: "string", multiple: true, default: [] as string[] },
  lock: { type: "string" },
  out: { type: "string" },
  packages: { type: "string" },
  release: { type: "boolean", default: false },
  "version-file": { type: "string" },
} as const

function readVersion(path: string): string {
  const read: unknown = JSON.parse(readFileSync(path, "utf8"))
  const version = isObject(read) ? read.version : undefined
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`${path}: holds no version such as 1.0.0`)
  return version
}

/** Only `node_modules/` of the folder: a checkout around it may be large and is nobody's business here. */
function readInstalled(folder: string): Files {
  return new Map([...open(join(folder, "node_modules"))].map(([path, file]) => [`node_modules/${path}`, file]))
}

/** What differs between the notices a product carries and those it should. */
function compare(built: Files, product: Product, made: ReadonlyMap<string, Buffer>): string[] {
  const at = product.notices ? `${product.notices}/` : ""
  if (!built.has(at + NOTICES)) return [`${at}${NOTICES}: the product carries no notices; make them and put them there before it is packed`]
  const wrong: string[] = []
  for (const [path, bytes] of made) {
    const there = built.get(at + path)
    if (!there) wrong.push(`${at}${path}: is missing in the product`)
    else if (!there.read().equals(bytes)) wrong.push(`${at}${path}: isn't what this product needs now; make the notices anew`)
  }
  for (const path of built.keys()) if (isNotices(product.notices, path) && !made.has(path.slice(at.length))) wrong.push(`${path}: belongs to no part of this product; make the notices anew`)
  return wrong
}

function notices(definitions: Definitions, product: Product, version: string, done: Account): Map<string, Buffer> {
  const own = definitions.ownLicence
  const text = own ? definitions.text(own.file) : undefined
  if (own && !text) throw new Error(`by-hand/texts/${own.file}: the text of Nebrio's own licence isn't there`)
  return writeNotices(product, version, done.entries, own, text && readText(text))
}

export function main(args: readonly string[], say: (line: string) => void): number {
  // Paths out of an archive are others' words too.
  const tell = (line: string): void => say(clean(line))
  try {
    let parsed
    try {
      parsed = parseArgs({ args: [...args], options: OPTIONS, allowPositionals: true })
    } catch (e) {
      throw new Usage((e as Error).message)
    }
    const { values, positionals: [task, ...rest] } = parsed
    const need = (name: "built" | "out" | "version-file"): string => {
      const value = values[name]
      if (!value) throw new Usage(`--${name} is missing`)
      return value
    }
    if (task !== "make" && task !== "check" && task !== "bundle") throw new Usage("say what to do: make, check or bundle")
    const definitions = readDefinitions(resolve(values.definitions))
    const version = readVersion(need("version-file"))

    if (task === "bundle") {
      const out = need("out")
      const made = new Map<string, Map<string, Buffer>>()
      for (const pair of rest) {
        const cut = pair.indexOf("=")
        const id = pair.slice(0, Math.max(0, cut))
        if (!definitions.products.has(id)) throw new Usage(`"${pair}" isn't <product>=<folder>; the products are ${[...definitions.products.keys()].sort().join(", ")}`)
        const files = open(pair.slice(cut + 1))
        if (!files.has(NOTICES)) throw new Error(`${id}: no notices in the folder given for it`)
        if (made.has(id)) throw new Usage(`${id} is given twice`)
        made.set(id, new Map([...files].filter(([path]) => isNotices("", path)).map(([path, file]) => [path, file.read()])))
        if (!made.get(id)!.get(NOTICES)!.toString("utf8").startsWith(`Nebrio ${version}, ${definitions.products.get(id)!.title}: `)) throw new Error(`${id}: the notices given for it are another version's or another product's`)
      }
      for (const id of values["left-out"]) if (!definitions.products.has(id) || made.has(id)) throw new Usage(`--left-out ${id}: is no product, or is given all the same`)
      const missing = [...definitions.products.keys()].filter((id) => !made.has(id) && !values["left-out"].includes(id)).sort()
      if (missing.length) throw new Error(`nothing was given for ${missing.join(", ")}; name what this release does without by --left-out`)
      const { name, bytes } = bundle(version, made)
      mkdirSync(out, { recursive: true })
      writeFileSync(join(out, name), bytes)
      tell(`${join(out, name)}: the notices of ${made.size} products`)
      return EXIT.well
    }

    const product = definitions.products.get(rest[0] ?? "")
    if (!product || rest.length !== 1) throw new Usage(`name one product: ${[...definitions.products.keys()].sort().join(", ")}`)
    const out = task === "make" ? need("out") : ""
    if (out && existsSync(out) && readdirSync(out).length) throw new Usage(`${out} holds something already; give a new folder`)
    const built = open(need("built"), values.at)
    const done = account(
      product,
      {
        built,
        ...(values.lock ? { npm: readLockfile(readFileSync(values.lock, "utf8")) } : {}),
        ...(values.packages ? { installed: readInstalled(values.packages) } : {}),
        asked: values.asked.flatMap((names) => names.split(/\s+/)).filter(Boolean),
        ...(values.gradle ? { gradle: readGradle(values.gradle) } : {}),
      },
      definitions,
    )
    const made = notices(definitions, product, version, done)
    const wrong = [...done.wrong]
    if (task === "check" && !wrong.length) wrong.push(...compare(built, product, made))
    if (values.release) wrong.push(...done.open)
    else for (const line of done.open) tell(`before a release: ${line}`)
    for (const id of done.unused) tell(`not in this product, so not in its notices: by-hand/${id}.json`)
    for (const line of wrong) tell(`wrong: ${line}`)
    if (wrong.length) {
      tell(`${rest[0]}: ${wrong.length} wrong. ${task === "make" ? "No notices were written." : "It must not be shipped."}`)
      return EXIT.wrong
    }
    if (task === "make") {
      for (const [path, bytes] of made) {
        mkdirSync(dirname(join(out, path)), { recursive: true })
        writeFileSync(join(out, path), bytes)
      }
      tell(`${out}: notices for ${done.entries.length} parts. They belong in ${product.notices ? `${product.notices}/` : "the top folder"} of ${rest[0]}`)
    } else tell(`${rest[0]}: ${done.entries.length} parts of others, each with its notice`)
    return EXIT.well
  } catch (e) {
    tell(`${e instanceof Usage ? "usage" : "wrong"}: ${(e as Error).message}`)
    return e instanceof Usage ? EXIT.usage : EXIT.wrong
  }
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2), (line) => console.log(line))
