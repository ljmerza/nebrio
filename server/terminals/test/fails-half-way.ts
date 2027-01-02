/**
 * Not a test of its own (its name doesn't end in .test.ts): `berth.test.ts` runs it with `node --test` to show that a test failing half
 * way, with a made-up agent and connections still open, leaves nothing that keeps the run waiting.
 */
import { after, describe, it } from "node:test"
import assert from "node:assert/strict"
import { BerthClient } from "../src/berth/client.ts"
import { socketPath } from "../src/folder.ts"
import { endBerths, removeDir, startFake, tempDir } from "./helpers.ts"

describe("a test that fails half way", () => {
  const dir = tempDir("fails")
  after(async () => {
    await endBerths()
    removeDir(dir)
  })
  it("fails with its made-up agent and a watcher still open", async () => {
    const { hello } = await startFake(dir)
    const view = await BerthClient.connect(socketPath(dir, hello.id), { role: "view", who: "device:v", output: true })
    view.start()
    process.stdout.write(`berth ${hello.berthPid} agent ${hello.pid}\n`)
    assert.fail("on purpose")
  })
})
