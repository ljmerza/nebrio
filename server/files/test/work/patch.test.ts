/** What a session left uncommitted, as one patch (PROTOCOL §11.1, `leftWork`; T-1.3). */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import { base85, patchName } from "../../src/work/patch.ts"
import { apply } from "./check.ts"
import { commit, desk, tree, type Desk } from "./kit.ts"
import { scratch, removeScratch } from "../helpers/world.ts"

describe("the patch", { timeout: 120_000 }, () => {
  let d: Desk
  const inCopy = (p: string): string => path.join(d.at.copy, p)
  beforeEach(async () => void (d = await desk()))
  afterEach(() => d.done())

  test("git's own binary form of an empty file, which is known, and names in quotes as git writes them", () => {
    assert.equal(base85(Buffer.from("7801030000000001", "hex")).toString(), "HcmV?d00001\n")
    assert.equal(patchName("a", "plain name.txt"), "a/plain name.txt")
    assert.equal(patchName("b", 'q"\t\\\xc3\xbc'), '"b/q\\"\\t\\\\\\303\\274"')
  })

  test("T-1.3: laid on the last commit it gives exactly what was in the copy: new, gone, changed, binary, links, rights, no last line end", async () => {
    const long = Array.from({ length: 71 }, (_, i) => `watch ${i}: calm`).join("\n")
    const bin = Buffer.from(Array.from({ length: 910 }, (_, i) => (i * 37 + (i >> 3)) % 256))
    const files = {
      "log.txt": `${long}\n`, "spare.txt": "oar\nrope\nbucket\n", "blank page": "", "chart.raw": bin, "older chart.raw": bin, "hoist": "x\n", "latest": { mode: 0o120000, data: "log.txt" }, "manifest": "12 barrels\n",
      "unsigned": "Dear crew\nwe sail", "signed": "Dear crew\nwe sail\n", "ports/Tromsø quay.txt": "north\n",
    }
    d.begin(files)
    commit(d.copy, files, "Committed")
    const out = await scratch()
    try {
      fs.cpSync(d.at.copy, out, { recursive: true, verbatimSymlinks: true })
      fs.rmSync(path.join(out, ".git"), { recursive: true })
      const ls = long.split("\n")
      fs.writeFileSync(inCopy("log.txt"), `${["cast off", ...ls.slice(0, 33), "watch 33: a squall", "all hands", ...ls.slice(34, 47), ...ls.slice(49)].join("\n")}\nmoored\n`)
      fs.rmSync(inCopy("spare.txt"))
      fs.rmSync(inCopy("blank page"))
      fs.writeFileSync(inCopy("chart.raw"), Buffer.concat([bin, bin]))
      fs.rmSync(inCopy("older chart.raw"))
      fs.chmodSync(inCopy("hoist"), 0o755)
      fs.rmSync(inCopy("latest"))
      fs.symlinkSync("hoist", inCopy("latest"))
      fs.rmSync(inCopy("manifest"))
      fs.symlinkSync("log.txt", inCopy("manifest"))
      fs.writeFileSync(inCopy("unsigned"), "Dear crew\nwe stay")
      fs.writeFileSync(inCopy("signed"), "Dear crew\nwe sail")
      fs.writeFileSync(inCopy("ports/Tromsø quay.txt"), "north\nwest\n")
      fs.writeFileSync(inCopy("next page"), "")
      fs.writeFileSync(inCopy("sounding"), Buffer.from([0xe1, 0, 0x5c, 0, 0, 0x2a]))
      fs.mkdirSync(inCopy("hold/aft"), { recursive: true })
      fs.writeFileSync(inCopy("hold/aft/pump.sh"), "#!/bin/sh\n", { mode: 0o755 })
      const p = d.patch()
      assert.ok(p.r === "patch", JSON.stringify(p))
      const text = fs.readFileSync(d.patchFile)
      assert.deepEqual([p.files, p.bytes, p.sha256, p.leftOut], [14, text.length, createHash("sha256").update(text).digest("hex"), []])
      assert.equal(fs.statSync(d.patchFile).mode & 0o777, 0o600)
      apply(out, text)
      assert.deepEqual(tree(out), tree(d.at.copy))
    } finally {
      await removeScratch(out)
    }
  })

  test("closed files and links that lead out are named and aren't in it; only those: nothing", () => {
    d.begin({ "a.txt": "a\n" })
    fs.writeFileSync(inCopy(".env"), "KEY=rarest\n")
    fs.symlinkSync("/etc/passwd", inCopy("out"))
    assert.deepEqual(d.patch(), { r: "nothing", leftOut: [".env", "out"] })
    assert.equal(fs.existsSync(d.patchFile), false)
    fs.writeFileSync(inCopy("a.txt"), "b\n")
    const p = d.patch()
    assert.ok(p.r === "patch" && p.files === 1)
    const text = fs.readFileSync(d.patchFile, "utf8")
    assert.ok(!text.includes("rarest") && !text.includes("passwd"))
  })

  test("everything committed: nothing; too large, no such folder, a copy that went or can't be read: said, never 'nothing', and no half file", () => {
    d.begin({ "a.txt": "a\n" })
    commit(d.copy, { "a.txt": "b\n" })
    assert.deepEqual(d.patch(), { r: "nothing", leftOut: [] })
    fs.writeFileSync(inCopy("big"), "x\n".repeat(5000))
    assert.deepEqual(d.patch(9000), { r: "too_large", left: 10_000, limit: 9000 })
    fs.writeFileSync(path.join(d.copy.git, "index"), "broken")
    assert.deepEqual(d.patch(), { r: "failed", why: "unreadable" })
    assert.deepEqual(fs.readdirSync(path.dirname(d.patchFile)), ["copies"])
    fs.rmSync(d.at.copy, { recursive: true })
    assert.deepEqual(d.patch(), { r: "gone" })
  })
})
