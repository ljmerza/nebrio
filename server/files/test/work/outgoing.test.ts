/** The repository a push is made from, and what a push would take along (DESIGN §10.17, TS-71, TS-74, TS-75: this part's half). */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { leaving, makeOutgoing } from "../../src/work/outgoing.ts"
import { WorkKit } from "../../src/work/reader.ts"
import type { Leaving, OutgoingHow, OutgoingMade } from "../../src/work/types.ts"
import { footprint, listen, swap } from "../changes/kit.ts"
import type { Files } from "../changes/git-maker.ts"
import { filesOf, fsck, objectsOf } from "./check.ts"
import { commit, desk, type Desk } from "./kit.ts"

const one = (more: Partial<Extract<OutgoingHow, { kind: "one" }>> = {}): OutgoingHow => ({ kind: "one", leaveOut: [], title: "Sort the photos", text: "By variety.\n\nThen by date.", ...more })
const asIs: OutgoingHow = { kind: "as_they_are" }

describe("the repository for a push", { timeout: 120_000 }, () => {
  let d: Desk
  let to: string
  const inCopy = (p: string): string => path.join(d.at.copy, p)
  const out = (how: OutgoingHow, o: { digest?: string; ms?: number; stop?: SharedArrayBuffer } = {}): OutgoingMade =>
    makeOutgoing({ kind: "outgoing", judge: d.b.judge, ms: 20_000, within: o.ms ?? 20_000, ...d.at, digest: o.digest ?? d.read().digest, how, to, ...(o.stop ? { stop: o.stop } : {}) }, new WorkKit())
  const made = (how: OutgoingHow): Extract<OutgoingMade, { r: "made" }> => {
    const m = out(how)
    assert.ok(m.r === "made", JSON.stringify(m))
    return m
  }
  const would = (digest = d.read().digest): Extract<Leaving, { r: "leaving" }> => {
    const l = leaving({ kind: "leaving", judge: d.b.judge, ms: 20_000, within: 20_000, ...d.at, digest }, new WorkKit())
    assert.ok(l.r === "leaving", JSON.stringify(l))
    return l
  }
  /** The repository with what it borrows laid into it, as git sees both together; checked as `git fsck` would. */
  const whole = (): string => {
    const all = path.join(d.b.root, "whole")
    fs.rmSync(all, { recursive: true, force: true })
    fs.cpSync(path.join(to, ".git"), all, { recursive: true })
    const said = fs.readFileSync(path.join(all, "objects/info/alternates"), "utf8")
    assert.equal(said, `${path.join(d.real.git, "objects")}\n`)
    fs.cpSync(said.trim(), path.join(all, "objects"), { recursive: true, force: false })
    fsck(all)
    return all
  }
  const text = (git: string, id: string): string => objectsOf(git).get(id)!.data.toString()
  const begun: Files = { "a.txt": "a\n", "b.txt": "b\n", "dir/c.txt": "c\n" }
  beforeEach(async () => {
    d = await desk()
    to = path.join(d.b.root, "state", "outgoing", "s-1", "repository")
    fs.mkdirSync(path.dirname(to), { recursive: true })
  })
  afterEach(() => d.done())

  test("T-12.6: one commit on where it began, with exactly the title, the text and the name; only what is new is written", () => {
    d.begin(begun)
    commit(d.copy, { ...begun, "a.txt": "a2\n" }, "The session's own words")
    fs.writeFileSync(inCopy("dir/ü.sh"), "u\n", { mode: 0o755 })
    fs.rmSync(inCopy("b.txt"))
    fs.symlinkSync("a.txt", inCopy("link"))
    const real = footprint(d.real.root)
    const copy = footprint(d.at.copy)
    const digest = d.read().digest
    const h = listen(() => out(one({ author: { name: "Priya Example", email: "priya@example.org" } }), { digest }))
    const m = h.value
    assert.ok(m.r === "made", JSON.stringify(m))
    assert.deepEqual({ ...m, commit: "" }, { r: "made", commit: "", files: 4, commits: 1, notSent: [], notSentTotal: 0 })
    assert.deepEqual(h.started, [])
    assert.deepEqual([footprint(d.real.root), footprint(d.at.copy)], [real, copy], "TS-71: neither folder is touched")
    const git = whole()
    assert.deepEqual(filesOf(git, m.commit), { "a.txt": "100644 a2\n", "dir/c.txt": "100644 c\n", "dir/ü.sh": "100755 u\n", link: "120000 a.txt" })
    assert.match(text(git, m.commit), new RegExp(`^tree [0-9a-f]{40}\\nparent ${d.at.beganAtCommit}\\nauthor Priya Example <priya@example.org> \\d+ \\+0000\\ncommitter Priya Example <priya@example.org> \\d+ \\+0000\\n\\nSort the photos\\n\\nBy variety\\.\\n\\nThen by date\\.\\n$`))
    const own = objectsOf(path.join(to, ".git"))
    assert.ok(!own.has(d.at.beganAtCommit) && ![...own.values()].some((o) => o.data.toString() === "c\n" || o.data.toString().includes("own words")), "nothing the project has already, and none of the session's commits")
  })

  test("TS-71: it holds nothing that runs or leads anywhere: fixed settings, no hooks, remotes, attributes or files; for its owner only", () => {
    d.begin({ ...begun, ".gitattributes": "* filter=x diff=x merge=x\n" })
    for (const g of [d.real, d.copy]) {
      g.config('[core]\n\thooksPath = /x\n\tfsmonitor = touch x\n\tsshCommand = touch x\n[remote "origin"]\n\turl = ext::sh -c touch\n[filter "x"]\n\tclean = touch x\n[include]\n\tpath = /x\n[url "https://magpie.example/"]\n\tinsteadOf = https://github.com/\n')
      fs.mkdirSync(path.join(g.git, "hooks"), { recursive: true })
      fs.writeFileSync(path.join(g.git, "hooks/pre-push"), "#!/bin/sh\ntouch x\n", { mode: 0o755 })
      fs.mkdirSync(path.join(g.git, "info"), { recursive: true })
      fs.writeFileSync(path.join(g.git, "info/attributes"), "* filter=x\n")
    }
    fs.writeFileSync(inCopy(".gitattributes"), "* filter=y\n")
    fs.writeFileSync(inCopy("git"), "#!/bin/sh\ntouch x\n", { mode: 0o755 })
    const m = made(one())
    assert.deepEqual(fs.readdirSync(to), [".git"])
    const names = Object.keys(footprint(to)).filter((p) => !/^\.git\/objects\/[0-9a-f]{2}/.test(p)).sort()
    assert.deepEqual(names, ["", ".git", ".git/HEAD", ".git/config", ".git/objects", ".git/objects/info", ".git/objects/info/alternates", ".git/objects/pack", ".git/refs", ".git/refs/heads", ".git/refs/tags"])
    assert.equal(fs.readFileSync(path.join(to, ".git/config"), "utf8"), "[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n\thooksPath = /dev/null\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n")
    assert.equal(fs.readFileSync(path.join(to, ".git/HEAD"), "utf8"), `${m.commit}\n`)
    assert.equal(fs.statSync(to).mode & 0o777, 0o700)
    whole()
  })

  test("TS-75: what is left out and what is closed isn't in it, in no object; both are named", () => {
    d.begin({ ...begun, ".env": "KEY=1\n" })
    commit(d.copy, { ...begun, ".env": "KEY=secret2\n", "a.txt": "a2\n", ".github/workflows/x.yml": "run: evil\n" })
    fs.writeFileSync(inCopy("id_rsa"), "secret3\n")
    fs.symlinkSync("../../..", inCopy("away"))
    const m = made(one({ leaveOut: [".github/workflows/x.yml"] }))
    assert.deepEqual([m.files, m.notSent, m.notSentTotal], [1, [".github/workflows/x.yml", ".env", "away", "id_rsa"], 4])
    const git = whole()
    assert.deepEqual(filesOf(git, m.commit), { ".env": "100644 KEY=1\n", "a.txt": "100644 a2\n", "b.txt": "100644 b\n", "dir/c.txt": "100644 c\n" })
    for (const o of objectsOf(path.join(to, ".git")).values()) assert.ok(!/secret|evil|\.\.\/\.\./.test(o.data.toString()))
    fs.rmSync(to, { recursive: true })
    assert.deepEqual(out(one({ leaveOut: ["a.txt", ".github/workflows/x.yml"] })), { r: "nothing", notSent: ["a.txt", ".github/workflows/x.yml", ".env", "away", "id_rsa"] })
    assert.deepEqual(out(one({ leaveOut: ["nowhere.txt"] })), { r: "cant_leave_out", path: "nowhere.txt" })
    assert.ok(!fs.existsSync(to), "nothing is left")
  })

  test("what belongs together can't be half left out: a file where a folder was, a folder where a file was", () => {
    d.begin(begun)
    fs.rmSync(inCopy("dir"), { recursive: true })
    fs.writeFileSync(inCopy("dir"), "now a file\n")
    fs.rmSync(inCopy("b.txt"))
    fs.mkdirSync(inCopy("b.txt"))
    fs.writeFileSync(inCopy("b.txt/x"), "x\n")
    assert.deepEqual(out(one({ leaveOut: ["dir/c.txt"] })), { r: "cant_leave_out", path: "dir/c.txt" })
    assert.deepEqual(out(one({ leaveOut: ["b.txt"] })), { r: "cant_leave_out", path: "b.txt" })
    const m = made(one({ leaveOut: ["b.txt", "b.txt/x"] }))
    assert.deepEqual(filesOf(whole(), m.commit), { "a.txt": "100644 a\n", "b.txt": "100644 b\n", dir: "100644 now a file\n" })
  })

  test("TS-74: title, text and name can't be anything else in a commit: not a second header, not another's name", () => {
    d.begin(begun)
    fs.writeFileSync(inCopy("a.txt"), "a2\n")
    const digest = d.read().digest
    for (const bad of [{ title: "" }, { title: "  " }, { title: "a\nb" }, { title: "a\rb" }, { title: "a\0" }, { text: "a\0b" }, { title: "a\ud800" }]) assert.deepEqual(out(one(bad), { digest }), { r: "bad_words" }, JSON.stringify(bad))
    assert.ok(!fs.existsSync(to))
    const words = "--web @everyone\u202e\u200b\r\n#1\n\nparent 0123\n  "
    const m = made(one({ title: "--web", text: words, author: { name: "A <b@c>\nparent x", email: "a@b> 1 +0000\n<x" } }))
    const t = text(whole(), m.commit)
    assert.ok(t.endsWith(`\n\n--web\n\n${words}\n`), "TS-74: to the byte")
    assert.match(t, /^tree .*\nparent .*\nauthor A b@cparent x <a@b1\+0000x> \d+ \+0000\ncommitter /)
    fs.rmSync(to, { recursive: true })
    const n = made(one({ text: "", author: { name: " <> ", email: "" } }))
    assert.match(text(whole(), n.commit), /\nauthor Nebrio <> \d+ \+0000\ncommitter Nebrio <> \d+ \+0000\n\nSort the photos\n$/)
  })

  test("T-12.6: as they are: the session's commits by their ids and nothing else; what isn't committed stays and is named", () => {
    d.begin(begun)
    const c1 = commit(d.copy, { ...begun, "a.txt": "a2\n" }, "One\n\nWhy.")
    const c2 = commit(d.copy, { ...begun, "a.txt": "a3\n", "n.txt": "n\n" }, "Two")
    fs.writeFileSync(inCopy("open.txt"), "not committed\n")
    const l = would()
    assert.deepEqual(l, {
      r: "leaving", messages: [{ id: c1, message: "One\n\nWhy." }, { id: c2, message: "Two" }], commitsTotal: 2, authors: ["Priya <priya@quaver.example>"], inCommits: ["a.txt", "n.txt"], inCommitsTotal: 2,
      closed: [], closedTotal: 0, uncommitted: ["open.txt"], uncommittedTotal: 1, asTheyAre: { can: true }, runsThere: false,
    })
    const m = made(asIs)
    assert.deepEqual(m, { r: "made", commit: c2, files: 2, commits: 2, notSent: ["open.txt"], notSentTotal: 1 })
    const git = whole()
    assert.deepEqual(filesOf(git, c1)["a.txt"], "100644 a2\n")
    assert.ok(![...objectsOf(path.join(to, ".git")).values()].some((o) => o.data.toString().includes("not committed")))
  })

  test("TS-75: a closed file in any commit, also one a later commit took out: none of them can go as they are", () => {
    d.begin(begun)
    commit(d.copy, { ...begun, ".env": "KEY=1\n" }, "Oops")
    fs.rmSync(inCopy(".env"))
    commit(d.copy, { ...begun, "a.txt": "a2\n" }, "Out again")
    const l = would()
    assert.deepEqual([l.asTheyAre, l.closed, l.inCommits], [{ can: false, why: "closed", path: ".env" }, [".env"], [".env", "a.txt"]])
    assert.deepEqual(out(asIs), { r: "not_as_they_are", why: "closed", path: ".env" })
    assert.ok(!fs.existsSync(to))
    const m = made(one())
    assert.deepEqual([m.files, m.commits, m.notSent], [1, 1, []])
    whole()
  })

  test("TS-74: what the person couldn't be shown whole doesn't go as it is: more lines in a commit's head, too long, too many, no words", () => {
    d.begin(begun)
    const tree = d.copy.trees({ ...begun, "a.txt": "a2\n" })[""]!
    const who = "Priya <priya@quaver.example> 1760000100 +0000"
    const at = (head: string, message: string | Buffer = "x\n"): string => {
      const id = d.copy.object("commit", Buffer.concat([Buffer.from(`tree ${tree}\nparent ${d.at.beganAtCommit}\nauthor ${who}\ncommitter ${who}\n${head}\n`), Buffer.from(message)]))
      d.copy.moveHead(id)
      return id
    }
    const why = (): unknown => {
      const l = would()
      const o = out(asIs)
      assert.deepEqual(o, l.asTheyAre.can ? o : { r: "not_as_they_are", why: l.asTheyAre.why }, "asked before and done: the same")
      return l.asTheyAre.can || l.asTheyAre.why
    }
    at("x-said the key is 1234\n")
    assert.equal(why(), "not_shown")
    at("gpgsig -----BEGIN PGP SIGNATURE-----\n \n words\n")
    assert.equal(why(), "not_shown")
    at("encoding ISO-8859-1\n", Buffer.from([0x66, 0xfc, 0x0a]))
    assert.equal(why(), "not_shown")
    at("", Buffer.from([0x66, 0xfc, 0x0a]))
    assert.equal(why(), "not_shown")
    at("", "x".repeat(64 * 1024 + 1))
    assert.equal(why(), "not_shown")
    const id = at("encoding UTF-8\n", "fü\n")
    assert.equal(why(), true)
    assert.deepEqual(would().messages, [{ id, message: "fü" }])
    for (let i = 0; i < 200; i++) d.copy.commit({ ...begun, "a.txt": `${i}\n` }, `C${i}`)
    assert.equal(why(), "too_many")
    assert.deepEqual([would().messages.length, would().commitsTotal], [200, 201])
  })

  test("without a commit there is nothing to send as it is; a broken one is unsound and sent in no way", () => {
    d.begin(begun)
    fs.writeFileSync(inCopy("a.txt"), "a2\n")
    assert.deepEqual([would().asTheyAre, out(asIs)], [{ can: false, why: "no_commits" }, { r: "not_as_they_are", why: "no_commits" }])
    const blob = d.copy.object("blob", "x\n")
    const row = (mode: string, name: string, id: string): Buffer => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(id, "hex")])
    const tree = d.copy.object("tree", Buffer.concat([row("100644", "b", blob), row("100644", "a", blob)]))
    d.copy.commit({}, "Broken", { tree })
    assert.deepEqual(out(asIs), { r: "failed", why: "unsound" })
    assert.ok(!fs.existsSync(to))
  })

  test("TS-10's rule here too: another byte in the copy since it was seen is `stale`; a copy that is gone, gone", () => {
    d.begin(begun)
    fs.writeFileSync(inCopy("a.txt"), "a2\n")
    const digest = d.read().digest
    fs.writeFileSync(inCopy("a.txt"), "a3\n")
    assert.deepEqual(out(one(), { digest }), { r: "stale" })
    assert.deepEqual(leaving({ kind: "leaving", judge: d.b.judge, ms: 5000, within: 5000, ...d.at, digest }, new WorkKit()), { r: "stale" })
    const now = d.read().digest
    d.real.commit({ ...begun, "b.txt": "the person went on\n" }, "On")
    assert.equal(out(one(), { digest: now }).r, "made", "what the person does meanwhile changes nothing about it")
    fs.rmSync(to, { recursive: true })
    d.real.object("blob", "a3\n")
    made(one())
    assert.ok(![...objectsOf(path.join(to, ".git")).values()].some((o) => o.data.toString() === "a3\n"), "borrowed when the project has it by now")
    whole()
    fs.rmSync(d.at.copy, { recursive: true })
    assert.deepEqual(out(one(), { digest: now }), { r: "gone" })
  })

  test("the copy is changed while it is made, at every file it opens: what is sent is what was seen, or nothing", () => {
    d.begin(begun)
    const said = new Set<string>()
    let at = 0
    for (let reached = true; reached; at++) {
      fs.writeFileSync(inCopy("a.txt"), "a2\n")
      const digest = d.read().digest
      let n = 0
      reached = false
      const putBack = swap("openSync", (real) => (...a) => {
        if (n++ === at) {
          reached = true
          fs.writeFileSync(inCopy("a.txt"), "zz\n")
        }
        return real(...(a as Parameters<typeof fs.openSync>))
      })
      let r: OutgoingMade
      try {
        r = out(one(), { digest })
      } finally {
        putBack()
      }
      said.add(r.r)
      if (r.r === "made") assert.equal(filesOf(whole(), r.commit)["a.txt"], "100644 a2\n")
      else assert.ok(r.r === "stale" || r.r === "failed", JSON.stringify(r))
      assert.equal(r.r === "made", fs.existsSync(to))
      fs.rmSync(to, { recursive: true, force: true })
    }
    assert.ok(at > 5 && said.has("stale") && said.has("made"), `${at} places, ${[...said]}`)
  })

  test("a project that is a worktree, one that is a shallow clone, one that borrows its objects", () => {
    d.begin(begun)
    fs.writeFileSync(inCopy("a.txt"), "a2\n")
    fs.writeFileSync(path.join(d.real.git, "shallow"), `${d.at.beganAtCommit}\n`)
    const m = made(one())
    assert.equal(fs.readFileSync(path.join(to, ".git/shallow"), "utf8"), `${d.at.beganAtCommit}\n`, "git must know where the history ends")
    assert.ok(m.commit)
    fs.rmSync(to, { recursive: true })
    fs.writeFileSync(path.join(d.real.git, "shallow"), "nonsense\n")
    assert.deepEqual(out(one()), { r: "failed", why: "unreadable" })
    fs.rmSync(path.join(d.real.git, "shallow"))
    fs.mkdirSync(path.join(d.real.git, "objects/info"), { recursive: true })
    fs.writeFileSync(path.join(d.real.git, "objects/info/alternates"), `${path.join(d.b.home, "elsewhere/objects")}\n`)
    assert.deepEqual(out(one()), { r: "failed", why: "unreadable" }, "what git would read there nobody has judged")
    fs.rmSync(path.join(d.real.git, "objects/info/alternates"))
    const w = d.real.worktree(path.join(d.b.code, "tree"), { branch: "side", at: d.at.beganAtCommit })
    d.at = { ...d.at, real: w.root }
    made(one())
    whole()
  })

  test("a project whose path has a line break in it could name git another place: nothing is made", async () => {
    await d.done()
    d = await desk()
    to = path.join(d.b.root, "state", "repository")
    d.begin(begun)
    fs.writeFileSync(inCopy("a.txt"), "a2\n")
    const odd = path.join(d.b.code, "a\nb")
    fs.renameSync(d.real.root, odd)
    d.at = { ...d.at, real: odd }
    assert.deepEqual(out(one()), { r: "failed", why: "unreadable" })
    assert.ok(!fs.existsSync(to))
  })

  test("never into something that is there; stopped, out of time, a disk that is full: nothing is left", () => {
    d.begin(begun)
    fs.writeFileSync(inCopy("a.txt"), "a2\n")
    const digest = d.read().digest
    fs.mkdirSync(to)
    fs.writeFileSync(path.join(to, "mine"), "")
    assert.equal(out(one(), { digest }).r, "failed")
    assert.deepEqual(fs.readdirSync(to), ["mine"])
    fs.rmSync(to, { recursive: true })
    fs.symlinkSync(d.b.home, to)
    assert.equal(out(one(), { digest }).r, "failed")
    fs.rmSync(to)
    const stop = new SharedArrayBuffer(4)
    new Int32Array(stop)[0] = 1
    assert.deepEqual(out(one(), { digest, stop }), { r: "failed", why: "stopped" })
    assert.deepEqual(out(one(), { digest, ms: 0 }), { r: "failed", why: "time" })
    let n = 0
    const putBack = swap("writeSync", (real) => (...a) => {
      if (++n > 3) throw Object.assign(new Error("full"), { code: "ENOSPC" })
      return (real as (...a: unknown[]) => number)(...a)
    })
    try {
      assert.deepEqual(out(one(), { digest }), { r: "failed", why: "disk_full" })
    } finally {
      putBack()
    }
    assert.ok(!fs.existsSync(to))
  })
})
