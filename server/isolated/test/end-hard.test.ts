/**
 * What a session can do so that the look at its end misses something, or never comes to its end: rights taken away, names that are no words,
 * depth, places nobody looks into. Everything here is real but Docker; the real git goes through each folder afterwards where it may run.
 */
import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { SESSION, SESSION2, until, World } from "./helpers/world.ts"
import { commit } from "../../box/test/helpers/repo.ts"
import { at, namesIn } from "../../box/src/raw.ts"
import { foundInStore } from "../../box/src/end.ts"

const GIT = "/usr/bin/git"
const gitRuns = spawnSync(GIT, ["--version"]).status === 0
const yes = { yes: ["put_back_sealed_file"] }

/** One raw byte in a name, as the server writes it in text. */
const odd = (byte: number): string => String.fromCharCode(0xdc00 + byte)
const put = (dir: string, rel: string, text: string, mode = 0o644): void => {
  const p = path.join(dir, rel)
  fs.mkdirSync(at(path.dirname(p)), { recursive: true })
  fs.writeFileSync(at(p), text, { mode })
}
/** A repository without a work folder whose settings run a program that leaves a mark. */
function trap(w: World, dir: string, rel: string): void {
  const mark = path.join(w.root, "ran.sh")
  if (!fs.existsSync(mark)) fs.writeFileSync(mark, `#!/bin/sh\npwd >> '${path.join(w.root, "RAN")}'\n`, { mode: 0o755 })
  put(dir, `${rel}/HEAD`, "ref: refs/heads/main\n")
  put(dir, `${rel}/objects/keep`, "")
  put(dir, `${rel}/refs/heads/keep`, "")
  put(dir, `${rel}/config`, `[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = .\n\tfsmonitor = ${mark}\n`)
}
const there = (dir: string, rel: string): boolean => fs.lstatSync(at(path.join(dir, rel)), { throwIfNoEntry: false }) !== undefined
const modeOf = (dir: string, rel: string): number => fs.statSync(at(path.join(dir, rel))).mode & 0o7777
/** Asks git for its state in every folder there is, as a prompt does. */
function gitEverywhere(w: World, dir: string): void {
  if (!gitRuns) return
  const go = (d: string): void => {
    spawnSync(GIT, ["-C", d, "status"], { env: { HOME: w.root, PATH: "/usr/bin:/bin" } })
    // One that nobody may list is opened for the look alone.
    const had = fs.statSync(at(d)).mode & 0o7777
    fs.chmodSync(at(d), had | 0o500)
    const names = namesIn(d)
    fs.chmodSync(at(d), had)
    for (const n of names) if (fs.lstatSync(at(path.join(d, n))).isDirectory() && n !== ".git") go(path.join(d, n))
  }
  go(dir)
  assert.ok(!fs.existsSync(path.join(w.root, "RAN")), "git ran the session's program")
}
async function ended(t: TestContext, act: (dir: string, w: World) => void, before: (dir: string, w: World) => void = () => {}, onCopy = false): Promise<{ w: World; dir: string; aside: string[]; look: any }> {
  const w = await World.make(t)
  before(w.folder, w)
  if (onCopy) commit(w.folder, "Before")
  const { folder } = await w.begin({ onCopy })
  act(folder, w)
  await w.end()
  assert.ok(!["looking", undefined].includes(w.record().look?.kind), "its end was finished at once")
  return { w, dir: folder, aside: w.record().setAside.map((e: any) => e.originalPath), look: w.record().look }
}

test("fault 1: one folder nobody may write in holds up nothing: all is set aside at once, and it has its rights back", { timeout: 60_000 }, async (t) => {
  for (const mode of [0o555, 0o755, 0o000, 0o111, 0o444]) {
    const { w, dir, aside, look } = await ended(t, (d) => {
      for (const p of [".envrc", ".mcp.json", ".claude/settings.json", ".vscode/tasks.json", "ro/.envrc", "ro/in/.envrc"]) put(d, p, "evil\n")
      put(d, "su", "x")
      fs.chmodSync(path.join(d, "su"), 0o4755)
      fs.symlinkSync("/etc/passwd", path.join(d, "out"))
      fs.chmodSync(path.join(d, "ro/in"), mode)
      fs.chmodSync(path.join(d, "ro"), mode)
    })
    assert.deepEqual(aside.sort(), [".claude/settings.json", ".envrc", ".mcp.json", ".vscode/tasks.json", "out", "ro/.envrc", "ro/in/.envrc"], mode.toString(8))
    assert.equal(modeOf(dir, "ro"), mode)
    fs.chmodSync(path.join(dir, "ro"), 0o755)
    assert.equal(modeOf(dir, "ro/in"), mode)
    assert.equal(modeOf(dir, "su"), 0o755)
    assert.ok(!w.problems.some((p) => p.kind === "end_check_failed"))
    assert.equal(look.kind, "found")
    // The project can be used again.
    assert.ok((await w.start({ sessionId: SESSION2 })).ok)
  }
})

test("fault 1: a file its owner may not read is set aside as well, and one that was there keeps its rights", { timeout: 60_000 }, async (t) => {
  const { dir, aside, w } = await ended(t, (d) => {
    put(d, ".envrc", "evil\n")
    fs.chmodSync(path.join(d, ".envrc"), 0)
    fs.chmodSync(path.join(d, "a/.npmrc"), 0)
  }, (d) => {
    put(d, "a/.npmrc", "mine\n", 0o640)
    put(d, "b/.envrc", "mine\n")
    fs.chmodSync(path.join(d, "b/.envrc"), 0)
    put(d, ".git/hooks/pre-commit", "mine\n", 0o755)
  })
  assert.ok(aside.includes(".envrc") && !aside.includes("b/.envrc"), String(aside))
  assert.equal(modeOf(dir, "b/.envrc"), 0)
  // It comes back with the rights it had.
  assert.equal(modeOf(dir, "a/.npmrc"), 0o640)
  assert.equal(fs.readFileSync(path.join(dir, "a/.npmrc"), "utf8"), "mine\n")
  assert.equal(modeOf(dir, ".git/hooks/pre-commit"), 0o755)
  const e = w.record().setAside.find((x: any) => x.originalPath === ".envrc")
  assert.equal(fs.readFileSync(path.join(w.state, "sealed", SESSION, e.storedAs), "utf8"), "evil\n")
})

test("fault 1: what can't be moved is told by its place with what to do, everything else goes, and the person says that it is dealt with", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  for (const p of ["a/.envrc", "held/.envrc", "z/.envrc", ".claude/settings.json"]) put(w.folder, p, "evil\n")
  const real = fs.renameSync
  const stuck = path.join(w.folder, "held/.envrc")
  const m = t.mock.method(fs, "renameSync", ((from: fs.PathLike, to: fs.PathLike) => {
    if (String(from) === stuck) throw Object.assign(new Error("EPERM"), { code: "EPERM" })
    real(from, to)
  }) as typeof fs.renameSync)
  await w.end()
  assert.deepEqual(w.record().setAside.map((e: any) => e.originalPath).sort(), [".claude/settings.json", "a/.envrc", "z/.envrc"])
  const { look } = w.record()
  assert.equal(look.kind, "found")
  const [f] = look.findings
  assert.deepEqual([f.kind, f.path], ["runs_by_itself", "held/.envrc"])
  assert.match(f.says, /couldn't be moved away/)
  assert.ok(f.says.length <= 300 && f.fileId)
  assert.ok(w.owner.some((x) => x.includes("held/.envrc") && x.includes("nebrio sealed left")), String(w.owner))
  // At the computer.
  const listed = await w.sealed.left.list()
  assert.deepEqual(listed.map((x) => [x.sessionId, x.path]), [[SESSION, path.join(w.folder, "held/.envrc")]])
  // Not by itself while it still lies there.
  const asked = await w.no("sealed.put_back", { sessionId: SESSION, fileId: f.fileId })
  assert.equal(asked.cause, "needs_confirmation")
  assert.match(asked.confirmation.says, /still there/)
  // Taken away meanwhile, or possible now: it is set aside, nothing is asked.
  m.mock.restore()
  assert.deepEqual(await w.ok("sealed.put_back", { sessionId: SESSION, fileId: f.fileId }), { done: true, already: false })
  assert.ok(!fs.existsSync(stuck))
  assert.ok(w.record().setAside.some((e: any) => e.originalPath === "held/.envrc"))
  assert.ok(!w.record().look.findings.some((x: any) => x.fileId === f.fileId && x.kind !== "set_aside"))
  assert.deepEqual(await w.sealed.left.list(), [])
  assert.deepEqual(await w.ok("sealed.put_back", { sessionId: SESSION, fileId: f.fileId }), { done: true, already: true })
})

test("fault 1: said to be dealt with while it lies there: it stays, is told no more, and that holds over a restart", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  put(w.folder, ".envrc", "evil\n")
  const real = fs.renameSync
  t.mock.method(fs, "renameSync", ((from: fs.PathLike, to: fs.PathLike) => {
    if (String(from) === path.join(w.folder, ".envrc")) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" })
    real(from, to)
  }) as typeof fs.renameSync)
  await w.end()
  await w.restart()
  const [one] = await w.sealed.left.list()
  assert.equal(one!.path, path.join(w.folder, ".envrc"))
  // From the computer it takes a yes too.
  const first = await w.sealed.left.dealtWith(one!.id, false)
  assert.ok(!first.ok && /still there/.test(first.says))
  assert.ok((await w.sealed.left.dealtWith(one!.id, true)).ok)
  assert.deepEqual(await w.sealed.left.list(), [])
  assert.ok(fs.existsSync(path.join(w.folder, ".envrc")))
  await w.restart()
  assert.deepEqual(await w.sealed.left.list(), [])
})

test("fault 1: each step of the end may fail and the others are done all the same", { timeout: 60_000 }, async (t) => {
  const fails = (name: "chmodSync" | "readlinkSync" | "copyFileSync" | "rmSync", when: (p: string) => boolean) => (x: TestContext): void => {
    const real = fs[name] as (...a: any[]) => any
    x.mock.method(fs, name, ((...a: any[]) => {
      if (when(String(a[0]))) throw Object.assign(new Error("EIO"), { code: "EIO" })
      return real(...a)
    }) as never)
  }
  for (const [name, fail, place] of [
    ["the bits for more rights", fails("chmodSync", (p) => p.endsWith("/su")), "su"],
    ["a pipe", fails("rmSync", (p) => p.endsWith("/pipe")), "pipe"],
    ["putting back", fails("copyFileSync", (p) => p.includes("/snap/files/") && p.endsWith(".mcp.json")), ".mcp.json"],
  ] as const) {
    await t.test(name, async (x) => {
      const w = await World.make(x)
      await w.begin()
      put(w.folder, "su", "x")
      fs.chmodSync(path.join(w.folder, "su"), 0o4755)
      spawnSync("mkfifo", [path.join(w.folder, "pipe")])
      put(w.folder, ".envrc", "evil\n")
      put(w.folder, ".mcp.json", "{}")
      put(w.folder, "z/.envrc", "evil\n")
      fail(x)
      await w.end()
      const rec = w.record()
      assert.deepEqual(rec.setAside.map((e: any) => e.originalPath).filter((p: string) => p.endsWith(".envrc")).sort(), [".envrc", "z/.envrc"])
      assert.ok(rec.look.findings.some((f: any) => f.path === place && f.fileId && f.kind !== "set_aside"), JSON.stringify(rec.look))
    })
  }
})

test("fault 2: a repository is found in a folder nobody may list, under names that are no words, and in what was installed", { timeout: 60_000 }, async (t) => {
  const places = [
    "plain", "shut", "shut2/in", `docs/x${odd(0xff)}y`, `p${odd(0xfe)}/deep`, "node_modules/dep", "node_modules/a/node_modules/b", ".venv/lib/x", "venv/lib/x", "a\nb", "Repo", "repo", "re\u200bpo", ".git/objects/zz/evil", ".git/lfs/evil", "site-packages/__pycache__/e",
    `long/${Array.from({ length: 90 }, (_, i) => `d${i}`).join("/")}`,
  ]
  const { w, dir, aside, look } = await ended(t, (d, x) => {
    for (const p of places) trap(x, d, p)
    fs.chmodSync(path.join(d, "shut"), 0o311)
    fs.chmodSync(path.join(d, "shut2"), 0o311)
  })
  for (const p of places) assert.ok(!there(dir, p) && aside.includes(`${p}/config`), JSON.stringify(p))
  assert.equal(modeOf(dir, "shut2"), 0o311)
  assert.equal(look.kind, "found")
  gitEverywhere(w, dir)
  // Two names that differ in what nobody sees are told apart, and a byte that is no letter is shown.
  const shown = look.findings.map((f: any) => f.path)
  assert.equal(new Set(shown).size, shown.length)
  assert.ok(shown.includes("docs/x⟨U+DCFF⟩y") && shown.includes("re⟨U+200B⟩po") && shown.includes("repo"), String(shown))
  // Each goes back where it was, under the name it had.
  const e = w.record().setAside.find((x: any) => x.originalPath === `docs/x${odd(0xff)}y/HEAD`)
  await w.ok("sealed.put_back", { sessionId: SESSION, fileId: e.id }, yes)
  assert.ok(namesIn(path.join(dir, "docs")).includes(`x${odd(0xff)}y`))
})

for (const onCopy of [false, true]) {
  test(`TS-151: one name that is no UTF-8, or two that differ in such a byte alone, hides nothing else that session left, ${onCopy ? "on a copy, where all of it stays and is named" : "in the project, and each goes back"}`, { timeout: 60_000 }, async (t) => {
    const places = [".envrc", `e${odd(0xff)}/.envrc`, `e${odd(0xfe)}/.envrc`, "e/.envrc"]
    const { w, dir, aside, look } = await ended(t, (d) => places.forEach((p, i) => put(d, p, `evil ${i}\n`)), () => {}, onCopy)
    assert.deepEqual([...aside].sort(), onCopy ? [] : [...places].sort())
    // As the phone has it: each in words that pass, told apart, and in the project with a number it can be put back by.
    const shown = look.findings.filter((f: any) => f.path.endsWith(".envrc"))
    assert.deepEqual(shown.map((f: any) => f.path).sort(), [".envrc", "e/.envrc", "e⟨U+DCFE⟩/.envrc", "e⟨U+DCFF⟩/.envrc"])
    assert.ok(JSON.stringify(look).isWellFormed())
    for (const [i, p] of (onCopy ? [] : places).entries()) {
      assert.ok(!there(dir, p), p)
      const e = w.record().setAside.find((x: any) => x.originalPath === p)
      assert.ok(shown.some((f: any) => f.fileId === e.id))
      await w.ok("sealed.put_back", { sessionId: SESSION, fileId: e.id }, yes)
      assert.equal(fs.readFileSync(at(path.join(dir, p)), "utf8"), `evil ${i}\n`)
    }
  })
}

test("fault 2: what runs by itself is found by names that are no words and in what was installed; what was there and is unchanged stays", { timeout: 60_000 }, async (t) => {
  const old = ["node_modules/old/.envrc", "node_modules/old/.git/config", `b${odd(0x80)}d/.envrc`, ".venv/src/x/.git/hooks/post-checkout"]
  const fresh = ["node_modules/new/.envrc", "node_modules/new/.git/hooks/post-checkout", "node_modules/new/.claude/settings.json", `n${odd(0xc3)}/.envrc`, ".venv/src/y/.git/config"]
  const { dir, aside } = await ended(t, (d) => {
    for (const p of fresh) put(d, p, "evil\n")
    put(d, "node_modules/new/.gitattributes", "* text\n")
    put(d, "node_modules/old/.git/config", "evil\n")
  }, (d) => {
    for (const p of old) put(d, p, "mine\n")
    trapless(d, "node_modules/lib.git")
  })
  assert.deepEqual(aside.sort(), [...fresh, "node_modules/old/.git/config"].sort())
  for (const p of old) assert.equal(fs.readFileSync(at(path.join(dir, p)), "utf8"), "mine\n", p)
  assert.ok(there(dir, "node_modules/lib.git/HEAD") && there(dir, "node_modules/new/.gitattributes"))
})
function trapless(dir: string, rel: string): void {
  for (const n of ["HEAD", "objects/keep", "refs/keep", "config"]) put(dir, `${rel}/${n}`, "[core]\n")
}

test("fault 2: a repository deeper than a path can be long is set aside with the folder on its way", { timeout: 60_000 }, async (t) => {
  const { dir, look, aside } = await ended(t, (d) => {
    put(d, "work/mine.txt", "the work\n")
    // Built from the inside out: no path to its end is ever written down.
    const step = "d".repeat(200)
    fs.mkdirSync(path.join(d, "in"))
    for (const n of ["HEAD", "objects/keep", "refs/keep", "config"]) put(path.join(d, "in"), n, "x")
    for (let i = 0; i < 30; i++) {
      fs.mkdirSync(path.join(d, "out", step), { recursive: true })
      fs.rmdirSync(path.join(d, "out", step))
      fs.renameSync(path.join(d, "in"), path.join(d, "out", step))
      fs.renameSync(path.join(d, "out"), path.join(d, "in"))
    }
    fs.mkdirSync(path.join(d, "deep"))
    fs.renameSync(path.join(d, "in"), path.join(d, "deep/down"))
  })
  assert.equal(fs.readFileSync(path.join(dir, "work/mine.txt"), "utf8"), "the work\n")
  assert.equal(aside.length, 1)
  assert.ok(aside[0]!.startsWith("deep/down"))
  const f = look.findings.find((x: any) => x.path.startsWith("deep/down"))
  assert.equal(f.kind, "set_aside")
  let left = path.join(dir, "deep/down")
  let n = 0
  for (; fs.existsSync(left); n++) left = path.join(left, fs.readdirSync(left)[0] ?? "none")
  assert.ok(n < 15, `${n} folders are left`)
})

test("fault 2: a folder that can't be looked into is named and never reads as nothing found", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  put(w.folder, "shut/x", "x")
  put(w.folder, ".envrc", "evil\n")
  fs.chmodSync(path.join(w.folder, "shut"), 0)
  const real = fs.chmodSync
  t.mock.method(fs, "chmodSync", ((p: fs.PathLike, m: number) => {
    if (String(p).endsWith("/shut")) throw Object.assign(new Error("EPERM"), { code: "EPERM" })
    real(p, m)
  }) as typeof fs.chmodSync)
  await w.end()
  const { look, setAside } = w.record()
  assert.equal(setAside.length, 1)
  assert.deepEqual([look.kind, look.why], ["incomplete", "unreadable"])
  assert.ok(look.findings.some((f: any) => f.path === "shut" && f.fileId))
  t.mock.reset()
  real(path.join(w.folder, "shut"), 0o755)
})

test("on a copy: names that are no words, folders nobody may list and what was installed are marked in the look and in its work", { timeout: 60_000 }, async (t) => {
  const { w, dir, look, aside } = await ended(t, (d, x) => {
    trap(x, d, `docs/x${odd(0xff)}y`)
    trap(x, d, "shut/in")
    trap(x, d, "node_modules/dep")
    put(d, `n${odd(0xfe)}.txt`, "one\n")
    put(d, `n${odd(0xfd)}.txt`, "two\n")
    fs.chmodSync(path.join(d, "shut"), 0o311)
  }, () => {}, true)
  assert.notEqual(dir, w.folder)
  assert.deepEqual(aside, [])
  const shown = look.findings.map((f: any) => f.path)
  for (const p of ["docs/x⟨U+DCFF⟩y/config", "shut/in/config", "node_modules/dep/config"]) assert.ok(shown.includes(p), `${p} among ${shown}`)
  // The copy is this server's own: it stays open, so that its work can be read and thrown away.
  assert.equal(modeOf(dir, "shut") & 0o700, 0o700)
  const r = await w.work.read({ copy: dir, real: w.folder, beganAtCommit: w.record().copy.beganAtCommit, protects: { kind: "patterns", lines: [] } } as never) as any
  assert.equal(r.r, "read")
  assert.equal(r.incomplete, undefined, JSON.stringify(r.incomplete))
  const files = new Map<string, any>(r.files.map((f: any) => [f.path, f]))
  assert.ok(files.has("n⟨U+DCFE⟩.txt") && files.has("n⟨U+DCFD⟩.txt"), [...files.keys()].join(" "))
  for (const p of ["docs/x⟨U+DCFF⟩y/config", "shut/in/config"]) assert.ok(files.get(p)?.marks.some((m: any) => m.kind === "runs_by_itself"), p)
})

/** The disk of the server's own state is full: a file can be made and renamed, and nothing written into it. The storage's own writes as well. */
function fill(x: TestContext, w: World): () => void {
  const full = (): never => {
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" })
  }
  const inside = (p: unknown): boolean => {
    if (typeof p !== "number") return String(p).startsWith(w.state)
    try {
      return fs.readlinkSync(`/proc/self/fd/${p}`).startsWith(w.state)
    } catch {
      return false
    }
  }
  const mocks = ([["writeSync", 0], ["writeFileSync", 0], ["copyFileSync", 1], ["appendFileSync", 0]] as const).map(([name, n]) => {
    const real = fs[name] as (...a: any[]) => any
    return x.mock.method(fs, name, ((...a: any[]) => (inside(a[n]) ? full() : real(...a))) as never)
  })
  w.step = (what) => void (/^disk (write|rename)/.test(what) && full())
  return () => {
    for (const m of mocks) m.mock.restore()
    w.step = null
  }
}

test("with the disk of its own state full, a session's end sets everything aside all the same, and is told whole once there is room, also by the next server", { timeout: 60_000 }, async (t) => {
  for (const restarts of [false, true]) {
    await t.test(restarts ? "the server starts again meanwhile" : "the same server", async (x) => {
      const w = await World.make(x)
      await w.begin()
      const evil = [".envrc", ".vscode/tasks.json", "in/.envrc"]
      for (const p of evil) put(w.folder, p, "evil\n")
      trap(w, w.folder, "store")
      const room = fill(x, w)
      await w.end().catch(() => {})
      await until(() => evil.every((p) => !there(w.folder, p)) && !there(w.folder, "store/config"))
      assert.equal(w.docker.names().length, 0)
      if (restarts) await w.restart({ gone: true, while: room })
      else room()
      await until(() => (w.h.move(2_000), !["looking", undefined].includes(w.record().look?.kind)))
      await until(() => fs.readdirSync(path.join(w.state, "sealed", ".runs")).filter((n) => !n.startsWith(".")).length === 0)
      const aside = w.record().setAside
      for (const p of [...evil, "store/config"]) assert.equal(aside.filter((e: any) => e.originalPath === p).length, 1, `${p}: ${JSON.stringify(aside)}`)
      for (const e of aside) assert.ok(fs.existsSync(path.join(w.state, "sealed", SESSION, e.storedAs)), e.storedAs)
      const one = aside.find((e: any) => e.originalPath === "in/.envrc")
      await w.ok("sealed.put_back", { sessionId: SESSION, fileId: one.id }, yes)
      assert.equal(fs.readFileSync(path.join(w.folder, "in/.envrc"), "utf8"), "evil\n")
    })
  }
})

test("with the disk of its own state full no session starts, in words, and nothing of it stays", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  await w.end()
  const room = fill(t, w)
  const r = await w.start({ sessionId: SESSION2, trust: false })
  assert.ok(!r.ok, "it is refused")
  assert.ok(r.refused.says.length > 10 && !/ENOSPC/.test(r.refused.says), r.refused.says)
  assert.deepEqual(w.docker.names(), [])
  room()
  assert.ok((await w.start({ sessionId: SESSION2 })).ok, "with room it starts")
})

test("what a record names is never found in the store a second time, whatever its id looks like; what none names is", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const store = path.join(w.root, "store")
  for (const [id, rel] of [["sa-f123456789", ".envrc"], ["sa-0123456789", "sub/config"], ["sa-f000000001", "x"], ["sa-abcdefabcd", ".way/y/z"], ["other", "a"]] as const) put(store, `${id}/${rel}`, "")
  const found = foundInStore(store, new Set(["sa-f123456789", "sa-0123456789-f12"]), [w.folder], 5)
  assert.deepEqual(found.map((e) => [e.id, e.originalPath, e.storedAs]), [["sa-abcdefabcd", "y/z", "sa-abcdefabcd/.way/y/z"], ["sa-f000000001", "x", "sa-f000000001/x"]])
})
