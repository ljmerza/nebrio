/** The Debian package in throwaway roots: a dpkg with books of its own, and two people's folders in it. */
import assert from "node:assert/strict"
import { copyFileSync, cpSync, existsSync, readFileSync, symlinkSync, truncateSync } from "node:fs"
import { join, matchesGlob } from "node:path"
import { test } from "node:test"
import { buildDeb, scripts } from "../src/deb.ts"
import { filesIn } from "../src/take.ts"
import { Computer, given, picture, place, put, ran, SERVER, type Ran } from "./kit.ts"

const at = place("install")
const older = given(join(at, "1.0.0"), "1.0.0")
const newer = given(join(at, "1.1.0"), "1.1.0")
const [deb300, deb310] = [buildDeb(older), buildDeb(newer)] as [string, string]

/** Two people: one who has set Nebrio up and got it by the one line before, and one who has nothing of it. */
function people(root: string): void {
  const priya = join(root, "home/priya")
  put(join(priya, ".local/lib/nebrio-host/1.0.0/version.json"), '{ "version": "1.0.0" }\n')
  put(join(priya, ".local/lib/nebrio-host/1.0.0/nebrio"), "#!/bin/sh\necho the one line\\'s\n", 0o755)
  symlinkSync("1.0.0", join(priya, ".local/lib/nebrio-host/current"))
  put(join(priya, ".local/bin/.keep"), "")
  symlinkSync(join(priya, ".local/lib/nebrio-host/current/nebrio"), join(priya, ".local/bin/nebrio"))
  put(join(priya, ".local/state/nebrio-host/devices.json"), '{ "made": "up" }\n', 0o600)
  put(join(priya, ".config/systemd/user/nebrio-host.service"), "[Unit]\nDescription=Nebrio server\n")
  put(join(priya, ".claude/settings.json"), "{}\n", 0o600)
  put(join(root, "home/jonas/.bashrc"), "# mine\n")
}

/** A computer with what the package needs, where `less` is left out. */
function computer(name: string, less?: string): Computer {
  const c = new Computer(join(at, name))
  people(c.root)
  for (const [p, v] of [["libc6", "2.31-13"], ["libgcc-s1", "10.2.1-6"], ["libstdc++6", "10.2.1-6"]] as const) if (p !== less) c.has(p, v, join(at, name, "debs"))
  return c
}
const well = (r: Ran): string => (assert.equal(r.code, 0, r.out), r.out)
const homes = (c: Computer) => picture(join(c.root, "home"))
/** The launcher with a real Node in the place of the made-up one, in an environment without any agent. */
function start(c: Computer, command: string, ...words: string[]): Ran {
  const node = join(c.root, "usr/lib/nebrio-host/node/bin/node")
  const kept = readFileSync(node)
  put(node, `#!/bin/sh\nexec ${process.execPath} "$@"\n`, 0o755)
  try {
    return ran(join(c.root, "usr/bin", command), words, { HOME: join(c.root, "home/jonas"), NEBRIO_CLAUDE: "none", NEBRIO_CODEX: "none" })
  } finally {
    put(node, kept, 0o755)
  }
}

test("TS-33 installed, brought up to date, removed and purged: no user's folder is touched, and each step says what comes next", () => {
  const c = computer("whole")
  const before = c.picture()
  const people = homes(c)

  const first = well(c.dpkg("--install", deb300))
  assert.match(first, /runs `nebrio setup` once, from their own account and not as root\./)
  assert.match(first, /nothing of it runs yet/)
  assert.deepEqual(homes(c), people)
  const files = Object.keys(c.picture()).filter((p) => !(p in before))
  assert.ok(files.every((p) => /^usr(\/(bin|lib|share)(\/(nebrio|nb|doc|(doc\/)?nebrio-host(\/.*)?))?)?$/.test(p)), files.join("\n"))
  assert.equal(well(c.dpkg("--verify", "nebrio-host")), "")

  // As the launcher sees it, by both names.
  assert.deepEqual(JSON.parse(well(start(c, "nebrio", "devices"))), { version: "1.0.0", words: ["devices"], program: join(c.root, "usr/lib/nebrio-host/program/server/program/src") })
  assert.deepEqual(JSON.parse(well(start(c, "nb"))).words, ["nb"])

  const next = well(c.dpkg("--install", deb310))
  assert.match(next, /Nebrio 1\.1\.0 is on this computer\.\nEach server here stays the old one until its user runs `nebrio setup`/)
  assert.doesNotMatch(next, /service restart/)
  assert.doesNotMatch(next, /nothing of it runs yet/)
  assert.equal(JSON.parse(well(start(c, "nebrio"))).version, "1.1.0")
  assert.deepEqual(homes(c), people)

  const gone = well(c.dpkg("--remove", "nebrio-host"))
  assert.match(gone, /pairings, settings and logs in ~\/\.local\/state\/nebrio-host/)
  assert.match(gone, /systemctl --user disable --now nebrio-host\.service/)
  assert.deepEqual(c.picture(), before)
  assert.match(well(c.dpkg("--purge", "nebrio-host")), /Nothing in a user's own folders was deleted/)
  assert.deepEqual(c.picture(), before)
  assert.equal(ran("dpkg-query", [`--admindir=${c.root}/var/lib/dpkg`, "--show", "nebrio-host"]).code, 1)
})

test("somebody who installed by the one line installs the package too: neither harms the other, and they read which one to remove", () => {
  const c = computer("over")
  const people = homes(c)
  assert.match(well(c.dpkg("--install", deb300)), /by its one line before, run `nebrio uninstall` first/)
  assert.deepEqual(homes(c), people)
  assert.equal(well(ran(join(c.root, "home/priya/.local/bin/nebrio"), [])).trim(), "the one line's")
})

test("removed and put in again: one sentence holds for who runs it already and for who hasn't set it up", () => {
  const c = computer("again")
  well(c.dpkg("--install", deb300))
  well(c.dpkg("--remove", "nebrio-host"))
  const said = well(c.dpkg("--install", deb300))
  assert.match(said, /until its user runs `nebrio setup`, from their own account and not as root\. Sessions/)
})

test("without a library it needs, or with one too old, it isn't set up and says which", () => {
  const without = computer("without", "libstdc++6")
  const r = without.dpkg("--install", deb300)
  assert.equal(r.code, 1)
  assert.match(r.out, /depends on libstdc\+\+6 \(>= 6\)/)
  assert.doesNotMatch(r.out, /runs `nebrio setup`/)
  const old = computer("old", "libc6")
  old.has("libc6", "2.28-10", join(at, "old/debs"))
  assert.match(old.dpkg("--install", deb300).out, /libc6 \(>= 2\.31\).*\n.*2\.28-10/)
})

test("TS-123 half a package puts nothing in", () => {
  const c = computer("half")
  const before = c.picture()
  const size = readFileSync(deb300).length
  for (const part of [1, size >> 2, size >> 1, size - 1]) {
    const half = join(at, `half-${part}.deb`)
    copyFileSync(deb300, half)
    truncateSync(half, part)
    assert.notEqual(c.dpkg("--install", half).code, 0, `${part} bytes`)
    assert.deepEqual(c.picture(), before, `${part} bytes`)
  }
  assert.match(well(c.dpkg("--install", deb300)), /runs `nebrio setup`/)
})

test("the package's scripts only speak: they run without any program at hand, in every shell, and are quiet for what isn't theirs to tell", () => {
  const home = join(at, "speaks")
  put(join(home, ".bashrc"), "# mine\n")
  const before = picture(home)
  for (const [name, text] of Object.entries(scripts("1.0.0"))) {
    const file = put(join(at, "scripts", name), text, 0o755)
    for (const [shell, ...first] of [["/usr/bin/dash"], ["/usr/bin/bash", "--posix"], ["/usr/bin/busybox", "sh"]] as [string, ...string[]][]) {
      const told = (...words: string[]) => well(ran(shell, [...first, file, ...words], { PATH: "/nowhere", HOME: home }, home))
      if (name === "postinst") {
        assert.match(told("configure", ""), /runs `nebrio setup`/)
        assert.match(told("configure"), /runs `nebrio setup`/)
        assert.match(told("configure", "1.0.0"), /until its user runs `nebrio setup`/)
        for (const w of [["abort-upgrade", "1.0.0"], ["abort-remove"], ["triggered", "x"]]) assert.equal(told(...w), "")
      } else {
        assert.match(told("remove"), /program is gone/)
        assert.match(told("purge"), /Nothing in a user's own folders/)
        for (const w of [["upgrade", "1.1.0"], ["failed-upgrade", "1.0.0"], ["disappear", "x", "1"]]) assert.equal(told(...w), "")
      }
    }
  }
  assert.deepEqual(picture(home), before)
})

test("the real server, packed for trying: it starts from there, and CS-53 leaves updating to the package system", () => {
  const { nodeArchive: _, ...own } = given(join(at, "real"))
  const lines: string[] = []
  const file = buildDeb({ ...own, server: SERVER, try: true, say: (l) => lines.push(l) })
  // What still lacks a text is the notices' to tell. That the program has a file nobody knows isn't.
  assert.deepEqual(lines.filter((l) => /nobody accounts for it|must not be shipped|which isn't in the product/.test(l)), [])
  const c = computer("real-root")
  // For trying it asks for this computer's libraries, which the made-up ones are too old for; unpacking is what is tried.
  assert.match(c.dpkg("--force-depends", "--install", file).out, /runs `nebrio setup` once/)
  const help = well(start(c, "nebrio", "help"))
  for (const command of ["licences", "service", "setup", "uninstall", "way-in"]) assert.match(help, new RegExp(`^  nebrio ${command}\\b`, "m"))
  for (const [command, words] of [["service", "restart"], ["setup", "--port"], ["stop", "Stops the server"]] as const) assert.ok(well(start(c, "nebrio", "help", command)).includes(words), command)

  const program = join(c.root, "usr/lib/nebrio-host/program")
  // The notices here are the tests' own (`kit.ts`), so the real tool never sees this program; that its list knows each file of it is looked at instead.
  const list = JSON.parse(readFileSync(join(SERVER, "notices/products/host.json"), "utf8")) as { own: { paths: string[] }[] }
  const globs = list.own.flatMap((o) => o.paths)
  assert.deepEqual(filesIn(program, ["NOTICES", "licences", "node_modules"]).filter((f) => !globs.some((g) => matchesGlob(f, g))), [])
  const asked = ran(process.execPath, ["--input-type=module", "-e", `
    const { installation } = await import(${JSON.stringify(join(program, "server/program/src/run.ts"))})
    const { whatToLaunch, programVersion } = await import(${JSON.stringify(join(program, "server/program/src/whereabouts.ts"))})
    console.log(JSON.stringify([installation({ platform: "linux", env: { NEBRIO_SERVICE: "1" } }, "/usr/lib/nebrio-host/program"), whatToLaunch(${JSON.stringify(program)}, programVersion(${JSON.stringify(program)}))]))
  `], { HOME: join(c.root, "home/jonas") })
  const [update, launcher] = JSON.parse(well(asked)) as [{ kind: string; why?: string }, string]
  assert.deepEqual([update.kind, update.why], ["unavailable", "system_package"])
  assert.equal(launcher, join(program, "nebrio"))

  // What setup would do for a user, asked of the packed program: it changes nothing.
  const look = JSON.parse(well(start(c, "nebrio", "setup", "--look", "--json"))) as Record<string, unknown>
  assert.deepEqual([look["found"], look["openSessions"]], [false, []])
  assert.ok(!existsSync(join(c.root, "home/jonas/.local")))
  assert.match(well(start(c, "nb", "help")), /nebrio setup/)

  // The part that opens terminals, from where the package has it.
  const terminal = ran(process.execPath, ["-e", `require(${JSON.stringify(join(program, "node_modules/node-pty"))}).spawn("/usr/bin/printf", ["opened"], {}).onData((d) => process.stdout.write(d))`])
  assert.equal(well(terminal).trim(), "opened")
  assert.ok(!existsSync(join(c.root, "home/jonas/.local")))
  cpSync(program, join(at, "looked-at"), { recursive: true, verbatimSymlinks: true })
  assert.equal(ran("grep", ["-rlE", "/home/[a-z]|/job/", join(at, "looked-at/node_modules/node-pty")]).out, "", "nothing of the computer it was built on")
})
