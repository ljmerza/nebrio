/** Which folders an isolated session may get. Each is looked at before anything is made, once more at the start, and once more as Docker says it mounted them. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { SESSION, SESSION2, World } from "./helpers/world.ts"
import { SAYS } from "../../box/src/words.ts"

/** Every kind of folder a session must never get. */
function never(w: World): [string, string][] {
  const keys = path.join(w.projects, "backup")
  fs.mkdirSync(path.join(keys, "old-home", ".ssh"), { recursive: true })
  const stacks = path.join(w.projects, "stacks")
  fs.mkdirSync(path.join(stacks, "volumes", "db"), { recursive: true })
  fs.writeFileSync(path.join(stacks, "compose.yaml"), "services: {}\n")
  const outside = path.join(w.root, "elsewhere")
  fs.mkdirSync(outside)
  return [
    ["the keys", path.join(w.home, ".ssh")], ["the home folder", w.home], ["above the home folder", path.dirname(w.home)], ["the whole disk", "/"], ["the agent's folder", path.join(w.home, ".claude")],
    ["inside the agent's folder", path.join(w.home, ".claude", "skills")], ["the server's state folder", w.state], ["a system folder", "/etc"], ["a folder with keys a level down", keys],
    ["a Docker stacks folder", stacks], ["a stacks folder's volume", path.join(stacks, "volumes", "db")], ["outside the folders sessions may use", outside], ["a folder of programs", "/usr/bin"],
  ]
}
const made = (w: World): number => w.docker.calls.filter((c) => c[0] === "run" && !c.includes("--rm")).length

test("VS-13: every refused folder, plainly named, to change or to read, is refused before anything is made", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  for (const [name, folder] of never(w)) {
    for (const o of [{ folder }, { readFolders: [folder] }, { writeFolders: [folder] }]) {
      const r = await w.weigh(o)
      assert.ok("refused" in r, `${name} ${Object.keys(o)[0]}`)
      assert.equal(r.refused.cause, "forbidden", name)
      assert.ok(r.refused.says.length > 0)
    }
  }
  assert.equal(made(w), 0)
  const ssh = path.join(w.home, ".ssh")
  assert.equal(((await w.weigh({ folder: ssh })) as any).refused.says, `${ssh} can't go into an isolated session: it holds keys or sign-ins.`)
})

test("VS-13: reached by a link or by .. it is the same folder, and refused as that", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  let n = 0
  for (const [name, folder] of never(w)) {
    const link = path.join(w.projects, `link-${n++}`)
    fs.symlinkSync(folder, link)
    for (const o of [{ folder: link }, { readFolders: [link] }, ...(folder === "/" ? [] : [{ folder: `${w.folder}/${path.relative(w.folder, folder)}` }])]) assert.ok("refused" in (await w.weigh(o)), `${name} ${JSON.stringify(o)}`)
  }
  // `..` after a link goes where the link leads, as the kernel reads it.
  fs.mkdirSync(path.join(w.projects, "deep", "a"), { recursive: true })
  fs.mkdirSync(path.join(w.home, ".ssh", "x"))
  fs.symlinkSync(path.join(w.home, ".ssh", "x"), path.join(w.projects, "deep", "a", "l"))
  assert.ok("refused" in (await w.weigh({ folder: `${w.projects}/deep/a/l/..` })))
  const ok = await w.weigh({ folder: path.join(w.other, "..", "app") })
  assert.equal("folder" in ok && ok.folder, w.folder)
})

test("VS-13: swapped for a refused one after the person saw it, nothing starts", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  let n = 0
  for (const [name, folder] of never(w)) {
    const spot = path.join(w.projects, `swap-${n}`)
    fs.mkdirSync(spot)
    const facts = await w.weigh({ folder: spot })
    assert.ok(!("refused" in facts), name)
    await w.trust(spot)
    fs.rmdirSync(spot)
    fs.symlinkSync(folder, spot)
    assert.ok(!(await w.launch(`${SESSION.slice(0, -3)}${100 + n++}`, facts)).ok, name)
  }
  assert.equal(made(w), 0)
  assert.deepEqual(w.docker.names(), [])
})

test("VS-13: swapped while Docker mounts it, it is seen by what Docker reports, and the container goes", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const spot = path.join(w.projects, "swapped")
  fs.mkdirSync(spot)
  w.docker.before = (a) => {
    if (a[0] !== "run" || !a.includes(`nebrio-box-${SESSION}`)) return
    fs.renameSync(spot, `${spot}-was`)
    fs.symlinkSync(path.join(w.home, ".ssh"), spot)
  }
  const r = await w.start({ folder: spot })
  assert.ok(!r.ok)
  assert.deepEqual([r.refused.cause, r.refused.says], ["forbidden", SAYS.folderChanged])
  assert.deepEqual(w.docker.names(), [])
  assert.deepEqual(w.terminals, [])
  assert.equal(w.record(), undefined)
})

test("VS-13: a folder another isolated session changes is nobody else's; of two starts in one moment one gets it", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const facts = await w.weigh()
  assert.ok(!("refused" in facts))
  await w.trust(w.folder)
  const two = await Promise.all([w.launch(SESSION, facts), w.launch(SESSION2, facts)])
  assert.equal(two.filter((r) => r.ok).length, 1)
  assert.equal(w.docker.names().length, 3, "one session: its porch, its own and what counts beside it")
  for (const o of [{}, { folder: w.other, readFolders: [w.folder] }, { folder: w.other, writeFolders: [w.folder] }]) {
    const r: any = await w.weigh(o)
    assert.ok(["forbidden", "busy"].includes(r.refused?.cause), JSON.stringify(r))
  }
})

test("VS-13: folders in one another, more than eight, one that isn't there, no path at all, one no container can take: each says what is wrong", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const causeOf = async (o: object): Promise<string | undefined> => ((await w.weigh(o)) as any).refused?.cause
  assert.equal(await causeOf({ readFolders: [path.join(w.folder, ".git")] }), "invalid")
  const nine = Array.from({ length: 9 }, (_, i) => w.project(`r${i}`))
  assert.equal(await causeOf({ readFolders: nine }), "invalid")
  assert.equal(await causeOf({ readFolders: nine.slice(0, 8) }), undefined)
  assert.equal(await causeOf({ folder: path.join(w.projects, "nope") }), "folder_gone")
  assert.equal(await causeOf({ folder: "projects/app" }), "invalid")
  assert.equal(await causeOf({ folder: w.project("a,b") }), "invalid")
})

test("VS-14: the home network needs the owner's switch", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const r: any = await w.weigh({ network: "home_network" })
  assert.equal(r.refused.cause, "forbidden")
  await w.switches({ sealedHomeNetwork: true })
  assert.ok(!("refused" in (await w.weigh({ network: "home_network" }))))
})

const kept = (w: World): string[] => (fs.existsSync(path.join(w.state, "sealed", ".runs")) ? fs.readdirSync(path.join(w.state, "sealed", ".runs")) : [])

test("NS-19: each further folder to change is resolved first: a link to one that is refused is refused, and so is one inside the session's own, and a fifth", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const link = (name: string, to: string): string => {
    fs.symlinkSync(to, path.join(w.projects, name))
    return path.join(w.projects, name)
  }
  fs.mkdirSync(path.join(w.folder, "sub"))
  for (const [folder, cause] of [
    [link("cache", w.home), "forbidden"], [link("root", "/"), "forbidden"], [link("state", w.state), "forbidden"], [link("agent", path.join(w.home, ".claude")), "forbidden"], [link("keys", path.join(w.home, ".ssh")), "forbidden"],
    ["/etc", "forbidden"], [w.projects, "invalid"], [path.join(w.folder, "sub"), "invalid"], [path.join(w.projects, "none"), "folder_gone"], ["relative", "invalid"],
  ] as const) {
    const r: any = await w.weigh({ writeFolders: [folder] })
    assert.deepEqual([r.refused?.cause, r.refused?.field], [cause, "sealed.writeFolders"], folder)
  }
  const five = [1, 2, 3, 4, 5].map((i) => w.project(`x${i}`))
  assert.equal(((await w.weigh({ writeFolders: five })) as any).refused.cause, "invalid")
  assert.ok(!("refused" in (await w.weigh({ writeFolders: five.slice(0, 4) }))))
  assert.equal(((await w.weigh({ writeFolders: five.slice(0, 1), onCopy: true })) as any).refused.cause, "invalid", "none beside a copy")
  assert.equal(made(w), 0)
})

test("NS-19: a link to a good folder is shown and mounted by where it really is, once", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const [real, docs] = [w.project("cache"), w.project("docs")]
  const link = path.join(w.projects, "shortcut")
  fs.symlinkSync(real, link)
  const facts = await w.weigh({ writeFolders: [link, docs, docs] })
  assert.ok(!("refused" in facts))
  assert.deepEqual(facts.writeFolders.map((f) => f.folder), [real, docs], "what the person is asked about, each by itself")
  const { terminal } = await w.begin({ writeFolders: [link, docs, docs] })
  const mounts = w.docker.containers.get(`nebrio-box-${SESSION}`)!.Mounts
  for (const f of [real, docs]) assert.deepEqual(mounts.find((m) => m.Destination === f), { Type: "bind", Source: f, Destination: f, RW: true })
  assert.ok(!JSON.stringify(mounts).includes("shortcut"))
  assert.deepEqual(terminal.args.filter((_x, i) => terminal.args[i - 1] === "--add-dir"), [real, docs])
  assert.deepEqual(w.record().writeFolders, [real, docs])
  assert.ok("refused" in (await w.weigh({ folder: docs })), "another session can't have a folder this one changes")
})

test("NS-19: one that was changed since its yes starts nothing: swapped for a link, for another folder, or while Docker mounts it", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const cache = w.project("cache")
  await w.trust(w.folder)
  const facts = await w.weigh({ writeFolders: [cache] })
  assert.ok(!("refused" in facts))
  fs.renameSync(cache, `${cache}-old`)
  fs.symlinkSync(w.other, cache)
  assert.equal((await w.launch(SESSION, facts)).ok, false)
  fs.unlinkSync(cache)
  fs.mkdirSync(cache)
  const other: any = await w.launch(SESSION2, facts)
  assert.deepEqual([other.refused?.cause, other.refused?.says], ["forbidden", SAYS.writeFolderChanged(cache)])
  assert.equal(made(w), 0)
  w.docker.before = (a) => {
    if (a[0] !== "run" || !a.includes("-d") || fs.lstatSync(cache).isSymbolicLink()) return
    fs.renameSync(cache, `${cache}-older`)
    fs.symlinkSync(w.other, cache)
  }
  assert.equal((await w.start({ sessionId: "3e1c9d95-9d76-4c41-8d76-3f9e9f4f5001", writeFolders: [cache] })).ok, false)
  assert.deepEqual([w.docker.names(), kept(w), w.terminals], [[], [], []])
})

test("NS-19: of two starts in one moment one gets the folder both would change", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const cache = w.project("cache")
  const [one, two] = [await w.weigh({ writeFolders: [cache] }), await w.weigh({ folder: w.other, writeFolders: [cache] })]
  assert.ok(!("refused" in one) && !("refused" in two))
  await w.trust(w.folder, w.other)
  const both = await Promise.all([w.launch(SESSION, one), w.launch(SESSION2, two)])
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true])
})
