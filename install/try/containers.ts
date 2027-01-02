/**
 * Tries the rows of DESIGN §11.4 in real containers: `node try/containers.ts [docker|podman] [image…]`.
 *
 * Needs a container program, openssl and a network (images, Ubuntu's and Debian's packages, nodejs.org). The release is
 * made up of the server in this tree; curl, wget, tar, npm, the compiler and node-pty are real. Every container is thrown away.
 * It touches nothing of this computer but the tree's `scratch/`, and gives this computer's own `nebrio` no thought.
 *
 * `NEBRIO_TRY_AT=<address>` says where a container reaches the made-up release host; without it that is this computer, by the name the container
 * program has for it. Where a firewall keeps containers from this computer, run the whole try in a container beside them and name its address.
 *
 * What a container can't show stands at the end of its report: systemd, lingering, and a Mac.
 */
import { spawnSync } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { makeInstallers } from "../src/make.ts"
import { layServer } from "../test/kit/tree.ts"
import { run as runTo, type Ran } from "./program.ts"
import { NUMBER, startReleaseHost, type ReleaseHost } from "./release-host.ts"

const here = fileURLToPath(new URL("..", import.meta.url))
/** The newest long-lived Ubuntu and Debian, and the oldest of each that Node 24's system library allows. */
const KNOWN = ["ubuntu:24.04", "debian:13", "ubuntu:20.04", "debian:11"]
/** A Linux it doesn't know. */
const UNKNOWN = "alpine:3"
/** A bare container fetches a compiler and Node, and builds: minutes on a slow line, never half an hour. */
const LONGEST = 30 * 60_000
/** Smaller than Node's archive and what comes out of it. */
const SMALL_DISK = "100m"
/** Of a script cut short, so many pieces of even length are tried in each image; the tests try every byte. */
const PIECES = 40
const MARK = "nebrio.try=installers"

const [program = "docker", ...named] = process.argv.slice(2)
const images = named.length > 0 ? named : KNOWN

/** `host-gateway` is Docker's and Podman's own word for the computer they run on. */
const at = process.env.NEBRIO_TRY_AT || "host-gateway"

const run = (words: string[], input?: string): Promise<Ran> => runTo(program, words, { ...(input !== undefined ? { input } : {}), longest: LONGEST })

async function must(words: string[], input?: string): Promise<string> {
  const ran = await run(words, input)
  if (ran.code !== 0) throw new Error(`${program} ${words.slice(0, 3).join(" ")}: ${ran.all.trim().slice(-600)}`)
  return ran.all
}

/**
 * The archive of the server in this tree, without the part for terminals built here. Of its command two words are answered by the try itself: what is
 * open in an older Nebrio, and `setup`, which has nobody to keep the server running here and ends after the program and a terminal have started.
 */
function archive(folder: string, version: string, sessions: string): Buffer {
  const name = `nebrio-host-${version}`
  const top = mkdtempSync(join(folder, "a-"))
  const at = join(top, name)
  layServer(at, version)
  rmSync(join(at, "node_modules/node-pty/build"), { recursive: true, force: true })
  renameSync(join(at, "nebrio"), join(at, "nebrio-itself"))
  writeFileSync(join(at, "nebrio"), `#!/bin/sh
here=$(cd "$(dirname "$0")" && pwd -P)
case "$*" in
  "setup --look --json")
    ${sessions === "" ? 'exec "$here/nebrio-itself" "$@"' : `echo '{"found":true,"ports":[],"takesOut":[],"notRead":[],"openSessions":[${sessions}],"openSessionsUnknown":false}'; exit 0`} ;;
esac
"$here/nebrio-itself" help setup >/dev/null || exit 1
cd "$here" && "$NEBRIO_NODE" -e 'require("node-pty").spawn("/bin/true", [], {}).onExit((e) => process.exit(e.exitCode))' || exit 1
mkdir -p "$HOME/.local/state/nebrio-host" && echo '{"format":1,"items":[]}' >"$HOME/.local/state/nebrio-host/installed.json"
echo "nebrio ${version}: a terminal opened and ended; asked: $*"
`)
  chmodSync(join(at, "nebrio"), 0o755)
  const made = spawnSync("tar", ["-czf", "-", "-C", top, name], { maxBuffer: 1 << 28 })
  if (made.status !== 0) throw new Error(String(made.stderr))
  return made.stdout
}

class Machine {
  static #count = 0
  readonly name = `nebrio-try-${process.pid}-${Machine.#count++}`
  async start(image: string, host: ReleaseHost, more: string[]): Promise<void> {
    const way = `http://made-up-releases:${host.port}`
    await must(["run", "--detach", "--name", this.name, "--label", MARK, "--add-host", `made-up-releases:${at}`, "--env", `https_proxy=${way}`, ...more, image, "sleep", "7200"])
  }
  as(user: string, script: string, input?: string): Promise<Ran> {
    return run(["exec", "--interactive", "--user", user, "--env", `HOME=${user === "root" ? "/root" : `/home/${user}`}`, this.name, "sh", "-c", script], input)
  }
  async gone(): Promise<void> {
    await run(["rm", "--force", "--volumes", this.name])
  }
}

/** A bare system as its image has it, with one person who may use sudo, and curl or wget. */
async function prepare(machine: Machine, host: ReleaseHost, fetcher: string): Promise<void> {
  const said = await machine.as("root", `
    set -e
    export DEBIAN_FRONTEND=noninteractive
    unset https_proxy
    apt-get update -qq && apt-get install -y -qq sudo ca-certificates ${fetcher} >/dev/null
    id priya >/dev/null 2>&1 || useradd --create-home --shell /bin/sh priya
    chown priya /home/priya
    printf 'Defaults env_keep += "https_proxy"\\npriya ALL=(ALL) NOPASSWD: ALL\\n' >/etc/sudoers.d/priya
    cat >/usr/local/share/ca-certificates/made-up.crt
    update-ca-certificates >/dev/null 2>&1`, host.maker)
  if (said.code !== 0) throw new Error(`the machine couldn't be prepared: ${said.all.slice(-600)}`)
}

const picture = async (machine: Machine): Promise<string> => (await machine.as("root", "find /home/priya -exec ls -ld --time-style=+ {} + | sort -k 6; find /home/priya -type f -exec sha256sum {} + | sort")).all

const report: { image: string; row: string; well: boolean; says: string }[] = []
function row(image: string, what: string, wants: [well: boolean, says: string]): void {
  report.push({ image, row: what, well: wants[0], says: wants[1] })
  console.log(`${wants[0] ? "well " : "WRONG"}  ${image}  ${what}${wants[0] ? "" : `\n${wants[1].trim().split("\n").slice(-15).map((line) => `         ${line}`).join("\n")}`}`)
}

async function main(): Promise<void> {
  if ((await run(["version"])).code !== 0) {
    console.error(`${program} doesn't answer. Nothing was tried.`)
    process.exitCode = 69
    return
  }
  mkdirSync(join(here, "../scratch"), { recursive: true })
  const folder = mkdtempSync(join(here, "../scratch", "install-containers-"))
  // On every address, since a container comes in by one of its own; it serves made-up files and passes on to nodejs.org.
  const host = await startReleaseHost(join(folder, "keys"), "0.0.0.0")
  const script = makeInstallers({ releases: { repository: "quaver/nebrio-made-up", number: NUMBER } })["install-host.sh"]
  const release = (version: string, sessions = ""): void => host.publish(version, new Map([[`nebrio-host-${version}.tar.gz`, archive(folder, version, sessions)]]))
  const install = (machine: Machine, words: string, text = script, user = "priya"): Promise<Ran> => machine.as(user, `cd && sh -s -- ${words}`, text)
  const machines: Machine[] = []
  const machine = async (image: string, more: string[] = []): Promise<Machine> => {
    const made = new Machine()
    machines.push(made)
    await made.start(image, host, more)
    return made
  }

  try {
    for (const image of images) {
      try {
        // Debian's own images have neither: one is tried with each.
        const bare = await machine(image)
        await prepare(bare, host, image.startsWith("debian") ? "wget" : "curl")
        release("1.0.0")

        const empty = await picture(bare)
        let ran = 0
        for (let piece = 1; piece <= PIECES; piece++) if ((await install(bare, "--yes", script.slice(0, Math.floor((script.length - 3) * piece / PIECES)))).code === 0 && piece > 1) ran++
        row(image, "cut short, nothing happens", [ran === 0 && await picture(bare) === empty, `${ran} pieces ran`])

        host.spoil = true
        const spoiled = await install(bare, "--yes")
        host.spoil = false
        row(image, "a wrong sum: nothing put anywhere", [spoiled.code === 1 && /isn't the one of release/.test(spoiled.all) && await picture(bare) === empty, spoiled.all])

        const alone = await install(bare, "")
        row(image, "no terminal and no yes: 64", [alone.code === 64 && await picture(bare) === empty, alone.all])

        const first = await install(bare, "--yes")
        row(image, "nothing of Nebrio, no Node, no compiler, no systemd: installed, a terminal opens", [first.code === 0 && /a terminal opened and ended/.test(first.all) && /lingering/.test(first.all), first.all])

        const settled = await picture(bare)
        const same = await install(bare, "")
        row(image, "the same version: says so and changes nothing", [same.code === 0 && /is installed already/.test(same.all) && await picture(bare) === settled, same.all])

        release("1.0.1")
        const update = await install(bare, "--yes")
        row(image, "an older version: installed over it", [update.code === 0 && /1\.0\.0 is replaced by 1\.0\.1/.test(update.all) && (await bare.as("priya", 'readlink "$HOME/.local/lib/nebrio-host/current"')).all.trim() === "1.0.1", update.all])

        await bare.as("priya", 'mkdir -p "$HOME/.config/systemd/user" && echo "[Service]" >"$HOME/.config/systemd/user/nebrio.service"')
        release("1.0.2", '{"name":"Print the alto parts","folder":"/home/priya/choirbook","agent":"codex"}')
        const before = await picture(bare)
        const older = await install(bare, "--yes")
        row(image, "the older program with a session open: 64, named, nothing changed", [older.code === 64 && /Print the alto parts/.test(older.all) && await picture(bare) === before, older.all])
        const left = await install(bare, "--yes --leave-older-sessions")
        row(image, "the same, left behind by name", [left.code === 0 && /--leave-older-sessions/.test(left.all), left.all])

        // This release always tells of a session of the older program, to root too.
        const inside = await install(bare, "--yes --leave-older-sessions", script, "root")
        row(image, "as root in a container: goes on", [inside.code === 0, inside.all])

        const small = await machine(image, ["--tmpfs", `/home/priya:size=${SMALL_DISK},mode=755`])
        await prepare(small, host, "curl")
        const smallBefore = await picture(small)
        const full = await install(small, "--yes")
        row(image, "the disk full: says what it needs", [full.code === 1 && /The disk is too full: .* are needed/.test(full.all) && await picture(small) === smallBefore, full.all])

        await must(["exec", "--user", "priya", small.name, "sh", "-c", "mkdir -p /home/priya/.local/lib /home/priya/elsewhere && ln -s /home/priya/elsewhere /home/priya/.local/lib/nebrio-host"])
        const linked = await install(small, "--yes")
        row(image, "a link in place of a folder: stopped and named", [linked.code === 1 && /is a link/.test(linked.all), linked.all])

        await small.as("priya", "rm /home/priya/.local/lib/nebrio-host")
        const off = await small.as("priya", "cd && https_proxy=http://127.0.0.1:9 sh -s -- --yes", script)
        row(image, "no network: stops with what it needs", [off.code === 1 && /can't be reached/.test(off.all), off.all])
      } catch (error) {
        row(image, "tried to its end", [false, String(error)])
      }
    }
    const strange = await machine(UNKNOWN)
    const stopped = await install(strange, "--yes", script, "root")
    row(UNKNOWN, "a system it doesn't know: stops and names those it knows", [stopped.code === 1 && /It knows Ubuntu, Debian and macOS/.test(stopped.all), stopped.all])
  } catch (error) {
    row(UNKNOWN, "tried to its end", [false, String(error)])
  } finally {
    for (const one of machines) await one.gone()
    host.close()
    rmSync(folder, { recursive: true, force: true })
  }
  const wrong = report.filter((one) => !one.well).length
  console.log(`\n${report.length - wrong} of ${report.length} rows went well.`)
  console.log("Not tried here: a systemd that starts programs for a user, lingering, root outside a container, a Mac, and the app.")
  if (wrong > 0) process.exitCode = 1
}

await main()
