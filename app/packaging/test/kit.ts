/** Made-up apps and computers for the packages, and stand-ins for programs of other systems. Nothing of this computer is changed, and no agent is looked for. */
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { after } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import type { Processor } from "../src/elf.ts"
import { Eyes } from "../try/eyes.ts"
import type { Given } from "../src/build.ts"
import { everything, run as must, sumOf } from "../src/files.ts"
import type { System } from "../src/image.ts"

export { must }
export { Eyes } from "../try/eyes.ts"
export { LINK, QUIET_MS } from "../try/flow.ts"
export const HERE = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "")
export const APP = dirname(HERE)
/** The real app, as Gradle built it just before (test.sh). */
export const REAL = join(APP, "desktop/build/compose/binaries/main/app/nebrio-desktop")
export const RESOLVED = join(APP, "desktop/build/resolved.json")
/** The notices' tool: beside the app in the tree. */
export const NOTICES = process.env.NEBRIO_NOTICES ?? join(dirname(APP), "notices")
export const DATE = 1_797_152_400
/** The longest a program of a test may take; the real app is packed in half a minute. */
export const PROGRAM_MS = 5 * 60_000
export const MAKER = "Priya Larkspur <priya@larkspur.example>"

/** A folder of the test's own, gone when its file is done, unless NEBRIO_KEEP is set, for looking into it. */
export function place(name: string): string {
  mkdirSync(join(HERE, "scratch"), { recursive: true })
  const at = mkdtempSync(join(HERE, "scratch", `${name}-`))
  if (!process.env.NEBRIO_KEEP) after(() => rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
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
    out[at.slice(root.length + 1)] = s.isSymbolicLink() ? `-> ${readlinkSync(at)}` : `${(s.mode & 0o7777).toString(8)} ${s.isDirectory() ? "folder" : s.isFile() ? sumOf(readFileSync(at)) : "socket"}`
  }
  return out
}

/** A program for Linux with nothing in it but its processor and what it asks for (see `readElf`). */
export function elf(processor: Processor, libraries: Record<string, string[]> = { "libc.so.6": ["GLIBC_2.17"] }, looksIn?: string): Buffer {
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
    versions.writeUInt16LE(1, at)
    versions.writeUInt16LE(n.versions.length, at + 2)
    versions.writeUInt32LE(n.name, at + 4)
    versions.writeUInt32LE(16, at + 8)
    versions.writeUInt32LE(i === asked.length - 1 ? 0 : 16 + 16 * n.versions.length, at + 12)
    n.versions.forEach((v, j) => {
      versions.writeUInt32LE(v, at + 24 + 16 * j)
      versions.writeUInt32LE(j === n.versions.length - 1 ? 0 : 16, at + 28 + 16 * j)
    })
    at += 16 + 16 * n.versions.length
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
  // No sections: the file ends by its own words where it does.
  head.writeBigUInt64LE(BigInt(size), 40)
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
export function pe(processor: Processor): Buffer {
  const b = Buffer.alloc(128)
  b.write("MZ", 0, "latin1")
  b.writeUInt32LE(64, 60)
  b.write("PE\0\0", 64, "latin1")
  b.writeUInt16LE(processor === "arm64" ? 0xaa64 : 0x8664, 68)
  return b
}

/** A small app laid out as Gradle lays out the real one. */
export function image(at: string, system: System, processor: Processor = "x86_64", version = "1.0.0"): string {
  const native = { linux: elf, mac: machO, windows: pe }[system](processor)
  const top = system === "linux" ? "lib/" : system === "mac" ? "Contents/" : ""
  const java = system === "mac" ? "Contents/runtime/Contents/Home" : `${top}runtime`
  const [launcher, cfg, library] = { linux: ["bin/nebrio-desktop", "nebrio-desktop", "libjvm.so"], mac: ["Contents/MacOS/Nebrio", "Nebrio", "libjvm.dylib"], windows: ["Nebrio.exe", "Nebrio", "jvm.dll"] }[system] as [string, string, string]
  put(join(at, launcher), native, 0o755)
  put(join(at, `${top}app/${cfg}.cfg`), `[JavaOptions]\njava-options=-Dnebrio.version=${version}\n`)
  put(join(at, `${top}app/desktop-0123456789ab.jar`), Buffer.concat([Buffer.from("PK\x05\x06", "latin1"), Buffer.alloc(18)]))
  put(join(at, `${java}/release`), 'JAVA_VERSION="21.0.13"\nMODULES="java.base java.desktop"\n')
  put(join(at, `${java}/lib/${library}`), native)
  for (const m of ["java.base", "java.desktop"]) put(join(at, java, "legal", m, "LICENSE"), "made up\n")
  if (system === "linux") cpSync(join(APP, "look/icon/nebrio-desktop.png"), join(at, "lib/nebrio-desktop.png"))
  if (system === "windows") cpSync(join(APP, "look/icon/nebrio-desktop.ico"), join(at, "Nebrio.ico"))
  if (system === "mac") put(join(at, "Contents/Info.plist"), "<plist/>\n")
  return at
}

/** In place of the notices' tool: writes notices, looks whether they are there, and fails where a file named STRANGER lies in the product. */
export function noticesTool(at: string): string {
  put(join(at, "src/main.ts"), `
import { mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
const [task, product, ...more] = process.argv.slice(2)
const of = (n: string) => more[more.indexOf(n) + 1]!
const files = readdirSync(of("--built"), { recursive: true }).map(String)
if (!more.includes("--release")) console.log("not as for a release")
if (files.some((f) => f.endsWith("STRANGER"))) { console.log("wrong: STRANGER: nobody accounts for it"); process.exit(1) }
if (task === "make") { mkdirSync(join(of("--out"), "licences"), { recursive: true }); writeFileSync(join(of("--out"), "NOTICES"), "made up for " + product + "\\n"); writeFileSync(join(of("--out"), "licences/a.txt"), "a\\n") }
else if (!files.some((f) => f.endsWith("app/resources/notices/NOTICES"))) { console.log("wrong: no notices"); process.exit(1) }
`)
  return at
}

/** Everything a release's package is made of, made up. */
export function given(at: string, system: System, processor: Processor = "x86_64", version = "1.0.0"): Given & { lines: string[] } {
  const lines: string[] = []
  return {
    app: image(join(at, `app-${version}`), system, processor, version), out: join(at, "out"), versionFile: put(join(at, `version-${version}.json`), `{ "version": "${version}" }\n`),
    notices: noticesTool(join(at, "notices")), gradle: put(join(at, "resolved.json"), "{}\n"), try: false, date: DATE, maintainer: MAKER, say: (l) => lines.push(l), lines,
  }
}

export interface Ran { code: number | null; out: string }
export function ran(program: string, args: string[], env: Record<string, string> = {}, cwd = HERE): Ran {
  const r = spawnSync(program, args, { encoding: "utf8", timeout: PROGRAM_MS, cwd, maxBuffer: 1 << 28, env: { PATH: "/usr/bin:/bin", LC_ALL: "C", ...env }, input: "" })
  return { code: r.status, out: r.error ? String(r.error) : `${r.stdout}${r.stderr}` }
}
export function well(r: Ran): string {
  if (r.code !== 0) throw new Error(`ended with ${r.code}: ${r.out}`)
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
    must("gcc", ["-shared", "-fPIC", "-o", this.#owner, c])
  }
  dpkg(...args: string[]): Ran {
    return ran("dpkg", [`--root=${this.root}`, "--force-not-root", "--force-unsafe-io", "--force-script-chrootless", `--log=${this.root}.log`, ...args], { LD_PRELOAD: this.#owner, PATH: "/usr/sbin:/usr/bin:/sbin:/bin" })
  }
  /** A package of the system's own, or another's, with these files: `opt/x/y` and what is in it. */
  has(name: string, version: string, files: Record<string, string> = {}): void {
    const at = join(dirname(this.root), "others", name)
    put(join(at, "DEBIAN/control"), `Package: ${name}\nVersion: ${version}\nArchitecture: all\nMaintainer: Nobody <nobody@nowhere.example>\nDescription: made up\n`)
    for (const [path, text] of Object.entries(files)) put(join(at, path), text, text.startsWith("#!") ? 0o755 : 0o644)
    must("dpkg-deb", ["--root-owner-group", "--build", at, `${at}.deb`])
    well(this.dpkg("--install", `${at}.deb`))
  }
  /** What is there but dpkg's own books. */
  picture(): Record<string, string> {
    return Object.fromEntries(Object.entries(picture(this.root)).filter(([p]) => p !== "var" && !p.startsWith("var/")))
  }
}

/** The older app beside: its program, and its entry in the menus that takes the same links. Its name is known only in tests and in the app's one file. */
export const OLDER = { name: "nebrio-client", entry: "nebrio-client-Nebrio_Client.desktop" }
export const olderFiles = (program: string): Record<string, string> => ({
  [`opt/${OLDER.name}/bin/older`]: "#!/bin/sh\nprintf '%s\\n' \"$1\" >\"$HOME/older-opened\"\n",
  [`usr/share/applications/${OLDER.entry}`]: `[Desktop Entry]\nType=Application\nName=Nebrio Client\nExec=${program} %u\nMimeType=x-scheme-handler/nebrio;\n`,
})

/**
 * In place of the AppImage makers' small program: it finds what is behind it where its own file ends, takes it out into a folder of this start's own (the
 * real one mounts it), says where in APPIMAGE and APPDIR, and starts AppRun. With --appimage-extract it leaves it in ./squashfs-root and starts nothing.
 */
export function standInRuntime(at: string): string {
  const c = put(join(at, "runtime.c"), `
#include <elf.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>
static int unpack(const char *me, const char *to) {
  Elf64_Ehdr h; FILE *f = fopen(me, "rb");
  if (!f || fread(&h, sizeof h, 1, f) != 1) return 1;
  fclose(f);
  char from[32]; snprintf(from, sizeof from, "%lu", (unsigned long)(h.e_shoff + h.e_shentsize * h.e_shnum));
  int p = fork(), s = 1;
  if (p == 0) { freopen("/dev/null", "w", stdout); execl("/usr/bin/unsquashfs", "unsquashfs", "-force", "-no-xattrs", "-no-progress", "-offset", from, "-dest", to, me, (char *)0); _exit(127); }
  waitpid(p, &s, 0);
  return s;
}
int main(int n, char **a) {
  char me[PATH_MAX]; ssize_t l = readlink("/proc/self/exe", me, sizeof me - 1);
  if (l < 0) return 1;
  me[l] = 0;
  if (n > 1 && !strcmp(a[1], "--appimage-extract")) return unpack(me, "squashfs-root") ? 1 : 0;
  char to[PATH_MAX]; snprintf(to, sizeof to, "%s/.mount_XXXXXX", getenv("TMPDIR") ? getenv("TMPDIR") : "/nowhere");
  if (!mkdtemp(to) || unpack(me, to)) return 1;
  setenv("APPIMAGE", me, 1); setenv("APPDIR", to, 1);
  char run[PATH_MAX + 8]; snprintf(run, sizeof run, "%s/AppRun", to);
  a[0] = run;
  execv(run, a);
  return 1;
}
`)
  const made = join(at, "runtime-x86_64")
  must("gcc", ["-O1", "-w", "-o", made, c])
  const bytes = readFileSync(made)
  bytes.write("AI\x02", 8, "latin1")
  writeFileSync(made, bytes)
  return made
}

/** The programs a person's desktop has, as far as the app and `xdg-mime` look for them: real ones, and no keychain. */
export function desktopPrograms(at: string): string {
  const bin = join(at, "bin")
  mkdirSync(bin, { recursive: true })
  for (const p of ["basename", "cat", "cp", "cut", "dirname", "env", "gio", "grep", "gtk-launch", "head", "ls", "mkdir", "mv", "readlink", "realpath", "sed", "sh", "tail", "touch", "tr", "uname", "update-desktop-database", "which", "xdg-mime"]) if (existsSync(`/usr/bin/${p}`)) symlinkSync(`/usr/bin/${p}`, join(bin, p))
  // This room has no awk of its own.
  symlinkSync(existsSync("/usr/bin/awk") ? "/usr/bin/awk" : "/usr/bin/busybox", join(bin, "awk"))
  return bin
}

/** A display of the test's own (`desktop/stage`), as long as the test's file. */
export async function display(at: string): Promise<string> {
  const socket = join(at, "display")
  const named = join(at, "display-name")
  const n = 20 + (process.pid % 70)
  const p = spawn("python3", [join(APP, "desktop/stage/stage.py"), "--display", String(n), "--socket", socket, "--", "/bin/sh", "-c", `printf %s "$DISPLAY" >'${named}.part' && mv '${named}.part' '${named}' && exec sleep 3600`], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, PATH: "/usr/bin:/bin" } })
  let said = ""
  p.stderr.on("data", (d) => (said += String(d)))
  after(async () => {
    p.kill("SIGTERM")
    if (p.exitCode === null) await new Promise((done) => p.once("exit", done))
  })
  // What it is called is written once the server answers.
  for (let i = 0; i < 100; i++) {
    if (existsSync(named)) return readFileSync(named, "utf8")
    if (p.exitCode !== null) break
    await sleep(100)
  }
  throw new Error(`no display: ${said}`)
}

export const HANDLER = "x-scheme-handler/nebrio"
/** Somebody at a computer of `Computer`: their folders, the programs of their desktop, a display, and the app as a menu, a browser or they themselves start it. */
export class Person {
  readonly home: string
  readonly env: Record<string, string>
  readonly eyes: Eyes
  readonly log: string
  readonly #options: string
  readonly #running: ChildProcess[] = []
  /** On the top level of a test's file: its end takes the display away. */
  static async at(at: string, c: Computer): Promise<Person> {
    const p = new Person(at, c)
    p.env.DISPLAY = await display(at)
    return p
  }
  private constructor(at: string, c: Computer) {
    this.home = join(c.root, "home/priya")
    put(join(this.home, ".claude/settings.json"), "{}\n", 0o600)
    put(join(this.home, ".config/nebrio-client/settings.json"), "{}\n", 0o600)
    mkdirSync(join(at, "run"), { recursive: true, mode: 0o700 })
    mkdirSync(join(at, "tmp"))
    this.env = {
      HOME: this.home, PATH: desktopPrograms(at), LANG: "C.UTF-8", HOSTNAME: "test-desk", TMPDIR: join(at, "tmp"), XDG_DATA_DIRS: join(c.root, "usr/share"),
      XDG_DATA_HOME: join(this.home, ".local/share"), XDG_CONFIG_HOME: join(this.home, ".config"), XDG_CONFIG_DIRS: join(c.root, "etc/xdg"),
      XDG_CACHE_HOME: join(this.home, ".cache"), XDG_RUNTIME_DIR: join(at, "run"),
    }
    this.eyes = new Eyes(at)
    this.log = join(at, "app.log")
    // Java asks the system's list of people for the home folder, and not HOME, so it is told.
    this.#options = `-Duser.home=${this.home} -Djava.io.tmpdir=${join(at, "tmp")}`
    after(() => {
      for (const p of this.#running) if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL")
    })
  }
  start(program: string, args: string[], seen = true): ChildProcess {
    const log = openSync(this.log, "a")
    const p = spawn(program, args, { cwd: this.home, stdio: ["ignore", log, log], env: { ...this.env, JAVA_TOOL_OPTIONS: seen ? `${this.#options} ${this.eyes.options}` : this.#options } })
    this.#running.push(p)
    return p
  }
  /** What a click on a link does: the entry the system has for it is started with it. */
  press(link: string, seen = false): ChildProcess {
    return this.start("gio", ["open", link], seen)
  }
  /** The entry that links open. */
  chosen(): string {
    return well(ran("xdg-mime", ["query", "default", HANDLER], this.env)).trim()
  }
}
export async function quit(p: ChildProcess): Promise<void> {
  p.kill("SIGTERM")
  await ended(p)
}

export async function ended(p: ChildProcess): Promise<number | null> {
  if (p.exitCode === null && p.signalCode === null) await new Promise((done) => p.once("exit", done))
  return p.exitCode
}
