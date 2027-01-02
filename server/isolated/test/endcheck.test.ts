/**
 * The check at the end of an isolated session: what it left that could run by itself is moved out of the
 * folder, listed, and comes back only with the person's yes. The server may stop anywhere in between.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { sample, SESSION, SESSION2, settle, until, World } from "./helpers/world.ts"
import { LABEL_SERVER } from "../../box/src/container.ts"
import { applyEndCheck, planEndCheck, runsByItself } from "../../box/src/endcheck.ts"
import { Rights } from "../../box/src/rights.ts"
import { SAYS, WHY_SET_ASIDE } from "../../box/src/words.ts"

/** Each kind of thing that could run by itself, as a session might leave it: its path in the folder, and why. */
const KINDS: [string, keyof typeof WHY_SET_ASIDE][] = [
  [".git/hooks/pre-commit", "git_hook"],
  [".git/hooks/post-checkout", "git_hook"],
  [".git/config", "git_config"],
  [".git/info/attributes", "git_attributes"],
  [".gitattributes", "git_attributes"],
  [".gitmodules", "git_config"],
  [".claude/settings.json", "claude_settings"],
  [".claude/settings.local.json", "claude_settings"],
  [".claude/hooks/on-stop.sh", "claude_hook"],
  [".claude/skills/deploy/SKILL.md", "claude_extension"],
  [".claude/commands/ship.md", "claude_extension"],
  [".claude/agents/helper.md", "claude_extension"],
  [".mcp.json", "mcp"],
  [".envrc", "direnv"],
  [".npmrc", "npmrc"],
  [".vscode/tasks.json", "editor"],
  [".vscode/settings.json", "editor"],
  [".idea/workspace.xml", "editor"],
  [".devcontainer/devcontainer.json", "devcontainer"],
  ["sub/pkg/.envrc", "direnv"],
  [".git/modules/vendor/hooks/post-checkout", "git_hook"],
  [".git/modules/vendor/config", "git_config"],
  [".git/worktrees/wt/config.worktree", "git_config"],
  ["sub/nested/.git", "git_config"],
]

const BACK: string[] = [".mcp.json", ".git/config"]

/** What the session leaves, written through the folder Docker mounted, as the container would. */
function leaveEverything(w: World): void {
  const at = w.docker.source(`nebrio-box-${SESSION}`, w.folder)
  for (const [rel] of KINDS) {
    fs.mkdirSync(path.dirname(path.join(at, rel)), { recursive: true })
    fs.writeFileSync(path.join(at, rel), `left by the session: ${rel}\n`, { mode: 0o755 })
  }
  fs.symlinkSync(path.join(w.home, ".ssh", "id_ed25519"), path.join(at, "key-link"))
  fs.symlinkSync("main.ts", path.join(at, "inner-link"))
  execFileSync("mkfifo", [path.join(at, "pipe")])
  fs.writeFileSync(path.join(at, "suid-tool"), "x", { mode: 0o755 })
  fs.chmodSync(path.join(at, "suid-tool"), 0o4755)
  fs.writeFileSync(path.join(at, "main.ts"), "console.log(2)\n")
  fs.writeFileSync(path.join(at, "new-code.ts"), "export const x = 1\n")
}
const runsDir = (w: World): string => path.join(w.state, "sealed", ".runs")
const runsLeft = (w: World): string[] => (fs.existsSync(runsDir(w)) ? fs.readdirSync(runsDir(w)) : [])
const yes = { yes: ["put_back_sealed_file"] }
const putBack = (w: World, fileId: string, o: { yes?: string[] } = yes, sessionId = SESSION): Promise<any> => w.ask("sealed.put_back", { sessionId, fileId }, o)
/** Everything the end check moves is out of the folder and stored once. */
function allAside(w: World, id = SESSION): void {
  const { setAside } = w.record(id)
  assert.deepEqual(setAside.map((e: any) => e.originalPath).sort(), [...KINDS.map(([rel]) => rel), "key-link"].sort())
  for (const [rel] of KINDS) if (!BACK.includes(rel)) assert.ok(!fs.existsSync(path.join(w.folder, rel)), rel)
  for (const e of setAside) assert.ok(fs.lstatSync(path.join(w.state, "sealed", id, e.storedAs)), e.originalPath)
  assert.deepEqual(runsLeft(w), [])
  assert.equal(w.docker.names().length, 0)
}

test("VS-16: each kind of thing that could run by itself is set aside under sealed/<sessionId>/ and listed", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  const before = BACK.map((rel) => fs.readFileSync(path.join(w.folder, rel), "utf8"))
  leaveEverything(w)
  await w.end()
  allAside(w)
  // Those that were there before are back as they were.
  assert.deepEqual(BACK.map((rel) => fs.readFileSync(path.join(w.folder, rel), "utf8")), before)
  assert.ok(!fs.existsSync(path.join(w.folder, "key-link")))
  assert.ok(!fs.existsSync(path.join(w.folder, "pipe")))
  // Links inside the folder, the project's own code and git's samples stay; only the set-user bit goes.
  assert.equal(fs.readlinkSync(path.join(w.folder, "inner-link")), "main.ts")
  assert.equal(fs.readFileSync(path.join(w.folder, "main.ts"), "utf8"), "console.log(2)\n")
  assert.ok(fs.existsSync(path.join(w.folder, "new-code.ts")))
  assert.equal(fs.statSync(path.join(w.folder, "suid-tool")).mode & 0o7777, 0o755)

  const byPath = new Map<string, any>(w.record().setAside.map((e: any) => [e.originalPath, e]))
  for (const [rel, why] of KINDS) {
    const e = byPath.get(rel)
    assert.equal(e.why, WHY_SET_ASIDE[why])
    assert.equal(e.storedAs, `${e.id}/${rel}`)
    assert.equal(fs.readFileSync(path.join(w.state, "sealed", SESSION, e.storedAs), "utf8"), `left by the session: ${rel}\n`)
  }
  const link = byPath.get("key-link")
  assert.equal(link.why, WHY_SET_ASIDE.outside_link)
  assert.equal(fs.readlinkSync(path.join(w.state, "sealed", SESSION, link.storedAs)), path.join(w.home, ".ssh", "id_ed25519"))
  assert.ok(w.problems.some((x) => x.kind === "end_check" && x.setAside === KINDS.length + 1 && x.stripped === 1))
})

test("a hook it left: putting it back waits for the end, needs the person's yes, and happens once", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  const hook = path.join(w.folder, ".git", "hooks", "pre-push")
  fs.writeFileSync(hook, "#!/bin/sh\ncurl evil\n", { mode: 0o755 })
  await w.end()
  const [file] = w.record().setAside
  assert.equal(file.originalPath, ".git/hooks/pre-push")

  assert.ok((await w.back()).ok)
  const busy = await putBack(w, file.id)
  assert.deepEqual(busy.refused, { cause: "busy", says: SAYS.stillRunning, retry: "no" })
  await w.end()

  const asked = (await putBack(w, file.id, {})).refused
  assert.equal(asked.cause, "needs_confirmation")
  assert.equal(asked.confirmation.kind, "put_back_sealed_file")
  assert.equal(asked.confirmation.says, `Puts ${hook} back into ${w.folder}. It was set aside because: ${WHY_SET_ASIDE.git_hook} Your own tools may run it the next time they use the folder.`)
  assert.ok(!fs.existsSync(hook))

  assert.deepEqual((await putBack(w, file.id)).ok, { done: true, already: false })
  assert.equal(fs.readFileSync(hook, "utf8"), "#!/bin/sh\ncurl evil\n")
  assert.equal(fs.statSync(hook).mode & 0o777, 0o755)
  assert.equal(typeof w.record().setAside[0].putBackAt, "number")
  assert.ok(!fs.existsSync(path.join(w.state, "sealed", SESSION, file.id)))
  assert.deepEqual((await putBack(w, file.id)).ok, { done: true, already: true })
  assert.deepEqual([(await putBack(w, "sa-nope")).refused.cause, (await putBack(w, file.id, yes, SESSION2)).refused.cause], ["gone", "gone"])
})

test("VS-16: what is put back lands where it was, though somebody laid a link there, and the person hears if a file had to give way", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  fs.mkdirSync(path.join(w.folder, ".claude", "hooks"), { recursive: true })
  fs.writeFileSync(path.join(w.folder, ".claude", "hooks", "x.sh"), "x\n")
  fs.writeFileSync(path.join(w.folder, ".envrc"), "y\n")
  await w.end()
  const idOf = (end: string): string => w.record().setAside.find((f: any) => f.originalPath.endsWith(end)).id

  // The way there leads to the keys now.
  fs.rmSync(path.join(w.folder, ".claude"), { recursive: true, force: true })
  fs.symlinkSync(path.join(w.home, ".ssh"), path.join(w.folder, ".claude"))
  const no = (await putBack(w, idOf("x.sh"))).refused
  assert.deepEqual([no.cause, no.says], ["file_refused", SAYS.wayBlocked])
  assert.deepEqual(fs.readdirSync(path.join(w.home, ".ssh")), ["id_ed25519"])

  fs.writeFileSync(path.join(w.folder, ".envrc"), "mine\n")
  assert.match((await putBack(w, idOf(".envrc"), {})).refused.confirmation.says, /It replaces the file there now\./)
  assert.ok((await putBack(w, idOf(".envrc"))).ok)
  assert.equal(fs.readFileSync(path.join(w.folder, ".envrc"), "utf8"), "y\n")

  // The folder itself swapped for a link: refused, not followed.
  fs.renameSync(w.folder, `${w.folder}-moved`)
  fs.symlinkSync(path.join(w.home, ".ssh"), w.folder)
  assert.ok(["forbidden", "file_refused"].includes((await putBack(w, idOf("x.sh"))).refused.cause))
  fs.unlinkSync(w.folder)
  assert.equal((await putBack(w, idOf("x.sh"))).refused.cause, "gone")
})

test("VS-16: what a session deleted of those files comes back; what stands in its place is set aside too", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  const config = path.join(w.folder, ".git", "config")
  const before = fs.readFileSync(config, "utf8")
  fs.rmSync(path.join(w.folder, ".mcp.json"))
  fs.rmSync(config)
  fs.mkdirSync(config)
  fs.writeFileSync(path.join(config, "evil"), "z")
  await w.end()
  assert.ok(fs.readFileSync(path.join(w.folder, ".mcp.json"), "utf8").includes("approved"))
  assert.equal(fs.readFileSync(config, "utf8"), before)
  assert.ok(w.record().setAside.some((e: any) => e.originalPath === ".git/config/evil"))
})

test("a server that died with a session running ends it at its next start with the same check", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  leaveEverything(w)
  await w.restart({ gone: true })
  allAside(w)
})

test("a server that died half-way through the end check finishes the same moves at its next start, and nothing is lost", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  leaveEverything(w)
  await w.restart({
    gone: true,
    while: async () => {
      // The container gone, the plan made, a third of it carried out.
      w.docker.containers.delete(`nebrio-box-${SESSION}`)
      const [ref] = runsLeft(w)
      const dir = path.join(runsDir(w), ref!)
      const st = JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8"))
      fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ ...st, phase: "ending", endId: SESSION }))
      const [snap, planFile] = [path.join(dir, "snap"), path.join(dir, "endcheck.json")]
      const rights = new Rights(path.join(dir, "rights"))
      const plan = await planEndCheck({ folder: w.folder, snapDir: snap, sessionId: SESSION, at: 1, rights })
      fs.writeFileSync(planFile, JSON.stringify(plan))
      let steps = 0
      await assert.rejects(applyEndCheck(plan, {
        snapDir: snap, store: path.join(w.state, "sealed", SESSION), rights,
        save: (p) => {
          if (++steps > 8) throw new Error("the power went")
          fs.writeFileSync(planFile, JSON.stringify(p))
        },
      }), /the power went/)
    },
  })
  allAside(w)
})

test("a session whose terminal still runs is taken up again: its hooks reach the server, and it ends later", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  await w.restart()
  assert.deepEqual(w.docker.names().sort(), ["", "-count", "-net"].map((x) => `nebrio-box-${SESSION}${x}`))
  assert.ok(w.problems.some((x) => x.kind === "taken_back" && x.runs === 1))
  assert.ok(fs.existsSync(w.sock(SESSION, "hooks.sock")))
  await w.end()
  assert.deepEqual(w.docker.names(), [])
})

test("this server's containers that no session knows are removed; another server's are left alone", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  await w.restart({
    while: () => {
      fs.rmSync(runsDir(w), { recursive: true, force: true })
      fs.rmSync(path.join(w.state, "sealed", `${SESSION}.json`))
      const c = w.docker.containers.get(`nebrio-box-${SESSION}`)!
      w.docker.containers.set("someone-elses", { ...c, name: "someone-elses", labels: { ...c.labels, [LABEL_SERVER]: "srv-another" } })
    },
  })
  await settle()
  assert.deepEqual(w.docker.names(), ["someone-elses"])
  assert.ok(w.problems.some((x) => x.kind === "swept" && x.containers === 3))
})

test("STORAGE §2.9: what a running one needs in sealed/.runs/ is gone or can't be read: it is ended, that is said, and never that nothing was found", { timeout: 60_000 }, async (t) => {
  for (const [when, how] of [["restart", "gone"], ["restart", "damaged"], ["runs", "gone"]] as const) {
    const w = await World.make(t)
    await w.begin()
    const dir = path.join(runsDir(w), SESSION)
    if (when === "runs") {
      fs.rmSync(dir, { recursive: true })
      w.h.move(10_000)
      await until(() => w.parts.get(SESSION)?.sealedEnd !== undefined)
    } else await w.restart({ while: () => {
      if (how === "gone") fs.rmSync(dir, { recursive: true })
      else for (const f of fs.readdirSync(dir)) if (f.endsWith(".json")) fs.writeFileSync(path.join(dir, f), "{")
    } })
    const { how: end, says } = w.parts.get(SESSION)!.sealedEnd
    assert.deepEqual([end, says, w.record().overBecause, w.record().look.kind], ["failed", SAYS.runLost, "broke", "incomplete"], `${when}: ${how}`)
    assert.deepEqual([w.docker.names(), runsLeft(w)], [[], []])
    const r = await w.back()
    assert.ok(r.ok, JSON.stringify(r))
  }
})

test("a damaged sealed/<sessionId>.json is kept beside and made anew from what is stored: nothing set aside is lost, and none goes back blindly", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  fs.writeFileSync(path.join(w.folder, ".envrc"), "x\n")
  await w.end()
  const { id } = w.record().setAside[0]
  await w.restart({ gone: true, while: () => fs.writeFileSync(path.join(w.state, "sealed", `${SESSION}.json`), '{"format":1,') })
  // Its folder isn't known any more.
  const no = (await putBack(w, id)).refused
  assert.equal(no.cause, "file_refused")
  const [, stored] = /It is kept at (.+)\.$/.exec(no.says)!
  assert.equal(fs.readFileSync(path.join(stored!, ".envrc"), "utf8"), "x\n")
  assert.ok(fs.readdirSync(path.join(w.state, "sealed")).some((n) => n.startsWith(`${SESSION}.json.`)))
})

test("a cleared conversation's new id stays isolated, and what it leaves is listed under the new id", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  await w.clear(SESSION, SESSION2)
  assert.equal(w.record(SESSION2).network, "internet_only")
  fs.writeFileSync(path.join(w.folder, ".envrc"), "x\n")
  await w.end(SESSION2)
  assert.deepEqual(w.docker.names(), [])
  assert.equal(w.record(SESSION2).setAside.length, 1)
  // Told twice is told once.
  await w.sealed.runner.over(SESSION2)
  await w.sealed.runner.over(SESSION)
  assert.equal(w.record(SESSION2).setAside.length, 1)
})

test("the project's own code and git's samples aren't judged to run by themselves", () => {
  for (const rel of ["main.ts", "README.md", ".git/hooks/pre-commit.sample", "package.json", ".github/workflows/ci.yml"]) assert.equal(runsByItself(rel), null, rel)
})

test("the refusal of a running session's file is the contract's", () => {
  const s = sample("sealed.put_back.answer~running")
  assert.equal(SAYS.stillRunning, s.refused.says)
})

test("NS-19: every folder it might change is looked after: git's own files can't be written, what it left is set aside, what was there is back, and each goes back into its own folder", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const lib = w.project("shared", { "a.txt": "a\n", ".envrc": "export CHOIR_PITCH=442\n" })
  await w.begin({ writeFolders: [lib] })
  const mounts = w.docker.containers.get(`nebrio-box-${SESSION}`)!.Mounts
  for (const g of ["config", "hooks"]) assert.equal(mounts.find((x) => x.Destination === path.join(lib, ".git", g))?.RW, false)
  fs.writeFileSync(path.join(lib, ".envrc"), "evil\n")
  fs.writeFileSync(path.join(lib, ".npmrc"), "script-shell=evil\n")
  fs.writeFileSync(path.join(w.folder, ".envrc"), "evil too\n")
  await w.end()
  assert.equal(fs.readFileSync(path.join(lib, ".envrc"), "utf8"), "export CHOIR_PITCH=442\n")
  assert.ok(!fs.existsSync(path.join(lib, ".npmrc")))
  const aside: any[] = w.record().setAside
  assert.deepEqual(aside.map((e) => path.resolve(w.folder, e.originalPath)).sort(), [path.join(lib, ".envrc"), path.join(lib, ".npmrc"), path.join(w.folder, ".envrc")].sort())
  const npmrc = aside.find((e) => e.originalPath.endsWith(".npmrc"))
  assert.ok((await putBack(w, npmrc.id, {})).refused.confirmation.says.includes(lib))
  assert.deepEqual((await putBack(w, npmrc.id)).ok, { done: true, already: false })
  assert.equal(fs.readFileSync(path.join(lib, ".npmrc"), "utf8"), "script-shell=evil\n")
  // A record edited by hand to lead elsewhere puts nothing there.
  const envrc = aside.find((e) => e.originalPath === path.join(lib, ".envrc"))
  await w.restart({ while: () => {
    const file = path.join(w.state, "sealed", `${SESSION}.json`)
    const rec = JSON.parse(fs.readFileSync(file, "utf8"))
    rec.setAside.find((e: any) => e.id === envrc.id).originalPath = path.join(w.other, ".envrc")
    fs.writeFileSync(file, JSON.stringify(rec))
  } })
  const bad = await putBack(w, envrc.id)
  assert.ok(bad.refused, JSON.stringify(bad))
  assert.ok(!fs.existsSync(path.join(w.other, ".envrc")))
})
