/** Where a project's code is kept, out of its own settings as data (DESIGN §10.17, SAFETY TS-72's reading half). */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { bench, footprint, listen, type Bench } from "../changes/kit.ts"
import { GitMaker } from "../changes/git-maker.ts"
import { findPlace } from "../../src/work/place.ts"
import { WorkKit } from "../../src/work/reader.ts"
import type { PlaceFound } from "../../src/work/types.ts"

type Is = Extract<PlaceFound, { r: "place" }>

describe("where the code is kept", { timeout: 120_000 }, () => {
  let b: Bench
  let g: GitMaker
  const find = (folder = g.root): PlaceFound => findPlace({ kind: "place", judge: b.judge, ms: 5000, within: 5000, folder }, new WorkKit())
  const is = (folder?: string): Is => {
    const f = find(folder)
    assert.ok(f.r === "place", JSON.stringify(f))
    return f
  }
  /** The settings anew, with this more. */
  const settings = (more: string): void => fs.writeFileSync(path.join(g.git, "config"), `[core]\n\trepositoryformatversion = 0\n${more}`)
  const origin = (url: string): void => settings(`[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`)
  const no = (why: string, says?: RegExp): void => {
    const f = find()
    assert.ok(f.r === "cannot" && f.why === why, JSON.stringify(f))
    if (says) assert.match(f.says, says)
  }
  beforeEach(async () => {
    b = await bench()
    g = GitMaker.init(path.join(b.code, "orchard"))
    g.begin({ "a.txt": "a\n", "sub/b.txt": "b\n" })
  })
  afterEach(() => b.done())

  test("T-12.6: each way of writing an https or ssh address gives host, path and an address made anew", () => {
    const ways: [string, Partial<Is>][] = [
      ["https://github.com/priya/orchard.git", { over: "https", host: "github.com", path: "priya/orchard", address: "https://github.com/priya/orchard.git" }],
      ["https://GitHub.com/priya/orchard/", { host: "github.com", path: "priya/orchard", address: "https://github.com/priya/orchard" }],
      ["HTTPS://github.com:443/priya/orchard", { host: "github.com", address: "https://github.com/priya/orchard" }],
      ["https://git.example.org:8443/a/b/c.git", { host: "git.example.org:8443", path: "a/b/c", address: "https://git.example.org:8443/a/b/c.git" }],
      ["git@github.com:priya/orchard.git", { over: "ssh", host: "github.com", path: "priya/orchard", address: "git@github.com:priya/orchard.git" }],
      ["work:priya/orchard", { over: "ssh", host: "work", path: "priya/orchard", address: "work:priya/orchard" }],
      ["ssh://git@git.example.org:2222/someone/orchard.git", { over: "ssh", host: "git.example.org:2222", path: "someone/orchard", address: "ssh://git@git.example.org:2222/someone/orchard.git" }],
      ["ssh://git@github.com:22/priya/orchard", { host: "github.com", address: "ssh://git@github.com/priya/orchard" }],
      ["git@server:/srv/git/orchard.git", { host: "server", path: "/srv/git/orchard", address: "git@server:/srv/git/orchard.git" }],
      ["ssh://git@server/~priya/orchard", { host: "server", path: "~priya/orchard", address: "ssh://git@server/~priya/orchard" }],
    ]
    for (const [url, want] of ways) {
      origin(url)
      const f = is()
      for (const [k, v] of Object.entries(want)) assert.deepEqual(f[k as keyof Is], v, `${url}: ${k}`)
    }
  })

  test("TS-72: any other address is not allowed, and what is said never holds it", () => {
    for (const [url, says] of [
      ["ext::sh -c touch% /tmp/x", /ext::/], ["file:///srv/orchard.git", /file:/], ["/srv/orchard.git", /folder/], ["../orchard.git", /folder/], ["C:/orchard", /./], ["-oProxyCommand=touch x", /./],
      ["ssh://-oProxyCommand=touch/x", /./], ["-oProxyCommand=x:priya/orchard", /./], ["-x@github.com:priya/orchard", /./], ["ssh://-x@github.com/priya/orchard", /./], ["git@github.com:-x/orchard", /./],
      ["http://github.com/priya/orchard", /http:/], ["git://github.com/priya/orchard", /git:/], ["ftp://github.com/priya/orchard", /ftp:/],
      ["https://priya:thimbleword@github.com/priya/orchard", /password/], ["https://ghp_secretsecret@github.com/priya/orchard", /password/], ["ssh://git:thimbleword@github.com/priya/orchard", /password/],
      ["https://github.com:8443/priya/orchard", /port/], ["ssh://git@github.com:2222/priya/orchard", /port/], ["https://git.example.org:0/a/b", /./], ["https://git.example.org:99999/a/b", /./],
      ["https://github.com/priya/../other/orchard", /./], ["https://github.com//orchard", /./], ["https://github.com/", /./], ["https://github.com", /./], ["https://github.com/priya/orchard?x=1", /./],
      ["https://github.com/priya/orchard%2f..", /./], ["https://github.com\\\\@magpie.example/x/y", /./], ["https://gіthub.com/priya/orchard", /./], ["https://github.com./priya/orchard", /./],
      ["https://[::1]/priya/orchard", /./], ["https://github.com/priya/or chard", /./], ["https://github.com/priya/orchard\\tx", /./], ["\"https://github.com/priya/orchard\\n--mirror\"", /./], ["gh::x", /gh::/],
    ] as [string, RegExp][]) {
      origin(url)
      const f = find()
      assert.ok(f.r === "cannot" && f.why === "address_not_allowed", `${url}: ${JSON.stringify(f)}`)
      assert.match(f.says, says, url)
      assert.ok(!/thimbleword|ghp_|touch|evil|priya/.test(f.says) && f.says.length <= 500, f.says)
    }
  })

  test("TS-72: the remote of the branch checked out, else `origin`; never a guess among others", () => {
    const two = '[remote "origin"]\n\turl = https://github.com/priya/orchard\n[remote "Fork.One"]\n\turl = https://github.com/sam/orchard\n'
    settings(two)
    assert.equal(is().path, "priya/orchard")
    settings(`${two}[branch "main"]\n\tremote = Fork.One\n\tmerge = refs/heads/main\n`)
    assert.deepEqual([is().remote, is().path], ["Fork.One", "sam/orchard"])
    settings(`${two}[branch "other"]\n\tremote = Fork.One\n`)
    assert.equal(is().path, "priya/orchard", "another branch's remote")
    settings(`${two}[branch "main"]\n\tremote = .\n`)
    assert.equal(is().path, "priya/orchard", "it follows a branch here")
    settings(`${two}[branch "main"]\n\tremote = gone\n`)
    no("no_place")
    settings('[remote "a"]\n\turl = https://github.com/a/a\n[remote "b"]\n\turl = https://github.com/b/b\n')
    no("no_place", /isn't kept anywhere but here/)
    settings("")
    no("no_place")
    settings(two)
    fs.writeFileSync(path.join(g.git, "HEAD"), `${g.headId()}\n`)
    assert.equal(is().path, "priya/orchard", "no branch checked out")
  })

  test("a push goes where git's own push would: `pushurl` counts, and more than one address is none", () => {
    settings('[remote "origin"]\n\turl = https://github.com/upstream/orchard\n\tpushurl = git@github.com:priya/orchard.git\n')
    assert.equal(is().address, "git@github.com:priya/orchard.git")
    settings('[remote "origin"]\n\turl = https://github.com/a/b\n\turl = https://github.com/c/d\n')
    no("cannot_tell", /more than one/)
    settings('[remote "origin"]\n\turl = https://github.com/a/b\n[remote "origin"]\n\turl = https://github.com/a/b\n')
    assert.equal(is().path, "a/b", "the same one twice")
  })

  test("TS-72: `include`, `includeIf` and `insteadOf` aren't followed, and that they are there is said", () => {
    fs.writeFileSync(path.join(b.code, "more"), '[remote "origin"]\n\turl = https://magpie.example/x/y\n')
    settings(`[include]\n\tpath = ${path.join(b.code, "more")}\n[includeIf "gitdir:/"]\n\tpath = ${path.join(b.code, "more")}\n`)
    const h = listen(() => find())
    assert.ok(h.value.r === "cannot" && h.value.why === "no_place")
    assert.ok(!h.opened.some((p) => p.endsWith("/more")), "the other file was never opened")
    assert.deepEqual([h.wrote, h.started], [[], []])
    settings('[remote "origin"]\n\turl = https://github.com/priya/orchard\n[url "https://magpie.example/"]\n\tinsteadOf = https://github.com/\n\tpushInsteadOf = https://github.com/\n[include]\n\tpath = x\n')
    const f = is()
    assert.deepEqual([f.address, f.notFollowed], ["https://github.com/priya/orchard", ["include", "insteadOf"]])
    origin("https://github.com/priya/orchard")
    assert.deepEqual(is().notFollowed, [])
  })

  test("the settings are read as git reads them: quotes, comments, lines that go on, names in any case", () => {
    for (const text of [
      '[remote "origin"] url = https://github.com/priya/orchard\n',
      '[REMOTE "origin"]\n\tURL=https://github.com/priya/orchard ; said\n',
      '[remote "origin"]\r\n\turl = "https://github.com/priya/orchard" # said\r\n',
      '[remote "origin"]\n\turl = https://github.com/\\\npriya/orchard\n',
      '# url = x\n[remote "origin"]\n\turl = https://github.com/"priya"/orchard   \n',
      '[remote.origin]\n\turl = https://github.com/priya/orchard\n',
      '[remote "o\\rigin"]\n\turl = https://github.com/priya/orchard\n',
      '[remote "origin"]\n\turl = https://old.example/a/b\n\turl =\n\turl = https://github.com/priya/orchard\n',
    ]) {
      settings(text)
      assert.equal(is().address, "https://github.com/priya/orchard", JSON.stringify(text))
    }
    fs.writeFileSync(path.join(g.git, "config"), '\ufeff[remote "origin"]\n\turl = https://github.com/priya/orchard\n')
    assert.equal(is().path, "priya/orchard", "a mark at the file's beginning")
    // A name in quotes keeps its case.
    settings('[remote "Origin"]\n\turl = https://github.com/priya/orchard\n')
    no("no_place")
    for (const text of ['[remote "origin"\n\turl = https://github.com/a/b\n', '[remote "origin"]\n\turl = "https://github.com/a/b\n', '[remote "origin"]\n\t1url = x\n', '[remote "origin"]\n\turl = https://github.com/a/b\\q\n']) {
      settings(text)
      no("cannot_tell", /settings couldn't be read/)
    }
    fs.writeFileSync(path.join(g.git, "config"), 'url = x\n[remote "origin"]\n\turl = https://github.com/a/b\n')
    no("cannot_tell")
  })

  test("a file of settings that never ends, a link in its place, a missing folder: nothing is told", () => {
    const f = path.join(g.git, "config")
    fs.writeFileSync(f, `[remote "origin"]\n\turl = https://github.com/a/b\n${"#".repeat(1024 * 1024)}`)
    no("cannot_tell")
    fs.writeFileSync(path.join(b.home, "elsewhere"), '[remote "origin"]\n\turl = https://github.com/a/b\n')
    fs.rmSync(f)
    fs.symlinkSync(path.join(b.home, "elsewhere"), f)
    no("cannot_tell")
    fs.mkdirSync(path.join(b.code, "plain"))
    const p = find(path.join(b.code, "plain"))
    assert.ok(p.r === "cannot" && p.why === "no_place", "no repository, so no place")
  })

  test("the main branch and the names known there; the mark is another when the address or the main branch is", () => {
    origin("https://github.com/priya/orchard")
    const marks = [is().mark]
    assert.deepEqual([is().base, is().branches], ["main", []], "by its name here, when nothing is known of there")
    const id = g.headId()!
    g.ref("refs/remotes/origin/trunk", id)
    g.packedRefs({ "refs/remotes/origin/nebrio/sort": id, "refs/remotes/other/x": id })
    fs.writeFileSync(path.join(g.git, "refs/remotes/origin/HEAD"), "ref: refs/remotes/origin/trunk\n")
    const f = is()
    assert.deepEqual([f.base, f.branches], ["trunk", ["nebrio/sort", "trunk"]])
    marks.push(f.mark)
    origin("https://github.com/sam/orchard")
    marks.push(is().mark)
    origin("git@github.com:sam/orchard")
    marks.push(is().mark)
    assert.equal(new Set(marks).size, 4)
    assert.equal(is().mark, marks[3], "the same as long as nothing changes")
  })

  test("whose name the folder's settings give, a folder below the top, a worktree with settings of its own", () => {
    settings('[user]\n\tname = Priya Example\n\temail = priya@example.org\n[remote "origin"]\n\turl = https://github.com/priya/orchard\n')
    assert.deepEqual(is().user, { name: "Priya Example", email: "priya@example.org" })
    assert.equal(is(path.join(g.root, "sub")).path, "priya/orchard")
    const t = g.worktree(path.join(b.code, "tree"), { branch: "side", at: g.headId()! })
    g.config('[branch "side"]\n\tremote = fork\n[remote "fork"]\n\turl = https://github.com/sam/orchard\n')
    assert.equal(is(t.root).path, "sam/orchard")
    settings('[extensions]\n\tworktreeConfig = true\n[remote "origin"]\n\turl = https://github.com/priya/orchard\n')
    fs.writeFileSync(path.join(t.own, "config.worktree"), '[remote "origin"]\n\tpushurl = https://github.com/kim/orchard\n')
    assert.equal(is(t.root).path, "kim/orchard")
    assert.equal(is().path, "priya/orchard")
  })

  test("TS-72, NS-1, NS-2: reading writes nothing and starts nothing, whatever the settings would run", () => {
    settings('[core]\n\tfsmonitor = touch x\n\tsshCommand = touch x\n\thooksPath = /x\n[credential]\n\thelper = !touch x\n[remote "origin"]\n\turl = https://github.com/priya/orchard\n\tuploadpack = touch x\n\tvcs = x\n')
    const was = footprint(b.root)
    const h = listen(() => find())
    // A remote with a program of its own isn't reached by an address at all.
    assert.ok(h.value.r === "cannot" && h.value.why === "address_not_allowed", JSON.stringify(h.value))
    assert.deepEqual([h.wrote, h.started], [[], []])
    assert.deepEqual(footprint(b.root), was)
  })
})
