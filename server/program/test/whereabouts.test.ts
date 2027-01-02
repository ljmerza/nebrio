import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { stateFor, versionsAround, whatToLaunch, whereabouts, programVersion, whileRunning, versionsFolder } from "../src/whereabouts.ts"
import { atPublicAddress, detectMachine, wayInAtFirstStart, type Machine, type MachineLook, type WayInStart } from "../src/machine.ts"
import { findAgent, foundWords, knownPlaces } from "../src/agents-found.ts"
import { findProjectsFolders, PROJECT_FOLDERS, takeProjectsFolder } from "../src/projects.ts"
import { scratchDir } from "./kit/scratch.ts"

test("the state folder is DESIGN 11.1's on Linux and on a Mac, and NEBRIO_STATE names another", () => {
  assert.equal(stateFor({ platform: "linux", home: "/h", env: {} }), "/h/.local/state/nebrio-host")
  assert.equal(stateFor({ platform: "linux", home: "/h", env: { XDG_STATE_HOME: "/x/state" } }), "/x/state/nebrio-host")
  assert.equal(stateFor({ platform: "linux", home: "/h", env: { XDG_STATE_HOME: "relative" } }), "/h/.local/state/nebrio-host")
  assert.equal(stateFor({ platform: "darwin", home: "/Users/priya", env: {} }), "/Users/priya/Library/Application Support/nebrio-host/state")
  assert.equal(stateFor({ platform: "linux", home: "/h", env: { NEBRIO_STATE: "/data" } }), "/data")
})

test("the folder of the sockets: $XDG_RUNTIME_DIR/nebrio-host, by the user's number where nothing names it, a Mac's caches, the state folder in a container; another state folder has its own", () => {
  const env = { XDG_RUNTIME_DIR: "/run/user/1000" }
  assert.equal(whileRunning("/h/.local/state/nebrio-host", { platform: "linux", home: "/h", env }), "/run/user/1000/nebrio-host")
  assert.equal(whileRunning("/h/.local/state/nebrio-host", { platform: "linux", home: "/h", env: {}, uid: 77, exists: (p) => p === "/run/user/77" }), "/run/user/77/nebrio-host")
  const other = whileRunning("/srv/a", { platform: "linux", home: "/h", env })
  assert.match(other, /^\/run\/user\/1000\/nebrio-host-[0-9a-f]{8}$/)
  assert.notEqual(other, whileRunning("/srv/b", { platform: "linux", home: "/h", env }))
  assert.equal(whileRunning("/data", { platform: "linux", home: "/h", env: { NEBRIO_STATE: "/data" }, uid: 0, exists: () => false }), "/data/run")
  const mac = { platform: "darwin", home: "/Users/priya", env: {} } as const
  assert.equal(whileRunning("/Users/priya/Library/Application Support/nebrio-host/state", mac), "/Users/priya/Library/Caches/nebrio-host/run")
  const p = whereabouts("/data", { platform: "linux", home: "/h", env: { NEBRIO_STATE: "/data" }, exists: () => false })
  assert.deepEqual([p.wayInSocket, p.commandSocket, p.berthSocket, p.terminals, p.tooLong], ["/data/run/admin.sock", "/data/run/owner.sock", "/data/run/shell.sock", "/data/berths", false])
  assert.equal(whereabouts("/" + "x".repeat(120), { platform: "linux", home: "/h", env: {}, exists: () => false }).tooLong, true)
})

test("the program: its versions lie beside each other under nebrio-host, and links and the service name `current`; a copy elsewhere runs where it is", () => {
  assert.equal(versionsFolder({ platform: "linux", home: "/h" }), "/h/.local/lib/nebrio-host")
  assert.equal(versionsFolder({ platform: "darwin", home: "/Users/priya" }), "/Users/priya/Library/Application Support/nebrio-host/program")
  assert.equal(versionsAround("/h/.local/lib/nebrio-host/1.1.0", "1.1.0"), "/h/.local/lib/nebrio-host")
  assert.equal(versionsAround("/home/priya/src/nebrio", "1.1.0"), null)
  assert.equal(versionsAround("/h/.local/lib/nebrio-host/1.0.0", "1.1.0"), null)
  assert.equal(whatToLaunch("/h/.local/lib/nebrio-host/1.1.0", "1.1.0"), "/h/.local/lib/nebrio-host/current/nebrio")
  assert.equal(whatToLaunch("/usr/lib/nebrio-host", "1.1.0"), "/usr/lib/nebrio-host/nebrio")
  assert.match(programVersion(), /^1\.\d+\.\d+$/)
})

function machineLook(o: Partial<MachineLook> & { files?: Record<string, string>; ifs?: Record<string, string[]> }): MachineLook {
  const files = o.files ?? {}
  return {
    platform: o.platform ?? "linux",
    env: o.env ?? {},
    exists: (p) => p in files,
    read: (p) => files[p] ?? null,
    interfaces: () => Object.fromEntries(Object.entries(o.ifs ?? { enp4s0: ["10.31.7.44"] }).map(([k, v]) => [k, v.map((address) => ({ address, family: address.includes(":") ? "IPv6" : "IPv4", internal: false }))])),
    list: (p) => (p === "/sys/class/power_supply" ? ("battery" in (o.files ?? {}) ? ["BAT0", "AC"] : ["AC"]) : []),
  }
}

/** What the firmware says of a computer, and what cloud-init wrote down about it. */
const firmware = (o: { vendor?: string; product?: string; tag?: string; cloudId?: string; battery?: true }): Machine => detectMachine(machineLook({ files: {
  ...(o.vendor !== undefined ? { "/sys/class/dmi/id/sys_vendor": `${o.vendor}\n` } : {}), ...(o.product !== undefined ? { "/sys/class/dmi/id/product_name": `${o.product}\n` } : {}),
  ...(o.tag !== undefined ? { "/sys/class/dmi/id/chassis_asset_tag": `${o.tag}\n` } : {}), ...(o.cloudId !== undefined ? { "/run/cloud-init/cloud-id": `${o.cloudId}\n` } : {}),
  ...(o.battery ? { battery: "" } : {}),
} }))

test("CS-20: where no phone shares the network with the computer the way in starts off, and says why; at home it starts on", () => {
  const attic = detectMachine(machineLook({ ifs: { enp4s0: ["10.31.7.44"], wlp2s0: ["192.168.214.3"] } }))
  assert.deepEqual([attic, wayInAtFirstStart(attic)], [{ kind: "linux", publicAddress: false, battery: false }, { on: true }])
  const off: [Partial<MachineLook> & { files?: Record<string, string> }, Extract<WayInStart, { on: false }>["because"]][] = [
    [{ files: { "/run/.containerenv": "" } }, "container"],
    [{ files: { "/.dockerenv": "" } }, "container"],
    [{ env: { container: "systemd-nspawn" } }, "container"],
    [{ files: { "/proc/1/cgroup": "11:memory:/lxc/loft/init.scope" } }, "container"],
    [{ files: { "/proc/version": "Linux version 7.4.11.3-microsoft-standard-WSL2 (kernel@gatehouse) #9 SMP PREEMPT_DYNAMIC" } }, "linux_under_windows"],
    [{ env: { WSL_DISTRO_NAME: "Debian" } }, "linux_under_windows"],
    [{ files: { "/run/cloud-init/cloud-id": "ibmcloud\n" } }, "cloud_machine"],
  ]
  for (const [look, because] of off) assert.deepEqual(wayInAtFirstStart(detectMachine(machineLook(look))), { on: false, because }, JSON.stringify(look))
  assert.deepEqual(detectMachine(machineLook({ platform: "darwin" })), { kind: "mac", publicAddress: false, battery: true })
  assert.equal(detectMachine(machineLook({ platform: "freebsd" })).kind, "other")
})

test("CS-20: a rented computer is told by what cloud-init wrote down, or by what its firmware says; one at home by neither", () => {
  const rented = [
    // One for each row, as that place's own machines say it, and one that only cloud-init's note gives away.
    { vendor: "Akamai", product: "Compute Instance" }, { vendor: "Alibaba Cloud", product: "Alibaba Cloud ECS" }, { vendor: "Amazon EC2", product: "c9g.xlarge" },
    { vendor: "Apache Software Foundation", product: "CloudStack KVM Hypervisor" }, { vendor: "DigitalOcean", product: "Droplet" }, { vendor: "Exoscale", product: "Exoscale Compute Platform" },
    { vendor: "Google", product: "Google Compute Engine" }, { vendor: "Hetzner", product: "vServer" }, { vendor: "Joyent", product: "SmartDC HVM" }, { vendor: "Linode", product: "Compute Instance" },
    { vendor: "Microsoft Corporation", product: "Virtual Machine", tag: "7783-7084-3265-9085-8269-3286-77" }, { vendor: "NWCS" }, { vendor: "OpenStack Foundation", product: "OpenStack Nova" },
    { vendor: "OpenStack Foundation", tag: "OpenTelekomCloud" }, { vendor: "QEMU", tag: "HUAWEICLOUD" }, { vendor: "QEMU", tag: "OracleCloud.com" }, { vendor: "QEMU", tag: "SAP CCloud VM" },
    { vendor: "Scaleway", product: "SCW-PLAY2-NANO" }, { vendor: "UpCloud", product: "Server" }, { vendor: "Vultr", product: "VHF" }, { vendor: "Quarry & Daughters", cloudId: "configdrive" },
  ]
  for (const m of rented) assert.equal(firmware(m).kind, "cloud_machine", JSON.stringify(m))
  const atHome = [
    { vendor: "Brambling & Co", product: "Hearthside 3" }, { vendor: "Brambling & Co", product: "Hearthside 3", cloudId: "nocloud" }, { vendor: "Tin Lantern", cloudId: "none" },
    // A name further back than its beginning says nothing, and what a maker of both puts into every machine neither.
    { vendor: "Not Hetzner", product: "Shelf for OpenStack" }, { vendor: "Microsoft Corporation", product: "Kitchen Slate", tag: "" }, { vendor: "Microsoft Corporation", product: "Virtual Machine", tag: "None" },
    { vendor: "Google", product: "Windowsill", battery: true }, { vendor: "Hetzner", product: "vServer", battery: true },
  ] as const
  for (const m of atHome) assert.equal(firmware(m).kind, "linux", JSON.stringify(m))
})

test("CS-20: what makes a computer a public one is an IPv4 address that anybody in the world can call, and nothing else", () => {
  const at = (...addresses: string[]): boolean => atPublicAddress({ eth1: addresses.map((address) => ({ address, family: address.includes(":") ? "IPv6" : "IPv4", internal: false })) })
  // Of IANA's registry the first and the last address of ranges that aren't for everybody, and what lies right beside them.
  for (const no of ["10.255.255.255", "100.127.255.255", "100.64.0.0", "169.254.169.254", "172.16.0.0", "172.31.255.255", "192.0.2.255", "192.168.0.0", "198.19.255.255", "203.0.113.0", "224.0.0.251", "255.255.255.255"]) assert.equal(at(no), false, no)
  for (const yes of ["100.128.0.0", "100.63.255.255", "11.0.0.0", "172.15.255.255", "172.32.0.0", "192.169.0.0", "192.31.196.7", "198.20.0.0", "203.0.114.0", "9.255.255.255"]) assert.equal(at(yes), true, yes)
  assert.equal(at("2620:4f:8000::7", "fd3c:9a::7", "192.168.214.3"), false, "a global IPv6 address stands behind the home router's firewall")
  assert.deepEqual(wayInAtFirstStart(detectMachine(machineLook({ ifs: { ens3: ["192.31.196.7"] } }))), { on: false, because: "public_address" })
  assert.equal(atPublicAddress({ lo: [{ address: "192.31.196.7", family: "IPv4", internal: true }] }), false, "one nobody else reaches")
})

test("the agents are found on PATH, then in their installers' places, never by running them; the places looked are said", () => {
  const home = "/home/priya"
  const exe = new Set(["/home/priya/.local/bin/claude", "/mnt/q/graftware/codex", "/usr/local/bin/codex"])
  const io = { executable: (p: string) => exe.has(p), list: (p: string) => (p === "/home/priya/.nvm/versions/node" ? ["system", "v20.1.0", "v24.3.0", "v9.11.2"] : []), real: (p: string) => p }
  // A service's PATH is short: the native installer's place is still found.
  const c = findAgent("claude", { home, env: { PATH: "/usr/bin:/bin" }, platform: "linux", ...io })
  assert.deepEqual(c.found && c.path, "/home/priya/.local/bin/claude")
  assert.equal(c.found && c.how, "known_place")
  assert.deepEqual(c.looked.slice(0, 3), ["/usr/bin", "/bin", "/home/priya/.local/bin"])
  // A Windows drive on PATH is skipped on Linux under Windows, and there alone: elsewhere, and under a longer name, it is a disk like any.
  const drive = { home, env: { PATH: "/mnt/q/graftware:/usr/bin" }, platform: "linux" as const, ...io }
  const x = findAgent("codex", { ...drive, underWindows: true })
  assert.equal(x.found && x.path, "/usr/local/bin/codex")
  assert.ok(!x.looked.includes("/mnt/q/graftware"))
  const y = findAgent("codex", { ...drive, underWindows: false })
  assert.equal(y.found && y.path, "/mnt/q/graftware/codex")
  const z = findAgent("codex", { ...drive, env: { PATH: "/mnt/cellar/presses" }, executable: (p) => p === "/mnt/cellar/presses/codex", underWindows: true })
  assert.equal(z.found && z.path, "/mnt/cellar/presses/codex")
  // A `codex` that is really Claude Code is not Codex.
  const linked = findAgent("codex", { home, env: { PATH: "/usr/local/bin" }, platform: "linux", ...io, real: (p) => (p === "/usr/local/bin/codex" ? "/home/priya/.local/share/claude/versions/2.1.3" : p) })
  assert.equal(linked.found, false)
  // Overrides: a path, or none.
  assert.equal(findAgent("claude", { home, env: { NEBRIO_CLAUDE: "none" }, platform: "linux", ...io }).found, false)
  assert.match(foundWords("claude", findAgent("claude", { home, env: { NEBRIO_CLAUDE: "none" }, platform: "linux", ...io })), /turned off/)
  const none = findAgent("claude", { home, env: { PATH: "" }, platform: "linux", executable: () => false, list: () => [], real: (p) => p })
  assert.equal(none.found, false)
  assert.match(foundWords("claude", none), /not found; looked in .*\.local\/bin.*\.claude\/local/)
  assert.ok(knownPlaces("claude", { home, platform: "darwin", list: io.list }).includes("/opt/homebrew/bin"))
  // Of nvm's Node versions the newest first, by number and not by letter: 24 comes before 9. What isn't a version comes last.
  assert.deepEqual(knownPlaces("codex", { home, platform: "linux", list: io.list }).flatMap((p) => /\/node\/(.+)\/bin$/.exec(p)?.[1] ?? []), ["v24.3.0", "v20.1.0", "v9.11.2", "system"])
})

test("LISTS 12: where are the projects? Suggested is the folder with most conversations in 30 days, failing that the one with the repository touched last; the others follow by the alphabet", () => {
  assert.deepEqual([...PROJECT_FOLDERS], [...PROJECT_FOLDERS].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)))
  const s = scratchDir()
  try {
    const home = path.join(s.dir, "home")
    const claudeConfigDir = path.join(home, ".claude")
    const now = Date.UTC(2026, 11, 24)
    const DAY = 86_400_000
    const at = { home, env: {}, claudeConfigDir, now }
    const folder = (p: string): string => (fs.mkdirSync(path.join(home, p), { recursive: true }), path.join(home, p))
    folder("code/a") // on nobody's list: no program makes it
    assert.deepEqual(findProjectsFolders(at), { folders: [], otherwise: path.join(home, "Projects") })
    for (const f of ["go/src", "IdeaProjects", "Projects"]) folder(f)
    assert.deepEqual(findProjectsFolders(at).folders, ["go/src", "IdeaProjects", "Projects"].map((f) => path.join(home, f)))
    folder("Projects/x/.git")
    fs.utimesSync(path.join(home, "Projects/x"), now / 1000, now / 1000)
    assert.equal(findProjectsFolders(at).folders[0], path.join(home, "Projects"))
    // Two conversations of this month count, however many older ones there are.
    const talk = (p: string, n: string, age: number): void => {
      const d = path.join(claudeConfigDir, "projects", path.join(home, p).replace(/[^A-Za-z0-9]/g, "-"))
      fs.mkdirSync(d, { recursive: true })
      fs.writeFileSync(path.join(d, n), "")
      fs.utimesSync(path.join(d, n), (now - age) / 1000, (now - age) / 1000)
    }
    talk("Projects/shop", "a.jsonl", DAY)
    talk("Projects/shop", "b.jsonl", 29 * DAY)
    for (const n of ["c", "d", "e"]) talk("IdeaProjects/old", `${n}.jsonl`, 31 * DAY)
    assert.equal(findProjectsFolders(at).folders[0], path.join(home, "Projects"))
  } finally {
    s.done()
  }
})

test("a folder that is there is taken however its name is written, and before an empty one; none is made beside it", () => {
  const s = scratchDir()
  try {
    const at = { home: s.dir, env: {}, claudeConfigDir: path.join(s.dir, ".claude"), now: 0 }
    fs.mkdirSync(path.join(s.dir, "projects", "bell-tower"), { recursive: true })
    assert.equal(takeProjectsFolder(at), path.join(s.dir, "projects"))
    assert.deepEqual(fs.readdirSync(s.dir), ["projects"])
    fs.mkdirSync(path.join(s.dir, "Projects"))
    fs.mkdirSync(path.join(s.dir, "Source", "Repos"), { recursive: true })
    fs.writeFileSync(path.join(s.dir, "developer"), "a file of that name is no folder")
    assert.deepEqual(findProjectsFolders(at).folders, ["projects", "Projects", "Source/Repos"].map((f) => path.join(s.dir, f)))
    fs.mkdirSync(path.join(s.dir, ".config"))
    fs.writeFileSync(path.join(s.dir, ".config", "user-dirs.dirs"), 'XDG_PROJECTS_DIR="$HOME/Werkstatt"\n')
    fs.mkdirSync(path.join(s.dir, "werkstatt"))
    assert.equal(findProjectsFolders({ ...at, home: s.dir }).folders.includes(path.join(s.dir, "werkstatt")), true)
  } finally {
    s.done()
  }
})

test("without any of them `Projects` is made, or what the person's system calls it; a Mac's guarded folders aren't on the list", () => {
  const s = scratchDir()
  try {
    const at = { home: s.dir, env: {}, claudeConfigDir: path.join(s.dir, ".claude"), now: 0 }
    assert.equal(takeProjectsFolder(at), path.join(s.dir, "Projects"))
    assert.ok(fs.statSync(path.join(s.dir, "Projects")).isDirectory())
    fs.rmdirSync(path.join(s.dir, "Projects"))
    fs.mkdirSync(path.join(s.dir, ".config"))
    fs.writeFileSync(path.join(s.dir, ".config", "user-dirs.dirs"), 'XDG_DESKTOP_DIR="$HOME/Schreibtisch"\nXDG_PROJECTS_DIR="$HOME/Projekte"\n')
    assert.equal(takeProjectsFolder(at), path.join(s.dir, "Projekte"))
    for (const guarded of ["Desktop", "Documents", "Downloads", "Movies", "Music", "Pictures"]) assert.ok(!PROJECT_FOLDERS.some((f) => f.startsWith(guarded)))
  } finally {
    s.done()
  }
})
