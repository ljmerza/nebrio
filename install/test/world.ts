/**
 * A made-up computer for one test: a folder that stands for `/`, a home, and a PATH with nothing on it but links to the
 * plain tools an installer may use and stand-ins for everything that would touch the real computer or the network.
 *
 * Every stand-in writes a line into `marks` when it is run, and ends with 97 at anything it doesn't know, so that an
 * option nobody thought about is noticed.
 */
import { spawn as spawnProcess, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createRequire } from "node:module"
import type { TestContext } from "node:test"
import { makeInstallers, type Installers } from "../src/make.ts"
import { PLACE } from "../../test/place.ts"

export const NUMBER = 730_016
const RELEASES = { repository: "quaver/nebrio-made-up", number: NUMBER }
const BASE = "https://github.com/quaver/nebrio-made-up/releases/download"
/** A run of an installer in a made-up system takes a few seconds, and ten times that on a crowded computer. */
const RUN_LIMIT = 90_000

export type Shell = "bash" | "busybox" | "dash"
const shells: Record<Shell, string[]> = { dash: ["/usr/bin/dash"], bash: ["/usr/bin/bash", "--posix"], busybox: ["/usr/bin/busybox", "sh"] }
/** What an installer may take for granted on a bare system; `ps` is a stand-in. */
const tools = ["cat", "chmod", "cp", "cut", "date", "dirname", "grep", "gzip", "ln", "mkdir", "mv", "rm", "rmdir", "sed", "sha256sum", "sleep", "tail", "tar", "tr", "wc"]

export interface WorldOptions {
  system?: "linux" | "mac"
  processor?: string
  uid?: number
  /** What a Linux is made of: Debian's packages, unless it says otherwise. */
  made?: "elsewhere" | "with its tools"
  /** Whether the systemd of the user answers. */
  services?: boolean
  lingers?: boolean
  compiler?: boolean
  /** The system's own Node, as `24.3.0`, whole with npm and header files unless `bare`. */
  node?: { version: string; bare?: boolean }
  sudo?: boolean
  /** The tools are BusyBox's instead of GNU's. */
  busybox?: boolean
  macos?: string
}

export interface ReleaseOptions {
  version?: string
  /** What the made-up `nebrio setup` ends with. */
  setupEnds?: number
  /** What `nebrio setup --look --json` prints. */
  older?: string
  /** With the app's files as well. */
  desktop?: boolean
  leftOut?: { name: string; why: string }[]
}

export interface Result {
  code: number | null
  out: string
  err: string
  all: string
}

const sha = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex")

export class World {
  readonly root: string
  readonly home: string
  readonly bin: string
  readonly net: string
  readonly system: string
  readonly options: WorldOptions
  env: Record<string, string>
  releases = RELEASES
  ready: readonly string[] | undefined

  constructor(t: TestContext, options: WorldOptions = {}) {
    this.root = mkdtempSync(join(PLACE, "install-"))
    t.after(() => {
      // One test takes the right to write there away.
      if (existsSync(join(this.root, "system/Applications"))) chmodSync(join(this.root, "system/Applications"), 0o755)
      rmSync(this.root, { recursive: true, force: true })
    })
    this.options = options
    this.home = join(this.root, "home", "priya")
    this.bin = join(this.root, "bin")
    this.net = join(this.root, "net")
    this.system = join(this.root, "system")
    for (const folder of [this.home, this.bin, this.net, join(this.system, "etc"), join(this.system, "Applications"), join(this.root, "work")]) mkdirSync(folder, { recursive: true })
    this.env = { HOME: this.home, PATH: this.bin, LANG: "C.UTF-8", TRY: this.root }
    this.#fill()
  }

  get mac(): boolean {
    return this.options.system === "mac"
  }

  /** Where the program lies. */
  get place(): string {
    return this.mac ? join(this.home, "Library/Application Support/nebrio-host/program") : join(this.home, ".local/lib/nebrio-host")
  }

  get nodePlace(): string {
    return join(this.place, "node")
  }

  get state(): string {
    return this.mac ? join(this.home, "Library/Application Support/nebrio-host/state") : join(this.home, ".local/state/nebrio-host")
  }

  /** A stand-in: `body` is a script, and what it is given is kept in `marks`. */
  standIn(name: string, body: string): void {
    const file = join(this.bin, name)
    rmSync(file, { force: true })
    writeFileSync(file, `#!/usr/bin/dash\nprintf '%s\\n' "${name} $*" >>"${this.root}/marks"\n${body}\n`)
    chmodSync(file, 0o755)
  }

  remove(name: string): void {
    rmSync(join(this.bin, name), { force: true })
  }

  /** Every run of a stand-in, in order. */
  get marks(): string[] {
    const file = join(this.root, "marks")
    return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((line) => line !== "") : []
  }

  /** The addresses that were asked for. */
  get asked(): string[] {
    const file = join(this.root, "asked")
    return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((line) => line !== "") : []
  }

  /** What the made-up `nebrio` was asked: its version, the Node it was handed, its words. */
  get nebrio(): { version: string; node: string; words: string; input: string }[] {
    const file = join(this.root, "nebrio-asked")
    if (!existsSync(file)) return []
    return readFileSync(file, "utf8").split("\n").filter((line) => line !== "").map((line) => {
      const [version = "", node = "", input = "", words = ""] = line.split("|")
      return { version, node, input, words }
    })
  }

  forget(): void {
    for (const name of ["asked", "marks", "nebrio-asked"]) rmSync(join(this.root, name), { force: true })
  }

  #fill(): void {
    const { options } = this
    for (const tool of tools) symlinkSync(options.busybox === true ? "/usr/bin/busybox" : `/usr/bin/${tool}`, join(this.bin, tool))
    symlinkSync("/usr/bin/dash", join(this.bin, "sh"))
    const uid = options.uid ?? 1000
    this.standIn("uname", `case "$*" in -s) echo ${this.mac ? "Darwin" : "Linux"} ;; -m) echo ${options.processor ?? (this.mac ? "arm64" : "x86_64")} ;; *) exit 97 ;; esac`)
    this.standIn("id", `case "$*" in -u) echo ${uid} ;; -un) echo ${uid === 0 ? "root" : "priya"} ;; *) exit 97 ;; esac`)
    this.standIn("df", `[ "$1" = -Pk ] || exit 97\necho "Filesystem 1024-blocks Used Available Capacity Mounted on"\necho "/dev/made up 900000000 1000 $(cat "$TRY/free" 2>/dev/null || echo 90000000) 1% /"`)
    this.standIn("ps", `[ "$*" = "-A -o args=" ] || exit 97\ncat "$TRY/processes" 2>/dev/null; exit 0`)
    this.#network()
    if (options.sudo !== false) this.standIn("sudo", `[ "$1" = -n ] && shift\n[ ! -e "$TRY/no-rights" ] || exit 1\nAS_ADMIN=yes "$@"`)
    if (this.mac) {
      this.standIn("sw_vers", `[ "$*" = -productVersion ] || exit 97\necho ${options.macos ?? "15.2"}`)
      this.standIn("sysctl", `[ "$*" = "-n sysctl.proc_translated" ] || exit 97\ncat "$TRY/translated" 2>/dev/null || exit 1`)
      this.standIn("launchctl", `[ "$1" = print ] || exit 97\n[ -e "$TRY/running" ] && echo "	state = running" || exit 113`)
      // A Mac's own programs for disk images and settings, on a folder in place of an image.
      this.standIn("hdiutil", `case "$1" in\nattach) [ "$2 $3 $4" = "-nobrowse -readonly -mountpoint" ] || exit 97; grep -q "^disk image" "$6" || exit 1; mkdir -p "$5/Nebrio.app/Contents"; sed -n 's/^version //p' "$6" >"$5/Nebrio.app/Contents/version" ;;\ndetach) shift; [ "$1" != -force ] || shift; rm -rf "\${1:?}/Nebrio.app" ;;\n*) exit 97 ;;\nesac`)
      this.standIn("defaults", `[ "$1" = read ] && [ "$3" = CFBundleShortVersionString ] || exit 97\ncat "\${2%Info}version" 2>/dev/null`)
      // Not among the commands of a Mac.
      this.remove("sha256sum")
      this.standIn("shasum", `[ "$*" = "-a 256" ] || exit 97\nexec /usr/bin/sha256sum`)
    } else {
      this.standIn("systemctl", `[ "$1" = --user ] || exit 97\n${options.services === false ? "exit 1" : ""}\ncase "$2 $3" in "show --property=Version") echo Version=257 ;; is-active\\ *) [ -e "$TRY/running" ] ;; *) exit 97 ;; esac`)
      this.standIn("loginctl", `case "$1" in show-user) [ -e "$TRY/lingers" ] && echo Linger=yes || echo Linger=no ;; enable-linger) [ -n "$AS_ADMIN" ] || exit 1; : >"$TRY/lingers" ;; *) exit 97 ;; esac`)
      if (options.lingers === true) writeFileSync(join(this.root, "lingers"), "")
      if (options.made !== "elsewhere") this.standIn("dpkg-query", `[ "$1 $2" = "--show --showformat" ] || exit 97\n${options.made === undefined ? `[ "$4" != libc6 ] || { echo "installed "; exit 0; }` : ""}\nsed -n "s/^$4 //p" "$TRY/packages" 2>/dev/null | grep . `)
      this.standIn("apt-get", `[ "$AS_ADMIN$(id -u)" != 1000 ] || exit 100\n[ ! -e "$TRY/no-packages" ] || { echo "E: Unable to locate package" >&2; exit 100; }\ncase "$1" in update) ;; install) for made in make g++ python3; do printf '#!/usr/bin/dash\\n' >"$TRY/bin/$made"; chmod +x "$TRY/bin/$made"; done ;; *) exit 97 ;; esac`)
      if (options.compiler !== false) for (const name of ["g++", "make", "python3"]) this.standIn(name, "exit 97")
    }
    if (options.node !== undefined) {
      const folder = join(this.system, "usr")
      this.#putNode(folder, options.node.version, options.node.bare === true)
      symlinkSync(join(folder, "bin/node"), join(this.bin, "node"))
    }
  }

  /**
   * `curl` and `wget` with the words an installer uses and no others. What a place answers lies in `net`. Like GNU's, this wget leaves
   * `~/.wget-hsts` behind unless told not to; with the flag `other-wget` it is one that doesn't know that word and leaves nothing.
   */
  #network(): void {
    const answer = `
      printf '%s\\n' "$url" >>"$TRY/asked"
      here="$TRY/net/\${url#https://}"
      status=404 next= body=/dev/null
      if [ -f "$here.stops" ]; then exit 7; fi
      if [ -f "$here.leads-to" ]; then status=302; next=$(cat "$here.leads-to")
      elif [ -f "$here.status" ]; then status=$(cat "$here.status")
      elif [ -f "$here" ]; then status=200; body=$here; fi`
    this.standIn("curl", `
      [ "$1" = -q ] || exit 97; shift
      file= form= url=
      while [ $# -gt 0 ]; do case "$1" in
        --silent | --tlsv1.2) ;;
        --proto) [ "$2" = '=https' ] || exit 97; shift ;;
        --connect-timeout | --speed-limit | --speed-time | --max-filesize) [ "$2" -gt 0 ] || exit 97; [ "$1" != --max-filesize ] || most=$2; shift ;;
        --output) file=$2; shift ;;
        --write-out) form=$2; shift ;;
        https://*) url=$1 ;;
        *) exit 97 ;;
      esac; shift; done
      ${answer}
      [ "$(wc -c <"$body")" -le "$most" ] || exit 63
      if [ -n "$file" ]; then
        if [ -f "$here.breaks" ]; then head -c 100 "$body" >"$file"; exit 18; fi
        cat "$body" >"$file" 2>/dev/null || exit 23
      else cat "$body"; fi
      case "$form" in '\\n'*) echo ;; esac
      printf '%s %s' "$status" "$next"`.replaceAll("head -c 100", "/usr/bin/head -c 100"))
    this.standIn("wget", `
      file= url= heads=no hsts=yes
      [ ! -e "$TRY/other-wget" ] || hsts=unknown
      while [ $# -gt 0 ]; do case "$1" in
        --no-hsts) [ "$hsts" != unknown ] || exit 2; hsts=no ;;
        --version) [ "$hsts" != unknown ] || exit 2; echo "GNU Wget, made up"; exit 0 ;;
        --server-response) heads=yes ;;
        --quiet | --max-redirect=0 | --tries=1 | --connect-timeout=[1-9]* | --read-timeout=[1-9]*) ;;
        --output-document=*) file=\${1#*=} ;;
        https://*) url=$1 ;;
        *) exit 97 ;;
      esac; shift; done
      [ "$hsts" != yes ] || echo "# HSTS 1.0 Known Hosts database for GNU Wget." >"$HOME/.wget-hsts"
      ${answer}
      if [ "$heads" = yes ]; then
        printf -- '--2026-12-24--  %s\\n  HTTP/1.1 %s Whatever\\n  Content-Type: text/plain\\n' "$url" "$status" >&2
        [ -z "$next" ] || printf '  Location: %s\\n' "$next" >&2
      fi
      if [ "$file" = - ]; then cat "$body"; else cat "$body" >"$file"; fi
      [ "$status" = 200 ] || exit 8`)
  }

  /** A made-up Node.js: the real one under a made-up version, with a made-up npm that says what it was asked. */
  #putNode(folder: string, version: string, bare: boolean): void {
    mkdirSync(join(folder, "bin"), { recursive: true })
    // It says its made-up version and its place where it is asked for them, and is the real one for all else.
    writeFileSync(join(folder, "bin/node"), `#!/usr/bin/dash
here=$(cd "$(dirname "$0")" && pwd -P)/node
[ ! -L "$0" ] || here=${folder}/bin/node
case "$1 $2" in
  '-p process.versions.node.split(".")[0] + " " + process.execPath') echo "${version.split(".")[0]} $here" ;;
  '-p process.versions.node.split(".")[0]') echo ${version.split(".")[0]} ;;
  *) exec "${process.execPath}" "$@" ;;
esac
`)
    chmodSync(join(folder, "bin/node"), 0o755)
    if (bare) return
    mkdirSync(join(folder, "include/node"), { recursive: true })
    writeFileSync(join(folder, "include/node/node_api.h"), "/* made up */\n")
    mkdirSync(join(folder, "lib/node_modules/npm/bin"), { recursive: true })
    writeFileSync(join(folder, "lib/node_modules/npm/bin/npm-cli.js"), `
      const { appendFileSync, existsSync, mkdirSync, writeFileSync } = require("node:fs")
      const root = process.env.TRY
      appendFileSync(root + "/marks", "npm " + process.argv.slice(2).join(" ") + " nodedir=" + process.env.npm_config_nodedir + " offline=" + process.env.npm_config_offline + "\\n")
      if (existsSync(root + "/no-build")) { console.error("made-up compiler: no such header"); process.exit(1) }
      mkdirSync("node_modules/node-pty/build/Release", { recursive: true })
      writeFileSync("node_modules/node-pty/build/Release/pty.node", "built here")
    `)
  }

  /** Puts a file at an address. */
  serve(address: string, bytes: Buffer | string): void {
    const file = join(this.net, address.replace("https://", ""))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, bytes)
  }

  /** `leads-to`, `status`, `stops` or `breaks`, for an address. */
  fault(address: string, kind: "breaks" | "leads-to" | "status" | "stops", value = ""): void {
    this.serve(`${address}.${kind}`, value)
  }

  archive(folder: string, name: string): Buffer {
    const made = spawnSync("/usr/bin/tar", ["-czf", "-", "-C", folder, name], { maxBuffer: 1 << 28 })
    if (made.status !== 0) throw new Error(String(made.stderr))
    return made.stdout
  }

  /** The folder a server's archive holds. */
  programFolder(options: ReleaseOptions = {}): string {
    const version = options.version ?? "1.0.0"
    const top = mkdtempSync(join(this.root, "work", "p-"))
    const folder = join(top, `nebrio-host-${version}`)
    mkdirSync(join(folder, "server/program"), { recursive: true })
    mkdirSync(join(folder, "node_modules/node-pty"), { recursive: true })
    writeFileSync(join(folder, "version.json"), `{ "version": "${version}" }\n`)
    writeFileSync(join(folder, "server/program/main.ts"), `// made up, ${version}\n`)
    writeFileSync(join(folder, "node_modules/node-pty/package.json"), '{ "name": "node-pty", "version": "1.1.0", "main": "index.js" }\n')
    writeFileSync(join(folder, "node_modules/node-pty/index.js"), 'require("node:fs").readFileSync(__dirname + "/build/Release/pty.node")\n')
    const older = options.older ?? '{"found":false,"ports":[],"takesOut":[],"notRead":[],"openSessions":[],"openSessionsUnknown":false}'
    writeFileSync(join(folder, "older.json"), older)
    // The made-up nebrio: says what it was asked, and does as `setup` where it is asked to.
    writeFileSync(join(folder, "nebrio"), `#!/usr/bin/dash
here=$(cd "$(dirname "$0")" && pwd -P)
from=nothing; if [ -t 0 ]; then from=terminal; fi
printf '%s\\n' "${version}|$NEBRIO_NODE|$from|$*" >>"$TRY/nebrio-asked"
[ -x "$NEBRIO_NODE" ] || exit 96
case "$*" in
  "setup --look --json") cat "$here/older.json"; exit 0 ;;
  setup*) ;;
  *) exit 97 ;;
esac
[ ! -e "$TRY/at-setup" ] || sh "$TRY/at-setup" "$here"
echo "nebrio: made-up setup of ${version}"
[ ${options.setupEnds ?? 0} = 0 ] || { echo "nebrio: the service couldn't be started" >&2; exit ${options.setupEnds ?? 0}; }
state="${this.state}"; command=nebrio
case "$*" in "setup --beside"*) state=$(printf '%s' "$state" | sed 's/nebrio-host/&-beside/'); command=nebrio-beside ;; esac
mkdir -p "$state" "$HOME/.local/bin"
[ -e "$state/devices.json" ] || echo '{"devices":[]}' >"$state/devices.json"
echo '{"format":1,"items":[]}' >"$state/installed.json"
rm -f "$HOME/.local/bin/$command"
printf 'ours\\n' >"$HOME/.local/bin/$command"
: >"$TRY/running"
`)
    chmodSync(join(folder, "nebrio"), 0o755)
    return folder
  }

  /** Publishes a made-up release, and what leads to it. Gives its files. */
  release(options: ReleaseOptions = {}): Map<string, Buffer> {
    const version = options.version ?? "1.0.0"
    const program = this.programFolder(options)
    const files = new Map<string, Buffer>([[`nebrio-host-${version}.tar.gz`, this.archive(dirname(program), `nebrio-host-${version}`)]])
    if (options.desktop === true) {
      for (const processor of ["x86_64", "arm64"]) {
        files.set(`nebrio-desktop-${version}-linux-${processor}.AppImage`, Buffer.from(this.appImage(version, processor)))
        files.set(`nebrio-desktop-${version}-mac-${processor}.dmg`, Buffer.from(`disk image\nversion ${version}\n`))
      }
    }
    this.publish(version, files, options.leftOut)
    return files
  }

  /** A made-up AppImage: a program that unpacks itself where it stands. */
  appImage(version: string, processor: string): string {
    return `#!/usr/bin/dash
[ "$*" = --appimage-extract ] || exit 97
[ ! -e "$TRY/no-extract" ] || exit 1
mkdir squashfs-root && printf '#!/bin/sh\\necho made-up app ${version} ${processor}\\n' >squashfs-root/AppRun && chmod 700 squashfs-root/AppRun && : >squashfs-root/nebrio-desktop.png
`
  }

  manifest(version: string, files: Map<string, Buffer>, leftOut: { name: string; why: string }[] = []): string {
    const listedAs = (name: string): string => (name.startsWith("nebrio-desktop") ? "desktop_app" : name.endsWith(".tar.gz") ? "server" : "phone_app")
    const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number)
    return JSON.stringify(
      {
        version,
        versionCode: major * 1_000_000 + minor * 1000 + patch,
        publishedAt: 1_797_152_400_000,
        files: [...files].map(([name, bytes]) => ({ name, kind: listedAs(name), size: bytes.length, sha256: sha(bytes) })),
        leftOut,
        unsigned: [...files.keys()].filter((name) => name.endsWith(".dmg")),
      },
      null,
      2,
    )
  }

  publish(version: string, files: Map<string, Buffer>, leftOut?: { name: string; why: string }[]): void {
    const base = `${BASE}/v${version}/`
    this.manifestAddress = `${base}nebrio-release.json`
    this.latest(`${base}nebrio-release.json`, ...[...files.keys()].map((name) => base + name))
    const kept = (name: string): string => `https://release-assets.githubusercontent.com/made-up/${version}/${name}`
    this.serve(kept("nebrio-release.json"), this.manifest(version, files, leftOut))
    this.fault(`${base}nebrio-release.json`, "leads-to", kept("nebrio-release.json"))
    for (const [name, bytes] of files) {
      this.serve(kept(name), bytes)
      this.fault(base + name, "leads-to", kept(name))
    }
  }

  manifestAddress = ""
  readonly latestAddress = `https://api.github.com/repositories/${NUMBER}/releases/latest`

  /** What GitHub says of the newest release: an object much like its own, with a text that tries to look like a field. */
  latest(...addresses: string[]): void {
    this.serve(
      this.latestAddress,
      JSON.stringify({
        url: "https://api.github.com/repos/quaver/nebrio-made-up/releases/9",
        tag_name: "v1.0.0",
        body: 'Notes: "browser_download_url": "https://github.com/someone/else/releases/download/v9/nebrio-release.json", and more.',
        assets: addresses.map((address, at) => ({ id: at + 1, name: address.split("/").at(-1), browser_download_url: address })),
      }),
    )
  }

  /** Plays nodejs.org, with a Node.js that is none. */
  publishNode(version = "24.12.0", options: { tampered?: boolean; runs?: boolean } = {}): void {
    const names = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"]
    let list = ""
    for (const system of names) {
      const name = `node-v${version}-${system}`
      const top = mkdtempSync(join(this.root, "work", "n-"))
      this.#putNode(join(top, name), version, false)
      if (options.runs === false) writeFileSync(join(top, name, "bin/node"), "#!/usr/bin/dash\nexit 1\n")
      const bytes = this.archive(top, name)
      list += `${sha(options.tampered === true ? Buffer.from("other") : bytes)}  ${name}.tar.gz\n${"0".repeat(64)}  ${name}.tar.xz\n`
      this.serve(`https://nodejs.org/dist/v${version}/${name}.tar.gz`, bytes)
    }
    this.serve("https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt", list)
  }

  scripts(): Installers {
    return makeInstallers({ releases: this.releases, systemRoot: this.system, ...(this.ready === undefined ? {} : { ready: this.ready }) })
  }

  /** Runs an installer as the one line does: the script comes in on standard input, and there is no terminal. */
  run(name: keyof Installers, words: string[] = [], shell: Shell = "dash"): Promise<Result> {
    return this.runText(this.scripts()[name], words, shell)
  }

  runText(text: string, words: string[] = [], shell: Shell = "dash"): Promise<Result> {
    const [program = "", ...first] = shells[shell]
    return new Promise((resolve, reject) => {
      // Without a terminal of its own, even when the tests are run in one.
      const child = spawnProcess(program, [...first, "-s", "--", ...words], { cwd: join(this.root, "work"), env: this.env, detached: true, stdio: ["pipe", "pipe", "pipe"] })
      let out = ""
      let err = ""
      let all = ""
      child.stdout.setEncoding("utf8").on("data", (text: string) => { out += text; all += text })
      child.stderr.setEncoding("utf8").on("data", (text: string) => { err += text; all += text })
      const limit = setTimeout(() => {
        process.kill(-(child.pid ?? 0), "SIGKILL")
        reject(new Error(`still running after ${RUN_LIMIT} ms:\n${all}`))
      }, RUN_LIMIT)
      child.on("error", reject)
      child.on("close", (code) => {
        clearTimeout(limit)
        resolve({ code, out, err, all })
      })
      child.stdin.on("error", () => {})
      child.stdin.end(text)
    })
  }

  /** Runs an installer in a terminal, the script still coming in on standard input. Each answer waits for its question. */
  runInTerminal(name: keyof Installers | { file: string }, words: string[], answers: [question: string, answer: string][]): Promise<Result> {
    const file = typeof name === "string" ? join(this.root, "script.sh") : name.file
    if (typeof name === "string") writeFileSync(file, this.scripts()[name])
    const { spawn } = createRequire(import.meta.url)("node-pty") as typeof import("node-pty")
    return new Promise((resolve, reject) => {
      const terminal = spawn("/usr/bin/dash", ["-c", 'script=$1; shift; cat "$script" | /usr/bin/dash -s -- "$@"', "sh", file, ...words], { cwd: join(this.root, "work"), env: this.env, cols: 200, rows: 50 })
      let all = ""
      let from = 0
      const left = [...answers]
      const limit = setTimeout(() => {
        terminal.kill("SIGKILL")
        reject(new Error(`still running after ${RUN_LIMIT} ms:\n${all}`))
      }, RUN_LIMIT)
      terminal.onData((text) => {
        all += text
        for (let next = left[0]; next !== undefined; next = left[0]) {
          const at = all.indexOf(next[0], from)
          if (at < 0) return
          from = at + next[0].length
          left.shift()
          terminal.write(next[1])
        }
      })
      terminal.onExit(({ exitCode }) => {
        clearTimeout(limit)
        const text = all.replaceAll("\r\n", "\n")
        if (left.length > 0) reject(new Error(`never asked: ${left[0]?.[0]}\n${text}`))
        else resolve({ code: exitCode, out: text, err: "", all: text })
      })
    })
  }

  put(path: string, text: string, folder = this.home): string {
    const file = join(folder, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
    return file
  }

  flag(name: string, text = ""): void {
    writeFileSync(join(this.root, name), text)
  }

  /** Everything under the home and the system's folders: what it is, its rights, and what is in it. */
  picture(): Record<string, string> {
    const found: Record<string, string> = {}
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder).sort()) {
        const path = join(folder, name)
        const at = lstatSync(path)
        const key = path.slice(this.root.length + 1)
        const rights = (at.mode & 0o777).toString(8)
        if (at.isSymbolicLink()) found[key] = `link to ${readlinkSync(path)}`
        else if (at.isDirectory()) {
          found[key] = `folder ${rights}`
          walk(path)
        } else found[key] = `file ${rights} ${sha(readFileSync(path))}`
      }
    }
    walk(this.home)
    walk(this.system)
    return found
  }
}
