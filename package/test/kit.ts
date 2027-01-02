/** Made-up inputs for the packages, and throwaway places to install them in. Nothing of this computer is changed, and no agent is looked for. */
import { spawnSync } from "node:child_process"
import { chmodSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { after } from "node:test"
import type { DebGiven } from "../src/deb.ts"
import type { Processor } from "../src/elf.ts"
import { archiveName, sumOf, type NodeNamed, type NodeSystem } from "../src/node-copy.ts"
import { everything } from "../src/take.ts"

export const HERE = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "")
/** The server itself: the tree that this folder is in. */
export const SERVER = dirname(HERE)
/** A time in 2026, so that a package made twice is the same twice. */
export const DATE = 1_797_152_400
/** No test's program takes longer than a few seconds; one that hangs is ended. */
export const PROGRAM_MS = 60_000

/** A folder of the test's own, gone when its file is done. */
export function place(name: string): string {
  mkdirSync(join(SERVER, "scratch"), { recursive: true })
  const at = mkdtempSync(join(SERVER, "scratch", `package-${name}-`))
  after(() => rmSync(at, { recursive: true, force: true }))
  return at
}

export function put(at: string, text: string | Buffer, mode = 0o644): string {
  mkdirSync(dirname(at), { recursive: true })
  writeFileSync(at, text)
  chmodSync(at, mode)
  return at
}

/** Everything below a folder, with kind, rights and content: two of them are the same only when nothing was touched. */
export function picture(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const at of everything(root)) {
    const s = lstatSync(at)
    out[at.slice(root.length + 1)] = s.isSymbolicLink() ? `-> ${readlinkSync(at)}` : `${(s.mode & 0o7777).toString(8)} ${s.isDirectory() ? "folder" : sumOf(readFileSync(at))}`
  }
  return out
}

/** A library for Linux with nothing in it but what it asks for: one part of the file is loaded at address 0, and the dynamic part lies in it. */
export function elf(processor: Processor, libraries: Record<string, string[]>, looksIn?: string): Buffer {
  let strings = "\0"
  const word = (s: string): number => {
    const at = strings.length
    strings += `${s}\0`
    return at
  }
  const names = Object.entries(libraries).map(([name, versions]) => ({ name: word(name), versions: versions.map(word) }))
  const path = looksIn === undefined ? undefined : word(looksIn)
  const asked = names.filter((n) => n.versions.length > 0)
  const versions = Buffer.alloc(asked.reduce((sum, n) => sum + 16 + 16 * n.versions.length, 0))
  let at = 0
  asked.forEach((n, i) => {
    const next = 16 + 16 * n.versions.length
    versions.writeUInt16LE(1, at)
    versions.writeUInt16LE(n.versions.length, at + 2)
    versions.writeUInt32LE(n.name, at + 4)
    versions.writeUInt32LE(16, at + 8)
    versions.writeUInt32LE(i === asked.length - 1 ? 0 : next, at + 12)
    n.versions.forEach((v, j) => {
      versions.writeUInt32LE(v, at + 16 + 16 * j + 8)
      versions.writeUInt32LE(j === n.versions.length - 1 ? 0 : 16, at + 16 + 16 * j + 12)
    })
    at += next
  })
  const start = 64 + 2 * 56
  const stringsAt = start + versions.length
  const dynamicAt = stringsAt + strings.length
  const entries: [number, number][] = [...names.map((n): [number, number] => [1, n.name]), [5, stringsAt], ...(path === undefined ? [] : [[29, path] as [number, number]]), [0x6ffffffe, start], [0x6fffffff, asked.length], [0, 0]]
  const dynamic = Buffer.alloc(entries.length * 16)
  entries.forEach(([tag, value], i) => {
    dynamic.writeBigInt64LE(BigInt(tag), i * 16)
    dynamic.writeBigUInt64LE(BigInt(value), i * 16 + 8)
  })
  const size = dynamicAt + dynamic.length
  const head = Buffer.alloc(start)
  head.writeUInt32BE(0x7f454c46, 0)
  head.set([2, 1, 1], 4)
  head.writeUInt16LE(3, 16)
  head.writeUInt16LE(processor === "x86_64" ? 62 : 183, 18)
  head.writeBigUInt64LE(64n, 32)
  head.writeUInt16LE(56, 54)
  head.writeUInt16LE(2, 56)
  for (const [n, type, offset, length] of [[0, 1, 0, size], [1, 2, dynamicAt, dynamic.length]] as const) {
    head.writeUInt32LE(type, 64 + n * 56)
    for (const field of [8, 16, 24]) head.writeBigUInt64LE(BigInt(offset), 64 + n * 56 + field)
    for (const field of [32, 40]) head.writeBigUInt64LE(BigInt(length), 64 + n * 56 + field)
  }
  return Buffer.concat([head, versions, Buffer.from(strings, "latin1"), dynamic])
}

export function machO(processor: Processor): Buffer {
  const b = Buffer.alloc(32)
  b.writeUInt32LE(0xfeedfacf, 0)
  b.writeUInt32LE(processor === "arm64" ? 0x0100000c : 0x01000007, 4)
  return b
}

/** What the real ones ask for, as far as it matters: old enough for the oldest systems. */
export const NODE_NEEDS = { "libc.so.6": ["GLIBC_2.17", "GLIBC_2.28"], "libgcc_s.so.1": ["GCC_3.4"], "libm.so.6": ["GLIBC_2.27"], "libstdc++.so.6": ["GLIBCXX_3.4.21", "CXXABI_1.3.9"] }
export const PTY_NEEDS = { "libc.so.6": ["GLIBC_2.4", "GLIBC_2.31"], "libstdc++.so.6": ["GLIBCXX_3.4.22"] }

/** A small server's tree as a checkout has it: the real launcher, and a program that says how it was started. */
export function tree(at: string, version = "1.0.0"): string {
  const files: Record<string, string> = {
    "version.json": `{ "version": "${version}" }\n`,
    "package.json": '{ "name": "nebrio-host", "private": true, "type": "module" }\n',
    "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: {
      "": {}, "node_modules/node-pty": { version: "1.1.0" }, "node_modules/node-addon-api": { version: "7.1.1" }, "node_modules/typescript": { version: "7.0.2", dev: true }, "node_modules/ws": { version: "8.22.1" },
    } }),
    "server/program/src/main.ts": `console.log(JSON.stringify({ version: "${version}", words: process.argv.slice(2), program: import.meta.dirname }))\n`,
    "server/box/src/image/agent.sh": "#!/bin/sh\n",
    "server/upkeep/releases.json": '{ "repository": "", "number": 0 }\n',
    "contract/package.json": '{ "type": "module" }\n',
    "contract/ts/read.ts": "export {}\n",
    // What stays behind.
    ".gitignore": "x\n", "NOTES.md": "x\n", "contract/check.ts": "x\n", "contract/fixtures/a.json": "{}\n", "server/program/NOTES.md": "x\n", "server/program/test/a.test.ts": "x\n", "test/kit.ts": "x\n",
    "tools/check.ts": "x\n", "container/Dockerfile": "x\n", "install/src/make.ts": "x\n", "package/src/main.ts": "x\n", "tsconfig.json": "{}\n", "scratch/left-over": "x\n",
    "node_modules/.package-lock.json": "{}\n",
    "node_modules/node-pty/package.json": '{ "version": "1.1.0" }', "node_modules/node-pty/LICENSE": "made up\n", "node_modules/node-pty/lib/index.js": "\n", "node_modules/node-pty/lib/index.test.js": "\n",
    "node_modules/node-pty/src/unix/pty.cc": "\n", "node_modules/node-pty/build/config.gypi": "/home/somebody\n", "node_modules/node-pty/third_party/conpty/a.dll": "\n", "node_modules/node-pty/deps/winpty/a": "\n",
    "node_modules/node-pty/prebuilds/win32-x64/pty.node": "\n",
    "node_modules/node-addon-api/package.json": '{ "version": "7.1.1" }', "node_modules/typescript/package.json": '{ "version": "7.0.2" }',
    "node_modules/ws/package.json": '{ "version": "8.22.1" }', "node_modules/ws/index.js": "\n",
  }
  for (const [path, text] of Object.entries(files)) put(join(at, path), text)
  chmodSync(join(at, "server/box/src/image/agent.sh"), 0o775)
  for (const name of ["nb", "nebrio"]) copyFileSync(join(SERVER, name), join(at, name))
  put(join(at, "node_modules/node-pty/build/Release/pty.node"), elf("x86_64", PTY_NEEDS), 0o775)
  for (const [kind, p] of [["darwin-arm64", "arm64"], ["darwin-x64", "x86_64"]] as const) for (const name of ["pty.node", "spawn-helper"]) put(join(at, "node_modules/node-pty/prebuilds", kind, name), machO(p))
  return at
}

/** Node's archives as its makers lay them out, and what node.json would name. */
export function nodes(at: string, programs: Partial<Record<NodeSystem, Buffer | string>>, version = "24.99.1"): { named: NodeNamed; archive: Record<string, string> } {
  const named: NodeNamed = { version, sums: {} }
  const archive: Record<string, string> = {}
  const [major, minor, patch] = version.split(".")
  for (const [system, program] of Object.entries(programs) as [NodeSystem, Buffer | string][]) {
    const name = archiveName(version, system)
    const top = name.replace(/\.tar\.gz$/, "")
    put(join(at, top, "bin/node"), program, 0o755)
    put(join(at, top, "LICENSE"), "Node's, made up\n")
    put(join(at, top, "README.md"), "not needed\n")
    put(join(at, top, "include/node/node_version.h"), `#define NODE_MAJOR_VERSION ${major}\n#define NODE_MINOR_VERSION ${minor}\n#define NODE_PATCH_VERSION ${patch}\n`)
    run("tar", ["-czf", join(at, name), "-C", at, top])
    archive[system] = join(at, name)
    named.sums[system] = sumOf(readFileSync(join(at, name)))
  }
  return { named, archive }
}

/** In place of the notices' tool: writes notices, looks whether they are there, and fails where a file named STRANGER lies in the product. */
export function noticesTool(at: string): string {
  put(join(at, "src/main.ts"), `
import { mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
const [task, product, ...more] = process.argv.slice(2)
const of = (n: string) => more[more.indexOf(n) + 1]!
const files = readdirSync(of("--built"), { recursive: true }).map(String)
if (files.some((f) => f.endsWith("STRANGER.ts"))) { console.log("wrong: STRANGER.ts: nobody accounts for it"); process.exit(1) }
if (task === "make") { mkdirSync(join(of("--out"), "licences"), { recursive: true }); writeFileSync(join(of("--out"), "NOTICES"), "made up for " + product + "\\n"); writeFileSync(join(of("--out"), "licences/a.txt"), "a\\n") }
else if (!files.some((f) => f.endsWith("program/NOTICES"))) { console.log("wrong: no notices"); process.exit(1) }
`)
  return at
}

/** Everything a release's package for x86_64 is made of, made up. */
export function given(at: string, version = "1.0.0"): DebGiven & { lines: string[] } {
  const node = nodes(join(at, "nodes"), { "linux-x64": elf("x86_64", NODE_NEEDS), "linux-arm64": elf("arm64", NODE_NEEDS) })
  const lines: string[] = []
  return {
    server: tree(join(at, `tree-${version}`), version), out: join(at, "out"), notices: noticesTool(join(at, "notices")), try: false, date: DATE, processor: "x86_64", nodeArchive: node.archive["linux-x64"]!,
    node: node.named, maintainer: "Priya Quaver <priya@quaver.example>", say: (l) => lines.push(l), lines,
  }
}

export interface Ran { code: number | null; out: string }
export function ran(program: string, args: string[], env: Record<string, string> = {}, cwd = HERE): Ran {
  const r = spawnSync(program, args, { encoding: "utf8", timeout: PROGRAM_MS, cwd, env: { PATH: "/usr/bin:/bin", LC_ALL: "C", ...env }, input: "" })
  return { code: r.status, out: r.error ? String(r.error) : `${r.stdout}${r.stderr}` }
}
export function run(program: string, args: string[], env: Record<string, string> = {}): string {
  const r = ran(program, args, env)
  if (r.code !== 0) throw new Error(`${program} ${args.join(" ")}: ${r.out}`)
  return r.out
}

/**
 * A computer that is only a folder, with a dpkg of its own books. dpkg gives files to root, which only root may: a few lines of C between it and the
 * system say yes to root, and to whoever runs the test, to whom the files here belong in truth; no other owner gets through.
 */
export class Computer {
  readonly root: string
  readonly #owner: string
  constructor(at: string) {
    this.root = join(at, "root")
    for (const d of ["info", "updates"]) mkdirSync(join(this.root, "var/lib/dpkg", d), { recursive: true })
    put(join(this.root, "var/lib/dpkg/status"), "")
    this.#owner = join(at, "owner.so")
    const c = put(join(at, "owner.c"), `
#include <errno.h>
#include <sys/types.h>
#include <unistd.h>
static int root_only(uid_t u, gid_t g) { if ((u == 0 && g == 0) || (u == getuid() && g == getgid())) return 0; errno = EACCES; return -1; }
int chown(const char *p, uid_t u, gid_t g) { (void)p; return root_only(u, g); }
int lchown(const char *p, uid_t u, gid_t g) { (void)p; return root_only(u, g); }
int fchown(int f, uid_t u, gid_t g) { (void)f; return root_only(u, g); }
`)
    run("g++", ["-x", "c", "-shared", "-fPIC", "-o", this.#owner, c])
  }
  dpkg(...args: string[]): Ran {
    return ran("dpkg", [`--root=${this.root}`, "--force-not-root", "--force-unsafe-io", "--force-script-chrootless", `--log=${this.root}.log`, ...args], { LD_PRELOAD: this.#owner, PATH: "/usr/sbin:/usr/bin:/sbin:/bin" })
  }
  /** A package of the system's own, empty: only its name and version count. */
  has(name: string, version: string, at: string): void {
    put(join(at, name, "DEBIAN/control"), `Package: ${name}\nVersion: ${version}\nArchitecture: all\nMaintainer: Nobody <nobody@nowhere.example>\nDescription: made up\n`)
    run("dpkg-deb", ["--root-owner-group", "--build", join(at, name), join(at, `${name}.deb`)])
    const r = this.dpkg("--install", join(at, `${name}.deb`))
    if (r.code !== 0) throw new Error(r.out)
  }
  /** What is there but dpkg's own books. */
  picture(): Record<string, string> {
    return Object.fromEntries(Object.entries(picture(this.root)).filter(([p]) => p !== "var" && !p.startsWith("var/")))
  }
}
