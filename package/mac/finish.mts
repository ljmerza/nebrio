/**
 * The last part of the Mac's package, run by the Node it brings: puts the program and that Node where the one-line installer puts them too (DESIGN §11.1),
 * leads `current` to the new version and runs `nebrio setup`. Everything lies on one disk, so each step is a rename; what was there is put aside and comes
 * back when a newer version can't be set up. It says what it does, asks nothing itself, and is taken away with the package's folder when all is done.
 */
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join } from "node:path"

export interface Finish {
  home: string
  /** The package's folder, as laid down. */
  from: string
  processor: string
  /** Nobody is there to answer. */
  yes: boolean
  say: (line: string) => void
  /** Runs a program with this terminal as its own and gives its exit code. */
  run: (program: string, args: string[], env: Record<string, string>) => number
}

/** The program's exit codes (PROTOCOL §10.7). */
const WELL = 0
const WRONG = 1
const USAGE = 64

const versionIn = (folder: string): string | null => {
  try {
    const { version } = JSON.parse(readFileSync(join(folder, "version.json"), "utf8")) as { version?: unknown }
    return typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) ? version : null
  } catch {
    return null
  }
}

const newer = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]]
  const at = x.findIndex((n, i) => n !== y[i])
  return at >= 0 && x[at]! > y[at]!
}

const there = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined
const isLink = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true

export function finish(o: Finish): number {
  const base = join(o.home, "Library", "Application Support", "nebrio-host")
  const root = join(base, "program")
  // Beside the versions, where each one's launcher looks for it.
  const nodeHome = join(root, "node")
  const current = join(root, "current")
  const no = (why: string, code = WRONG): number => {
    o.say(why)
    return code
  }

  const version = versionIn(join(o.from, "program"))
  const newNode = join(o.from, "node", o.processor)
  if (version === null || !existsSync(join(newNode, "bin/node"))) return no("Something is missing from this package. Fetch it once more. Everything is as it was.")
  const place = join(root, version)
  for (const p of [base, root, nodeHome, place]) if (isLink(p)) return no(`${p} is a link, and Nebrio writes through none. Move it away, then open the package again. Everything is as it was.`)
  if (there(current) && !isLink(current)) return no(`${current} isn't Nebrio's link to the version in use. Move it away, then open the package again. Everything is as it was.`)
  const was = isLink(current) ? versionIn(current) : null
  const wasLink = isLink(current) ? readlinkSync(current) : null
  const done = (): void => rmSync(dirname(o.from), { recursive: true, force: true })
  if (was !== null && newer(was, version)) {
    done()
    return no(`Nebrio ${was} is installed already, and is newer than this ${version}. It stays, and nothing was changed.`, WELL)
  }

  // ---- in place: each step with its way back
  const back: (() => void)[] = []
  const aside = join(o.from, "aside")
  const put = (from: string, to: string): void => {
    if (there(to)) {
      const kept = join(aside, `${back.length}`)
      mkdirSync(aside, { recursive: true })
      renameSync(to, kept)
      back.push(() => renameSync(kept, to))
    }
    renameSync(from, to)
    back.push(() => renameSync(to, from))
  }
  const lead = (to: string, link: string): void => {
    const next = join(root, `.next-${process.pid}`)
    rmSync(next, { force: true })
    symlinkSync(to, next)
    renameSync(next, link)
  }
  const putBackWhatWas = (): void => {
    for (const step of back.splice(0).reverse()) step()
  }
  // It also starts the server from this program, in the place of one that runs (PROTOCOL §10.7).
  const setup = (program: string, yes: boolean): number => o.run(join(program, "nebrio"), ["setup", ...(yes ? ["--yes"] : [])], { NEBRIO_NODE: join(nodeHome, "bin/node") })

  try {
    mkdirSync(root, { recursive: true, mode: 0o755 })
    for (const f of ["LICENSE", "include"]) if (existsSync(join(o.from, "node", f))) renameSync(join(o.from, "node", f), join(newNode, f))
    chmodSync(newNode, 0o755)
    put(newNode, nodeHome)
    put(join(o.from, "program"), place)
    lead(version, current)
    back.push(() => (wasLink === null ? rmSync(current, { force: true }) : lead(wasLink, current)))
  } catch (e) {
    putBackWhatWas()
    return no(`Installing broke off (${(e as NodeJS.ErrnoException).code ?? "it failed"}), and the computer has back what it had before.`)
  }
  o.say(`Nebrio ${version} is in ${place}`)

  const code = setup(place, o.yes)
  if (code !== WELL && was !== null) {
    putBackWhatWas()
    const again = setup(join(root, was), true)
    return no(`Nebrio ${version} couldn't be set up, so ${was} is in use again${again === WELL ? "." : ", but it didn't start by itself. Run: nebrio setup"}`)
  }
  if (code !== WELL) {
    // Nothing was there to go back to. What is in place stays, and running this one line finishes it.
    done()
    const line = `"${join(current, "nebrio")}" setup`
    return no(`Nebrio ${version} is on this Mac, but isn't set up. ${code === USAGE ? "It needs an answer that only you can give" : "Mend what is named above"}, then run in Terminal: ${line}`, code)
  }

  // The one in use and the one before it stay (DESIGN §11.1).
  for (const name of readdirSync(root)) if (name !== version && name !== was && !isLink(join(root, name)) && versionIn(join(root, name)) === name) rmSync(join(root, name), { recursive: true, force: true })
  done()
  o.say("To bring it up to date, open the newer package. To take it off: nebrio uninstall")
  return WELL
}

if (import.meta.main) {
  const [processor = "", ...more] = process.argv.slice(2)
  const from = import.meta.dirname
  if (basename(dirname(from)) !== ".package") {
    console.error("This belongs to Nebrio's package and is run by it.")
    process.exitCode = USAGE
  } else
    process.exitCode = finish({
      home: homedir(),
      from,
      processor,
      yes: more.includes("--yes"),
      say: (line) => console.log(`nebrio: ${line}`),
      run: (program, args, env) => spawnSync(program, args, { stdio: "inherit", env: { ...process.env, ...env } }).status ?? WRONG,
    })
}
