/**
 * What an agent signs in with is opened by no way: not by a link that passes through its
 * folder, nor where its folder or the file itself really lies when they are links (as keepers of settings files make them).
 */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { Judge } from "../src/judge.ts"
import { bench, listen, type Bench } from "./changes/kit.ts"
import { GitMaker } from "./changes/git-maker.ts"
import { makeWorld } from "./helpers/world.ts"

describe("where an agent's sign-in really lies", { timeout: 120_000 }, () => {
  let b: Bench
  const write = (p: string, s = "SIGN-IN-WORDS\n"): string => {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, s)
    return p
  }
  const judge = (): Judge => new Judge({ home: b.home, settings: () => b.judge.settings, workedIn: () => [], privatePlaces: b.judge.privatePlaces })
  const closed = async (p: string, j = judge(), why = "private_place"): Promise<void> => {
    for (const use of ["download", "view", "web"] as const) assert.deepEqual({ ...(await j.verdict(p, use)) }, { open: false, why }, `${use} ${p}`)
  }
  beforeEach(async () => void (b = await bench()))
  afterEach(() => b.done())

  test("TS-15, CS-40: the agent's folder is a link into the projects: what is there is private under both names, what lies beside it opens", async () => {
    const at = path.join(b.code, "dotfiles/codex")
    write(path.join(at, "auth.json"))
    write(path.join(at, "config.toml"))
    write(path.join(b.code, "dotfiles/readme.md"), "fine\n")
    fs.symlinkSync(at, path.join(b.home, ".codex"))
    await closed(path.join(at, "auth.json"))
    await closed(path.join(at, "config.toml"))
    await closed(path.join(b.home, ".codex/auth.json"))
    assert.equal((await judge().verdict(path.join(b.code, "dotfiles/readme.md"), "view")).open, true)
    assert.equal(judge().projectsProblem(b.code), null, "CS-44: the projects folder stays one")
  })

  test("TS-15: only the file is a link, to one of an ordinary name: that one is private, its neighbours aren't", async () => {
    const real = write(path.join(b.code, "dotfiles/codex-login"))
    write(path.join(b.code, "dotfiles/other"), "fine\n")
    fs.mkdirSync(path.join(b.home, ".codex"))
    fs.symlinkSync(real, path.join(b.home, ".codex/auth.json"))
    await closed(real)
    assert.equal((await judge().verdict(path.join(b.code, "dotfiles/other"), "view")).open, true)
  })

  test("TS-15: a link is judged at each step, not only where it ends", async () => {
    const end = write(path.join(b.code, "notes.txt"), "x\n")
    for (const [i, step] of [".codex/history", ".ssh/config", "code/server.pem"].entries()) {
      fs.mkdirSync(path.dirname(path.join(b.home, step)), { recursive: true })
      fs.symlinkSync(end, path.join(b.home, step))
      fs.symlinkSync(path.join(b.home, step), path.join(b.code, `way${i}`))
      // The last by the name it passes through, the others by the place.
      await closed(path.join(b.code, `way${i}`), judge(), step.endsWith(".pem") ? "telling_name" : "private_place")
    }
    const inside = write(path.join(b.code, "proj/x.ts"), "x\n")
    fs.symlinkSync(path.dirname(inside), path.join(b.home, ".gnupg"))
    fs.symlinkSync(path.join(b.home, ".gnupg"), path.join(b.code, "proj2"))
    assert.deepEqual([judge().folderAccess(path.join(b.code, "proj2")), judge().folderAccess(path.join(b.code, "proj"))], ["closed", "open"])
    fs.symlinkSync(end, path.join(b.code, "plain"))
    assert.equal((await judge().verdict(path.join(b.code, "plain"), "view")).open, true)
    assert.equal((await judge().verdict(end, "view")).open, true)
  })

  test("TS-15, CS-40: Claude Code's `.credentials.json` is closed by its name, wherever a copy of it lies, and so is an `auth.json`, a name of several tools for theirs", async () => {
    await closed(write(path.join(b.code, "backup/.Credentials.json")), judge(), "telling_name")
    await closed(write(path.join(b.code, "app/auth.json"), "{}\n"), judge(), "telling_name")
  })

  test("TS-15: the same judge soon hears of a folder that became a link", async () => {
    const j = judge()
    const f = write(path.join(b.code, "dotfiles/claude/x.json"))
    assert.equal((await j.verdict(f, "view")).open, true)
    fs.symlinkSync(path.dirname(f), path.join(b.home, ".claude"))
    await new Promise((r) => setTimeout(r, 1100))
    await closed(f, j)
  })

  test("TS-15, NS-4: what changed in a repository that holds it: named as closed, never opened, in the folder and in commits", () => {
    const g = GitMaker.init(path.join(b.code, "dotfiles"))
    g.begin({ "codex/auth.json": "OLD-SIGN-IN\n", "codex-login": "OLD-SIGN-IN\n", "a.txt": "a\n" })
    fs.symlinkSync(path.join(g.root, "codex"), path.join(b.home, ".codex"))
    fs.mkdirSync(path.join(b.home, ".claude"))
    fs.symlinkSync(path.join(g.root, "codex-login"), path.join(b.home, ".claude/.credentials.json"))
    write(path.join(g.root, "codex/auth.json"))
    write(path.join(g.root, "codex-login"))
    write(path.join(g.root, "a.txt"), "b\n")
    const h = listen(() => ({
      look: b.look(g.root), diffs: ["codex/auth.json", "codex-login"].flatMap((p) => [b.diff(g.root, p, { kind: "uncommitted" }), b.diff(g.root, p, { kind: "commit", commit: g.headId()! })]),
    }))
    assert.deepEqual(h.value.look.uncommitted!.map((f) => [f.path, f.closed]), [["a.txt", false], ["codex-login", true], ["codex/auth.json", true]])
    assert.deepEqual(h.value.look.commits![0]!.paths, ["a.txt"])
    assert.ok(h.value.diffs.every((d) => d.r === "view" && d.view.kind === "closed"))
    assert.ok(!/SIGN-IN/.test(JSON.stringify(h.value)))
    assert.deepEqual(h.opened.filter((p) => /auth\.json|codex-login/.test(p)), [])
  })

  test("TS-15, CS-42: through the way in: `files.open` and a download of it are refused, a listing shows it locked", async () => {
    const w = await makeWorld()
    try {
      const real = path.join(w.projects, "dotfiles/codex-login")
      write(real)
      const from = path.join(w.home, ".codex/auth.json")
      fs.mkdirSync(path.dirname(from), { recursive: true })
      fs.rmSync(from, { force: true })
      fs.symlinkSync(real, from)
      // Through the agent's folder and out again, to a file that is open by itself.
      fs.symlinkSync(write(path.join(w.projects, "notes.txt"), "x\n"), path.join(w.home, ".codex/notes"))
      fs.symlinkSync(path.join(w.home, ".codex/notes"), path.join(w.projects, "dotfiles/through"))
      const c = await w.live()
      const a = await c.ask("files.open", { path: real })
      assert.equal(a.refused?.cause, "file_refused", JSON.stringify(a))
      const step = path.join(w.projects, "dotfiles/step")
      fs.symlinkSync(from, step)
      assert.equal((await c.ask("files.open", { path: step })).refused?.cause, "file_refused")
      const l = await c.ask("files.list", { path: path.dirname(real), hidden: true, foldersOnly: false })
      assert.ok(l.ok, JSON.stringify(l))
      assert.deepEqual(l.ok.entries.map((e: any) => [e.name, e.access.open, e.access.why]), [["codex-login", false, "kept_shut"], ["step", false, "kept_shut"], ["through", false, "kept_shut"]])
      const d = await w.http("GET", `/v1/files/content?path=${encodeURIComponent(real)}`)
      assert.ok(d.status >= 400 && !String(d.body).includes("SIGN-IN"), String(d.status))
    } finally {
      await w.close()
    }
  })
})
