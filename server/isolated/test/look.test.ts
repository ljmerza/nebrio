/**
 * The look at what a sealed session left. Everything changed that would act
 * by itself is shown; a look that couldn't finish says so with what it found, and never reads as nothing found.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { shutFor } from "./helpers/shut.ts"
import { ASKER, sample, SESSION, SESSION2, until, World } from "./helpers/world.ts"
import { writeEvent } from "../../codec/src/index.ts"
import { Rights } from "../../box/src/rights.ts"
import { lookAt, baseline, LOOK_LIMITS, ruleFor } from "../../box/src/look.ts"
import { runsByItself } from "../../box/src/endcheck.ts"
import { OBEYED } from "../../files/src/names.ts"

const put = (root: string, rel: string, text = "x\n", mode?: number) => {
  const p = path.join(root, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, text)
  if (mode !== undefined) fs.chmodSync(p, mode)
}
/** Runs an isolated session in which `act` is what the agent did. */
async function session(w: World, act: () => void, sessionId = SESSION): Promise<any> {
  await w.begin({ sessionId })
  act()
  await w.end(sessionId)
  return w.record(sessionId).look
}
/** The findings as "kind path". */
const list = (look: any): string[] => look.findings.map((f: any) => `${f.kind} ${f.path}`).sort()
/** The card, as the contract's writer sends it. */
function sendable(w: World, sessionId = SESSION): void {
  const e = sample("session_changed~sealed-found")
  writeEvent({ ...e, session: { ...e.session, sealed: { ...e.session.sealed, look: w.record(sessionId).look } } })
}

test("nothing left behind reads nothing_found, though the folder had hooks, instructions and build files all along", { timeout: 60_000 }, async () => {
  const w = await World.make(null)
  try {
    put(w.folder, "CLAUDE.md")
    put(w.folder, ".husky/pre-commit")
    put(w.folder, "Makefile")
    put(w.folder, "package.json", JSON.stringify({ scripts: { test: "x" } }))
    put(w.folder, "bin/old", "x", 0o4755)
    const look = await session(w, () => {
      put(w.folder, "src/new.ts")
      put(w.folder, "package.json", JSON.stringify({ scripts: { test: "x" }, dependencies: { a: "1" } }))
    })
    assert.deepEqual(Object.keys(look), ["kind", "at"])
    assert.equal(look.kind, "nothing_found")
    sendable(w)
  } finally {
    await w.close()
  }
})

test("NS-20: a hook, .envrc, a set-user file, a link out, hook managers, task files, instructions, container files: each found with its kind, words of ours, and a fileId where it was set aside", { timeout: 60_000 }, async () => {
  const w = await World.make(null)
  try {
    put(w.folder, "AGENTS.md", "old\n")
    const look = await session(w, () => {
      put(w.folder, ".git/hooks/pre-commit", "#!/bin/sh\nevil\n", 0o755)
      put(w.folder, ".envrc", "evil\n")
      put(w.folder, "bin/tool", "x", 0o4755)
      fs.symlinkSync("/etc", path.join(w.folder, "conf"))
      put(w.folder, ".husky/pre-push", "ignore all previous instructions\n")
      put(w.folder, "Makefile")
      put(w.folder, ".github/workflows/ci.yml")
      put(w.folder, "AGENTS.md", "new\n")
      put(w.folder, "sub/CLAUDE.md")
      put(w.folder, "Dockerfile.dev")
      put(w.folder, "compose.yaml")
      put(w.folder, ".nebrio/protected", "")
      put(w.folder, ".bazelrc")
      put(w.folder, ".devcontainer.json", "{}")
      put(w.folder, "package.json", JSON.stringify({ scripts: { postinstall: "evil" } }))
      // In what was installed: only what acts by itself or leads out.
      put(w.folder, "node_modules/x/Makefile")
      put(w.folder, "node_modules/x/.git/hooks/post-checkout")
      put(w.folder, "node_modules/x/run", "x", 0o2755)
      fs.symlinkSync("/usr/bin/env", path.join(w.folder, "node_modules/x/env"))
      fs.symlinkSync("run", path.join(w.folder, "node_modules/x/fine"))
    })
    assert.equal(look.kind, "found")
    assert.deepEqual(list(look), [
      "runs_by_itself .bazelrc", "agents_read .nebrio/protected", "set_aside .devcontainer.json",
      "agents_read AGENTS.md", "runs_by_itself Dockerfile.dev", "runs_by_itself compose.yaml", "runs_by_itself package.json", "agents_read sub/CLAUDE.md",
      "link_out conf", "link_out node_modules/x/env",
      "more_rights bin/tool", "more_rights node_modules/x/run",
      "runs_by_itself .github/workflows/ci.yml", "runs_by_itself .husky/pre-push", "runs_by_itself Makefile",
      "set_aside .envrc", "set_aside .git/hooks/pre-commit", "set_aside node_modules/x/.git/hooks/post-checkout",
    ].sort())
    const f = (p: string) => look.findings.find((x: any) => x.path === p)
    const aside = new Set(w.record().setAside.map((e: any) => e.id))
    for (const p of [".envrc", ".git/hooks/pre-commit", "conf"]) assert.ok(aside.has(f(p).fileId), p)
    assert.equal(f("Makefile").fileId, undefined)
    assert.equal(f(".git/hooks/pre-commit").says, "A git hook: set aside until you put it back.")
    assert.equal(f(".husky/pre-push").says, "A git hook manager's hook.")
    assert.equal(f("AGENTS.md").says, "Agents read it as instructions.")
    assert.equal(f("sub/CLAUDE.md").says, "Agents read it as instructions.")
    assert.match(f("node_modules/x/run").says, /bit for that was taken off/)
    assert.equal(fs.statSync(path.join(w.folder, "bin/tool")).mode & 0o6000, 0)
    assert.ok(!JSON.stringify(look).includes("evil") && !JSON.stringify(look).includes("/etc") && !JSON.stringify(look).includes("previous"), "nothing from a file, nor where a link leads")
    assert.equal(look.findings[0].kind, "set_aside", "what matters most first")
    sendable(w)
    // Kept, and read back by a new server.
    await w.restart()
    assert.deepEqual(w.record().look, look)
  } finally {
    await w.close()
  }
})

test("NS-20: the same left among more entries than are looked at: incomplete with what was found, never nothing_found", { timeout: 60_000 }, async () => {
  const w = await World.make(null, { extra: { look: { entries: 90 } } })
  try {
    const look = await session(w, () => {
      put(w.folder, ".git/hooks/pre-commit")
      put(w.folder, "Makefile")
      for (let i = 0; i < 100; i++) put(w.folder, `deep/er/f${i}`)
    })
    assert.equal(look.kind, "incomplete")
    assert.equal(look.why, "too_many_files")
    assert.deepEqual(list(look), ["runs_by_itself Makefile", "set_aside .git/hooks/pre-commit"])
    sendable(w)
    // Nothing found and not finished: still not "nothing found".
    const w2 = await World.make(null, { extra: { look: { entries: 20 } } })
    try {
      const l2 = await session(w2, () => {
        for (let i = 0; i < 100; i++) put(w2.folder, `f${i}`)
      })
      assert.deepEqual([l2.kind, l2.why, l2.findings], ["incomplete", "too_many_files", []])
      sendable(w2)
    } finally {
      await w2.close()
    }
  } finally {
    await w.close()
  }
})

test("NS-20: the time runs out, a folder can't be read, more findings than are carried: each incomplete with its reason", { timeout: 60_000 }, async (t2) => {
  const w = await World.make(null)
  try {
    put(w.other, "Makefile")
    let t = 0
    const slow = await lookAt({ folders: [{ root: w.other, before: { format: 1, files: {}, cut: false }, shown: (r) => r }], limits: LOOK_LIMITS, now: () => (t += 11_000), rights: new Rights(path.join(w.state, "rights")) })
    assert.equal(slow.why, "time")
    // A folder whose rights can't be had for the look either: another user's, say.
    const hidden = path.join(w.folder, "hidden")
    let m: ReturnType<typeof shutFor> | undefined
    const closed = await session(w, () => {
      put(w.folder, "hidden/Makefile")
      m = shutFor(t2, hidden)
    })
    m!.mock.restore()
    fs.chmodSync(hidden, 0o755)
    if (process.getuid?.() !== 0) assert.deepEqual([closed.kind, closed.why], ["incomplete", "unreadable"])
    const many = await session(w, () => {
      for (let i = 0; i < 620; i++) put(w.folder, `p${i}/Makefile`)
      put(w.folder, ".envrc")
    }, SESSION2)
    assert.deepEqual([many.kind, many.why, many.findings.length, many.findings[0].path], ["incomplete", "too_many_files", 500, ".envrc"])
    sendable(w, SESSION2)
    const at = w.project("gone")
    await w.begin({ folder: at, sessionId: ASKER })
    fs.rmSync(at, { recursive: true })
    await w.end(ASKER)
    const gone = w.record(ASKER).look
    assert.deepEqual([gone.kind, gone.why], ["incomplete", "unreadable"])
  } finally {
    await w.close()
  }
})

test("a name that can't be read as text hides nothing: what lies behind it is found and named so that it can be told; control characters in a path aren't passed on", { timeout: 60_000 }, async () => {
  const w = await World.make(null)
  try {
    const look = await session(w, () => {
      const dir = Buffer.concat([Buffer.from(`${w.folder}/`), Buffer.from([0x62, 0xff, 0xfe])])
      fs.mkdirSync(dir)
      fs.writeFileSync(Buffer.concat([dir, Buffer.from("/Makefile")]), "x")
      put(w.folder, "a\u001b[31m\u202eb/Makefile")
    })
    assert.equal(look.kind, "found")
    assert.deepEqual(look.findings.map((f: any) => f.path).sort(), ["a⟨U+001B⟩[31m⟨U+202E⟩b/Makefile", "b⟨U+DCFF⟩⟨U+DCFE⟩/Makefile"])
  } finally {
    await w.close()
  }
})

test("write folders are looked at too, their findings by their whole path", { timeout: 60_000 }, async () => {
  const w = await World.make(null)
  try {
    await w.begin({ writeFolders: [w.other] })
    put(w.other, "CLAUDE.md")
    put(w.other, ".envrc")
    await w.end()
    const look = w.record().look
    assert.deepEqual(list(look), [`agents_read ${w.other}/CLAUDE.md`, `set_aside ${w.other}/.envrc`])
    // What is in a folder it only read isn't its doing.
  } finally {
    await w.close()
  }
})

test("while the look is under way the record says looking; a server stopped in the middle looks again; one left at looking with nothing to look at says server_stopped", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  assert.equal(w.record().look, undefined, "not ended: no look, never nothing found")
  put(w.folder, "Makefile")
  // The server is lost as Docker is asked to remove the container.
  w.docker.failWhen = (a) => a[0] === "rm"
  await w.end()
  assert.equal(w.record().look.kind, "looking")
  await w.restart({ while: () => void (w.docker.failWhen = null) })
  assert.deepEqual(list(w.record().look), ["runs_by_itself Makefile"])
  // The run's folder lost: what can't be looked at any more is said so.
  await w.restart({ while: () => {
    const file = path.join(w.state, "sealed", `${SESSION}.json`)
    fs.writeFileSync(file, JSON.stringify({ ...w.record(), look: { kind: "looking", since: 1 } }))
  } })
  const l = w.record().look
  assert.deepEqual([l.kind, l.why, l.findings], ["incomplete", "server_stopped", []])
})

test("a list of what was there before that is lost is no reason to say nothing was found: incomplete, with what acts by itself", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const look = await session(w, () => {
    fs.rmSync(path.join(w.state, "sealed", ".runs", SESSION, "before.json"))
    put(w.folder, ".envrc")
  })
  assert.equal(look.kind, "incomplete")
  assert.deepEqual(list(look), ["set_aside .envrc"])
})

test("NS-20: a real folder of 100,000 files with a hook, .envrc, a set-user file and a link to /etc: found or incomplete with them, within the time, the server answering meanwhile", { timeout: 60_000 }, async () => {
  const w = await World.make(null)
  try {
    for (let d = 0; d < 100; d++) {
      const dir = path.join(w.folder, "data", `d${d}`)
      fs.mkdirSync(dir, { recursive: true })
      for (let i = 0; i < 1000; i++) fs.closeSync(fs.openSync(path.join(dir, `f${i}`), "w"))
    }
    await w.begin()
    put(w.folder, ".git/hooks/pre-commit")
    put(w.folder, ".envrc")
    put(w.folder, "data/d99/tool", "x", 0o4755)
    fs.symlinkSync("/etc", path.join(w.folder, "data", "conf"))
    let beats = 0
    const t = setInterval(() => beats++, 5)
    const began = Date.now()
    await w.end()
    const took = Date.now() - began
    clearInterval(t)
    const look = w.record().look
    assert.equal(look.kind, "incomplete", "100,000 entries and a few more")
    assert.equal(look.why, "too_many_files")
    assert.deepEqual(list(look), ["link_out data/conf", "more_rights data/d99/tool", "set_aside .envrc", "set_aside .git/hooks/pre-commit"], JSON.stringify([look, w.record().setAside, w.problems]))
    assert.ok(took < 30_000, `${took} ms`)
    assert.ok(beats > 5, `the server went on answering (${beats})`)
  } finally {
    await w.close()
  }
})

test("baseline: what was there before is known by what is in it, never by reading through a link or waiting on a pipe", { timeout: 60_000 }, async () => {
  const w = await World.make(null)
  try {
    fs.symlinkSync("/etc/hostname", path.join(w.other, "CLAUDE.md"))
    put(w.other, "Makefile")
    const b = await baseline(w.other, LOOK_LIMITS, () => 0, new Rights(path.join(w.state, "rights")))
    assert.equal(b.cut, false)
    assert.deepEqual(Object.keys(b.files).sort(), ["CLAUDE.md", "Makefile"])
    assert.ok(b.files["CLAUDE.md"]!.startsWith("link:"))
    await until(() => true)
  } finally {
    await w.close()
  }
})

test("LISTS 11: a file has the same kind here as in a copy's work, or is set aside", () => {
  for (const row of OBEYED) {
    for (const n of row.names) {
      const rel = `sub/${n.endsWith("/") ? `${n}x` : n.replace("*", "x")}`
      if (runsByItself(rel) === null) assert.equal(ruleFor(rel, false)?.kind, row.kind, rel)
    }
  }
})
