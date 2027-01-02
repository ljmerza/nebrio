/**
 * folders.suggest and folders.create_project (PROTOCOL §6.7, needs 1.17, CS-39, CS-40, CS-47, CS-48) through the given
 * way in and live core, and the matching on its own.
 */
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { Folders, nearness, repositoryName } from "../src/folders.ts"
import { Judge } from "../src/judge.ts"
import { realFs } from "../src/ports.ts"
import { makeWorld, scratch, removeScratch, type World, type LiveClient } from "./helpers/world.ts"

describe("names and repositories", { timeout: 120_000 }, () => {
  test("a remote's address without who or how", () => {
    const orchard = "github.com/priya/orchard"
    const rows: [string, string | undefined][] = [
      ["git@github.com:priya/orchard.git", orchard], ["github.com:/priya/orchard/", orchard], ["https://priya:tok3n@GitHub.com/priya/orchard.git/", orchard],
      ["ssh://git@gitlab.example.com:2222/team/app", "gitlab.example.com:2222/team/app"], ["https://quaver.example/choir/Old%20Songs", "quaver.example/choir/Old%20Songs"],
      ["../orchard", undefined], ["/srv/git/orchard.git", undefined], ["file:///srv/git/orchard.git", undefined], ["C:\\git\\orchard", undefined], ["", undefined], [`quaver.example:${"a".repeat(300)}`, undefined],
    ]
    for (const [address, name] of rows) assert.equal(repositoryName(address), name, address)
  })

  test("typing narrows and forgives one slip", () => {
    const near = (name: string, typed: string) => nearness({ name, path: `/h/code/${name}` }, typed)
    assert.deepEqual(["", "orch", "hard", "code/o", "ocd"].map((t) => near("orchard", t)), [0, 0, 1, 3, 4])
    for (const slip of ["orhcard", "orchad", "orchhard", "orchsrd", "prchard", "rchadr"]) assert.equal(near("orchard", slip), 2, slip)
    assert.equal(near("ledger", "orchard"), undefined)
    assert.equal(near("orchard", "ohcrad"), undefined, "two slips")
    assert.equal(near("pear", "ax"), undefined, "of two letters both have to be right")
  })
})

describe("folders through the way in", { timeout: 120_000 }, () => {
  let w: World
  let app: LiveClient
  before(async () => {
    w = await makeWorld()
    app = await w.live()
    const repo = (dir: string, url: string) => fsp.mkdir(path.join(dir, ".git"), { recursive: true }).then(() => fsp.writeFile(path.join(dir, ".git", "config"), `[remote "origin"]\n\turl = ${url}\n`))
    await repo(path.join(w.projects, "orchard"), "git@github.com:priya/orchard.git")
    // A second working copy of the same repository (git worktree: .git is a file pointing at the first's).
    await fsp.mkdir(path.join(w.projects, "orchard", ".git", "worktrees", "wt2"), { recursive: true })
    await fsp.writeFile(path.join(w.projects, "orchard", ".git", "worktrees", "wt2", "commondir"), "../..\n")
    await fsp.mkdir(path.join(w.projects, "orchard-wt2"), { recursive: true })
    await fsp.writeFile(path.join(w.projects, "orchard-wt2", ".git"), `gitdir: ${path.join(w.projects, "orchard", ".git", "worktrees", "wt2")}\n`)
    await repo(path.join(w.projects, "ledger"), "https://github.com/priya/ledger.git")
    await fsp.mkdir(path.join(w.projects, "zeta"), { recursive: true })
    await fsp.mkdir(path.join(w.projects, ".scratchpad"), { recursive: true })
    await fsp.mkdir(path.join(w.projects, ".ssh"), { recursive: true })
    await fsp.mkdir(path.join(w.home, "lab", "orchestra"), { recursive: true })
    await fsp.mkdir(path.join(w.home, ".aws", "orchard-keys"), { recursive: true })
    w.places.push({ folder: path.join(w.projects, "orchard"), latestUseAt: 1000 }, { folder: path.join(w.home, "lab"), latestUseAt: 500 }, { folder: "/etc", latestUseAt: 2000 })
  })
  after(async () => {
    await w.close()
  })

  test("the last folders first, then the projects folder with working copies of one repository together", async () => {
    const a = await app.ask("folders.suggest", {})
    assert.ok(a.ok, JSON.stringify(a))
    // Newest first; a home folder a session ran in counts; /etc never does.
    assert.deepEqual(a.ok.recent.map((o: any) => o.name), ["orchard", "lab"])
    assert.equal(a.ok.recent[0].repository, "github.com/priya/orchard")
    assert.equal(a.ok.recent[0].latestUseAt, 1000)
    const names = a.ok.projects.map((o: any) => o.name)
    assert.deepEqual(names, ["ledger", "orchard-wt2", "zeta"])
    assert.equal(a.ok.projects[1].repository, "github.com/priya/orchard")
    assert.ok(a.ok.projects.every((o: any) => o.computerMayAsk === false))
  })

  test("CS-39: that a session once ran in a system folder doesn't put it among those offered", async () => {
    const a = await app.ask("folders.suggest", {})
    assert.ok(!JSON.stringify(a.ok).includes("\"/etc\""))
    assert.ok(!a.ok.elsewhere.some((o: any) => !o.path.startsWith(w.home)))
  })

  test("CS-39, CS-40: typing finds folder names under home; places that hold keys never appear", async () => {
    const a = await app.ask("folders.suggest", { query: "orch", hidden: true })
    const all = [...a.ok.recent, ...a.ok.projects, ...a.ok.elsewhere].map((o: any) => o.path)
    assert.ok(all.includes(path.join(w.home, "lab", "orchestra")), JSON.stringify(all))
    assert.ok(!all.some((p: string) => p.includes(".aws")))
    assert.ok(!all.some((p: string) => p.includes(".ssh")))
  })

  test("hidden folders only when asked", async () => {
    const a = await app.ask("folders.suggest", {})
    assert.ok(!a.ok.projects.some((o: any) => o.name === ".scratchpad"))
    const b = await app.ask("folders.suggest", { hidden: true })
    assert.ok(b.ok.projects.some((o: any) => o.name === ".scratchpad" && o.hidden === true))
    assert.ok(!b.ok.projects.some((o: any) => o.name === ".ssh"))
  })

  test("a new project's folder stands among the projects, and wishing for it twice makes one", async () => {
    const a = await app.ask("folders.create_project", { name: "garden-sensors" })
    assert.deepEqual(a.ok, { path: path.join(w.projects, "garden-sensors") })
    assert.ok((await fsp.stat(a.ok.path)).isDirectory())
    const b = await app.ask("folders.create_project", { name: "garden-sensors" })
    assert.deepEqual(b.ok, a.ok)
  })

  test("names that wouldn't make a good folder are refused with the reason", async () => {
    const a = await app.ask("folders.create_project", { name: "a/b" })
    assert.deepEqual(a.refused, { cause: "invalid", says: "A folder name can't contain '/'.", retry: "no", field: "name" })
    for (const name of ["..", ".hidden", " x", "x ", ".ssh", ".env", "id_rsa", "a\u0007b", "x".repeat(101)]) {
      const r = await app.ask("folders.create_project", { name })
      assert.equal(r.refused?.cause, "invalid", name)
    }
    await fsp.writeFile(path.join(w.projects, "a-file"), "")
    const f = await app.ask("folders.create_project", { name: "a-file" })
    assert.equal(f.refused.file.why, "in_words")
  })

  test("a folder sessions ran in under two names, one of them a link, is offered once, by its newest use; so is the one it is asked from", async () => {
    const byLink = path.join(w.home, "to-ledger")
    await fsp.symlink(path.join(w.projects, "ledger"), byLink)
    w.places.push({ folder: path.join(w.projects, "ledger"), latestUseAt: 700 }, { folder: byLink, latestUseAt: 800 })
    try {
      for (const near of [{}, { near: byLink }]) {
        const { recent } = (await app.ask("folders.suggest", near)).ok
        assert.deepEqual(recent.map((o: any) => [o.name, o.latestUseAt]), [["orchard", 1000], ["ledger", 800], ["lab", 500]])
      }
    } finally {
      w.places.splice(-2)
      await fsp.rm(byLink)
    }
  })

  test("a name longer than this disk takes (eCryptfs: 143 bytes) is refused as a name", async () => {
    const judge = new Judge({ home: w.home, settings: () => ({ projectsFolder: w.projects, allowedFolders: [] }), workedIn: () => [], privatePlaces: [] })
    const fs = { ...realFs, mkdir: async () => { throw Object.assign(new Error("too long"), { code: "ENAMETOOLONG" }) } }
    const r = await new Folders({ judge, places: () => [], fs }).createProject({ type: "folders.create_project", requestId: "r-1", name: "\u{1f333}".repeat(36) })
    assert.ok("refused" in r && r.refused)
    assert.deepEqual([r.refused.cause, r.refused.cause === "invalid" && r.refused.field], ["invalid", "name"])
  })

  test("CS-44: a projects folder set to home makes nothing (forbidden)", async () => {
    const before = w.storage.settings.get().projectsFolder
    await w.storage.settings.set("projectsFolder", w.home)
    const a = await app.ask("folders.create_project", { name: "anything" })
    assert.equal(a.refused.cause, "forbidden")
    await assert.rejects(fsp.access(path.join(w.home, "anything")))
    await w.storage.settings.set("projectsFolder", before)
  })

  test("CS-47: no program is run to learn a repository (a hostile fsmonitor in its config is only text)", async () => {
    const evil = path.join(w.projects, "evil")
    await fsp.mkdir(path.join(evil, ".git"), { recursive: true })
    const marker = path.join(w.root, "ran")
    await fsp.writeFile(path.join(evil, ".git", "config"), `[core]\n\tfsmonitor = touch ${marker}\n[remote "origin"]\n\turl = git@example.com:x/evil.git\n`)
    const a = await app.ask("folders.suggest", {})
    assert.ok(a.ok.projects.some((o: any) => o.name === "evil" && o.repository === "example.com/x/evil"))
    await assert.rejects(fsp.access(marker))
  })
})

describe("CS-48: the chooser on a Mac", { timeout: 120_000 }, () => {
  test("CS-39, CS-40: another disk isn't offered because a session ran there, nor a closed folder a link leads to", async () => {
    const root = await fsp.realpath(await scratch())
    try {
      const home = path.join(root, "home")
      const projects = path.join(home, "code")
      await fsp.mkdir(projects, { recursive: true })
      await fsp.symlink(path.join(home, "Library", "Mail"), path.join(projects, "letters"))
      await fsp.symlink("/Volumes/shed/pears", path.join(projects, "pears"))
      await fsp.symlink(path.join(home, "Documents", "songs"), path.join(projects, "songs"))
      const judge = new Judge({ home, platform: "darwin", settings: () => ({ projectsFolder: projects, allowedFolders: [] }), workedIn: () => [], privatePlaces: [] })
      const folders = new Folders({ judge, places: () => ["/Volumes/shed/apples", ...["letters", "pears", "songs"].map((n) => path.join(projects, n))].map((folder) => ({ folder, latestUseAt: 5 })) })
      const a = await folders.suggest({ type: "folders.suggest", requestId: "r-1" })
      assert.ok("ok" in a && a.ok)
      assert.deepEqual([...a.ok.recent, ...a.ok.projects, ...a.ok.elsewhere].map((o) => o.name), ["songs"])
    } finally {
      await removeScratch(root)
    }
  })

  test("CS-48: a protected folder is offered without being touched, and computerAsking names a place being asked about", async () => {
    const root = await scratch()
    try {
      const home = path.join(root, "home")
      const projects = path.join(home, "code")
      await fsp.mkdir(projects, { recursive: true })
      await fsp.mkdir(path.join(home, "Documents", "notes"), { recursive: true })
      const settings = { projectsFolder: projects, allowedFolders: [] }
      let touched = 0
      const fsx = {
        lstat: async (p: string) => { if (p.includes("/Documents")) touched++; return fsp.lstat(p) },
        readlink: (p: string) => fsp.readlink(p),
        open: (p: string, f: number) => fsp.open(p, f),
        readdir: async (p: string) => { if (p.includes("/Documents")) touched++; return fsp.readdir(p) },
        mkdir: (p: string, m: number) => fsp.mkdir(p, m).then(() => undefined),
      }
      const judge = new Judge({ home, platform: "darwin", settings: () => settings, workedIn: () => [path.join(home, "Documents", "notes")], privatePlaces: [], fs: fsx as never })
      const folders = new Folders({ judge, places: () => [{ folder: path.join(home, "Documents", "notes"), latestUseAt: 5 }], fs: fsx as never })
      const a = await folders.suggest({ type: "folders.suggest", requestId: "r-1", query: "notes" })
      assert.ok("ok" in a && a.ok)
      if ("ok" in a) {
        const offer = [...a.ok.recent, ...a.ok.elsewhere].find((o) => o.name === "notes")
        assert.equal(offer?.computerMayAsk, true)
        assert.equal(a.ok.computerAsking, undefined)
      }
      assert.equal(touched, 0)
    } finally {
      await removeScratch(root)
    }
  })
})
