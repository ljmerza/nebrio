/** Files and programs, as all the packages need them. */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, copyFileSync, lstatSync, mkdirSync, readdirSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { PROGRAM_MS } from "./numbers.ts"

/** Everything below a folder, folders too, by the alphabet. */
export function everything(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((f) => [join(root, f.name), ...(f.isDirectory() ? everything(join(root, f.name)) : [])]).sort()
}

/** The plain files below a folder, by their paths in it, with `/` on every system. */
export const filesIn = (root: string): string[] => everything(root).filter((f) => lstatSync(f).isFile()).map((f) => f.slice(root.length + 1).replaceAll("\\", "/"))

export const sumOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex")

/** Copies one file with the rights a package's file has: everybody reads it, only its owner writes it. */
export function copy(from: string, to: string, runs?: boolean): void {
  const s = lstatSync(from)
  if (!s.isFile()) throw new Error(`${from} isn't a plain file`)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  chmodSync(to, (runs ?? (s.mode & 0o100) !== 0) ? 0o755 : 0o644)
}

/** Copies a folder so; a link stays a link, and one that leads out of the folder is refused. */
export function copyFolder(from: string, to: string): void {
  mkdirSync(to, { recursive: true })
  chmodSync(to, 0o755)
  for (const f of everything(from)) {
    const at = join(to, f.slice(from.length + 1))
    const s = lstatSync(f)
    if (s.isDirectory()) {
      mkdirSync(at)
      chmodSync(at, 0o755)
    } else if (s.isSymbolicLink()) {
      const leads = readlinkSync(f)
      if (!join(dirname(f), leads).startsWith(`${from}/`) || leads.startsWith("/")) throw new Error(`${f} is a link to ${leads}, outside the app`)
      symlinkSync(leads, at)
    } else copy(f, at)
  }
}

export function write(at: string, text: string, runs = false): string {
  mkdirSync(dirname(at), { recursive: true })
  writeFileSync(at, text)
  chmodSync(at, runs ? 0o755 : 0o644)
  return at
}

export interface RunMore { env?: NodeJS.ProcessEnv; cwd?: string }

/** Runs a program by its words, never through a shell, and gives what it wrote. */
export function run(program: string, args: readonly string[], more: RunMore = {}): string {
  const r = spawnSync(program, args, { encoding: "utf8", timeout: PROGRAM_MS, maxBuffer: 1 << 28, cwd: more.cwd, env: { ...process.env, ...more.env } })
  if (r.status !== 0) throw new Error(`${program} failed: ${(r.error?.message ?? `${r.stdout}${r.stderr}`).trim().slice(-4000)}`)
  return r.stdout
}
