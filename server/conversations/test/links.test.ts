/**
 * Every step of a link is looked at, not only its two ends (TS-15), and what a session writes where the server reads
 * is read only so far (TS-115).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import * as fs from "node:fs"
import fsp from "node:fs/promises"
import { syncBuiltinESMExports } from "node:module"
import * as path from "node:path"
import { ConversationFiles, findConversation, handover, readUse } from "../src/index.ts"
import { fileFacts, firstLine, listFolder, openFile, readSmall } from "../src/inside.ts"
import { INSIDE_LIMITS } from "../src/limits.ts"
import type { ConversationAt } from "../src/said.ts"
import { eachLine } from "../src/tail.ts"
import { FakeTime, jsonl, readWhole, tempDir, search } from "./helpers.ts"
import { Claude, put } from "./work-lines.ts"

const MARK = "kumquat-marked-word"
const talk = (words: string): unknown[] => new Claude().person(words, 0).say(`About ${words}.`, 1, "end_turn").end(2, 2000).lines
const clock = { now: () => Date.now() }

async function world(name: string, f: (dir: string, files: ConversationFiles) => Promise<void>): Promise<void> {
  const t = await tempDir(name)
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  try {
    await f(t.dir, files)
  } finally {
    files.stop()
    await t.cleanup()
  }
}

/** Every reader there is, on one path: what each gives. */
async function allReaders(at: ConversationAt, files: ConversationFiles): Promise<unknown[]> {
  return [
    await files.look(at), await files.lookWork(at), await files.lookToolCalls(at), await readUse(at, { usesPlanWindows: false, readAt: 1 }), await handover(at),
    (await readWhole(at)).deriver.entries(), await fileFacts(at.path), await readSmall(at.path, 1000), await firstLine(at.path, 1000),
    await openFile(at.path).then((h) => h.close().then(() => "opened"), () => null), (await search([{ at, name: "n", project: "p" }], MARK, { clock })).hits,
  ]
}
const NOTHING = [null, null, null, null, null, [], null, null, null, null, []]

test("TS-15 (the reader's half): a link that passes by a sign-in's name or the box on its way is refused, wherever it ends", async () => {
  await world("ln-steps", async (dir, files) => {
    // What lies at the end is an ordinary conversation under an ordinary name: only the way there gives it away.
    const end = put(path.join(dir, "elsewhere"), "claude_code", talk(MARK), "plain")
    const project = path.join(dir, "home/projects/-w")
    fs.mkdirSync(project, { recursive: true })
    const link = (to: string, from: string): string => (fs.mkdirSync(path.dirname(from), { recursive: true }), fs.symlinkSync(to, from), from)
    const cred = link(end.path, path.join(dir, "home/.credentials.json"))
    const codex = link("../elsewhere/plain.jsonl", path.join(dir, "codex-home/auth.json"))
    link(path.join(dir, "elsewhere"), path.join(dir, "nebrio-box-claude"))
    const ways: Record<string, string> = {
      "one step before the end": cred,
      "a relative step": "../../.credentials.json",
      "two steps before": link(cred, path.join(dir, "aside/one")),
      "Codex's, itself with a relative link": codex,
      "a folder on the way": path.join(dir, "nebrio-box-claude/plain.jsonl"),
      "written otherwise": link(end.path, path.join(dir, "odd/.CREDENTIALS.json.bak")),
      "out of a folder and back": `${dir}/aside/../home/.credentials.json`,
    }
    let n = 0
    for (const [what, to] of Object.entries(ways)) {
      const at: ConversationAt = { agent: "claude_code", sessionId: `l${++n}`, path: link(to, path.join(project, `l${n}.jsonl`)) }
      assert.ok(fs.readFileSync(at.path, "utf8").includes(MARK), `${what}: the link leads somewhere`)
      assert.deepEqual(await allReaders(at, files), NOTHING, what)
      assert.equal(await findConversation({ claude: [path.join(dir, "home")], codex: [] }, "claude_code", at.sessionId), null, what)
    }
    // A folder listed through such a way shows nothing either.
    link(path.join(dir, "nebrio-box-claude"), path.join(dir, "home/projects/-box"))
    assert.deepEqual(await listFolder(path.join(dir, "home/projects/-box")), [])
    // A circle ends.
    const a = path.join(project, "round.jsonl")
    fs.symlinkSync(a, `${a}.2`)
    fs.symlinkSync(`${a}.2`, a)
    assert.equal(await fileFacts(a), null)
  })
})

test("an ordinary link is followed as ever: to a file, to a folder, in several steps, and with .. after a link", async () => {
  await world("ln-good", async (dir, files) => {
    const end = put(path.join(dir, "far/deep/projects/-w"), "claude_code", talk("harbour"), "s")
    fs.symlinkSync(path.join(dir, "far/deep"), path.join(dir, "step"))
    fs.symlinkSync("step", path.join(dir, "claude"))
    const homes = { claude: [path.join(dir, "claude")], codex: [] }
    const at = (await findConversation(homes, "claude_code", "s"))!
    assert.equal((await files.look(at))!.firstMessage, "harbour")
    // `..` after a link is that of where the link leads.
    fs.symlinkSync(path.join(dir, "far/deep/projects"), path.join(dir, "p"))
    fs.writeFileSync(path.join(dir, "far/deep/note"), "right")
    fs.writeFileSync(path.join(dir, "note"), "wrong")
    fs.symlinkSync("p/../note", path.join(dir, "n"))
    assert.equal(await readSmall(path.join(dir, "n"), 100), "right")
    assert.equal((await fileFacts(at.path))!.size, fs.statSync(end.path).size)
  })
})

test("TS-15 (the reader's half): a folder swapped for a way to the box in the moment of opening shows nothing", async () => {
  await world("ln-swap", async (dir, files) => {
    const at = put(path.join(dir, "home/projects/-w"), "claude_code", talk("harmless"))
    put(path.join(dir, "nebrio-box-claude"), "claude_code", talk(MARK))
    const folder = path.dirname(at.path)
    const { open } = fsp
    let swapped = 0
    fsp.open = (async (p: string, ...rest: unknown[]) => {
      if (p !== at.path) return (open as (...a: unknown[]) => unknown)(p, ...rest)
      swapped++
      fs.renameSync(folder, `${folder}.aside`)
      fs.symlinkSync(path.join(dir, "nebrio-box-claude"), folder)
      try {
        return await (open as (...a: unknown[]) => unknown)(p, ...rest)
      } finally {
        fs.rmSync(folder)
        fs.renameSync(`${folder}.aside`, folder)
      }
    }) as unknown as typeof open
    syncBuiltinESMExports()
    try {
      assert.equal(await files.look(at), null)
      assert.equal(await readSmall(at.path, 10_000), null)
      assert.ok(swapped >= 2)
    } finally {
      fsp.open = open
      syncBuiltinESMExports()
    }
    assert.equal((await files.look(at))!.firstMessage, "harmless")
  })
})

test("TS-115: in a session's own place a link to a sign-in isn't opened, a pipe isn't waited for", { timeout: 60_000 }, async () => {
  await world("ln-own", async (dir, files) => {
    const place = path.join(dir, "less-reach/e7/agent/projects/-w")
    fs.mkdirSync(place, { recursive: true })
    const cred = path.join(dir, ".credentials.json")
    fs.writeFileSync(cred, jsonl(talk(MARK)))
    const link: ConversationAt = { agent: "claude_code", sessionId: "e7", path: path.join(place, "e7.jsonl") }
    fs.symlinkSync(cred, link.path)
    assert.deepEqual(await allReaders(link, files), NOTHING)
    fs.rmSync(link.path)
    execFileSync("mkfifo", [link.path])
    try {
      assert.deepEqual(await allReaders(link, files), NOTHING)
    } finally {
      fs.closeSync(fs.openSync(link.path, fs.constants.O_RDWR | fs.constants.O_NONBLOCK))
    }
  })
})

test("TS-115: a conversation without end in a session's own place is read up to the limit, also as it grows; an ordinary one whole", { timeout: 60_000 }, async () => {
  const kept = { ...INSIDE_LIMITS }
  await world("ln-huge", async (dir, files) => {
    const start = jsonl(talk("harbour"))
    const inside = put(path.join(dir, "less-reach/e7/agent/projects/-w"), "claude_code", [], "e7")
    const outside = put(path.join(dir, "claude/projects/-w"), "claude_code", [], "e8")
    // Ten gigabytes that take no room on the disk, as whoever works in there can make them.
    fs.writeFileSync(inside.path, start)
    fs.truncateSync(inside.path, 10 * 1024 ** 3)
    const t0 = Date.now()
    let read = 0
    const { open } = fsp
    fsp.open = (async (...a: Parameters<typeof open>) => {
      const h = await open(...a)
      const plainRead = h.read.bind(h) as (...x: unknown[]) => Promise<{ bytesRead: number }>
      Object.assign(h, { read: async (...x: unknown[]) => { const r = await plainRead(...x); read += r.bytesRead; return r } })
      return h
    }) as typeof open
    syncBuiltinESMExports()
    try {
      assert.equal((await files.look(inside))!.firstMessage, "harbour")
      assert.ok(read <= INSIDE_LIMITS.bytes + 1024 * 1024, `${read} bytes read`)
      assert.ok(INSIDE_LIMITS.bytes >= 300 * 1024 * 1024, "a real long one is whole")
      console.log(`10 GB, read up to the limit: ${Date.now() - t0} ms`)
    } finally {
      fsp.open = open
      syncBuiltinESMExports()
    }
    Object.assign(INSIDE_LIMITS, { bytes: Buffer.byteLength(start) + 10 })
    try {
      for (const at of [inside, outside]) fs.writeFileSync(at.path, start)
      const readers = await Promise.all([inside, outside].map((at) => readWhole(at)))
      const more = JSON.stringify(new Claude("z").person("one more", 9).lines[0])
      for (const at of [inside, outside]) fs.appendFileSync(at.path, `${more}\n${more}\n`)
      for (const r of readers) await r.readOnce()
      const words = readers.map((r) => r.deriver.entries().filter((e) => e.kind === "person").length)
      assert.deepEqual(words, [1, 3], "the border's file ends at the limit")
      // One that shrinks again is read again from its start.
      fs.writeFileSync(inside.path, jsonl(talk("sea")))
      await readers[0]!.readOnce()
      assert.equal(readers[0]!.said().firstMessage, "sea")
      let lines = 0
      fs.writeFileSync(inside.path, start + `${more}\n`)
      await eachLine(inside.path, () => void lines++)
      assert.equal(lines, start.split("\n").length - 1)
    } finally {
      Object.assign(INSIDE_LIMITS, kept)
    }
  })
})
