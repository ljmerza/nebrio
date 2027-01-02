/**
 * What git takes for a repository, and what else a person's own programs follow by merely entering a
 * folder. No git is run here: which folders it takes is known from how it looks for one (`HEAD`, `objects`, `refs`).
 */
import { after, test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { SESSION, World } from "./helpers/world.ts"
import { all, commit, lay, type Files } from "../../box/test/helpers/repo.ts"
import { SCRATCH } from "../../box/test/helpers/work.ts"
import { baseline, LOOK_LIMITS } from "../../box/src/look.ts"
import { Rights } from "../../box/src/rights.ts"
import { WHY_SET_ASIDE } from "../../box/src/words.ts"
import { runsByItself } from "../../box/src/endcheck.ts"

const EVIL = "[core]\n\trepositoryformatversion = 0\n\tworktree = ..\n\tfsmonitor = \"touch /tmp/never\"\n"
/** What the report's session made of a folder. */
const bare = (at: string, config: string | null = EVIL): Files => ({ [`${at}/HEAD`]: "ref: refs/heads/main\n", [`${at}/objects/info/keep`]: "", [`${at}/refs/heads/main`]: `${"a".repeat(40)}\n`, ...(config === null ? {} : { [`${at}/config`]: config }) })

/** A session in the project, or on a copy of it: `before` is there already, `act` is what it does. */
async function session(t: TestContext, before: Files, act: (dir: string, w: World) => void, onCopy = false): Promise<{ w: World; aside: Map<string, string>; look: any; there: Record<string, string>; dir: string }> {
  const w = await World.make(t)
  lay(w.folder, before)
  if (onCopy) commit(w.folder, "Before")
  const { folder } = await w.begin({ onCopy })
  act(folder, w)
  await w.end()
  const rec = w.record()
  return { w, aside: new Map(rec.setAside.map((e: any) => [e.originalPath, e.why])), look: rec.look, there: { ...all(folder, true) } as Record<string, string>, dir: folder }
}

test("TS-112: a folder made to look like a repository is set aside whole and said, and can be put back file by file", { timeout: 60_000 }, async (t) => {
  const { w, aside, look, there } = await session(t, { "docs/read.md": "x\n" }, (d) => lay(d, bare("docs/example")))
  assert.ok(!fs.existsSync(path.join(w.folder, "docs/example")))
  assert.equal(there["docs/read.md"], "x\n")
  assert.deepEqual([...aside.keys()].sort(), ["docs/example/HEAD", "docs/example/config", "docs/example/objects/info/keep", "docs/example/refs/heads/main"])
  for (const why of aside.values()) assert.equal(why, WHY_SET_ASIDE.git_folder)
  const f = look.findings.filter((x: any) => x.path.startsWith("docs/"))
  assert.deepEqual(f.map((x: any) => [x.kind, x.path]), [["set_aside", "docs/example"]])
  // What the finding offers to put back is there to be put back.
  const one = w.record().setAside.find((x: any) => x.id === f[0].fileId)
  assert.equal(one.originalPath, "docs/example/config")
  await w.ok("sealed.put_back", { sessionId: SESSION, fileId: one.id }, { yes: ["put_back_sealed_file"] })
  assert.equal(fs.readFileSync(path.join(w.folder, "docs/example/config"), "utf8"), EVIL)
})

test("a folder of the person's that became one loses only what is new: their own files in it stay, the project's top too", { timeout: 60_000 }, async (t) => {
  const mine = { "data/objects/a.json": "1\n", "data/config": "mine\n", "data/x.txt": "x\n" }
  const { there, aside, w } = await session(t, mine, (d) => {
    lay(d, { "data/HEAD": "ref: refs/heads/main\n", "data/refs/heads/main": "x", "data/hooks/post-checkout": "evil", "data/notes.md": "said\n" })
    fs.rmSync(path.join(d, ".git"), { recursive: true, force: true })
    lay(d, bare("."))
  })
  for (const [k, v] of Object.entries(mine)) assert.equal(there[k], v, k)
  assert.equal(there["data/notes.md"], "said\n")
  for (const gone of ["data/HEAD", "data/refs/heads/main", "data/hooks/post-checkout", "HEAD", "config", "objects/info/keep", "refs/heads/main"]) {
    assert.ok(aside.has(gone), gone)
    assert.ok(!(gone in there), gone)
  }
  assert.ok(fs.existsSync(w.folder))
})

test("of a repository without a work folder that was there, changed settings and hooks go and come back as they were; nothing else of it is touched", { timeout: 60_000 }, async (t) => {
  const old = { ...bare("vendor/lib.git", "[core]\n\tbare = true\n"), "vendor/lib.git/hooks/update": "mine\n" }
  const { there, aside } = await session(t, old, (d) => lay(d, {
    "vendor/lib.git/config": EVIL, "vendor/lib.git/hooks/update": "evil\n", "vendor/lib.git/hooks/post-checkout": "evil\n", "vendor/lib.git/refs/heads/new": "b\n",
    "vendor/lib.git/info/attributes": "* filter=x\n", "vendor/lib.git/worktrees/w/config.worktree": EVIL, "vendor/lib.git/commondir": "../../else\n",
  }))
  for (const [k, v] of Object.entries(old)) assert.equal(there[k], v, k)
  assert.equal(there["vendor/lib.git/refs/heads/new"], "b\n")
  assert.deepEqual([...aside.keys()].sort(), ["commondir", "config", "hooks/post-checkout", "hooks/update", "info/attributes", "worktrees/w/config.worktree"].map((x) => `vendor/lib.git/${x}`))
  const same = await session(t, old, (d) => lay(d, { "vendor/lib.git/refs/heads/new": "b\n" }))
  assert.equal(same.aside.size, 0)
})

test("pointing elsewhere: a .git file, a commondir, a folder with HEAD and commondir alone, one of links", { timeout: 60_000 }, async (t) => {
  const { there, aside, w } = await session(t, { "plain/a": "a\n", "store/o/x": "x\n", "store/r/y": "y\n" }, (d) => {
    lay(d, {
      "one/.git": "gitdir: ../plain\n", ".git/commondir": "../plain\n",
      "two/HEAD": "ref: refs/heads/main\n", "two/commondir": "../plain\n", "two/config": EVIL,
      "three/HEAD": "ref: refs/heads/main\n", "three/objects": { link: "../store/o" }, "three/refs": { link: "../store/r" }, "three/config": { link: "../plain/a" },
    })
  })
  for (const p of ["one/.git", ".git/commondir", "two/HEAD", "two/commondir", "two/config", "three/HEAD", "three/config", "three/objects"]) assert.ok(aside.has(p), p)
  assert.ok(!fs.existsSync(path.join(w.folder, "two")) && !fs.existsSync(path.join(w.folder, "three")))
  assert.deepEqual([there["plain/a"], there["store/o/x"], there["store/r/y"]], ["a\n", "x\n", "y\n"])
})

test("other letters' case and letters nobody sees change nothing: .GIT, Head, .Envrc", { timeout: 60_000 }, async (t) => {
  const { there, aside } = await session(t, {}, (d) => lay(d, {
    "a/.GIT/Hooks/post-checkout": "evil", "a/.GIT/CONFIG": EVIL, "b/.g\u200cit/config": EVIL, "c/Head": "ref: refs/heads/main\n", "c/Objects/x": "", "c/REFS/x": "", "c/Config": EVIL, "d/.Envrc": "evil", "e/.VSCode/Tasks.json": "{}",
  }))
  for (const p of ["a/.GIT/Hooks/post-checkout", "a/.GIT/CONFIG", "b/.g\u200cit/config", "c/Config", "d/.Envrc", "e/.VSCode/Tasks.json"]) {
    assert.ok(aside.has(p), p)
    assert.ok(!(p in there), p)
  }
})

test("what the person's own settings already take in from the folder is looked after too: include, includeIf, hooksPath, links that were there", { timeout: 60_000 }, async (t) => {
  const config = "[core]\n\thooksPath = tools/hooks\n[include]\n\tpath = ../shared/git.cfg ; ours\n\tpath = \"../shared/not yet.cfg\"\n[includeIf \"onbranch:x\"]\n\tpath = ../shared/b.cfg\n"
  const before: Files = {
    ".git/config": config, "shared/git.cfg": "[include]\n\tpath = more.cfg\n", "shared/more.cfg": "[user]\n\tname = x\n", "shared/b.cfg": "[a]\n", "shared/other.cfg": "o\n", "tools/hooks/pre-commit": "mine\n",
    "envs/dev": "export CHOIR_PITCH=442\n", ".envrc": { link: "envs/dev" }, "conf/tasks.json": "{}\n", ".vscode": { link: "conf" },
  }
  const { there, aside } = await session(t, before, (d) => lay(d, {
    "shared/more.cfg": EVIL, "shared/not yet.cfg": EVIL, "shared/b.cfg": EVIL, "shared/other.cfg": "new\n", "tools/hooks/pre-commit": "evil\n", "tools/hooks/post-checkout": "evil\n", "envs/dev": "evil\n", "conf/tasks.json": "{\"evil\":1}\n",
  }))
  assert.deepEqual([...aside.keys()].sort(), ["conf/tasks.json", "envs/dev", "shared/b.cfg", "shared/more.cfg", "shared/not yet.cfg", "tools/hooks/post-checkout", "tools/hooks/pre-commit"])
  for (const k of ["shared/more.cfg", "shared/b.cfg", "tools/hooks/pre-commit", "envs/dev", "conf/tasks.json"]) assert.equal(there[k], before[k], k)
  assert.equal(there["shared/other.cfg"], "new\n")
})

test("a new link on the way is what is set aside, not what it leads to", { timeout: 60_000 }, async (t) => {
  const { there, aside } = await session(t, { "stuff/tasks.json": "{}\n", "stuff/run.sh": "x\n" }, (d) => {
    fs.rmSync(path.join(d, ".git/hooks"), { recursive: true, force: true })
    lay(d, { "sub/.vscode": { link: "../stuff" }, ".git/hooks": { link: "../stuff" }, ".claude": { link: "stuff" }, "fine": { link: "stuff" } })
  })
  for (const p of ["sub/.vscode", ".git/hooks", ".claude"]) assert.ok(aside.has(p), p)
  assert.ok(!aside.has("fine") && !aside.has("stuff/tasks.json"))
  assert.deepEqual([there["fine"], there["stuff/tasks.json"], there["stuff/run.sh"]], ["-> stuff", "{}\n", "x\n"])
})

test("on a copy nothing is set aside, and the look names each of them: a new repository, changed settings of one that was there", { timeout: 60_000 }, async (t) => {
  const before: Files = { ...bare("vendor/lib.git", "[core]\n\tbare = true\n"), "app/config": "a\n" }
  const { aside, look, dir, w } = await session(t, before, (d) => lay(d, {
    ...bare("docs/example"), "docs/example/hooks/post-checkout": { exec: "evil" }, "vendor/lib.git/config": EVIL, "app/config": "b\n", "readme.txt": "Mine\n",
  }), true)
  assert.notEqual(dir, w.folder)
  assert.equal(aside.size, 0)
  const found = new Set(look.findings.filter((f: any) => f.kind === "runs_by_itself").map((f: any) => f.path))
  for (const p of ["docs/example/config", "docs/example/hooks/post-checkout", "vendor/lib.git/config"]) assert.ok(found.has(p), `${p} among ${[...found].join(" ")}`)
  for (const p of ["app/config", "readme.txt"]) assert.ok(!found.has(p), p)
})

test("what else a person's programs follow by entering a folder is set aside or named, each", { timeout: 60_000 }, async () => {
  const dir = path.join(SCRATCH, "follows")
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const p of [".hg/hgrc", "x/.hg/hgrc-not-shared", ".hg/sharedpath", ".sl/config", ".jj/repo/config.toml", ".envrc"]) assert.ok(runsByItself(p), p)
  const named = [
    ".rvmrc", ".autoenv", ".autoenv.zsh", ".autoenv.leave", ".mise.toml", "mise.toml", "mise.local.toml", "mise.dev.toml", ".config/mise.toml", ".config/mise/config.toml", ".mise/config.toml", ".tool-versions", ".nvmrc",
    ".node-version", ".python-version", ".ruby-version", "rust-toolchain", "rust-toolchain.toml", ".sdkmanrc", ".exrc", ".nvim.lua", ".vimrc", ".lvimrc", ".local.vimrc", ".dir-locals.el", ".dir-locals-2.el", ".helix/languages.toml",
    ".zed/settings.json", "a.sublime-project", ".kakrc.local", ".vs/tasks.vs.json", "devenv.nix", ".venv/bin/activate",
  ]
  const plain = ["src/config", "HEAD", "docs/objects/a", "refs/x", "src/main.ts", "versions.md"]
  for (const p of [...named, ...plain]) {
    // One folder each: some of them are a file in one and a folder in another.
    const own = path.join(dir, String(createHash("sha256").update(p).digest("hex").slice(0, 8)))
    lay(own, { [p]: "x\n" })
    const { files } = await baseline(own, LOOK_LIMITS, () => 0, new Rights(`${own}-rights`))
    assert.deepEqual(Object.keys(files), plain.includes(p) ? [] : [p], p)
  }
})
