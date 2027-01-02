/**
 * Work of every shape a session can leave: it can be pushed, and what can't go is named before anybody is asked; never "something went wrong"
 * (SAFETY TS-75). The files are real, the reader and the writer the server's own; the place is a stand-in that has git's own checks done by the kit.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { spawnSync } from "node:child_process"
import { LINK } from "../../src/changes/objects.ts"
import { commit } from "../work/kit.ts"
import { BEGUN, desk, NAME } from "./kit.ts"

type Shape = [name: string, make: (root: string) => void, stays: string[], goes: string[]]
const at = (root: string, ...bytes: number[]): Buffer => Buffer.concat([Buffer.from(`${root}/`), Buffer.from(bytes)])
const put = (root: string, p: string, text = "x"): void => {
  fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true })
  fs.writeFileSync(path.join(root, p), text)
}
const link = (root: string, p: string, to: string | Buffer): void => fs.symlinkSync(to, path.join(root, p))
const long = Array.from({ length: 14 }, () => "\u0001".repeat(200)).join("/")

const SHAPES: Shape[] = [
  ["a link to a file outside", (r) => link(r, "lnk", "/etc/passwd"), ["lnk"], []],
  ["a link up and out", (r) => (put(r, "d/a"), link(r, "d/lnk", "../../x")), ["d/lnk"], ["d/a"]],
  ["a link into git's own folder", (r) => link(r, "lnk", ".git/config"), ["lnk"], []],
  ["links that stay: to a file, a folder, nothing, a name that is no word", (r) => (link(r, "l1", "LICENSE"), link(r, "l2", "recordings"), link(r, "l3", "nothing"), link(r, "l4", Buffer.from([0x61, 0xff]))), [], ["l1", "l2", "l3", "l4"]],
  ["a link out in the place of a file", (r) => (fs.rmSync(path.join(r, "LICENSE")), link(r, "LICENSE", "/etc/passwd")), ["LICENSE"], []],
  ["150 links out", (r) => Array.from({ length: 150 }, (_, i) => link(r, `l${i}`, `/etc/${i}`)), Array.from({ length: 100 }, (_, i) => `l${i}`), []],
  ["names that are no words, with line ends and codes for a terminal", (r) => (fs.writeFileSync(at(r, 0x78, 0xff, 0x79), "x"), put(r, "a\nb\tc\u001b[31m\u202e")), [], ["x\\xffy", "a"]],
  ["a path longer than an answer carries, marked, and a link beside it", (r) => (put(r, `${long}/CLAUDE.md`), link(r, `${long}/l`, "/etc")), ["…"], ["long"]],
  ["names git keeps for itself", (r) => (put(r, ".git "), put(r, "git~1"), put(r, ".gi\u200ct"), put(r, "zz")), [".git ", ".gi⟨U+200C⟩t", "git~1"], ["zz"]],
  ["a list of sub-repositories that would run something", (r) => put(r, ".gitmodules", '[submodule "x"]\n\tpath = x\n\turl = -uhttps://x\n'), [".gitmodules"], []],
  ["a sub-repository, one that is none, and one that lies elsewhere", (r) => (fs.cpSync(path.join(r, ".git"), path.join(r, "s1/.git"), { recursive: true }), put(r, "s1/f"), fs.mkdirSync(path.join(r, "s2/.git"), { recursive: true }), put(r, "s2/f"), put(r, "s3/.git", "gitdir: ../elsewhere\n")), ["s1", "s2", "s3"], []],
  ["empty folders and an empty file", (r) => (fs.mkdirSync(path.join(r, "empty/in"), { recursive: true }), put(r, "e", "")), [], ["e"]],
  ["a file larger than any commit of ours holds", (r) => (put(r, "big"), fs.truncateSync(path.join(r, "big"), 3 * 1024 ** 3), put(r, "a")), ["big"], ["a"]],
  ["a file nobody may read, and folders nobody may open or list", (r) => (put(r, "f"), fs.chmodSync(path.join(r, "f"), 0), put(r, "s1/x"), fs.chmodSync(path.join(r, "s1"), 0), put(r, "s2/x"), fs.chmodSync(path.join(r, "s2"), 0o311), put(r, "zz")), ["f", "s1", "s2"], ["zz"]],
  ["a pipe", (r) => (spawnSync("mkfifo", [path.join(r, "p")]), put(r, "a")), [], ["a"]],
  ["a file where a folder was, and a folder where a file was", (r) => (fs.rmSync(path.join(r, "recordings"), { recursive: true }), put(r, "recordings"), fs.rmSync(path.join(r, "LICENSE")), put(r, "LICENSE/x")), [], ["recordings", "LICENSE/x"]],
  ["nothing at all", () => {}, [], []],
]

for (const [name, make, stays, goes] of SHAPES) {
  test(`pushed: ${name}`, { timeout: 60_000 }, async (t) => {
    const d = await desk({ work: (g) => make(g.root) })
    t.after(() => spawnSync("chmod", ["-R", "u+rwx", d.copy.root]))
    const read = await d.read()
    assert.equal(read.incomplete, undefined, JSON.stringify(read.incomplete))
    const p = (await d.ask("sealed.work.proposal")).ok
    assert.ok(p, "it can be proposed")
    const closed: string[] = p.closed
    if (stays[0] === "…") assert.deepEqual([closed.length, closed[0]!.length <= 4096, p.marked.length], [1, true, 1])
    else if (stays.length === 100) assert.ok(closed.length >= 99 && closed.every((x) => /^l\d+$/.test(x)))
    else assert.deepEqual(closed.sort(), [...stays].sort())
    assert.ok(!p.marked.some((x: string) => p.closed.includes(x)))
    assert.equal(p.files > 0, goes.length > 0, `${p.files} files`)
    const wish = { digest: p.digest, placeMark: p.place.mark, branch: "nebrio/x", commits: "one", title: NAME, text: "", leaveOut: [] }
    if (goes.length === 0) {
      const no = await d.ask("sealed.work.push", wish)
      assert.equal(no.refused.cause, "invalid")
      assert.match(no.refused.says, /^There is nothing to push: /)
      if (stays.length > 0 && stays.length < 100) assert.ok(no.refused.says.includes(stays[0]!), no.refused.says)
    } else {
      const { asked, a } = await d.yes("sealed.work.push", wish)
      assert.ok(a.ok, JSON.stringify(a))
      if (stays.length > 0 && stays[0] !== "…") for (const s of stays) assert.ok(/Left out, since (it|they) can't be pushed: /.test(asked.says) && asked.says.includes(s), asked.says)
      const there = Object.keys(d.forge.branches.get("nebrio/x")!.files)
      assert.ok(!there.some((f) => stays.includes(f)), String(there))
    }
    spawnSync("chmod", ["-R", "u+rwx", d.copy.root])
    await d.close()
  })
}

test("pushed: links in its commits: those that stay go as links, one that leads out is left out by name, and with it the commits can't go as they are", { timeout: 60_000 }, async () => {
  const d = await desk({ work: (g) => void commit(g, { ...BEGUN, in: { mode: LINK, data: "LICENSE" }, "a.txt": "a\n", out: { mode: LINK, data: "/etc/passwd" } }, "Links") })
  const p = (await d.ask("sealed.work.proposal")).ok
  assert.deepEqual([p.files, p.marked, p.closed], [2, [], ["out"]])
  const wish = { digest: p.digest, placeMark: p.place.mark, branch: "nebrio/x", title: NAME, text: "", leaveOut: [] }
  const whole = await d.ask("sealed.work.push", { ...wish, commits: "as_they_are" })
  assert.equal(whole.refused.cause, "forbidden")
  const { asked, a } = await d.yes("sealed.work.push", { ...wish, commits: "one" })
  assert.ok(a.ok, JSON.stringify(a))
  assert.match(asked.says, /Left out, since it can't be pushed: out\./)
  const { files } = d.forge.branches.get("nebrio/x")!
  assert.equal(files.in, "120000 LICENSE")
  assert.ok("a.txt" in files && !("out" in files))
  await d.close()
})

for (const [name, make, stays, goes] of SHAPES) {
  test(`brought, on top and as a branch: ${name}`, { timeout: 60_000 }, async (t) => {
    for (const how of ["on_top", "branch"] as const) {
      const d = await desk({ work: (g) => make(g.root) })
      t.after(async () => (spawnSync("chmod", ["-R", "u+rwx", d.copy.root, d.real.root]), await d.close().catch(() => {})))
      const passwd = fs.statSync("/etc/passwd").mtimeMs
      const w = await d.read()
      const wish = { digest: w.digest, realMark: w.real.mark, how: how === "branch" ? { kind: how, name: "nebrio/x" } : { kind: how, leaveOut: [] } }
      let a = await d.ask("sealed.work.bring", wish)
      if (a.refused?.cause === "needs_confirmation") a = await d.ask("sealed.work.bring", { ...wish, confirmed: [a.refused.confirmation.id] })
      if (goes.length === 0) assert.ok(a.refused && a.refused.cause !== "server_broke", JSON.stringify(a))
      else assert.ok(a.ok, `${how}: ${JSON.stringify(a)}`)
      if (stays.length > 0 && stays.length < 100 && stays[0] !== "…" && a.ok) for (const x of stays) assert.ok(a.ok.notBrought.includes(x), `${x}: ${a.ok.notBrought}`)
      const came = fs.readdirSync(d.real.root, { withFileTypes: true, encoding: "buffer" }).filter((e) => e.isSymbolicLink())
      assert.ok(!came.some((e) => fs.readlinkSync(Buffer.concat([Buffer.from(`${d.real.root}/`), e.name as unknown as Buffer])).startsWith("/")), "no link out came")
      assert.equal(fs.statSync("/etc/passwd").mtimeMs, passwd)
      spawnSync("chmod", ["-R", "u+rwx", d.copy.root])
      await d.close()
    }
  })
}

test("a list of sub-repositories that would run something, in a commit: it stays, the rest comes as a branch", { timeout: 60_000 }, async (t) => {
  const bad = '[submodule "x"]\n\tpath = x\n\turl = -uhttps://x\n'
  const d = await desk({ work: (g) => void commit(g, { ...BEGUN, "a.txt": "a\n", ".gitmodules": bad }) })
  t.after(() => d.close().catch(() => {}))
  const w = await d.read()
  const { a } = await d.yes("sealed.work.bring", { digest: w.digest, realMark: w.real.mark, how: { kind: "branch", name: "nebrio/x" } })
  assert.ok(a.ok, JSON.stringify(a))
  assert.deepEqual(a.ok.notBrought, [".gitmodules"])
})
