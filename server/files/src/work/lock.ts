/**
 * What a project's lock files name (DESIGN §10.18, SAFETY TS-78): names, exact versions and sums, read as data
 * from a commit. No package manager is started and nothing is fetched. A lock file is anybody's words, so nothing in it
 * decides where something is fetched: an address in it is only looked at to leave out what isn't kept at the registry, and
 * never comes out of here. A name or version that isn't one the registry could have, doesn't either.
 */
import { Place, Stop } from "../changes/disk.ts"
import { judgeOf, shownPath } from "../changes/look.ts"
import { FOLDER, readTree, type TreeEntry } from "../changes/objects.ts"
import { findRepository, Repository } from "../changes/repo.ts"
import { isPlain } from "../changes/status.ts"
import { JobBudget, notDone, type WorkKit } from "./reader.ts"
import { NotToml, readToml, type Table, type Value } from "./toml.ts"
import { WORK } from "../values.ts"
import type { LockedPackage, LockKind, LocksRead, WorkJob } from "./types.ts"

type Registry = LockedPackage["registry"]
type File = LockedPackage["files"][number]

/** It isn't a lock file of its kind. */
class NotRead extends Error {}

// ---- what a registry takes ----

const NPM_NAME = /^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/
const NPM_VERSION = /^\d{1,16}\.\d{1,16}\.\d{1,16}(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const PYPI_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/
const PYPI_VERSION = /^[0-9A-Za-z][0-9A-Za-z.!+_-]*$/
const PYPI_FILE = /^[A-Za-z0-9][A-Za-z0-9._+!-]*\.(?:tar\.bz2|tar\.gz|tar\.xz|tgz|whl|zip)$/
const CRATE_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

/** As the registry has it, or undefined for what none could have. */
function named(registry: Registry, name: unknown, version: unknown): { name: string; version: string } | undefined {
  if (typeof name !== "string" || typeof version !== "string" || name.length > 214 || version.length > 128 || name.includes("..") || version.includes("..")) return undefined
  const [n, v] = registry === "npm" ? [NPM_NAME, NPM_VERSION] : registry === "pypi" ? [PYPI_NAME, PYPI_VERSION] : [CRATE_NAME, NPM_VERSION]
  if (!n.test(name) || !v.test(version)) return undefined
  return { name: registry === "pypi" ? name.toLowerCase().replace(/[-_.]+/g, "-") : name, version }
}

const hexSum = (algorithm: string, sum: unknown): File | undefined => (algorithm === "sha256" && typeof sum === "string" && /^[0-9a-fA-F]{64}$/.test(sum) ? { algorithm, sum: sum.toLowerCase() } : undefined)

/** `sha512-<base64>`, several with spaces between: the strongest that counts. */
function npmSum(said: unknown): File | undefined {
  if (typeof said !== "string" || said.length > WORK.lockLine) return undefined
  let best: File | undefined
  for (const one of said.split(/\s+/)) {
    const m = /^(sha256|sha512)-([A-Za-z0-9+/]+={0,2})(?:\?.*)?$/.exec(one)
    if (!m) continue
    const b = Buffer.from(m[2]!, "base64")
    const algorithm = m[1] as File["algorithm"]
    if (b.length !== (algorithm === "sha512" ? 64 : 32) || b.toString("base64") !== m[2]) continue
    if (!best || algorithm === "sha512") best = { algorithm, sum: b.toString("hex") }
  }
  return best
}

const hostOf = (address: string): string | undefined => /^https:\/\/([a-z0-9.-]+)\//.exec(address.slice(0, 300))?.[1]
const atNpm = (address: unknown): boolean => address === undefined || (typeof address === "string" && ["registry.npmjs.org", "registry.yarnpkg.com"].includes(hostOf(address) ?? ""))
const atPypi = (address: string): boolean => hostOf(address) === "files.pythonhosted.org"
const isPypi = (address: string): boolean => ["https://pypi.org/simple", "https://pypi.python.org/simple"].includes(address.replace(/\/$/, ""))
const CRATES = new Set(["registry+https://github.com/rust-lang/crates.io-index", "sparse+https://index.crates.io/"])

// ---- gathering ----

class Found {
  readonly packages = new Map<string, LockedPackage>()
  /** How many more may be told of what crates build on. */
  buildsOnLeft: number = WORK.buildsOnAll
  readonly leftOut = { weak: 0, elsewhere: 0, odd: 0, beyond: 0 }
  /** Whether the file now read had anything with a sum that counts. */
  any = false
  readonly tick: () => void
  constructor(tick: () => void) {
    this.tick = tick
  }

  /** The package, if it wasn't there yet. */
  add(registry: Registry, name: unknown, version: unknown, files: (File | undefined)[]): LockedPackage | undefined {
    this.tick()
    const n = named(registry, name, version)
    if (!n) return void this.leftOut.odd++
    const good = files.filter((f) => f !== undefined).slice(0, WORK.lockFiles)
    if (good.length === 0) return void this.leftOut.weak++
    this.any = true
    const key = `${registry} ${n.name} ${n.version}`
    const had = this.packages.get(key)
    if (!had && this.packages.size >= WORK.packages) return void this.leftOut.beyond++
    const p = had ?? { registry, ...n, files: [] }
    if (!had) this.packages.set(key, p)
    for (const f of good) if (p.files.length < WORK.lockFiles && !p.files.some((x) => x.algorithm === f.algorithm && x.sum === f.sum)) p.files.push(f)
    return had ? undefined : p
  }
  elsewhere(): void {
    this.tick()
    this.leftOut.elsewhere++
  }
}

// ---- npm ----

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

function packageLock(text: string, out: Found): void {
  let all: unknown
  try {
    all = JSON.parse(text)
  } catch {
    throw new NotRead()
  }
  if (!isObject(all)) throw new NotRead()
  if (isObject(all.packages)) {
    for (const [where, e] of Object.entries(all.packages)) {
      out.tick()
      const at = where.lastIndexOf("node_modules/")
      if (at < 0 || !isObject(e) || e.link === true) continue
      if (!atNpm(e.resolved)) out.elsewhere()
      else out.add("npm", e.name ?? where.slice(at + 13), e.version, [npmSum(e.integrity)])
    }
    return
  }
  const waiting = [all.dependencies]
  while (waiting.length > 0) {
    const d = waiting.pop()
    if (!isObject(d)) continue
    for (const [key, e] of Object.entries(d)) {
      out.tick()
      if (!isObject(e)) continue
      waiting.push(e.dependencies)
      let name = key
      let version = e.version
      const other = typeof version === "string" && version.length < 500 ? /^npm:(.+)@([^@]+)$/.exec(version) : null
      if (other) [name, version] = [other[1]!, other[2]!]
      if (!atNpm(e.resolved) || (typeof version === "string" && version.includes(":"))) out.elsewhere()
      else out.add("npm", name, version, [npmSum(e.integrity)])
    }
  }
}

const unquoted = (s: string): string => (/^'.*'$/s.test(s) ? s.slice(1, -1).replaceAll("''", "'") : /^".*"$/s.test(s) ? s.slice(1, -1) : s)

/** Only what pnpm itself writes, and what a formatter makes of it: no other YAML is understood. */
function pnpmLock(text: string, out: Found): void {
  if (!/^lockfileVersion:/m.test(text)) throw new NotRead()
  const old = /^lockfileVersion: *['"]?[0-8](?:\.|['"\s])/m.test(text)
  let section = ""
  let key: string | undefined
  let says = new Map<string, string>()
  let inside = false
  const put = (part: string): void => {
    const cut = part.indexOf(":")
    if (cut > 0) says.set(unquoted(part.slice(0, cut).trim()), unquoted(part.slice(cut + 1).trim()))
  }
  const done = (): void => {
    if (key === undefined) return
    const k = key.replace(/\(.*$/s, "")
    const m = /^\/?((?:@[^/@]+\/)?[^/@]+)@([^/@:]+)$/.exec(k) ?? /^\/((?:@[^/@]+\/)?[^/@]+)\/([^/_]+)(?:_.*)?$/.exec(k)
    if (!m || (old && !k.startsWith("/")) || !atNpm(says.get("tarball"))) out.elsewhere()
    else out.add("npm", m[1], m[2], [npmSum(says.get("integrity"))])
    key = undefined
  }
  for (const raw of text.split("\n")) {
    out.tick()
    const l = raw.trimEnd()
    if (l === "" || l.trimStart().startsWith("#")) continue
    const deep = l.length - l.trimStart().length
    if (deep === 0) {
      done()
      section = l.replace(/:.*$/s, "")
    } else if (section !== "packages") continue
    else if (l.length > WORK.lockLine) {
      if (deep === 2) done()
    } else if (deep === 2) {
      done()
      if (!/:(?: *\{\})?$/.test(l)) continue
      key = unquoted(l.trim().replace(/:(?: *\{\})?$/, ""))
      says = new Map()
      inside = false
    } else if (deep === 4) {
      inside = l.startsWith("    resolution:")
      const flow = inside ? /^\{(.*)\}$/.exec(l.slice(15).trim())?.[1] : undefined
      if (flow !== undefined) for (const part of flow.split(", ")) put(part)
    } else if (inside) put(l.trim().replace(/,$/, ""))
  }
  done()
}

function yarnLock(text: string, out: Found): void {
  // From yarn 2 on the sums are of archives yarn made itself: no registry has a file with one.
  if (/^__metadata:/m.test(text)) return
  if (!/^# yarn lockfile v1/m.test(text)) throw new NotRead()
  let specs: string | undefined
  let says = new Map<string, string>()
  const done = (): void => {
    if (specs === undefined) return
    const names = new Set<string>()
    let foreign = false
    for (const raw of specs.split(", ")) {
      const s = unquoted(raw.trim())
      const at = s.indexOf("@", 1)
      const asked = at < 0 ? "" : s.slice(at + 1)
      if (asked.startsWith("npm:")) {
        const to = asked.slice(4)
        names.add(to.indexOf("@", 1) < 0 ? to : to.slice(0, to.indexOf("@", 1)))
      } else {
        names.add(at < 0 ? s : s.slice(0, at))
        if (asked.includes(":")) foreign = true
      }
    }
    if (foreign || !atNpm(says.get("resolved"))) out.elsewhere()
    else out.add("npm", names.size === 1 ? [...names][0] : undefined, says.get("version"), [npmSum(says.get("integrity"))])
    specs = undefined
  }
  for (const raw of text.split("\n")) {
    out.tick()
    const l = raw.trimEnd()
    if (l === "" || l.startsWith("#")) continue
    if (l[0] !== " ") {
      done()
      if (l.length > 10 * WORK.lockLine || !l.endsWith(":")) continue
      specs = l.slice(0, -1)
      says = new Map()
    } else if (specs !== undefined && l.length <= WORK.lockLine) {
      const m = /^ {2}([a-z]+) (\S.*)$/.exec(l)
      if (m) says.set(m[1]!, unquoted(m[2]!))
    }
  }
  done()
}

// ---- Python and Rust ----

const table = (v: Value | undefined): Table => (v instanceof Map ? v : new Map())
const tables = (v: Value | undefined): Table[] => (Array.isArray(v) ? v.filter((x) => x instanceof Map) : [])
const words = (v: Value | undefined): string => (typeof v === "string" ? v : "")

function pypiFile(hash: string, name: string): File | undefined {
  const cut = hash.indexOf(":")
  const f = hexSum(hash.slice(0, cut), hash.slice(cut + 1))
  if (!f) return undefined
  return name.length <= 255 && PYPI_FILE.test(name) && !name.includes("..") ? { ...f, file: name } : f
}

function uvLock(text: string, out: Found): void {
  for (const p of tables(readToml(text, out.tick).get("package"))) {
    if (!isPypi(words(table(p.get("source")).get("registry")))) {
      out.elsewhere()
      continue
    }
    const files = [...(p.get("sdist") instanceof Map ? [table(p.get("sdist"))] : []), ...tables(p.get("wheels"))]
    out.add("pypi", p.get("name"), p.get("version"), files.map((f) => {
      const url = words(f.get("url"))
      return atPypi(url) ? pypiFile(words(f.get("hash")), url.slice(url.lastIndexOf("/") + 1)) : undefined
    }))
  }
}

function poetryLock(text: string, out: Found): void {
  const all = readToml(text, out.tick)
  const apart = table(table(all.get("metadata")).get("files"))
  for (const p of tables(all.get("package"))) {
    // Only what comes from somewhere else than PyPI says from where.
    if (p.has("source")) {
      out.elsewhere()
      continue
    }
    const files = p.has("files") ? tables(p.get("files")) : tables(apart.get(words(p.get("name"))))
    out.add("pypi", p.get("name"), p.get("version"), files.map((f) => pypiFile(words(f.get("hash")), words(f.get("file")))))
  }
}

type Needed = NonNullable<LockedPackage["buildsOn"]>[number]

/**
 * What each name in a `dependencies` list means: cargo writes the name alone, with the version where the file has several of
 * that name, and with the source too where that isn't enough (always, before it was so short). What means more than one is null.
 */
function meanings(packages: Table[], tick: () => void): Map<string, Needed | null> {
  const out = new Map<string, Needed | null>()
  for (const p of packages) {
    tick()
    const n = named("crates", p.get("name"), p.get("version"))
    const [name, version, source] = [words(p.get("name")), words(p.get("version")), words(p.get("source"))]
    for (const said of [name, `${name} ${version}`, `${name} ${version} (${source})`]) out.set(said, n && !out.has(said) ? n : null)
  }
  return out
}

/** Undefined when any of it can't be told: a list that lacks one would be a false one. */
function buildsOn(said: Value | undefined, means: ReadonlyMap<string, Needed | null>, out: Found): Needed[] | undefined {
  if (said === undefined) return []
  if (!Array.isArray(said) || said.length > WORK.buildsOn || said.length > out.buildsOnLeft) return undefined
  const all = new Set<Needed>()
  for (const s of said) {
    out.tick()
    const n = typeof s === "string" ? means.get(s) : undefined
    if (!n) return undefined
    all.add(n)
  }
  out.buildsOnLeft -= all.size
  const key = (n: Needed): string => `${n.name} ${n.version}`
  return [...all].sort((a, b) => (key(a) < key(b) ? -1 : 1))
}

function cargoLock(text: string, out: Found): void {
  const all = readToml(text, out.tick)
  const apart = table(all.get("metadata"))
  const packages = tables(all.get("package"))
  const means = meanings(packages, out.tick)
  for (const p of packages) {
    const source = words(p.get("source"))
    const sum = p.get("checksum") ?? apart.get(`checksum ${words(p.get("name"))} ${words(p.get("version"))} (${source})`)
    if (!CRATES.has(source)) {
      out.elsewhere()
      continue
    }
    // One that is there already is a nearer lock file's: its word on what this one builds on stands, and isn't mixed with another's.
    const fresh = out.add("crates", p.get("name"), p.get("version"), [hexSum("sha256", sum)])
    const on = fresh && buildsOn(p.get("dependencies"), means, out)
    if (on) fresh.buildsOn = on
  }
}

function requirements(text: string, out: Found): void {
  const rows: { name: string; version: string; files: (File | undefined)[] }[] = []
  let other = false
  let row: string[] = []
  const done = (): void => {
    const l = row.join(" ").trim()
    row = []
    if (l === "") return
    if (l.startsWith("-")) {
      const m = /^(?:--extra-index-url|--find-links|--index-url|-f|-i)(?:[ =]\s*|(?=h))(\S+)/.exec(l.slice(0, WORK.lockLine))
      if (m && !isPypi(m[1]!)) other = true
      return
    }
    const [head = "", ...sums] = l.split(/ --hash[= ]/)
    const what = head.split(";")[0]!.trim()
    if (what.length > 500) return void out.leftOut.odd++
    if (/^[^@]*@ ?[a-z+]+:/.test(what) || /^[a-z+]+:\/\//.test(what)) return out.elsewhere()
    const m = /^([A-Za-z0-9._-]+) *(?:\[[^\]]*\])? *={2,3} *([^\s,*]+)$/.exec(what)
    if (!m) return void out.leftOut.weak++
    rows.push({ name: m[1]!, version: m[2]!, files: sums.map((s) => pypiFile(s.trim(), "")) })
  }
  for (const raw of text.split("\n")) {
    out.tick()
    const cut = /(?:^|[ \t])#/.exec(raw)
    const l = (cut ? raw.slice(0, cut.index) : raw).trim()
    if (l.endsWith("\\")) {
      row.push(l.slice(0, -1).trim())
      continue
    }
    row.push(l)
    done()
  }
  done()
  for (const r of rows) other ? out.elsewhere() : out.add("pypi", r.name, r.version, r.files)
}

const KINDS: Record<LockKind, (text: string, out: Found) => void> = {
  "package-lock.json": packageLock, "pnpm-lock.yaml": pnpmLock, "yarn.lock": yarnLock, "uv.lock": uvLock, "poetry.lock": poetryLock, "Cargo.lock": cargoLock, "requirements.txt": requirements,
}

// ---- out of a commit ----

export function readLocks(j: Extract<WorkJob, { kind: "packages" }>, kit: WorkKit): LocksRead {
  const budget = new JobBudget(j.within, { stop: j.stop, inflate: WORK.lookBytes })
  const judge = judgeOf(j.judge)
  const may = (p: string): boolean => judge.judgeReal(p, "view").open
  try {
    const found = findRepository(Place.of(j.folder), may)
    if (!found) return { r: "no_repository" }
    const repo = new Repository(found, may, budget, kit.objects, { objectMax: WORK.lockBytes })
    const commit = j.commit ?? repo.head().id
    if (commit === undefined || repo.objects.size(commit) === undefined) return { r: "no_commit" }
    // The folders on the way, from the top; one the commit hasn't got ends it.
    const ways: { dir: string; rows: TreeEntry[] }[] = []
    let id: string | undefined = repo.commit(commit).tree
    const parts = found.prefix === "" ? [] : found.prefix.split("/")
    for (let i = 0; id !== undefined; i++) {
      const rows: TreeEntry[] = readTree(repo.objects.need(id, "tree"))
      ways.unshift({ dir: parts.slice(0, i).map((x) => `${x}/`).join(""), rows })
      const next = i < parts.length ? rows.find((e) => e.name === parts[i] && e.mode === FOLDER) : undefined
      id = next?.id
    }
    const out = new Found(() => budget.tick())
    const locks: Extract<LocksRead, { r: "read" }>["locks"] = []
    for (const { dir, rows } of ways)
      for (const kind of Object.keys(KINDS) as LockKind[]) {
        const e = rows.find((x) => x.name === kind)
        if (!e || e.mode === FOLDER) continue
        const put = (how: (typeof locks)[number]["how"]): void => void locks.push({ path: shownPath(dir + kind), kind, how })
        if (!isPlain(e.mode)) {
          put("unreadable")
          continue
        }
        if ((repo.objects.size(e.id) ?? 0) > WORK.lockBytes) {
          put("too_large")
          continue
        }
        const text = repo.objects.need(e.id, "blob").toString("utf8")
        budget.check()
        out.any = false
        try {
          KINDS[kind](text, out)
          budget.check()
          put(out.any ? "read" : "no_sums")
        } catch (x) {
          if (!(x instanceof NotRead || x instanceof NotToml)) throw x
          put("unreadable")
        }
      }
    const order = (a: LockedPackage, b: LockedPackage): number => {
      const [x, y] = [`${a.registry} ${a.name} ${a.version}`, `${b.registry} ${b.name} ${b.version}`]
      return x < y ? -1 : x > y ? 1 : 0
    }
    return { r: "read", commit, locks, packages: [...out.packages.values()].sort(order), leftOut: out.leftOut }
  } catch (e) {
    if (!(e instanceof Stop) && !(e instanceof Error)) throw e
    return { r: "failed", why: notDone(e) }
  }
}
