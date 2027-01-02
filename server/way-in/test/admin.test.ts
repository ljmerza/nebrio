/**
 * CS-23, the socket for the owner. Another user can't open it (0600, in a folder that is 0700). What only the owner may
 * do can't be done from the network. When the owner's command ends, the pairing code on display ends too.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { createConnection } from "node:net"
import { openAdminSocket } from "../src/admin.ts"
import { OWNER } from "../src/says.ts"
import { OWNER_LINE_MAX_CHARS } from "../src/values.ts"
import { admin, adminOnce, asDevice, closedWith, openSocket, join, pairDevice, startWayIn, tempDir, sleep, deviceKeys, SERVER_TEST, untilClosed, withWayIn } from "./helpers.ts"

test("CS-23: the socket is 0600 in a folder 0700; a folder others can reach is refused; a live socket isn't taken over", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    const st = await fsp.lstat(h.adminPath)
    assert.ok(st.isSocket())
    assert.equal(st.mode & 0o777, 0o600)
    assert.equal((await fsp.stat(path.dirname(h.adminPath))).mode & 0o777, 0o700)
    const second = await openAdminSocket(h.adminPath, async () => null)
    assert.deepEqual(second, { ok: false, why: "in_use" })
  } finally {
    await h.stop()
  }
  const t = await tempDir()
  try {
    const open = path.join(t.dir, "open")
    await fsp.mkdir(open, { mode: 0o755 })
    await fsp.chmod(open, 0o755)
    assert.deepEqual(await openAdminSocket(path.join(open, "admin.sock"), async () => null), { ok: false, why: "unsafe_folder" })
    // A stale socket from a stopped server is replaced.
    const dir = path.join(t.dir, "run")
    const a = await openAdminSocket(path.join(dir, "admin.sock"), async () => ({ ok: true }))
    assert.ok(a.ok)
    const b = await openAdminSocket(path.join(dir, "admin.sock"), async () => null)
    assert.equal(b.ok, false)
    if (a.ok) await a.close()
  } finally {
    await t.cleanup()
  }
})

test("the owner's commands: status, devices, rename, remove (closing with 4330, printing the checklist), way in off and on", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  let s = await adminOnce(h.adminPath, { cmd: "status" })
  assert.equal(s.ok, true)
  assert.equal(s.wayIn.kind, "on")
  assert.equal(s.devices, 1)
  assert.equal(s.identity.fingerprint, h.wayIn.facts().identity!.fingerprint)
  const list = await adminOnce(h.adminPath, { cmd: "devices" })
  assert.equal(list.devices[0].deviceId, d.deviceId)
  assert.equal(list.devices[0].thisDevice, false)
  assert.deepEqual(await adminOnce(h.adminPath, { cmd: "rename", deviceId: d.deviceId, name: "Old phone" }), { ok: true })
  assert.equal(h.storage.devices.get(d.deviceId)!.name, "Old phone")
  const live = await openSocket(h.port, "/v1/live", asDevice(d))
  const closing = closedWith(live.ws)
  const removed = await adminOnce(h.adminPath, { cmd: "remove", deviceId: d.deviceId })
  assert.equal(removed.ok, true)
  assert.ok(removed.checklist.join(" ").includes("hooks"), "AS-17: the checklist is printed")
  assert.equal(await closing, 4330)
  assert.equal((await adminOnce(h.adminPath, { cmd: "remove", deviceId: d.deviceId })).ok, false)
  assert.equal((await adminOnce(h.adminPath, { cmd: "nope" })).ok, false)
  assert.equal((await adminOnce(h.adminPath, { cmd: "way_in", on: false })).wayIn.kind, "off")
  s = await adminOnce(h.adminPath, { cmd: "way_in", on: true })
  assert.equal(s.wayIn.kind, "on")
  // Not a command at all.
  const raw = createConnection({ path: h.adminPath })
  raw.write("this is not json\n")
  const line = await new Promise<string>((r) => raw.once("data", (c) => r(String(c))))
  assert.match(line, /"ok":false/)
  raw.destroy()
}))

test("CS-11, CS-12: `pair` shows the code, the link with the code after #, the QR and the app's fingerprint; closing the command ends the code", SERVER_TEST, async () => {
  const sha = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90"
  const h = await startWayIn({ appFile: { offer: { version: "1.0", versionCode: 10000, sha256: sha, source: "release" }, path: "/nonexistent" } })
  try {
    const { lines, socket } = await admin(h.adminPath, { cmd: "pair" })
    const shown = lines[0]
    assert.equal(shown.kind, "code")
    assert.match(shown.code, /^[A-Z2-7]{5}(-[A-Z2-7]{5}){4}$/)
    assert.equal(shown.link.split("#")[0].includes(shown.code), false, "the code is only after #")
    assert.ok(shown.link.includes(`&code=${shown.code}&`))
    assert.ok(shown.qr.length > 100)
    assert.equal(shown.appSha256, sha)
    assert.ok(shown.says.some((x: string) => /to yourself/.test(x)), "warned to keep it to themselves")
    assert.ok(shown.says.some((x: string) => x.includes(sha)))
    assert.equal(h.wayIn.pairingLive(), true)
    // A device pairs: the display hears it.
    const next = new Promise<any>((r) => {
      let buf = ""
      socket.on("data", (c) => {
        buf += String(c)
        const nl = buf.indexOf("\n")
        if (nl >= 0) r(JSON.parse(buf.slice(0, nl)))
      })
    })
    const pa = (await join(h, shown.code, deviceKeys(), { name: "Priya's tablet" })).json()
    const msgs = await next
    assert.equal(msgs.kind, "paired")
    assert.equal(msgs.deviceId, pa.deviceId)
    // A second display; closing its command ends its code at once.
    const second = await admin(h.adminPath, { cmd: "pair" })
    assert.equal(h.wayIn.pairingLive(), true)
    second.socket.destroy()
    await sleep(50)
    assert.equal(h.wayIn.pairingLive(), false)
    const r = await join(h, second.lines[0].code, deviceKeys())
    assert.equal(r.json().cause, "no_code_showing")
    socket.destroy()
  } finally {
    await h.stop()
  }
})

test("stated address, port, reload and reset of pairing from the owner's socket", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  assert.equal((await adminOnce(h.adminPath, { cmd: "stated_address", host: "attic.vpn", port: 6327 })).ok, true)
  assert.equal((await adminOnce(h.adminPath, { cmd: "status" })).statedAddress, "attic.vpn:6327")
  assert.equal((await adminOnce(h.adminPath, { cmd: "stated_address", host: "bad host!", port: 1 })).ok, false)
  assert.equal((await adminOnce(h.adminPath, { cmd: "stated_address", clear: true })).ok, true)
  const moved = await adminOnce(h.adminPath, { cmd: "port", port: 0 })
  assert.equal(moved.ok, true)
  const port = moved.wayIn.port
  assert.equal((await adminOnce(h.adminPath, { cmd: "reload_devices" })).deviceList, "ok")
  assert.equal((await adminOnce(h.adminPath, { cmd: "reset_pairing" })).ok, false, "asks for confirmation")
  const live = await openSocket(port, "/v1/live", asDevice(d))
  const closing = closedWith(live.ws)
  assert.equal((await adminOnce(h.adminPath, { cmd: "reset_pairing", confirm: true })).ok, true)
  assert.equal(await closing, 4330)
  assert.equal(h.storage.devices.list().length, 0)
}))

test("a line longer than a command can be is never run, also when it comes with its end; the owner's command hears why, and nothing after it is heard", SERVER_TEST, async () => {
  const t = await tempDir()
  try {
    const at = path.join(t.dir, "run", "admin.sock")
    const ran: unknown[] = []
    const opened = await openAdminSocket(at, async (command) => (ran.push(command.cmd), { ok: true }))
    assert.ok(opened.ok)
    const long = JSON.stringify({ cmd: "too long", name: "x".repeat(OWNER_LINE_MAX_CHARS) })
    for (const sent of [long, `${long}\n{"cmd":"after"}\n`]) {
      const s = createConnection({ path: at })
      s.write(sent)
      const { closed, data } = await untilClosed(s, 3000)
      assert.deepEqual([closed, data.toString()], [true, JSON.stringify({ ok: false, says: OWNER.commandTooLong }) + "\n"])
    }
    assert.deepEqual(ran, [])
    await opened.close()
  } finally {
    await t.cleanup()
  }
})
