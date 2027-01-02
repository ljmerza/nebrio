/** The project's list of what must not be changed, and taking away a folder a session could write. */
import { afterEach, beforeEach, test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { protectedListOf } from "../../src/sealed/list.ts"
import { KB, WORK } from "../../src/values.ts"
import { remove } from "../../src/work/remove.ts"
import { removeScratch, scratch } from "../helpers/world.ts"
import { answerOf } from "./kit.ts"

let dir: string
const at = (...p: string[]): string => path.join(dir, ...p)
beforeEach(async () => void (dir = fs.realpathSync(await scratch())))
afterEach(() => removeScratch(dir))

test("TS-7: the list's lines as they stand; none; one that can't be read says why, and that every file is marked", async () => {
  assert.deepEqual(await protectedListOf(dir), { kind: "none" })
  fs.mkdirSync(at(".nebrio"))
  assert.deepEqual(await protectedListOf(dir), { kind: "none" })
  const list = at(".nebrio/protected")
  const put = async (b: string | Buffer) => (fs.writeFileSync(list, b), protectedListOf(dir))
  assert.deepEqual(await put("LICENSE\r\n\n# why\ndocs/\n"), { kind: "read", lines: ["LICENSE", "", "# why", "docs/"] })
  assert.deepEqual(await put(""), { kind: "read", lines: [] })
  assert.equal((await put("x".repeat(WORK.protectedBytes))).kind, "read")
  assert.deepEqual(await put("x".repeat(WORK.protectedBytes + 1)), answerOf("sealed.work.read.answer~cut-short").ok.protectedList)
  assert.equal(WORK.protectedBytes, 16 * KB)
  assert.equal((await put("a\n".repeat(WORK.protectedLines))).kind, "read")
  assert.equal((await put("a\n".repeat(WORK.protectedLines + 1))).kind, "unreadable")
  const couldnt = { kind: "unreadable", says: "The list couldn't be read; every file is marked." }
  assert.deepEqual(await put(Buffer.from([0xff, 0xfe, 0x0a])), couldnt)
  // A link in its place, or on the way to it, isn't followed.
  fs.writeFileSync(at("other"), "a\n")
  fs.rmSync(list)
  fs.symlinkSync(at("other"), list)
  assert.deepEqual(await protectedListOf(dir), couldnt)
  fs.rmSync(list)
  fs.mkdirSync(list)
  assert.deepEqual(await protectedListOf(dir), couldnt)
  fs.renameSync(at(".nebrio"), at("real"))
  fs.symlinkSync(at("real"), at(".nebrio"))
  assert.deepEqual(await protectedListOf(dir), couldnt)
})

test("TS-81: a folder goes with all in it: closed folders, odd names, great depth; of a link only the link", { timeout: 60_000 }, () => {
  fs.mkdirSync(at("mine"))
  fs.writeFileSync(at("mine/keep"), "k")
  const top = at("copy")
  fs.mkdirSync(path.join(top, "closed/in"), { recursive: true })
  fs.writeFileSync(path.join(top, "closed/in/x"), "x")
  fs.chmodSync(path.join(top, "closed/in"), 0)
  fs.chmodSync(path.join(top, "closed"), 0)
  fs.symlinkSync(at("mine"), path.join(top, "out"))
  fs.linkSync(at("mine/keep"), path.join(top, "same"))
  fs.mkdirSync(path.join(top, "lifted-0"))
  fs.symlinkSync(at("mine"), path.join(top, "lifted-0/out"))
  fs.symlinkSync("nowhere", path.join(top, "lifted-0/none"))
  fs.writeFileSync(Buffer.concat([Buffer.from(`${top}/bad-`), Buffer.from([0xff, 0x0a])]), "b")
  // Deeper than a path may be long.
  const part = Array.from({ length: 14 }, () => "d".repeat(200)).join("/")
  for (let i = 0; i < 4; i++) {
    fs.mkdirSync(at("next", part), { recursive: true })
    if (i > 0) fs.renameSync(path.join(top, "deep"), at("next", part, "deep"))
    fs.renameSync(at("next"), path.join(top, "deep"))
  }
  assert.deepEqual(remove(top), { r: "removed" })
  assert.deepEqual([fs.existsSync(top), fs.readFileSync(at("mine/keep"), "utf8")], [false, "k"])
  assert.deepEqual(remove(top), { r: "removed" }, "there already is nothing")
  fs.symlinkSync(at("mine"), top)
  assert.deepEqual(remove(top), { r: "removed" })
  assert.deepEqual(fs.readdirSync(at("mine")), ["keep"])
})
