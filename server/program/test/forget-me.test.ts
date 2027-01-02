import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { startServer } from "../src/server.ts"
import { authed, connect } from "./kit/device.ts"
import { pairedAndLive } from "./kit/flow.ts"
import { makeWorld, serverOptions } from "./kit/scratch.ts"

test("server.forget_me: answered first, then the connection closes 4330; the device is gone for good and the others are told", async () => {
  const w = makeWorld()
  const r = await startServer(serverOptions(w))
  assert.ok(r.ok)
  const s = r.ok ? r.server : null!
  try {
    const a = await pairedAndLive(s, "Leaving Phone")
    const b = await pairedAndLive(s, "Staying Phone")
    assert.equal(s.answerers()["server.forget_me"], "program")

    const told = b.live.wait((f) => f.type === "devices_changed" && !f.devices.some((d: { deviceId: string }) => d.deviceId === a.phone.deviceId))
    const answer = await a.live.ask("server.forget_me")
    assert.deepEqual(answer.ok, { done: true, already: false })
    assert.equal(await a.live.closed, 4330)
    await told

    // Gone from the store, from the owner's list, and its credential is refused.
    const list = s.wayIn.devices.listFor(null)
    assert.ok(list.kind === "ok" && !list.devices.some((d) => d.deviceId === a.phone.deviceId))
    const again = await authed(a.phone, "GET", "/v1/live")
    assert.equal(again.status, 401)
    assert.equal(again.json().cause, "device_unknown")
    await assert.rejects(() => connect(a.phone))

    // The other device is untouched.
    assert.equal(b.live.closedWith, null)
    assert.ok((await b.live.ask("history.page", { sessionId: "nobody", before: null })).type === "answer")
    b.live.close()
  } finally {
    await s.stop()
    w.done()
  }
})
