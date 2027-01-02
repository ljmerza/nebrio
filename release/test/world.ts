/**
 * Everything a whole run of the action needs, made up: the repository as a folder, the computers of the build service, the keys.
 *
 * The repository is the real one without its tests: the server, the installers, the packages, the notices' tool and the release's own programs are what they are.
 * In place of what can't or mustn't run here stand: git, npm, Gradle, the maker of the desktop's packages, containers, a phone, Apple's and Microsoft's tools, and
 * the server's own `main.ts`, since the real one looks for agents. Android's tools for signing, dpkg, tar and Node are the real ones.
 *
 * A computer's PATH holds nothing but what is named here, so nothing else of this computer can be started by a run.
 */
import { execFileSync } from "node:child_process"
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { TestContext } from "node:test"
import { elf, machO, NODE_NEEDS, nodes, PTY_NEEDS } from "../../package/test/kit.ts"
import type { ReleaseManifest } from "../../contract/ts/cli.ts"
import { versionCode } from "../src/files.ts"
import { CodeHost, NUMBER, REPOSITORY } from "./code-host.ts"
import { readWorkflow, runWorkflow, type Ran } from "./service.ts"

export const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "")
export const SCRATCH = join(ROOT, "scratch")
export const SHA = "5e1ea5e0".repeat(5)
export const OWNER = "priya@quaver.example"
/** A run starts some hundred programs; alone it takes 15 s, and a busy computer gets twelve times that. */
export const RUN = { timeout: 180_000 }
const ANDROID = process.env.ANDROID_HOME ?? "/opt/android"
const DATE = 1_797_152_400

export function place(t: Pick<TestContext, "after">, name: string): string {
  mkdirSync(SCRATCH, { recursive: true })
  const at = mkdtempSync(join(SCRATCH, `${name}-`))
  t.after(() => rmSync(at, { recursive: true, force: true }))
  return at
}
export function put(at: string, text: string | Buffer, mode = 0o644): string {
  mkdirSync(dirname(at), { recursive: true })
  writeFileSync(at, text)
  chmodSync(at, mode)
  return at
}
const json = (at: string): any => JSON.parse(readFileSync(at, "utf8"))
const change = (at: string, how: (text: string) => string): void => {
  const was = readFileSync(at, "utf8")
  const is = how(was)
  if (is === was) throw new Error(`${at} isn't what the tests think it is`)
  writeFileSync(at, is)
}

// ---- Keys ------------------------------------------------------------------------------------------------------------

export interface Keys { store: string; password: string; alias: string; certificate: string }
/** A key store with one key in it. `name`: whose. */
export function makeKeys(at: string, name: string, alias = "priyas-key"): Keys {
  const file = join(at, `${alias}.p12`)
  const password = "a-made-up-password"
  execFileSync("keytool", ["-genkeypair", "-keystore", file, "-storetype", "PKCS12", "-storepass", password, "-alias", alias, "-keyalg", "EC", "-groupname", "secp256r1", "-validity", "10000", "-dname", name], { stdio: "pipe" })
  const der = execFileSync("keytool", ["-exportcert", "-keystore", file, "-storepass", password, "-alias", alias], { stdio: ["ignore", "pipe", "pipe"] })
  const certificate = execFileSync("sha256sum", { input: der, encoding: "utf8" }).slice(0, 64)
  return { store: readFileSync(file).toString("base64"), password, alias, certificate }
}
export const phoneSecrets = (k: Keys): Record<string, string> => ({ NEBRIO_SIGNING_STORE: k.store, NEBRIO_SIGNING_STORE_PASSWORD: k.password, NEBRIO_SIGNING_KEY_ALIAS: k.alias, NEBRIO_SIGNING_KEY_PASSWORD: k.password })
export const MAC_SECRETS: Record<string, string> = {
  NEBRIO_MAC_KEYS: Buffer.from("made-up keys for a Mac").toString("base64"), NEBRIO_MAC_KEYS_PASSWORD: "mac-password", NEBRIO_MAC_INSTALLER_KEY: "Developer ID Installer: Priya", NEBRIO_MAC_PROGRAM_KEY: "Developer ID Application: Priya",
  NEBRIO_MAC_NOTARY_ID: "notary@quaver.example", NEBRIO_MAC_NOTARY_TEAM: "PEARTREE26", NEBRIO_MAC_NOTARY_PASSWORD: "notary-password",
}
export const WINDOWS_SECRETS: Record<string, string> = { NEBRIO_WINDOWS_KEY: Buffer.from("made-up key for Windows").toString("base64"), NEBRIO_WINDOWS_KEY_PASSWORD: "windows-password" }

// ---- The repository --------------------------------------------------------------------------------------------------

/** What stands in for the server's `main.ts`: it does what the installer needs to see, below the home it is given, and looks for no agent. */
const PROGRAM = `
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
const home = process.env.HOME!
const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../../../version.json"), "utf8"))
const state = join(home, ".local/state/nebrio-host")
const bin = join(home, ".local/bin")
const words = process.argv.slice(2).join(" ")
if (words === "setup --look --json") console.log('{"found":false,"ports":[],"takesOut":[],"notRead":[],"openSessions":[],"openSessionsUnknown":false}')
else if (words === "setup --yes") {
  if (existsSync(process.env.TRY + "/fails/tried-install-host.sh")) process.exit(1)
  mkdirSync(state, { recursive: true })
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(state, "installed.json"), '{"format":1,"items":[]}')
  for (const n of ["nebrio", "nb"]) { rmSync(join(bin, n), { force: true }); symlinkSync("../lib/nebrio-host/current/" + n, join(bin, n)) }
  console.log("nebrio: made-up setup of " + version)
} else if (words === "status --json") {
  if (!existsSync(join(state, "installed.json"))) process.exit(1)
  console.log(JSON.stringify({ running: true, server: { status: { version } } }))
} else if (words === "uninstall --yes") {
  for (const p of [join(bin, "nebrio"), join(bin, "nb"), join(state, "installed.json")]) rmSync(p, { force: true })
  rmSync(join(home, ".local/lib/nebrio-host"), { recursive: true })
} else process.exit(97)
`

/**
 * What a release needs of the notices and doesn't have yet. Texts and versions that only somebody with a network can fill in
 * are filled in with made-up ones.
 */
function fillNotices(at: string): void {
  // Each of these does nothing where the notices have it already.
  const write = join(at, "src/write.ts")
  writeFileSync(write, readFileSync(write, "utf8").replace('NOTICES = "NOTICES.txt"', 'NOTICES = "NOTICES"'))
  put(join(at, "by-hand/texts/made-up.txt"), "A made-up licence\n\nCopyright (c) 2026 Somebody\n")
  const texts = json(join(at, "standard-texts.json"))
  for (const t of texts.texts) delete t.open
  writeFileSync(join(at, "standard-texts.json"), JSON.stringify(texts))
  for (const f of readdirSync(join(at, "by-hand")).filter((n) => n.endsWith(".json"))) {
    const e = json(join(at, "by-hand", f))
    delete e.open
    if (e.version === null || e.version === "") e.version = "1"
    delete e.expected
    // Node's real licence names its holder; the made-up copy's doesn't.
    if (f === "nodejs.json") e.copyright = ["Copyright Node.js contributors, made up"]
    if (f.startsWith("xterm")) e.texts = [{ file: "made-up.txt" }]
    if (f === "node-pty.json" && !JSON.stringify(e).includes("prebuilds/linux-x64")) e.covers[0].paths[0] = e.covers[0].paths[0].replace("{build/Release,", "{build/Release,prebuilds/linux-arm64,prebuilds/linux-x64,")
    for (const t of e.texts ?? []) if (t.file && !existsSync(join(at, "by-hand/texts", t.file))) t.file = "made-up.txt"
    writeFileSync(join(at, "by-hand", f), JSON.stringify(e))
  }
  const phone = json(join(at, "products/phone.json"))
  phone.lists = ["gradle"]
  writeFileSync(join(at, "products/phone.json"), JSON.stringify(phone))
}

/** What of the app the release calls, by its place in the repository. */
export const APPS = ["app/gradlew", "app/packaging/src/main.ts", "app/packaging/src/runtime.ts"]

export interface RepositoryWishes { version?: string; certificate: string; node: { version: string; sums: Record<string, string> } }

/** Lays the repository out. Everything the owner has to say is said. */
export function layRepository(at: string, o: RepositoryWishes): string {
  const take = (path: string, not: RegExp = /$^/): void => cpSync(join(ROOT, path), join(at, path), { recursive: true, filter: (from) => !not.test(from.slice(ROOT.length + 1)) })
  for (const f of [".gitattributes", ".github", ".gitignore", ".npmrc", "CONTRIBUTING.md", "LICENSE", "README.md", "SECURITY.md", "docs", "nb", "nebrio", "package-lock.json", "package.json", "tsconfig.json"]) take(f)
  for (const d of ["contract/package.json", "contract/ts", "install/src", "notices/by-hand", "notices/own-licence.json", "notices/products", "notices/src", "notices/standard-texts.json", "package/mac", "package/service", "package/src"]) take(d)
  for (const part of readdirSync(join(ROOT, "server"))) for (const d of ["src", "releases.json"]) if (existsSync(join(ROOT, "server", part, d))) take(join("server", part, d))
  take("release", /^release\/(test|notes)$/)
  const version = o.version ?? "1.0.0"
  put(join(at, "version.json"), `{ "version": "${version}" }\n`)
  put(join(at, `release/notes/${version}.md`), `What is new in ${version}: pears.\n`)
  put(join(at, "server/upkeep/releases.json"), JSON.stringify({ repository: REPOSITORY, number: NUMBER }))
  put(join(at, "release/owner.json"), JSON.stringify({ commitAddress: OWNER, phoneCertificate: o.certificate }, null, 2))
  put(join(at, "package/maker.json"), JSON.stringify({ maintainer: `Priya Quaver <${OWNER}>` }))
  put(join(at, "package/node.json"), JSON.stringify(o.node, null, 2))
  put(join(at, "server/program/src/main.ts"), PROGRAM)
  fillNotices(join(at, "notices"))
  // The terminals' part is the one built on this computer, which is newer than the oldest system.
  change(join(at, "package/src/numbers.ts"), (s) => s.replace(/GLIBC: "[\d.]+"/, 'GLIBC: "2.999"'))
  put(join(at, "package/try/containers.ts"), 'import { appendFileSync, existsSync } from "node:fs"\nimport { basename } from "node:path"\nconst name = basename(process.argv[2]!)\nappendFileSync(process.env.TRY + "/marks", "containers " + name + "\\n")\nprocess.exit(existsSync(process.env.TRY + "/fails/tried-" + name) ? 1 : 0)\n')
  for (const stub of ["app/packaging/test.sh", "notices/test.sh"]) put(join(at, stub), `echo "made up: ${stub}"\n`)
  for (const stub of ["contract/check.ts", "release/test/run.ts", "tools/try-real.ts"]) put(join(at, stub), `console.log("made up: ${stub}")\n`)

  put(join(at, "app/gradlew"), `#!/bin/sh
echo "gradlew $* JAVA_HOME=$JAVA_HOME" >>"$TRY/marks"
case "$*" in *assembleRelease*) ;; *) exit 0 ;; esac
[ ! -e "$TRY/fails/made-phone" ] || exit 1
mkdir -p phone/build/outputs/apk/release phone/build/notices
cp "$TRY/app.apk" phone/build/outputs/apk/release/phone-release-unsigned.apk
echo '{ "form": "nebrio-resolved-1", "configuration": "releaseRuntimeClasspath", "parts": [] }' >phone/build/notices/resolved.json
`, 0o755)
  // Piece 21's, as far as this one calls it: each file says its own name. The real one has to be where this one is put, wherever the app lies beside.
  for (const real of APPS) if (existsSync(join(ROOT, "app")) && !existsSync(join(ROOT, real))) throw new Error(`${real} isn't in the app, so the release would call something that isn't there`)
  put(join(at, "app/packaging/src/main.ts"), `
import { spawnSync } from "node:child_process"
import { parseArgs } from "node:util"
// The words of the real one: a word it doesn't know ends it, and so does one it needs and doesn't get.
const text = { type: "string" } as const
const { values: v, positionals: [kind] } = parseArgs({ allowPositionals: true, options: { app: text, gradle: text, notices: text, out: text, runtime: text, "version-file": text } })
if (!v.app || !v.gradle || !v.notices || !v.out || !v["version-file"] || (kind === "appimage") !== (v.runtime !== undefined)) throw new Error("called wrongly")
process.exitCode = spawnSync("sh", [import.meta.dirname + "/made-up.sh", kind!, v.out], { stdio: "inherit" }).status ?? 1
`)
  put(join(at, "app/packaging/src/runtime.ts"), "console.log(`${process.argv[4]}/made-up-runtime`)\n")
  put(join(at, "app/packaging/src/made-up.sh"), `
set -eu
v=$(sed -n 's/.*"version": *"\\([^"]*\\)".*/\\1/p' version.json)
p=x86_64; [ "$(uname -m)" = x86_64 ] || p=arm64
product=
case $1 in
  dmg) name=nebrio-desktop-$v-mac-$p.dmg; product=nebrio-desktop-mac-$p; title="the desktop app for Macs" ;;
  msi) name=nebrio-desktop-$v-windows-x86_64.msi; product=nebrio-desktop-windows-x86_64; title="the desktop app for Windows" ;;
  appimage) name=nebrio-desktop-$v-linux-$p.AppImage; product=nebrio-desktop-linux-$p-AppImage; title="the desktop app for Linux, without installing" ;;
  *) name=nebrio-desktop-$v-linux-$p.$1; product=nebrio-desktop-linux-$p-$1; title="the desktop app for Linux" ;;
esac
[ ! -e "$TRY/fails/made-$name" ] || exit 1
mkdir -p "$2/notices/$product"
echo "Nebrio $v, $title: what in it others made" >"$2/notices/$product/NOTICES"
if [ "$1" = appimage ]; then
  cat >"$2/$name" <<'APP'
#!/bin/sh
[ "$*" = --appimage-extract ] || exit 97
[ ! -e "$TRY/fails/desktop-line" ] || exit 1
mkdir squashfs-root && printf '#!/bin/sh\\n' >squashfs-root/AppRun && chmod 700 squashfs-root/AppRun && : >squashfs-root/nebrio-desktop.png
APP
  echo "# $name" >>"$2/$name"
else echo "made up: $name" >"$2/$name"; fi
`)
  return at
}

// ---- The phone app ---------------------------------------------------------------------------------------------------

const TOOLS_OF_THE_SDK = readdirSync(join(ANDROID, "build-tools")).sort().map((n) => join(ANDROID, "build-tools", n)).at(-1)!
export interface App { id?: string; version: string; code?: number; debuggable?: boolean }
/** An app file without a signature, packed by Android's own tool. There is nothing in it but what it says of itself. */
export function makeApp(at: string, o: App): string {
  const platform = readdirSync(join(ANDROID, "platforms")).map((n) => join(ANDROID, "platforms", n, "android.jar")).find((p) => existsSync(p))
  if (!platform) throw new Error("these tests need one of Android's platforms (ANDROID_HOME)")
  const says = put(`${at}.xml`, `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${o.id ?? "io.github.ljmerza.nebrio"}"><application android:label="Nebrio" ${o.debuggable ? 'android:debuggable="true"' : ""}><meta-data android:name="nebrio.phone.app" android:value="true"/></application></manifest>`)
  execFileSync(join(TOOLS_OF_THE_SDK, "aapt2"), ["link", "-I", platform, "--manifest", says, "--min-sdk-version", "29", "--target-sdk-version", "36", "--version-code", String(o.code ?? versionCode(o.version)), "--version-name", o.version, "-o", at], { stdio: "pipe" })
  return at
}

// ---- The computers ---------------------------------------------------------------------------------------------------

/** What a job may start of this computer. Whatever it needs besides is a stand-in below. */
const REAL = ["base64", "basename", "bash", "cat", "chmod", "cp", "cut", "date", "dirname", "dpkg-deb", "env", "expr", "find", "grep", "gzip", "head", "java", "ln", "ls", "mkdir", "mktemp", "mv", "od", "readlink", "rm", "rmdir",
  "sed", "sh", "sha256sum", "sort", "tail", "tar", "tr", "unzip", "wc", "xz", "zip"]

const FAILS = (name: string): string => `[ ! -e "$TRY/fails/tried-${name}" ] && [ ! -e "$TRY/fails/tried-${name}@$HERE" ]`

const EVERYWHERE: Record<string, string> = {
  git: `case "$1 $2" in
  "config core.autocrlf" | "init -q") ;;
  "fetch -q") for last; do :; done; [ "$last" = ${SHA} ] || exit 128; : >.fetched ;;
  "checkout -q") [ -e .fetched ] || exit 1; rm .fetched; cp -R "$TRY/repository/." . ;;
  "log --format=%ae%n%ce") cat "$TRY/addresses" ;;
  "log -1") echo ${DATE} ;;
  *) exit 97 ;; esac`,
  // It stands for the packages of the lockfile, which lie beside these tests.
  // Links to whole packages won't do, since the notices' tool goes by the files that are there; so the few that are shipped are copied, and the rest is only linked.
  npm: `case "$1" in ci) mkdir -p node_modules/@xterm; for p in "${ROOT}"/node_modules/*; do case "\${p##*/}" in @xterm | node-pty | node-addon-api | ws) ;; *) ln -s "$p" node_modules/ ;; esac; done
  cp -R "${ROOT}"/node_modules/@xterm/. node_modules/@xterm/; for p in ws node-addon-api; do cp -R "${ROOT}/node_modules/$p" node_modules/; done
  # 50 MB of it are for Windows, where no server runs.
  mkdir -p node_modules/node-pty/prebuilds; for p in "${ROOT}"/node_modules/node-pty/*; do case "$p" in */prebuilds) cp -R "$p"/darwin-* node_modules/node-pty/prebuilds/ ;; *) cp -R "$p" node_modules/node-pty/ ;; esac; done ;; run | test) [ ! -e "$TRY/fails/checks" ] ;; *) exit 97 ;; esac`,
  sleep: "exit 0",
}
const VERSION = `sed -n 's/.*"version": *"\\([^"]*\\)".*/\\1/p' "$TRY/repository/version.json"`
const LINUX: Record<string, string> = {
  "dpkg-deb": `case "$*" in *" --build "*) for root; do [ ! -e "$root/DEBIAN/control" ] || break; done
  p=x86_64; ! grep -q '^Architecture: arm64' "$root/DEBIAN/control" || p=arm64
  for f in "$TRY"/fails/made-nebrio-host-*-$p.deb; do [ ! -e "$f" ] || exit 1; done ;; esac
  # Packed lightly: how tight it is, package/ tests, and here it took half of a run's time.
  for a; do shift; [ "$a" != -Zxz ] || a=-Znone; set -- "$@" "$a"; done; exec /usr/bin/dpkg-deb "$@"`,
  sudo: `case "$*" in *" /dev/kvm") ;; *) exec "$@" ;; esac`,
  curl: `for last; do :; done; while [ "$1" != --output ]; do shift; done; cp "$TRY/nodes/\${last##*/}" "$2"`,
  docker: `case "$1" in version) exit 0 ;; run) ;; *) exit 97 ;; esac
while [ $# -gt 0 ]; do case "$1" in
  *:/out) out=\${1%:/out} ;;
  *:/tmp/nebrio.rpm:ro) rpm=\${1%:/tmp/nebrio.rpm:ro} ;;
esac; shift; done
if [ -n "\${rpm:-}" ]; then name=\${rpm##*/}; ${FAILS("$name")}; exit; fi
[ ! -e "$TRY/fails/made-terminals-$PROCESSOR" ] || exit 1
cp "$TRY/pty-$PROCESSOR.node" "$out/pty.node"`,
  "apt-get": `case "$*" in update* | *" cpio "*) exit 0 ;; esac; for last; do :; done
case "$1" in install) name=\${last##*/}; ${FAILS("$name")} ;; remove) ;; *) exit 97 ;; esac`,
  "dpkg-query": `case "$*" in *libc6) echo "installed " ;; *nebrio-desktop) echo "$(${VERSION})-1" ;; *) exit 1 ;; esac`,
  "xvfb-run": "exit 97",
  // What it starts is the app; that is still there after its time.
  timeout: `file=$4; [ -e "$file" ] || exit 124
for f in "$TRY"/fails/tried-*; do [ ! -e "$f" ] || ! grep -q "\${f##*/tried-}" "$file" || exit 1; done; exit 124`,
  id: `case "$*" in -u) echo 1000 ;; -un) echo runner ;; *) exit 97 ;; esac`,
  df: `echo "Filesystem 1024-blocks Used Available Capacity Mounted on"; echo "/dev/made-up 900000000 1000 90000000 1% /"`,
  ps: "exit 0",
  systemctl: "exit 1",
  loginctl: "exit 1",
  // The installer asks which Linux this is; the build service's is Ubuntu.
  sed: `for last; do :; done
if [ "$last" = /etc/os-release ]; then echo ubuntu debian; else exec /usr/bin/sed "$@"; fi`,
}
const APPLE: Record<string, string> = {
  pkgbuild: `for f in "$TRY"/fails/made-*.pkg; do [ ! -e "$f" ] || exit 1; done
for last; do :; done; echo part >"$last"`,
  productbuild: `for last; do :; done; echo "made up: package" >"$last"`,
  productsign: `for last; do :; done; echo "made up: signed package" >"$last"`,
  codesign: `for last; do :; done; [ -e "$last" ] || exit 1
[ ! -e "$TRY/fails/codesign" ] || exit 1`,
  security: `case "$1" in create-keychain) for last; do :; done; : >"$last" ;; esac`,
  xcrun: `case "$1 $2" in "notarytool submit") [ ! -e "$TRY/fails/notary" ] ;; esac`,
  hdiutil: `case "$1" in
attach) while [ "$1" != -mountpoint ]; do shift; done
  ${FAILS('${3##*/}')} || exit 1
  mkdir -p "$2/Nebrio.app/Contents/app" "$2/Nebrio.app/Contents/runtime"; echo lib >"$2/libskiko.dylib"
  (cd "$2" && zip -q Nebrio.app/Contents/app/skiko.jar libskiko.dylib); echo launcher >"$2/Nebrio.app/Contents/launcher"; chmod 755 "$2/Nebrio.app/Contents/launcher" ;;
create) for last; do :; done; echo "made up: signed \${last##*/}" >"$last" ;;
detach) ;;
esac`,
  ditto: `case "$2" in /Applications/*) ;; *) cp -R "$1" "$2" ;; esac`,
  defaults: VERSION,
  open: "exit 0",
  pkill: "exit 0",
  shasum: `[ "$*" = "-a 256" ] || exit 97; exec /usr/bin/sha256sum`,
  installer: `name=\${2##*/}; ${FAILS("$name")} || exit 1
mkdir -p "$HOME/.local/bin"; printf '#!/bin/sh\\ncase "$1" in status) echo "{\\\\"version\\\\":\\\\"%s\\\\"}" ;; uninstall) rm "$0" ;; esac\\n' "$(defaults)" >"$HOME/.local/bin/nebrio"; chmod 755 "$HOME/.local/bin/nebrio"`,
}
const WINDOWS: Record<string, string> = {
  cygpath: `for last; do :; done; echo "$last"`,
  msiexec: `app=$LOCALAPPDATA/Programs/Nebrio
case "$1" in /i) name=\${2##*/}; ${FAILS("$name")} || exit 1; mkdir -p "$app"; printf '#!/bin/sh\\n' >"$app/Nebrio.exe"; chmod 755 "$app/Nebrio.exe" ;; /x) rm "$app/Nebrio.exe" ;; esac`,
  taskkill: "exit 0",
}

export interface World {
  at: string
  repository: string
  host: CodeHost
  keys: Keys
  secrets: Record<string, string>
  fails(...names: string[]): void
  marks(): string[]
  /** The next version of the program: its number, its notes and its app. */
  next(version: string, notes?: string): void
  /** `keep`: gets `whole/`, which was handed to the last job, and `made/`, all that was made. */
  run(o?: { ref?: string; repository?: string; repositoryId?: string; most?: number; keep?: string }): Promise<Run>
}
export interface Run { jobs: Ran[]; outcome: (job: string) => string; log: (job: string) => string; publishedNow: number }

let sameKeys: Keys | undefined

export async function world(t: TestContext, o: { certificate?: string } = {}): Promise<World> {
  const at = place(t, "run")
  const host = await CodeHost.start()
  t.after(() => host.stop())
  host.rights.set("made-up-token-that-reads", "read").set("made-up-token-that-writes", "write")
  const keys = (sameKeys ??= makeKeys(at, "CN=Priya Quaver"))
  const version = "1.0.0"
  const mac = (p: "arm64" | "x86_64"): Buffer => machO(p)
  const { named, archive } = nodes(join(at, "nodes"), { "linux-x64": elf("x86_64", NODE_NEEDS), "linux-arm64": elf("arm64", NODE_NEEDS), "darwin-arm64": mac("arm64"), "darwin-x64": mac("x86_64") })
  for (const file of Object.values(archive)) host.node.set(`/dist/v${named.version}/${file.split("/").at(-1)}`, readFileSync(file))
  const repository = layRepository(join(at, "repository"), { version, certificate: o.certificate ?? keys.certificate, node: named as { version: string; sums: Record<string, string> } })
  put(join(at, "addresses"), `${OWNER}\n${OWNER}\n${OWNER}\nnoreply@github.com\n`)
  makeApp(join(at, "app.apk"), { version })
  put(join(at, "marks"), "")
  mkdirSync(join(at, "fails"))
  cpSync(join(ROOT, "node_modules/node-pty/build/Release/pty.node"), join(at, "pty-x86_64.node"))
  put(join(at, "pty-arm64.node"), elf("arm64", PTY_NEEDS))

  const kinds = { ubuntu: LINUX, macos: APPLE, windows: WINDOWS }
  for (const [kind, own] of Object.entries(kinds)) for (const processor of ["x86_64", "arm64"]) {
    const bin = join(at, "computers", `${kind}-${processor}`)
    mkdirSync(bin, { recursive: true })
    const stand = { ...EVERYWHERE, ...own, uname: `case "$*" in -s) echo ${kind === "macos" ? "Darwin" : "Linux"} ;; -m) echo ${processor === "arm64" && kind === "ubuntu" ? "aarch64" : processor} ;; *) exit 97 ;; esac` }
    for (const name of REAL) if (!(name in stand) && !(kind === "macos" && name === "sha256sum")) {
      const real = ["/usr/bin", "/bin", dirname(process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin/java") : "/opt/jdk/bin/java")].map((d) => join(d, name)).find((p) => existsSync(p))
      if (!real) throw new Error(`these tests need ${name}`)
      symlinkSync(real, join(bin, name))
    }
    const says = `HERE=${kind === "macos" ? "mac" : kind === "ubuntu" ? "linux" : "windows"}-${processor} PROCESSOR=${processor} TRY='${at}'; export TRY`
    for (const [name, body] of Object.entries(stand)) put(join(bin, name), `#!/usr/bin/sh\n${says}\necho "${name} $*" >>"$TRY/marks"\n${body}\n`, 0o755)
  }
  // A tool cache as the service has it, a phone's tools, and Windows' own for signing.
  for (const p of ["x64", "arm64"]) {
    mkdirSync(join(at, "cache/node/24.99.1", p, "bin"), { recursive: true })
    symlinkSync(process.execPath, join(at, "cache/node/24.99.1", p, "bin/node"))
  }
  const android = join(at, "android")
  mkdirSync(android)
  symlinkSync(join(ANDROID, "build-tools"), join(android, "build-tools"))
  for (const n of ["sdkmanager", "avdmanager"]) put(join(android, "cmdline-tools/latest/bin", n), `#!/usr/bin/sh\necho "${n} $*" >>'${at}/marks'\n`, 0o755)
  put(join(android, "emulator/emulator"), "#!/usr/bin/sh\nexec /usr/bin/sleep 60\n", 0o755)
  put(join(android, "platform-tools/adb"), `#!/usr/bin/sh
echo "adb $*" >>'${at}/marks'
case "$*" in
  "shell getprop sys.boot_completed") echo 1 ;;
  install*) [ ! -e '${at}/fails/tried-phone' ] ;;
  "shell dumpsys package "*) echo "    versionName=$(sed -n 's/.*"version": *"\\([^"]*\\)".*/\\1/p' '${at}/repository/version.json')" ;;
  "shell pidof "*) [ ! -e '${at}/fails/phone-starts' ] && echo 2604 ;;
esac
`, 0o755)
  put(join(at, "kits/10.0.1/x64/signtool.exe"), `#!/usr/bin/sh\necho "signtool $*" >>'${at}/marks'\n`, 0o755)

  const secrets = { ...phoneSecrets(keys) }
  const w: World = {
    at, repository, host, keys, secrets,
    fails: (...names) => names.forEach((n) => put(join(at, "fails", n), "")),
    marks: () => readFileSync(join(at, "marks"), "utf8").split("\n").filter(Boolean),
    next(v, notes = `What is new in ${v}: pears.\n`) {
      put(join(repository, "version.json"), `{ "version": "${v}" }\n`)
      put(join(repository, `release/notes/${v}.md`), notes)
      makeApp(join(at, "app.apk"), { version: v })
    },
    async run(r = {}) {
      const before = host.published.length
      const jobs = join(at, `jobs-${Date.now()}`)
      const done = await runWorkflow({
        workflow: readWorkflow(join(repository, ".github/workflows/release.yml")), at: jobs, ref: r.ref ?? "refs/heads/main", repository: r.repository ?? REPOSITORY, repositoryId: r.repositoryId ?? String(NUMBER), sha: SHA, api: host.url,
        secrets: w.secrets, tokens: { read: "made-up-token-that-reads", write: "made-up-token-that-writes" }, most: r.most ?? 4,
        computer(runsOn, temp) {
          const kind = /^(ubuntu|macos|windows)/.exec(runsOn)![1]!
          const arm = runsOn.endsWith("-arm") || (kind === "macos" && !runsOn.endsWith("-intel"))
          return {
            PATH: join(at, "computers", `${kind}-${arm ? "arm64" : "x86_64"}`), LC_ALL: "C.UTF-8", TRY: at, RUNNER_OS: { ubuntu: "Linux", macos: "macOS", windows: "Windows" }[kind]!, RUNNER_ARCH: arm ? "ARM64" : "X64", RUNNER_TOOL_CACHE: join(at, "cache"),
            [`JAVA_HOME_21_${arm ? "arm64" : "X64"}`]: "/made-up/java-21", ANDROID_HOME: android, NEBRIO_TEST_HOST: host.url, NODE_OPTIONS: `--import ${join(ROOT, "release/test/only-here.ts")}`,
            LOCALAPPDATA: join(temp, "local"), NEBRIO_WINDOWS_KITS: join(at, "kits"), TMPDIR: temp,
          }
        },
      })
      if (r.keep) {
        cpSync(join(jobs, "artifacts/whole"), join(r.keep, "whole"), { recursive: true })
        for (const a of readdirSync(join(jobs, "artifacts")).filter((n) => n.startsWith("made-"))) cpSync(join(jobs, "artifacts", a), join(r.keep, "made"), { recursive: true })
      }
      rmSync(jobs, { recursive: true, force: true })
      return { ...done, publishedNow: host.published.length - before }
    },
  }
  return w
}

/** A release as it went out. `n`: which; -1 is the newest. */
export const ofRelease = (w: World, n = -1): { names: string[]; manifest: ReleaseManifest; notes: string; file: (name: string) => Buffer } => {
  const x = w.host.published.at(n)!
  const file = (name: string): Buffer => x.assets.find((a) => a.name === name)!.bytes
  return { names: x.assets.map((a) => a.name).sort(), manifest: JSON.parse(file("nebrio-release.json").toString()) as ReleaseManifest, notes: x.body, file }
}
/** Why a run didn't end as it should: the logs of whatever failed. */
export const told = (r: Run): string => r.jobs.filter((j) => j.outcome === "failure").map((j) => `==== ${j.job} ${JSON.stringify(j.matrix)}\n${j.log.slice(-3000)}`).join("\n")
