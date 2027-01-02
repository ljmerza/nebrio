/**
 * Tries a finished Debian package in real containers: `node try/containers.ts <nebrio-host-….deb> [docker|podman] [image…]`.
 *
 * Needs a container program and a network (images, the systems' own packages). The package is the real one, for this computer's processor. The version
 * before is made out of it by another number. Nothing of this computer is mounted into a container, so no agent and no sign-in is within reach there, and
 * every container is thrown away. What a container can't show stands at the end of the report.
 */
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { EXIT } from "../src/numbers.ts"

/** The newest long-lived Ubuntu and Debian, and the oldest of each that the package is for: the one-line installer is tried on the same. */
const IMAGES = ["debian:11", "debian:13", "ubuntu:20.04", "ubuntu:24.04"]
/** A bare container fetches the lists of packages and a few of them: minutes on a slow line, never half an hour. */
const LONGEST = 30 * 60_000
/** A server starts within 10 s on a small computer; three times that, looked at each second. */
const STARTS_WITHIN_S = 30
const MARK = "nebrio.try=packages"
/** EX_UNAVAILABLE of sysexits.h. */
const NO_PROGRAM = 69
const OLDER = "0.0.1"

const [deb = "", program = "docker", ...named] = process.argv.slice(2)
const images = named.length > 0 ? named : IMAGES

interface Ran { code: number | null; all: string }
function run(what: string, words: string[]): Ran {
  const r = spawnSync(what, words, { encoding: "utf8", timeout: LONGEST, maxBuffer: 1 << 28 })
  return { code: r.status, all: r.error ? r.error.message : `${r.stdout}${r.stderr}` }
}
function must(what: string, words: string[]): string {
  const r = run(what, words)
  if (r.code !== 0) throw new Error(`${what} ${words.slice(0, 3).join(" ")}: ${r.all.trim().slice(-600)}`)
  return r.all
}

/** The same package under an older number. */
function older(folder: string): string {
  const open = join(folder, "older")
  must("dpkg-deb", ["--raw-extract", deb, open])
  const control = join(open, "DEBIAN/control")
  writeFileSync(control, readFileSync(control, "utf8").replace(/^Version: .*$/m, `Version: ${OLDER}`))
  writeFileSync(join(open, "usr/lib/nebrio-host/program/version.json"), `{ "version": "${OLDER}" }\n`)
  must("dpkg-deb", ["--root-owner-group", "-Zxz", "--build", open, `${open}.deb`])
  return `${open}.deb`
}

const report: boolean[] = []
function row(image: string, what: string, well: boolean, says: string): void {
  report.push(well)
  console.log(`${well ? "well " : "WRONG"}  ${image}  ${what}${well ? "" : `\n${says.trim().split("\n").slice(-15).map((l) => `         ${l}`).join("\n")}`}`)
}

function tryIn(image: string, oldDeb: string, name: string): void {
  must(program, ["run", "--detach", "--name", name, "--label", MARK, "--env", "DEBIAN_FRONTEND=noninteractive", image, "sleep", "7200"])
  const as = (user: string, script: string): Ran => run(program, ["exec", "--user", user, "--env", `HOME=${user === "root" ? "/root" : `/home/${user}`}`, name, "sh", "-c", script])
  const homes = (): string => as("root", "find /home -exec ls -ld --time-style=+ {} + | sort -k 6; find /home -type f -exec sha256sum {} + | sort").all
  const install = (file: string): Ran => as("root", `apt-get install -y /tmp/${file} 2>&1`)
  must(program, ["cp", deb, `${name}:/tmp/new.deb`])
  must(program, ["cp", oldDeb, `${name}:/tmp/old.deb`])
  const ready = as("root", `apt-get update -qq && for u in priya jonas; do useradd --create-home --shell /bin/sh $u; done
    mkdir -p /home/priya/.local/lib/nebrio-host/${OLDER} && echo mine >/home/priya/.local/lib/nebrio-host/${OLDER}/nebrio && chown -R priya /home/priya`)
  if (ready.code !== 0) throw new Error(`the container couldn't be prepared: ${ready.all.slice(-600)}`)
  const before = homes()

  const first = install("old.deb")
  row(image, "put in on a bare system, with what it depends on, and it says what comes next", first.code === 0 && /runs `nebrio setup` once/.test(first.all), first.all)
  const runs = as("root", "grep -la nebrio-host/node /proc/[0-9]*/cmdline 2>/dev/null | wc -l")
  row(image, "nothing was started", runs.all.trim() === "0", runs.all)
  const owners = as("root", "find /usr/lib/nebrio-host /usr/bin/nebrio /usr/bin/nb /usr/share/doc/nebrio-host \\( ! -user root -o ! -group root -o \\( ! -type l -perm /022 \\) \\) -print")
  row(image, "every file is root's, and only root's to write", owners.code === 0 && owners.all.trim() === "", owners.all)
  row(image, "two users' folders are as they were", homes() === before, "a file in /home has changed")

  const help = as("priya", "nebrio help && nb help >/dev/null")
  row(image, "the command starts for a user, on the Node of the package", help.code === 0 && /nebrio setup/.test(help.all), help.all)
  const licences = as("jonas", "nebrio licences")
  row(image, "TS-96 `nebrio licences` prints the notices", licences.code === 0 && /isn't made by, or connected with/.test(licences.all), licences.all)
  const terminal = as("priya", `/usr/lib/nebrio-host/node/bin/node -e 'require("/usr/lib/nebrio-host/program/node_modules/node-pty").spawn("/bin/true", [], {}).onExit((e) => process.exit(e.exitCode))'`)
  row(image, "a terminal opens", terminal.code === 0, terminal.all)

  // In a container the server is the person's to start.
  const start = "nebrio run >\"$HOME/run.log\" 2>&1 &"
  const answers = `for n in $(seq ${STARTS_WITHIN_S}); do nebrio status >/dev/null 2>&1 && exit 0; sleep 1; done; cat "$HOME/run.log"; exit 1`
  const up = as("priya", `${start}\n${answers}`)
  row(image, "a user's server starts and answers", up.code === 0, up.all)
  const devices = "sha256sum \"$HOME\"/.local/state/nebrio-host/identity/server.key"
  const identity = as("priya", devices).all
  const kept = homes()

  const next = install("new.deb")
  row(image, "brought up to date while a server runs, and it says that `nebrio setup` starts the new one", next.code === 0 && /stays the old one until its user runs `nebrio setup`/.test(next.all), next.all)
  row(image, "CS-53 no user's folder was touched by it", homes().replace(/.*\/log\/.*\n|.*run\.log.*\n/g, "") === kept.replace(/.*\/log\/.*\n|.*run\.log.*\n/g, ""), "a file in /home has changed")
  const again = as("priya", `nebrio stop; sleep 2; ${start}\n${answers}`)
  row(image, "the new version starts and is still the same server", again.code === 0 && as("priya", devices).all === identity, again.all)
  as("priya", "nebrio stop; sleep 2")

  const all = homes()
  const gone = as("root", "apt-get remove -y nebrio-host 2>&1")
  row(image, "removed: it says what stays and where", gone.code === 0 && /pairings, settings and logs in ~\/\.local\/state\/nebrio-host/.test(gone.all), gone.all)
  const purge = as("root", "apt-get purge -y nebrio-host 2>&1; ls -d /usr/lib/nebrio-host /usr/share/doc/nebrio-host /usr/bin/nebrio /usr/bin/nb 2>/dev/null; dpkg -s nebrio-host 2>/dev/null; true")
  row(image, "purged: nothing of the package is left", !/^(\/usr|Package:)/m.test(purge.all), purge.all)
  row(image, "TS-33 every user's folder is as it was before", homes() === all, "a file in /home has changed")
}

function main(): number {
  if (!deb.endsWith(".deb") || !existsSync(deb)) {
    console.error("node try/containers.ts <nebrio-host-….deb> [docker|podman] [image…]")
    return EXIT.usage
  }
  if (run(program, ["version"]).code !== 0) {
    console.error(`${program} doesn't answer. Nothing was tried.`)
    return NO_PROGRAM
  }
  const scratch = fileURLToPath(new URL("../../scratch", import.meta.url))
  mkdirSync(scratch, { recursive: true })
  const folder = mkdtempSync(join(scratch, "containers-"))
  try {
    const oldDeb = older(folder)
    for (const [n, image] of images.entries()) {
      const name = `nebrio-try-packages-${process.pid}-${n}`
      try {
        tryIn(image, oldDeb, name)
      } catch (e) {
        row(image, "the try itself", false, (e as Error).message)
      } finally {
        run(program, ["rm", "--force", "--volumes", name])
      }
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
  const wrong = report.filter((w) => !w).length
  console.log(`\n${basename(resolve(deb))}: ${report.length} rows, ${wrong} wrong.`)
  console.log("Not shown by a container: systemd starting the server for a user, a restart of the computer, the other processor, an older Nebrio, and a Mac.")
  return wrong === 0 ? EXIT.well : EXIT.wrong
}

process.exitCode = main()
