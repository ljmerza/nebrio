/** The one way anything is written (TS-9): through folders held open, each asked where it is before each step. */
import { test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { NotPlain, Place } from "../../src/changes/disk.ts"
import { Hands, writeAll, type Held } from "../../src/work/hands.ts"
import { removeScratch, scratch } from "../helpers/world.ts"
import { tree } from "./kit.ts"

let root: string
let out: string
let hands: Hands
beforeEach(async () => {
  root = fs.realpathSync(await scratch())
  out = path.join(root, "out")
  fs.mkdirSync(path.join(root, "in", "a", "b"), { recursive: true })
  fs.writeFileSync(path.join(root, "in", "a", "b", "f"), "f")
  fs.mkdirSync(out)
  hands = new Hands(Place.of(path.join(root, "in")))
})
afterEach(async () => {
  hands.close()
  await removeScratch(root)
})

test("TS-9: a folder moved away while it is held is written in no more, whatever the step", () => {
  const steps: Record<string, (h: Held) => void> = {
    create: (h) => h.create("n", 0o644, (fd) => writeAll(fd, Buffer.from("x"))), symlink: (h) => h.symlink("n", "f"), move: (h) => h.move("f", h, "n"), place: (h) => void h.place("f", "n"), unlink: (h) => h.unlink("f"), rmdir: (h) => h.rmdir("f"),
  }
  for (const [name, step] of Object.entries(steps)) {
    assert.throws(() => hands.in("a/b", undefined, (h) => {
      fs.renameSync(path.join(root, "in", "a"), path.join(out, "a"))
      step(h)
    }), NotPlain, name)
    assert.deepEqual(tree(out), { "a/b/f": "644 f" }, name)
    fs.renameSync(path.join(out, "a"), path.join(root, "in", "a"))
  }
})

test("TS-9: a link, a file or a name with a way in it is no folder and no file; the first folder moved is the end of it", () => {
  fs.symlinkSync(out, path.join(root, "in", "link"))
  for (const dir of ["../out", "./a", "a/../../out", "a//b", "a/b/f", "link", "link/x"]) assert.throws(() => hands.in(dir, 0o755, () => {}), dir)
  hands.in("a", undefined, (h) => {
    for (const n of ["", ".", "..", "../x", "b/f", "x\0"]) assert.throws(() => h.create(n, 0o644, () => {}), NotPlain, n)
  })
  hands.in("", undefined, (h) => assert.throws(() => h.create("link", 0o644, () => {}), /EEXIST/))
  assert.deepEqual(fs.readdirSync(out), [])
  fs.renameSync(path.join(root, "in"), path.join(root, "was"))
  fs.symlinkSync(out, path.join(root, "in"))
  assert.throws(() => hands.in("new", 0o755, () => {}), NotPlain)
  assert.deepEqual([fs.readdirSync(out), fs.readdirSync(path.join(root, "was"))], [[], ["a", "link"]])
})
