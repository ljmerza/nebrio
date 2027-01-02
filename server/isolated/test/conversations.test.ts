/** What a session writes where the server reads: its conversation is copied out while it runs, and can't lead the server elsewhere or hold it up. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { conversationPath, FILE_MAX, LINE_MAX, syncConversations, type MirrorState } from "../../box/src/mirror.ts"
import { allText, SECRETS, SESSION, SESSION2, World } from "./helpers/world.ts"
import { SCRATCH } from "../../box/test/helpers/work.ts"

function place(t: { after(f: () => void): void }): { from: string; to: string; at: (name: string) => string; secret: string } {
  const dir = fs.mkdtempSync(path.join(fs.mkdirSync(path.join(SCRATCH), { recursive: true }) ?? path.join(SCRATCH), "conv-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const [from, to] = [path.join(dir, "in"), path.join(dir, "out")]
  fs.mkdirSync(path.join(from, "projects", "p"), { recursive: true })
  fs.mkdirSync(to)
  const secret = path.join(dir, "secret")
  fs.writeFileSync(secret, `${SECRETS.owner}\n`)
  return { from, to, secret, at: (name) => path.join(from, "projects", "p", name) }
}
const fresh = (): MirrorState => ({ offsets: {} }) as MirrorState

test("TS-115: a conversation of 10 GB is read up to a limit and holds nothing up; a link to a sign-in isn't opened, and a pipe isn't waited for", { timeout: 60_000 }, (t) => {
  const p = place(t)
  const third = "3e1c9d95-9d76-4c41-ad76-3a9e9f4f5a03"
  fs.writeFileSync(p.at(`${SESSION}.jsonl`), "{}\n")
  fs.truncateSync(p.at(`${SESSION}.jsonl`), 10 * 1024 ** 3)
  fs.symlinkSync(p.secret, p.at(`${SESSION2}.jsonl`))
  execFileSync("mkfifo", [p.at(`${third}.jsonl`)])
  const began = Date.now()
  syncConversations(p.from, p.to, "p", fresh(), new Set([SESSION, SESSION2, third]))
  assert.ok(Date.now() - began < 15_000)
  assert.ok(!allText(p.to).includes(SECRETS.owner))
  for (const id of [SESSION2, third]) assert.equal(fs.existsSync(conversationPath(p.to, "p", id)), false)
  const kept = fs.readdirSync(p.to, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  for (const e of kept) assert.ok(fs.statSync(path.join(e.parentPath, e.name)).size <= FILE_MAX)
})

test("TS-115: a line longer than one may be isn't taken, and those after it are; the folder itself a link: nothing is read through it", { timeout: 60_000 }, (t) => {
  const p = place(t)
  const st = fresh()
  fs.writeFileSync(p.at(`${SESSION}.jsonl`), Buffer.concat([Buffer.from('{"n":1}\n"'), Buffer.alloc(LINE_MAX + 10, 0x61), Buffer.from('"\n{"n":2}\n')]))
  for (let i = 0; i < 4; i++) syncConversations(p.from, p.to, "p", st, new Set([SESSION]))
  assert.match(allText(p.to), /\{"n":1\}\n\{"n":2\}\n/)
  const q = place(t)
  fs.rmSync(path.join(q.from, "projects"), { recursive: true })
  const outside = path.join(path.dirname(q.secret), "elsewhere")
  fs.mkdirSync(path.join(outside, "p"), { recursive: true })
  fs.writeFileSync(path.join(outside, "p", `${SESSION}.jsonl`), `${SECRETS.owner}\n`)
  fs.symlinkSync(outside, path.join(q.from, "projects"))
  syncConversations(q.from, q.to, "p", fresh(), new Set([SESSION]))
  assert.equal(allText(q.to), "")
})

test("TS-115: only its own conversation is taken from a running session, whatever others it writes beside it", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  const slug = w.folder.replace(/[^A-Za-z0-9]/g, "-")
  const dir = path.join(w.docker.source(w.box().name, "/home/sealed/.claude/projects"), slug)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${SESSION}.jsonl`), '{"mine":1}\n')
  fs.writeFileSync(path.join(dir, `${SESSION2}.jsonl`), '{"anothers":1}\n')
  await w.hook(SESSION, "Stop")
  await w.end()
  assert.equal(fs.existsSync(path.join(w.home, ".claude", "projects", slug)), false)
  assert.equal(w.record(SESSION2), undefined)
})
