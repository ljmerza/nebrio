/** What must hold in the server's tree. Each rule says what is wrong in a line that also says what to do. */
import { isBuiltin } from "node:module"
import { posix } from "node:path"
import { importsOf, packageOf, type Found } from "./imports.ts"
import { AROUND, folderOf, PARTS, partNamed, type Part } from "./parts.ts"
import type { Tree } from "./tree.ts"

export type Verdict = {
  /** What is wrong: the check fails. */
  readonly problems: readonly string[]
  /** What isn't finished yet, and is wrong only in a tree that should be whole. */
  readonly open: readonly string[]
}

/** The oldest Node the server is made for (contract/DESIGN.md §11.4). */
export const OLDEST_NODE = 24
/** As SPDX writes it. */
const LICENCE = "MIT"
/** The Android version code is major × 1,000,000 + minor × 1,000 + patch (§11.2): from 1,000 on, two versions would share one. */
const VERSION_PART_BELOW = 1000
const REGISTRY = "https://registry.npmjs.org/"

type Place =
  | { readonly in: "contract" | "root" | "tools" | "trying" }
  | { readonly in: "part"; readonly part: Part; readonly tests: boolean }
  | { readonly in: "nowhere" }

export const isCode = (path: string): boolean => /\.[cm]?[jt]s$/.test(path)
const isTest = (path: string): boolean => path.endsWith(".test.ts")

function placeOf(path: string): Place {
  const [top, second, third] = path.split("/")
  if (path === top) return { in: "root" }
  if (top === "contract") return { in: "contract" }
  if (top === "test") return { in: "trying" }
  if (top === "tools") return { in: "tools" }
  const around = AROUND.find((p) => p.name === top)
  if (around) return { in: "part", part: around, tests: second === "test" || second === "try" || isTest(path) }
  const part = top === "server" && second !== undefined ? partNamed(second) : undefined
  return part ? { in: "part", part, tests: third === "test" || isTest(path) } : { in: "nowhere" }
}

/** Why a file at `from` may not import the file at `to`, or undefined if it may. */
function whyNot(from: Place, to: Place, toPath: string, how: Found["kind"]): string | undefined {
  if (toPath === "version.json" || (to.in === "contract" && from.in !== "tools")) return undefined
  if (from.in === "contract") return "the contract imports only from itself"
  // A tool may try the whole server as somebody outside it does: with what test/ has for that, and by starting a program of the tree.
  if (from.in === "tools") return to.in === "tools" || to.in === "trying" || how === "path" ? undefined : "tools/ look at the server and use nothing of it; they may start a program of it by its path"
  if (from.in === "trying") return to.in === "trying" ? undefined : "test/ serves every part, so it imports only from itself and the contract"
  if (from.in !== "part") return "it lies in no part"
  if (to.in === "trying") return from.tests ? undefined : "what is shipped uses nothing of test/"
  if (to.in !== "part") return "it lies outside the server and the contract"
  if (to.part === from.part) return to.tests && !from.tests ? "what is shipped uses nothing of its tests" : undefined
  // The parts are joined in the later ones: their tests may build on the kits an earlier part tries itself with.
  if (to.tests && !(from.tests && !isTest(toPath) && to.part.wave < from.part.wave)) return `another part's tests are its own; what several need goes to test/`
  // Whoever answers a port has a test against the type of the one who calls, and that one may stand higher.
  if (from.tests && how === "types" && toPath === `${folderOf(to.part)}/src/ports.ts`) return undefined
  if (to.part.wave < from.part.wave) return undefined
  return `${from.part.name} is of wave ${from.part.wave} and ${to.part.name} of wave ${to.part.wave}, and imports go only to an earlier one; type what is needed in ${folderOf(from.part)}/src/ports.ts`
}

type Manifest = {
  version?: unknown
  license?: unknown
  engines?: { node?: unknown }
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  nebrio?: { packages?: Record<string, { why?: unknown; native?: unknown }> }
}
type Locked = { version?: unknown; resolved?: unknown; integrity?: unknown; hasInstallScript?: unknown; link?: unknown; inBundle?: unknown }
type Lockfile = { version?: unknown; packages?: Record<string, Locked & Manifest> }

export function judge(tree: Tree): Verdict {
  const problems: string[] = []
  const open: string[] = []
  const wrong = (where: string, what: string): void => void problems.push(`${where}: ${what}`)
  const json = <T>(path: string): T | undefined => {
    const read = tree.files.get(path)
    if (!read) return void wrong(path, "isn't there")
    try {
      return JSON.parse(read().toString("utf8")) as T
    } catch {
      return void wrong(path, "isn't JSON")
    }
  }

  const manifest = json<Manifest>("package.json") ?? {}
  const shipped = manifest.dependencies ?? {}
  const forWork = manifest.devDependencies ?? {}
  const named = { ...forWork, ...shipped }
  /** Packages something imports. */
  const used = new Set<string>()
  const parts = new Set<Part>()

  for (const link of tree.links) wrong(link, "is a link or no ordinary file; the tree holds only files")
  for (const path of tree.ignored) wrong(path, ".gitignore keeps it from being committed, so it would be missing in a checkout; give it another name, or make it when it is needed")

  // --- Where files lie ---------------------------------------------------------------------------------------------

  const contractHas = new Map<string, string>()
  for (const [path, read] of tree.files) if (path.startsWith("contract/")) contractHas.set(read().toString("base64"), path)
  const strange = new Set<string>()
  for (const [path, read] of tree.files) {
    const place = placeOf(path)
    if (place.in === "nowhere") strange.add(path.split("/").slice(0, 2).join("/"))
    if (place.in !== "part") continue
    parts.add(place.part)
    const name = posix.basename(path)
    const own = `${folderOf(place.part)}/src/ports.ts`
    if (/^seams?\b.*\.ts$/.test(name) || (name === "ports.ts" && path !== own)) wrong(path, `a part has one file for what it needs of others, ${own}`)
    const bytes = read()
    const copyOf = bytes.length ? contractHas.get(bytes.toString("base64")) : undefined
    if (copyOf) wrong(path, `is a copy of ${copyOf}; use that one`)
    else if (path.slice(folderOf(place.part).length + 1).split("/").slice(0, -1).includes("contract")) wrong(path, "there is one contract for all, contract/; nothing of it is kept in a part")
  }
  for (const s of strange) wrong(s, "is no part of the server; tools/parts.ts names them")

  // --- Imports -----------------------------------------------------------------------------------------------------

  const imported = new Set<string>()
  const holdsTests: string[] = []
  for (const [path, read] of tree.files) {
    const place = placeOf(path)
    if (!isCode(path) || place.in === "root" || place.in === "nowhere") continue
    const { found, unreadable } = importsOf(read().toString("utf8"))
    for (const line of unreadable) wrong(`${path}:${line}`, "imports something that is only known when it runs, so nobody can check it; write the name out")
    for (const f of found) {
      const where = `${path}:${f.line}`
      if (/^\.\.?(\/|$)/.test(f.target)) {
        const to = posix.join(posix.dirname(path), f.target)
        // A path may name a folder, or a file that is made later; an import must lead to a file.
        if (f.kind !== "path" && !tree.files.has(to)) {
          wrong(where, `"${f.target}" leads to no file of the tree`)
          continue
        }
        imported.add(to)
        if (to.split("/")[0] === "..") wrong(where, `"${f.target}" leads out of the tree`)
        else if (f.kind !== "path" || tree.files.has(to)) {
          const why = whyNot(place, placeOf(to), to, f.kind)
          if (why) wrong(where, `may not import "${f.target}": ${why}`)
        }
        continue
      }
      if (f.kind === "path") continue
      if (f.target.startsWith("node:")) {
        if (!isBuiltin(f.target)) wrong(where, `Node has nothing called "${f.target}"`)
        if (f.target === "node:test" && f.kind === "code") holdsTests.push(path)
        continue
      }
      if (isBuiltin(f.target)) {
        wrong(where, `write "node:${f.target}", which no package can stand in for`)
        continue
      }
      const name = packageOf(f.target)
      const types = `@types/${name.replace(/^@(.*)\//, "$1__")}`
      used.add(name).add(types)
      const shipping = place.in === "contract" || (place.in === "part" && !place.tests)
      if (f.kind === "types" && (name in named || types in named)) continue
      if (!(name in named)) wrong(where, `package.json doesn't name "${name}"`)
      else if (shipping && !(name in shipped)) wrong(where, `"${name}" is needed when the server runs; package.json names it for the work on it only (devDependencies)`)
    }
  }
  for (const path of holdsTests) if (!isTest(path) && !imported.has(path)) wrong(path, "holds tests that nothing runs; its name must end in .test.ts")

  // --- The manifest ------------------------------------------------------------------------------------------------

  if ("version" in manifest) wrong("package.json", "the version stands in version.json alone")
  if (manifest.license !== LICENCE) wrong("package.json", `"license" must be "${LICENCE}", as LICENSE is`)
  if (!tree.files.get("LICENSE")?.().toString("utf8").startsWith(`${LICENCE} License\n\nCopyright (c) `)) wrong("LICENSE", `isn't there, or isn't the ${LICENCE} licence with who holds the copyright`)
  if (manifest.engines?.node !== `>=${OLDEST_NODE}`) wrong("package.json", `engines.node must be ">=${OLDEST_NODE}", the oldest Node the server is made for`)
  for (const other of ["optionalDependencies", "peerDependencies"] as const) if (manifest[other]) wrong("package.json", `${other} isn't used here; a package is needed or it isn't`)
  const reasons = manifest.nebrio?.packages ?? {}
  const missing = [...PARTS, ...AROUND].filter((p) => !parts.has(p))
  // The type check is run and Node's types are named by tsconfig.json, so no file imports these two.
  used.add("typescript").add("@types/node")
  for (const [name, version] of Object.entries(named)) {
    if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) wrong("package.json", `"${name}" must have one exact version, and has "${version}"`)
    if (name in shipped && name in forWork) wrong("package.json", `"${name}" is named twice`)
    if (!reasons[name]?.why) wrong("package.json", `nebrio.packages must say what "${name}" is for`)
    if (!used.has(name)) {
      if (missing.length) open.push(`package.json: nothing imports "${name}" yet`)
      else wrong("package.json", `nothing imports "${name}"; take it out`)
    }
  }
  for (const name of Object.keys(reasons)) if (!(name in named)) wrong("package.json", `nebrio.packages speaks of "${name}", which isn't needed`)
  for (const p of missing) open.push(`${folderOf(p)}: isn't there`)

  // --- The version -------------------------------------------------------------------------------------------------

  const version = json<Record<string, unknown>>("version.json")
  if (version) {
    const numbers = typeof version.version === "string" ? /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version.version) : null
    if (!numbers || Object.keys(version).length !== 1) wrong("version.json", `holds "version" and nothing else, as { "version": "1.0.0" }`)
    else if (Number(numbers[2]) >= VERSION_PART_BELOW || Number(numbers[3]) >= VERSION_PART_BELOW) wrong("version.json", `the second and third number must stay below ${VERSION_PART_BELOW}, or two versions get the same Android version code`)
  }

  // --- The lockfile ------------------------------------------------------------------------------------------------

  const lock = json<Lockfile>("package-lock.json")
  if (lock) {
    const root = lock.packages?.[""] ?? {}
    const same = (a: Record<string, string> = {}, b: Record<string, string> = {}): boolean => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())
    if (!same(root.dependencies, manifest.dependencies) || !same(root.devDependencies, manifest.devDependencies) || root.engines?.node !== manifest.engines?.node || root.license !== manifest.license) wrong("package-lock.json", "doesn't fit package.json; run npm install --package-lock-only")
    if ("version" in lock || "version" in root) wrong("package-lock.json", "the version stands in version.json alone")
    let unproven = 0
    for (const [path, entry] of Object.entries(lock.packages ?? {})) {
      if (!path) continue
      const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length)
      if (typeof entry.version !== "string") wrong("package-lock.json", `"${name}" has no version`)
      if (typeof entry.resolved !== "string" || !entry.resolved.startsWith(REGISTRY)) wrong("package-lock.json", `"${name}" must come from ${REGISTRY}`)
      if (typeof entry.integrity !== "string") unproven++
      if (path === `node_modules/${name}` && name in named && entry.version !== named[name]) wrong("package-lock.json", `"${name}" is ${entry.version}, and package.json wants ${named[name]}`)
      if (entry.hasInstallScript && !reasons[name]?.native) wrong("package.json", `"${name}" runs something when it is installed; nebrio.packages must say under "native" why, and what happens where it has no ready build`)
    }
    for (const name of Object.keys(named)) if (!lock.packages?.[`node_modules/${name}`]) wrong("package-lock.json", `"${name}" is missing; run npm install --package-lock-only`)
    if (unproven) open.push(`package-lock.json: ${unproven} packages have no fingerprint; npm update --package-lock-only, once with a network, puts them in`)
  }

  // --- Line ends ---------------------------------------------------------------------------------------------------

  for (const [path, read] of tree.files) {
    const bytes = read()
    const script = isCode(path) || path.endsWith(".sh") || bytes.subarray(0, 2).toString("latin1") === "#!"
    if (script && bytes.includes("\r\n")) wrong(path, "has Windows line ends, and a script with them doesn't start on Linux or a Mac")
  }

  return { problems, open }
}
