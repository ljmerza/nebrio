/**
 * Keeping up with a growing file: half lines, cut short, replaced, moved, deleted, very long lines, damaged bytes,
 * a change noticed within a third of a second, and a quiet file costing nothing.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import * as fs from "node:fs"
import * as path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { FileTail, eachLine, folderWatches, type Line, type ResetWhy } from "../src/tail.ts"
import { tempDir } from "./helpers.ts"

function collector() {
  const lines: Line[] = []
  const resets: (ResetWhy | "gone")[] = []
  return {
    lines,
    resets,
    opts: {
      lines: (b: Line[]) => lines.push(...b),
      reset: (why: ResetWhy) => {
        resets.push(why)
        lines.length = 0
      },
      gone: () => resets.push("gone"),
    },
  }
}

async function until(cond: () => boolean, ms = 2000): Promise<number> {
  const t0 = performance.now()
  while (!cond()) {
    if (performance.now() - t0 > ms) throw new Error("waited too long")
    await sleep(2)
  }
  return performance.now() - t0
}

test("half lines wait for their end; whole lines come numbered from 0", async () => {
  const t = await tempDir("half")
  try {
    const f = path.join(t.dir, "a.jsonl")
    fs.writeFileSync(f, '{"a":1}\n{"b":')
    const c = collector()
    const tail = new FileTail(f, { ...c.opts, pollMs: 0 })
    await tail.readOnce()
    assert.deepEqual(c.lines, [{ no: 0, text: '{"a":1}' }])
    fs.appendFileSync(f, "2}")
    await tail.readOnce()
    assert.equal(c.lines.length, 1)
    fs.appendFileSync(f, "\n")
    await tail.readOnce()
    assert.deepEqual(c.lines[1], { no: 1, text: '{"b":2}' })
    // A character cut between two writes is whole once its line is.
    const word = Buffer.from('{"w":"héllo ✓ 🌳"}\n')
    for (let i = 0; i < word.length; i++) {
      fs.appendFileSync(f, word.subarray(i, i + 1))
      await tail.readOnce()
    }
    assert.equal(c.lines[2]?.text, '{"w":"héllo ✓ 🌳"}')
  } finally {
    await t.cleanup()
  }
})

test("whatever makes a file another one (shorter, replaced, written over, gone and back) has it read from its first byte, with the reason", async () => {
  const t = await tempDir("rewrite")
  try {
    const f = path.join(t.dir, "a.jsonl")
    fs.writeFileSync(f, "ash\nelder\nrowan\n")
    const c = collector()
    const tail = new FileTail(f, { ...c.opts, pollMs: 0 })
    await tail.readOnce()
    assert.equal(c.lines.length, 3)

    fs.truncateSync(f, 4)
    await tail.readOnce()
    assert.deepEqual(c.resets, ["cut_short"])
    assert.deepEqual(c.lines.map((l) => l.text), ["ash"])

    // Replaced by another file (another inode) under the same name.
    const other = path.join(t.dir, "other")
    fs.writeFileSync(other, "uno\ndos\n")
    fs.renameSync(other, f)
    await tail.readOnce()
    assert.deepEqual(c.resets, ["cut_short", "replaced"])
    assert.deepEqual(c.lines.map((l) => l.text), ["uno", "dos"])

    // The file didn't shrink, and yet it isn't the same: the bytes already read have changed.
    const fd = fs.openSync(f, "r+")
    fs.writeSync(fd, Buffer.from("UNO\ndos\ntres\n"), 0, 13, 0)
    fs.closeSync(fd)
    await tail.readOnce()
    assert.deepEqual(c.resets.at(-1), "replaced")
    assert.deepEqual(c.lines.map((l) => l.text), ["UNO", "dos", "tres"])

    // Moved away (gone), then back.
    fs.renameSync(f, path.join(t.dir, "moved.jsonl"))
    await tail.readOnce()
    assert.equal(c.resets.at(-1), "gone")
    assert.equal(tail.exists, false)
    fs.renameSync(path.join(t.dir, "moved.jsonl"), f)
    await tail.readOnce()
    assert.equal(c.resets.at(-1), "reappeared")
    assert.deepEqual(c.lines.map((l) => l.text), ["UNO", "dos", "tres"])

    // Deleted.
    fs.rmSync(f)
    await tail.readOnce()
    assert.equal(c.resets.at(-1), "gone")
  } finally {
    await t.cleanup()
  }
})

test("multi-megabyte lines are read whole; a line over the limit is skipped as it streams past and costs only itself", async () => {
  const t = await tempDir("long")
  try {
    const f = path.join(t.dir, "a.jsonl")
    const big = JSON.stringify({ text: "x".repeat(6 * 1024 * 1024) })
    const huge = JSON.stringify({ text: "y".repeat(3 * 1024 * 1024) })
    fs.writeFileSync(f, `{"a":1}\n${big}\n`)
    const c = collector()
    const tail = new FileTail(f, { ...c.opts, pollMs: 0, maxLineBytes: 8 * 1024 * 1024, chunkBytes: 64 * 1024 })
    await tail.readOnce()
    assert.equal(c.lines[1]?.text.length, big.length)
    const c2 = collector()
    const t2 = new FileTail(f, { ...c2.opts, pollMs: 0, maxLineBytes: 2 * 1024 * 1024, chunkBytes: 64 * 1024 })
    fs.appendFileSync(f, huge.slice(0, 1000))
    await t2.readOnce()
    fs.appendFileSync(f, huge.slice(1000) + '\n{"after":true}\n')
    await t2.readOnce()
    assert.deepEqual(
      c2.lines.map((l) => (l.tooLong ? "TOO LONG" : l.text.slice(0, 10))),
      ['{"a":1}', "TOO LONG", "TOO LONG", '{"after":t'],
    )
    assert.deepEqual(c2.lines.map((l) => l.no), [0, 1, 2, 3])
  } finally {
    await t.cleanup()
  }
})

test("a new line is there within a third of a second; where none come, nothing is read", async () => {
  const t = await tempDir("notice")
  try {
    const f = path.join(t.dir, "a.jsonl")
    fs.writeFileSync(f, "one\n")
    const c = collector()
    const tail = new FileTail(f, c.opts)
    await tail.start()
    assert.equal(c.lines.length, 1)
    for (let i = 0; i < 5; i++) {
      const before = c.lines.length
      fs.appendFileSync(f, `line ${i}\n`)
      const took = await until(() => c.lines.length > before, 1000)
      assert.ok(took < 333, `noticed after ${took} ms`)
    }
    // Quiet: nothing looks at the file.
    const looks = tail.looks
    await sleep(1500)
    assert.equal(tail.looks, looks, "a quiet watched file is never opened")
    // A file that appears later, in a folder that is there, is noticed too.
    const g = path.join(t.dir, "later.jsonl")
    const c2 = collector()
    const tail2 = new FileTail(g, c2.opts)
    await tail2.start()
    fs.writeFileSync(g, "hello\n")
    const took = await until(() => c2.lines.length === 1, 1000)
    assert.ok(took < 333)
    tail.stop()
    tail2.stop()
    assert.equal(folderWatches.count(), 0, "no watch left behind")
  } finally {
    await t.cleanup()
  }
})

test("a folder that isn't there yet is looked at now and then until it is", async () => {
  const t = await tempDir("nofolder")
  try {
    const dir = path.join(t.dir, "later")
    const f = path.join(dir, "a.jsonl")
    const c = collector()
    const tail = new FileTail(f, { ...c.opts, pollMs: 50 })
    await tail.start()
    fs.mkdirSync(dir)
    fs.writeFileSync(f, "x\n")
    await until(() => c.lines.length === 1, 2000)
    tail.stop()
    assert.equal(folderWatches.count(), 0)
  } finally {
    await t.cleanup()
  }
})

test("eachLine streams a file once without holding it", async () => {
  const t = await tempDir("each")
  try {
    const f = path.join(t.dir, "a.jsonl")
    fs.writeFileSync(f, "a\nb\nc\nhalf")
    const seen: string[] = []
    assert.equal(await eachLine(f, (l) => void seen.push(l.text)), "done")
    assert.deepEqual(seen, ["a", "b", "c"])
    const some: string[] = []
    assert.equal(await eachLine(f, (l) => (some.push(l.text), l.text !== "b")), "stopped")
    assert.deepEqual(some, ["a", "b"])
    assert.equal(await eachLine(path.join(t.dir, "none"), () => {}), "missing")
  } finally {
    await t.cleanup()
  }
})

test("a pipe in a conversation's place holds nobody up: it is no file", async () => {
  const t = await tempDir("pipe")
  try {
    const f = path.join(t.dir, "a.jsonl")
    execFileSync("mkfifo", [f])
    const c = collector()
    const tail = new FileTail(f, { ...c.opts, pollMs: 0 })
    await tail.readOnce()
    assert.deepEqual([c.lines, c.resets, tail.exists], [[], [], false])
    assert.equal(await eachLine(f, () => {}), "missing")
  } finally {
    await t.cleanup()
  }
})
