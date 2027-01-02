import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { pairingQrText } from "../../way-in/src/qr.ts"
import { lightBackground, qrForLightTerminal } from "../src/qr-view.ts"
import { plistFor, launchAgentPath, restartArgv, service, systemdUnit, systemdUnitPath, type ServiceInputs } from "../src/service.ts"
import { scratchDir } from "./kit/scratch.ts"

/** The drawn code as modules (true = light), its quiet zone included. The half row under the last one is left out. */
function modulesOf(text: string, light: boolean): boolean[][] {
  const lines = text.split("\n").filter((l) => l.length > 0)
  return lines.flatMap((line, i) => {
    const top = [...line].map((c) => (c === "█" || c === "▀") !== light)
    const bottom = [...line].map((c) => (c === "█" || c === "▄") !== light)
    return i === lines.length - 1 && /^[▀ ]*$/.test(line) ? [top] : [top, bottom]
  })
}

test("the pairing code drawn dark on light reads as the same modules as light on dark; the half row under it stays background", () => {
  for (const link of ["https://192.168.6.41:6327/join#speaks=1&proof=07ea184b2e5d9073a1d4b7f6290c3a6d418fb295c3f6ea184b2e5c8073a1d4b7&code=BQ6E4-4CLCG-X622O-QRQ7G-2FIKS&at=192.168.6.41:6327&name=attic", "x".repeat(400)]) {
    const dark = pairingQrText(link)
    const light = qrForLightTerminal(dark)
    assert.deepEqual(modulesOf(light, true), modulesOf(dark, false))
    const n = modulesOf(dark, false).length
    assert.equal(n % 2, 1, "an odd number of module rows: the last text line is a half row")
    const lastDark = dark.split("\n").filter(Boolean).at(-1)!
    const lastLight = light.split("\n").filter(Boolean).at(-1)!
    assert.ok([...lastDark].every((c) => c === "▀" || c === " "))
    assert.ok([...lastLight].every((c) => c === "▀" || c === " "))
    // The quiet zone is light: drawn filled on a dark terminal, left as background on a light one.
    assert.ok(dark.split("\n")[0]!.startsWith("████"))
    assert.ok(light.split("\n")[0]!.startsWith("    "))
    assert.ok(!/\x1b/.test(dark + light), "no colour codes")
  }
  assert.equal(lightBackground({ COLORFGBG: "0;15" }), true)
  assert.equal(lightBackground({ COLORFGBG: "15;0" }), false)
  assert.equal(lightBackground({}), false)
})

function inputs(o: Partial<ServiceInputs> & { home: string; calls: string[][] }): ServiceInputs {
  return {
    platform: "linux",
    program: ["/opt/x/current/nebrio"],
    pathVar: "/home/priya/.local/bin:/usr/bin:/bin",
    inContainer: false,
    uid: 501,
    run: async (p, a) => {
      // Asked before each: whether anything runs services here.
      if (a[1] !== "show") o.calls.push([p, ...a])
      return { code: 0, out: "active\n" }
    },
    ...o,
  }
}

test("under systemd the server comes back after a crash and at a login and finds what its owner's shell finds, and no agent ends with it", async () => {
  const s = scratchDir()
  try {
    const calls: string[][] = []
    const i = inputs({ home: s.dir, calls, env: { NEBRIO_SERVICE: "1", NEBRIO_STATE: "/srv/my state" } })
    const r = await service("install", i)
    assert.ok(r.ok)
    const unit = fs.readFileSync(systemdUnitPath(s.dir), "utf8")
    assert.equal(unit, systemdUnit(i))
    assert.match(unit, /^ExecStart=\/opt\/x\/current\/nebrio run$/m)
    assert.match(unit, /^Restart=always$/m)
    assert.match(unit, /^KillMode=process$/m)
    assert.match(unit, /^WantedBy=default.target$/m)
    assert.doesNotMatch(unit, /network|^#/m, "nothing a user's manager doesn't have, and no words but its own")
    assert.match(unit, /^Environment="PATH=\/home\/priya\/.local\/bin:\/usr\/bin:\/bin"$/m)
    assert.match(unit, /^Environment="NEBRIO_SERVICE=1"$/m)
    assert.match(unit, /^Environment="NEBRIO_STATE=\/srv\/my state"$/m)
    assert.deepEqual(calls, [["systemctl", "--user", "daemon-reload"], ["systemctl", "--user", "enable", "--now", "nebrio-host.service"]])
    calls.length = 0
    assert.ok((await service("stop", i)).ok)
    assert.ok((await service("start", i)).ok)
    const st = await service("status", i)
    assert.ok(st.ok && st.running)
    assert.deepEqual(calls, [["systemctl", "--user", "stop", "nebrio-host.service"], ["systemctl", "--user", "start", "nebrio-host.service"], ["systemctl", "--user", "is-active", "nebrio-host.service"]])
    calls.length = 0
    assert.ok((await service("remove", i)).ok)
    assert.equal(fs.existsSync(systemdUnitPath(s.dir)), false)
    assert.deepEqual(calls[0], ["systemctl", "--user", "disable", "--now", "nebrio-host.service"])
    const again = await service("remove", i)
    assert.ok(!again.ok && again.code === "not_installed")
    // A failing systemctl is said, with its words.
    const bad = await service("install", { ...i, run: async (_p, a) => (a[1] === "show" ? { code: 0, out: "Version=257" } : { code: 1, out: "Unit is masked" }) })
    assert.ok(!bad.ok && bad.code === "failed" && /Unit is masked/.test(bad.says))
    assert.deepEqual(restartArgv("linux", 501), ["/usr/bin/systemctl", "--user", "restart", "nebrio-host.service"])
  } finally {
    s.done()
  }
})

test("the launchd agent: RunAtLoad, KeepAlive, the berths abandoned on stop; loaded with bootstrap in the owner's domain", async () => {
  const s = scratchDir()
  try {
    const calls: string[][] = []
    const i = inputs({ home: s.dir, calls, platform: "darwin", program: ["/Users/priya/n/nebrio"], pathVar: "/opt/homebrew/bin:/usr/bin" })
    assert.ok((await service("install", i)).ok)
    const plist = fs.readFileSync(launchAgentPath(s.dir), "utf8")
    assert.equal(plist, plistFor(i))
    for (const k of ["AbandonProcessGroup", "KeepAlive", "RunAtLoad"]) assert.match(plist, new RegExp(`<key>${k}</key><true/>`))
    assert.match(plist, /<string>\/Users\/priya\/n\/nebrio<\/string>\n {4}<string>run<\/string>/)
    assert.match(plist, /<key>PATH<\/key><string>\/opt\/homebrew\/bin:\/usr\/bin<\/string>/)
    assert.deepEqual(calls.at(-1), ["launchctl", "bootstrap", "gui/501", launchAgentPath(s.dir)])
    calls.length = 0
    await service("stop", i)
    assert.deepEqual(calls, [["launchctl", "bootout", "gui/501/io.github.ljmerza.nebrio.host"]])
    assert.deepEqual(restartArgv("darwin", 501), ["/bin/launchctl", "kickstart", "-k", "gui/501/io.github.ljmerza.nebrio.host"])
    assert.ok((await service("remove", i)).ok)
    assert.equal(fs.existsSync(path.join(s.dir, "Library", "LaunchAgents", "io.github.ljmerza.nebrio.host.plist")), false)
  } finally {
    s.done()
  }
})

test("C-38: in a container there is no service; it says what runs there instead, and runs nothing", async () => {
  const calls: string[][] = []
  const i = inputs({ home: "/nonexistent", calls, inContainer: true })
  for (const r of [await service("install", i), await service("remove", i), await service("start", i)]) {
    assert.ok(!r.ok && r.code === "container")
    assert.match(r.says, /`nebrio run` is its main process/)
  }
  assert.deepEqual(calls, [])
})

test("a Linux without a service manager for users: nothing is written and nothing asked of it", async () => {
  const s = scratchDir()
  try {
    const i = { ...inputs({ home: s.dir, calls: [] }), run: async () => ({ code: 1, out: "Failed to connect to bus" }) }
    const r = await service("install", i)
    assert.ok(!r.ok && r.code === "no_manager")
    assert.match(r.says, /once after each start of the computer/)
    assert.deepEqual(fs.readdirSync(s.dir), [])
  } finally {
    s.done()
  }
})
