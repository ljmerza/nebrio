/**
 * The Debian package (DESIGN §11.1): the program in /usr/lib/nebrio-host/program, the Node it runs on in /usr/lib/nebrio-host/node, where the server's own
 * launcher looks for one, and the commands as links to that launcher. Its scripts only say things: they start nothing and look into no user's folder.
 */
import { createHash } from "node:crypto"
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { Build, run, type Given } from "./build.ts"
import { readElf, type Needs, type Processor } from "./elf.ts"
import { dependencies } from "./needs.ts"
import { HOST, NODE_OLDEST, PACKING_THREADS } from "./numbers.ts"
import { everything, PTY_PART } from "./take.ts"
import { ABOUT, installed, purged, readme, removed, SHORT, updated } from "./words.ts"

export interface DebGiven extends Given {
  processor: Processor
  /** Node's archive for this processor. Without one the package depends on the system's `nodejs`, for a system that has a new enough one. */
  nodeArchive?: string
  /** node-pty as built for this processor, where it isn't the one in `node_modules`. */
  pty?: string
}

/** Debian's words for the processors. */
export const DEBIAN = { x86_64: "amd64", arm64: "arm64" } as const
const NODE_SYSTEM = { x86_64: "linux-x64", arm64: "linux-arm64" } as const

const TOP = `usr/lib/${HOST}`
const DOCS = `usr/share/doc/${HOST}`

/** Things Nebrio works without. By the alphabet; Debian's names, Docker's own packages beside them. */
const RECOMMENDS = ["git", "libpam-systemd"]
const SUGGESTS = ["docker.io | docker-ce", "gh"]

const quoted = (line: string): string => `'${line.replaceAll("'", `'\\''`)}'`
const says = (lines: string[]): string => `    printf '%s\\n' ${lines.map(quoted).join(" \\\n      ")}\n    ;;`

/** Which word each script is called with: Debian Policy §6.5. What isn't named here ends quietly and well. */
export const scripts = (version: string): Record<"postinst" | "postrm", string> => ({
  postinst: `#!/bin/sh
# Says what comes next, and does nothing: whoever wants Nebrio sets it up as themselves.
set -e
case "$1:$2" in
  configure:)
${says(installed(version))}
  configure:*)
${says(updated(version))}
esac
`,
  postrm: `#!/bin/sh
# Says what stays and where, and does nothing: a user's folders are theirs.
set -e
case "$1" in
  remove)
${says(removed())}
  purge)
${says(purged())}
esac
`,
})

/** Lines of 78 signs, as deb-control(5) wants them: each begins with a space, and an empty one is a dot. */
export const wrapped = (paragraphs: string[]): string =>
  paragraphs.map((p) => {
    const lines = [""]
    for (const word of p.split(" ")) lines[lines.length - 1]!.length + word.length > 77 ? lines.push(` ${word}`) : (lines[lines.length - 1] += ` ${word}`)
    return lines.join("\n")
  }).join("\n .\n")

function write(at: string, text: string, runs = false): void {
  mkdirSync(dirname(at), { recursive: true })
  writeFileSync(at, text)
  chmodSync(at, runs ? 0o755 : 0o644)
}

/** Builds it and gives its path. */
export function buildDeb(given: DebGiven): string {
  const b = new Build(given)
  try {
    const suffix = given.try ? "-try" : ""
    const at = b.place(`${HOST}-${b.version}${suffix}-linux-${given.processor}.deb`)
    const root = join(b.work, "root")
    const program = join(root, TOP, "program")
    b.takeProgram({ to: program, system: "linux", ...(given.pty !== undefined ? { pty: given.pty } : {}) })

    const parts = new Map<string, Needs>()
    const node = join(root, TOP, "node")
    if (given.nodeArchive !== undefined) {
      given.say(`Node ${b.takeNode(given.nodeArchive, NODE_SYSTEM[given.processor], node)} goes in`)
      parts.set("node", readElf(readFileSync(join(node, "bin/node"))))
    } else write(join(node, "bin/node"), `#!/bin/sh\n# The system's Node, and no other that somebody's PATH may lead to.\nexec /usr/bin/node "$@"\n`, true)
    parts.set("pty.node", readElf(readFileSync(join(program, PTY_PART))))
    for (const [name, needs] of parts) if (needs.processor !== given.processor) throw new Error(`${name} is for ${needs.processor}, and the package for ${given.processor}`)
    const needs = dependencies(parts)
    if (needs.wrong.length > 0) throw new Error(needs.wrong.join("\n"))
    if (needs.tooNew.length > 0) b.notReady(`the oldest systems couldn't install it; build the part on an old one (service/build-pty.sh).\n  ${needs.tooNew.join("\n  ")}`)

    mkdirSync(join(root, "usr/bin"), { recursive: true })
    for (const name of ["nebrio", "nb"]) symlinkSync(`../lib/${HOST}/program/${name}`, join(root, "usr/bin", name))
    write(join(root, DOCS, "README.Debian"), readme(b.version))
    const check = b.addNotices(given.nodeArchive === undefined ? "nebrio-host-linux-system" : `nebrio-host-linux-${given.processor}`, root, program)
    // Debian wants this file in every package. A link, since what holds for each part is made in one place only.
    if (existsSync(join(program, "NOTICES"))) symlinkSync(`../../../lib/${HOST}/program/NOTICES`, join(root, DOCS, "copyright"))

    const found = everything(root)
    for (const f of found) if (lstatSync(f).isDirectory()) chmodSync(f, 0o755)
    chmodSync(root, 0o755)
    const files = found.filter((f) => lstatSync(f).isFile())
    const control = {
      Package: HOST,
      // `~` sorts before the end of a version: a release goes over what was tried.
      Version: `${b.version}${given.try ? "~try" : ""}`,
      Architecture: DEBIAN[given.processor],
      Maintainer: b.maintainer(),
      // As dpkg-gencontrol reckons it: files in whole kilobytes, and one for everything else.
      "Installed-Size": String(found.reduce((sum, f) => sum + (lstatSync(f).isFile() ? Math.ceil(lstatSync(f).size / 1024) : 1), 0)),
      Depends: [...needs.depends, ...(given.nodeArchive === undefined ? [`nodejs (>= ${NODE_OLDEST})`] : [])].join(", "),
      Recommends: RECOMMENDS.join(", "),
      Suggests: SUGGESTS.join(", "),
      Section: "net",
      Priority: "optional",
      Description: `${SHORT}\n${wrapped(ABOUT)}`,
    }
    write(join(root, "DEBIAN/control"), Object.entries(control).map(([k, v]) => `${k}: ${v}\n`).join(""))
    write(join(root, "DEBIAN/md5sums"), files.map((f) => `${createHash("md5").update(readFileSync(f)).digest("hex")}  ${f.slice(root.length + 1)}\n`).join(""))
    for (const [name, text] of Object.entries(scripts(b.version))) write(join(root, "DEBIAN", name), text, true)
    chmodSync(join(root, "DEBIAN"), 0o755)
    b.dated(root)

    // xz, since the dpkg of Debian 11 knows no zstd, which Ubuntu's takes by itself.
    const packed = join(b.work, "packed.deb")
    run("dpkg-deb", ["--root-owner-group", "-Zxz", "--build", root, packed], { SOURCE_DATE_EPOCH: String(given.date), DPKG_DEB_THREADS_MAX: String(PACKING_THREADS) })
    // What was packed is looked at, not what was meant to be.
    const again = join(b.work, "again")
    run("dpkg-deb", ["--extract", packed, again])
    check(again)
    if (existsSync(at)) throw new Error(`${at} has come meanwhile`)
    renameSync(packed, at)
    return at
  } finally {
    b.end()
  }
}
