/**
 * What of the server's tree is shipped. The tree may be a checkout or the folder out of `nebrio-host-<v>.tar.gz`; both hold the same program. A file that is
 * neither known to be shipped nor known to stay behind stops the build, so that nothing is left out or let out unseen.
 */
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join, matchesGlob } from "node:path"

/** The program's files: what the server reads while it runs, and its books. */
const SHIPPED = ["contract/package.json", "contract/ts/*.ts", "nb", "nebrio", "package-lock.json", "package.json", "server/*/releases.json", "server/*/src/**", "version.json"]
/** For the work on it, or made anew for each package (the notices). */
const STAYS = [
  "*.md", "*.tsv", "LICENSE", ".gitattributes", ".gitignore", ".npmrc", "NOTICES", "container/**", "contract/**", "install/**", "licences/**", "notices.json", "package/**",
  "server/*/*.md", "server/*/test/**", "test/**", "tools/**", "tsconfig.json",
]
/** The commands: they run, whatever rights the tree has them with. */
const RUN = ["nb", "nebrio"]
/** Not looked into: the packages are taken by the lockfile, and what else lies beside the server in the repository is none of its. */
const NOT_ENTERED = [".git", ".github", "app", "docs", "node_modules", "notices", "release", "scratch"]

/** Packages the lockfile names that are built into another one and do nothing while the server runs. */
const PART_OF_THE_BUILD = ["node-addon-api"]
/**
 * Of node-pty: its program, its licence, and its own source for Unix, a comment of which holds the licence of a piece of tmux. What stays behind is for
 * Windows, for building, or notes the folders of the computer it was built on (`build/config.gypi`).
 */
const PTY = ["LICENSE", "README.md", "lib/**/*.js", "package.json", "src/unix/*"]
const PTY_STAYS = "**/*.test.js"
/** The part that opens terminals, where node-pty looks for it. */
export const PTY_PART = "node_modules/node-pty/build/Release/pty.node"
const PTY_READY = "node_modules/node-pty/prebuilds"

const fits = (path: string, globs: readonly string[]): boolean => globs.some((g) => matchesGlob(path, g))

/** Every file and link below a folder, by its path from there; `copy` refuses the links. */
export function filesIn(root: string, skip: readonly string[] = []): string[] {
  const out: string[] = []
  const look = (inside: string): void => {
    for (const entry of readdirSync(join(root, inside), { withFileTypes: true })) {
      const path = inside ? `${inside}/${entry.name}` : entry.name
      if (inside === "" && skip.includes(entry.name)) continue
      if (entry.isDirectory()) look(path)
      else out.push(path)
    }
  }
  look("")
  return out.sort()
}

/** Files, links and folders below a folder, by their whole paths; a link is named and never entered. */
export function everything(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((f) => [join(root, f.name), ...(f.isDirectory() ? everything(join(root, f.name)) : [])]).sort()
}

/** Copies one file with the rights a package's file has: everybody reads it, only its owner writes it. */
export function copy(from: string, to: string, runs?: boolean): void {
  const s = lstatSync(from)
  if (!s.isFile()) throw new Error(`${from} isn't a plain file, and only those are shipped`)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  chmodSync(to, (runs ?? (s.mode & 0o100) !== 0) ? 0o755 : 0o644)
}

export function readVersion(tree: string): string {
  const { version } = JSON.parse(readFileSync(join(tree, "version.json"), "utf8")) as { version?: unknown }
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error("version.json names no version such as 1.0.0")
  return version
}

interface Locked { dev?: boolean; optional?: boolean; version?: string }

/** The packages the program needs while it runs, by their place in the tree. */
export function packagesOf(tree: string): string[] {
  const { packages } = JSON.parse(readFileSync(join(tree, "package-lock.json"), "utf8")) as { packages: Record<string, Locked> }
  return Object.entries(packages).filter(([place, p]) => place !== "" && !p.dev && !PART_OF_THE_BUILD.includes(place.split("node_modules/").at(-1)!)).map(([place]) => place).sort()
}

export interface Take {
  /** The server's tree, and the folder that holds its `node_modules/`. */
  server: string
  packages: string
  to: string
  /** `linux`: the terminals' part as built here, or this file. `mac`: the ready ones that come with node-pty, for both processors. */
  system: "linux" | "mac"
  pty?: string
}

export function takeProgram(o: Take): void {
  const files = filesIn(o.server, NOT_ENTERED)
  const strangers = files.filter((f) => !fits(f, SHIPPED) && !fits(f, STAYS))
  if (strangers.length > 0) throw new Error(`the server's tree has files that src/take.ts doesn't know: ${strangers.slice(0, 5).join(", ")}${strangers.length > 5 ? ` and ${strangers.length - 5} more` : ""}. Say there whether they are shipped`)
  for (const needed of [...RUN, "package-lock.json", "package.json", "server/program/src/main.ts", "version.json"]) if (!files.includes(needed)) throw new Error(`the server's tree has no ${needed}`)
  for (const f of files) if (fits(f, SHIPPED)) copy(join(o.server, f), join(o.to, f), RUN.includes(f) ? true : undefined)

  const { packages } = JSON.parse(readFileSync(join(o.server, "package-lock.json"), "utf8")) as { packages: Record<string, Locked> }
  for (const place of packagesOf(o.server)) {
    const from = join(o.packages, place)
    if (!existsSync(join(from, "package.json"))) throw new Error(`${place} isn't installed; run npm ci in the server's tree first`)
    const { version } = JSON.parse(readFileSync(join(from, "package.json"), "utf8")) as { version?: string }
    if (version !== packages[place]!.version) throw new Error(`${place} is ${version} and the lockfile names ${packages[place]!.version}; run npm ci`)
    const ofPty = place === "node_modules/node-pty"
    for (const f of filesIn(from, ["node_modules"])) if (!ofPty || (fits(f, PTY) && !matchesGlob(f, PTY_STAYS))) copy(join(from, f), join(o.to, place, f))
  }
  if (o.system === "linux") {
    const built = o.pty ?? join(o.packages, PTY_PART)
    if (!existsSync(built)) throw new Error(`${built} isn't there: node-pty has to be built for this processor first (service/build-pty.sh)`)
    copy(built, join(o.to, PTY_PART), false)
  } else
    for (const kind of ["darwin-arm64", "darwin-x64"])
      for (const [name, runs] of [["pty.node", false], ["spawn-helper", true]] as const) copy(join(o.packages, PTY_READY, kind, name), join(o.to, PTY_READY, kind, name), runs)
}
