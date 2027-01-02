import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { readFileSync, realpathSync } from "node:fs"
import { test } from "node:test"
import { folder } from "../folder.ts"
import { FakeCopilot, type Way } from "./found.ts"

const T = { timeout: 60_000 }
const run = (path: string, ...args: string[]) => new Promise<{ code: number; out: string; err: string }>((d) => execFile(path, args, (e, out, err) => d({ code: e ? Number(e.code) : 0, out, err })))

test("each way of being there can be told by its place or its content, without a run", T, (t) => {
  const home = folder(t)
  const tell: [Way, RegExp, RegExp][] = [
    ["npm", /node_modules\/@github\/copilot\/npm-loader\.js$/, /./], ["script", /\.local\/bin\/copilot$/, /NODE_SEA_FUSE_\w+ COPILOT_CACHE_HOME/], ["brew", /Caskroom\/copilot-cli\/1\.0\.128\/copilot$/, /COPILOT_CACHE_HOME/],
    ["vscode", /copilot-shim\/copilot$/, /VSCODE_COPILOT_RUST_SHIM_V1/], ["vscode, older", /globalStorage\/copilotCli\/copilot$/, /copilotCLIShim\.js/], ["aws", /aws\/bin\/copilot$/, /aws\/copilot-cli/], ["somebody's script", /\/bin\/copilot$/, /^#!\/bin\/sh/],
  ]
  for (const [way, place, content] of tell) {
    const c = new FakeCopilot(home, way)
    assert.equal(realpathSync(c.path), realpathSync(c.real))
    assert.match(c.real, place)
    assert.match(readFileSync(c.path, "utf8"), content)
    assert.equal(c.marks.length, 0)
  }
})

test("its version, its look for a newer one, and four ways an update can go", T, async (t) => {
  const c = new FakeCopilot(folder(t), "script")
  const version = async () => /CLI (\S+)\.\n/.exec((await run(c.path, "--version")).out)?.[1]
  assert.equal(await version(), "1.0.128")
  assert.match((await run(c.path, "version")).out, /Update available: 1\.0\.129/)
  c.play({ offline: true })
  assert.deepEqual([(await run(c.path, "version")).code, (await run(c.path, "update")).code], [0, 1])
  c.play({ update: "does nothing" })
  assert.equal((await run(c.path, "update")).code, 0)
  assert.equal(await version(), "1.0.128")
  c.play({ update: "fails after changing" })
  assert.equal((await run(c.path, "update")).code, 1)
  assert.equal(await version(), "1.0.129")
  c.play({ newest: "1.0.130", update: "leaves another program" })
  assert.equal((await run(c.path, "update")).code, 0)
  assert.equal(await version(), undefined)
  assert.equal(c.marks.at(-2)!.args[0], "update")
})
