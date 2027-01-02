/** A commit on a copy has the person's name and address, read as data from their git settings. */
import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { SESSION, SESSION2, World } from "./helpers/world.ts"
import { lay } from "../../box/test/helpers/repo.ts"
import { nobody, personByGit, personOf } from "../../box/src/git-person.ts"
import { readGitConfig } from "../../box/src/gitconfig.ts"
import { SCRATCH } from "../../box/test/helpers/work.ts"

const KEYS = ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]
/** Starts on a copy, ends, goes back into it: gives what the agent's own start carries, only names among the arguments, the words beside them. */
async function given(t: TestContext, prepare: (w: World) => void): Promise<{ env: Record<string, string>; args: string[]; w: World; copy: string }> {
  const w = await World.make(t)
  prepare(w)
  const { folder } = await w.begin({ onCopy: true })
  await w.end()
  const p = await w.back(SESSION)
  assert.ok(p.ok, JSON.stringify(p))
  return { ...p.terminal, w, copy: folder }
}

test("a session on a copy is given the person's name and address as author and committer, and never a signing key", { timeout: 60_000 }, async (t) => {
  const { env, args, copy, w } = await given(t, (w) => {
    lay(w.home, { ".gitconfig": "[user]\n\tname = Priya Raman\n\temail = priya@example.org\n\tsigningkey = ABCDEF99\n[commit]\n\tgpgsign = true\n[credential]\n\thelper = store\n" })
  })
  assert.deepEqual(KEYS.map((k) => env[k]), ["Priya Raman", "priya@example.org", "Priya Raman", "priya@example.org"])
  for (const k of KEYS) assert.ok(args.includes(k), k)
  assert.ok(!args.join(" ").includes("Priya"), "not to be read from the list of processes")
  const everything = JSON.stringify([env, args, w.docker.calls]) + fs.readFileSync(path.join(copy, ".git/config"), "utf8")
  assert.ok(!everything.includes("ABCDEF99") && !everything.includes("gpgsign") && !everything.includes("[credential]") && !everything.includes("helper = store"))
})

test("the project's own settings go before the person's; with none at all it is a plain made-up name", { timeout: 60_000 }, async (t) => {
  const a = await given(t, (w) => {
    lay(w.home, { ".gitconfig": "[user]\n\tname = Priya\n\temail = priya@example.org\n" })
    fs.appendFileSync(path.join(w.folder, ".git/config"), "[user]\n\temail = priya@work.example\n")
  })
  assert.deepEqual([a.env.GIT_AUTHOR_NAME, a.env.GIT_AUTHOR_EMAIL], ["Priya", "priya@work.example"])
  const b = await given(t, () => {})
  assert.deepEqual([b.env.GIT_AUTHOR_NAME, b.env.GIT_AUTHOR_EMAIL], [nobody.name, nobody.email])
  assert.match(nobody.email, /\.invalid$/)
})

test("read as git reads them: include, includeIf by folder and branch, author before user, quotes and comments; nothing hidden gets in", (t) => {
  const tests = path.join(SCRATCH)
  fs.mkdirSync(tests, { recursive: true })
  const dir = fs.mkdtempSync(path.join(tests, "person-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const home = path.join(dir, "home")
  const real = path.join(home, "work", "orchard")
  const put = (files: Record<string, string>): void => lay(home, files)
  const who = () => personOf(real, { home, system: path.join(dir, "none") })
  put({ "work/orchard/.git/HEAD": "ref: refs/heads/feature/x\n", "work/orchard/.git/config": "[core]\n\tbare = false\n" })
  assert.deepEqual(who(), nobody)
  put({ ".config/git/config": "[user]\n name = First\n email = first@example.org\n" })
  assert.deepEqual(who(), { name: "First", email: "first@example.org" })
  put({ ".gitconfig": '[user]\n\tname = "Second # one" ; said\n[includeIf "gitdir:~/work/"]\n\tpath = .git-work\n[includeIf "gitdir:~/play/"]\n\tpath = .git-play\n[includeIf "gitdir/i:WORK/**"]\n\tpath = none-there\n', ".git-work": "[user]\n\temail = second@work.example\n", ".git-play": "[user]\n\temail = play@example.org\n" })
  assert.deepEqual(who(), { name: "Second # one", email: "second@work.example" })
  put({ ".git-work": '[user]\n\temail = second@work.example\n[includeIf "onbranch:feature/"]\n\tpath = deeper\n[includeIf "onbranch:main"]\n\tpath = .git-play\n', deeper: "[author]\n\tname = Third\n[include]\n\tpath = deeper\n" })
  assert.deepEqual(who(), { name: "Third", email: "second@work.example" })
  put({ deeper: '[author]\n\tname = "Th<ird>\\nx\u202e"\n\temail = "a b@c"\n' })
  assert.deepEqual(who(), { name: "Thirdx", email: "ab@c" })
  // A pipe where a file should be keeps nobody waiting, and what isn't settings names nobody.
  put({ ".gitconfig": "\0\0[[[", ".config/git/config": "[user\nname=x" })
  assert.deepEqual(who(), nobody)
})

test("git's settings as data: sections, lines that go on, escapes; what is broken ends it", () => {
  const v = (s: string) => readGitConfig(s).map((x) => [x.section, x.sub, x.key, x.value])
  assert.deepEqual(v('[a "B \\"c"] K = one \\\n two  # x\n[x.Y]\n flag\n z = "q \\t" r ;\n'), [["a", 'B "c', "k", "one  two"], ["x", "y", "flag", null], ["x", "y", "z", "q \t r"]])
  assert.deepEqual(v("[a]\nk = 1\nbad key = 2\nl = 3\n"), [["a", "", "k", "1"]])
  assert.deepEqual(v('[a]\nk = "open\n'), [])
})

test("TS-110: git is asked for the real folder, with nothing of the server's; the name is cleaned, and stands in no log, message, argument or file", { timeout: 60_000 }, async (t) => {
  const asked: { cwd: string; env: Record<string, string> }[] = []
  const w = await World.make(t, { extra: { git: async (_args, o) => {
    asked.push(o)
    return "user.name\nPriya <x>\u202e\nNair\0author.name\n\0user.email\npriya@home.example\0"
  } } })
  for (const o of [{}, { sessionId: SESSION2, onCopy: true }]) {
    const { terminal, sessionId } = await w.begin(o)
    assert.deepEqual(KEYS.map((k) => terminal.env[k]), ["Priya xNair", "priya@home.example", "Priya xNair", "priya@home.example"])
    assert.ok(!terminal.args.some((a) => /Nair|priya@home/.test(a)))
    await w.end(sessionId)
  }
  for (const a of asked) {
    assert.equal(a.cwd, w.folder)
    assert.deepEqual(Object.keys(a.env).filter((k) => k.startsWith("GIT_") && k !== "GIT_TERMINAL_PROMPT" && k !== "GIT_OPTIONAL_LOCKS"), [])
  }
  const said = JSON.stringify([w.events, [...w.parts], w.docker.calls, w.problems, w.owner]) + w.stateText()
  assert.ok(!/Nair|priya@home/.test(said))
})

test("TS-110: where git can't be asked its settings are read as data; where it names nobody, nobody is named", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const by = (text: string | null) => personByGit(w.folder, { home: w.home, git: async () => text })
  assert.deepEqual(await by(""), nobody)
  fs.writeFileSync(path.join(w.home, ".gitconfig"), "[user]\n\tname = From The File\n\temail = f@x.example\n")
  assert.deepEqual(await by(null), { name: "From The File", email: "f@x.example" })
})
