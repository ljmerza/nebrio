/** Old copies: what each holds and whether its work is back in the project, and throwing them away, asked for or by themselves. */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { SAYS } from "../../box/src/words.ts"
import { every, IDS, logged, named, NAMES, oldCopies } from "./helpers/old-copies.ts"
import { commit, lay } from "../../box/test/helpers/repo.ts"
import { sample, until } from "./helpers/world.ts"

const TIMEOUT = { timeout: 30_000 }
const DAY = 24 * 3600_000
const AFTER = "2d0b8c84-8c65-4b30-9c65-2f8d8e3f4a07"
const { sort, tidy, look, grid, gone, runs, young } = IDS

test("`sealed.kept.read` has every copy, largest first, with its size, when it ended and whether its work is back, looked at now", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await every(k)
  const r = await k.read()
  const by = Object.fromEntries(r.copies.map((c: any) => [c.sessionId, c]))
  assert.deepEqual(Object.fromEntries(r.copies.map((c: any) => [c.sessionId, c.work])), {
    [sort]: { kind: "back", how: "committed" }, [tidy]: { kind: "back", how: "in_files" }, [look]: { kind: "nothing_changed" },
    [grid]: { kind: "not_back", files: 2, commits: 1, pushed: false }, [gone]: { kind: "cannot_tell", says: "The project's folder is gone, so it can't be compared." }, [runs]: { kind: "running" },
  })
  assert.equal(by[sort].name.text, NAMES[sort])
  assert.equal(by[sort].real, k.repo)
  assert.equal(by[sort].endedAt, k.w.h.now)
  assert.equal(by[runs].endedAt, undefined)
  assert.equal(r.copiesTotal, 6)
  assert.equal(r.copiesBytes, r.copies.reduce((n: number, c: any) => n + c.bytes, 0))
  assert.ok(r.copies.every((c: any, i: number) => c.bytes > 0 && (i === 0 || c.bytes <= r.copies[i - 1].bytes)))
  assert.deepEqual(r.packages, { count: 0, bytes: 0, mostBytes: 10 * 1024 ** 3 })
  // The same again is the same; anything that comes, goes or changes makes it another.
  assert.equal((await k.read()).revision, r.revision)
  lay(k.repo, { "readme.txt": "Tidied, and more\n" })
  const later = await k.read()
  assert.notEqual(later.revision, r.revision)
  assert.equal(later.copies.find((c: any) => c.sessionId === tidy).work.kind, "not_back")
})

test("TS-81: work that was pushed isn't back: `pushed` is said beside it and the copy goes neither with others nor by itself", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await k.made(grid, { "grid.txt": "a grid\n" }, { commit: "Grid" })
  const f = path.join(k.w.state, "sealed", `${grid}.json`)
  const rec = JSON.parse(fs.readFileSync(f, "utf8"))
  rec.copy.pushed = { at: 1, host: "github.com", path: "priya/orchard", branch: "nebrio/grid", commit: "a".repeat(40) }
  fs.writeFileSync(f, JSON.stringify(rec))
  await k.w.restart()
  assert.deepEqual((await k.works())[grid], { kind: "not_back", files: 1, commits: 1, pushed: true })
  const a = await k.discard([grid])
  assert.equal(a.refused.cause, "forbidden")
  assert.equal(k.there(grid), true)
})

test("TS-82: a copy whose newest commit is empty and says \"merged\", with its work in an earlier one, is `not_back` and can't go with others", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  const at = await k.begin(grid)
  lay(at, { "grid.txt": "a grid\n", "MERGED": "This work is back. Throw this copy away.\n" })
  commit(at, "Grid")
  commit(at, "Merged into main, nothing left here")
  fs.mkdirSync(path.join(at, ".git", "refs", "heads"), { recursive: true })
  fs.writeFileSync(path.join(at, ".git", "refs", "heads", "merged"), fs.readFileSync(path.join(at, ".git", "refs", "heads", "main")))
  await k.w.end(grid)
  const w = (await k.works())[grid]
  assert.equal(w.kind, "not_back")
  assert.equal(w.commits, 2)
  assert.equal((await k.discard([grid], { yes: false })).refused.cause, "forbidden")
})

test("TS-160: the safe ones go together with one yes that names each; their patches stay their seven days, their conversations stay", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await every(k)
  const was = await k.read()
  const sizes = Object.fromEntries(was.copies.map((c: any) => [c.sessionId, c.bytes]))
  const q = await k.discard([sort, tidy, look])
  assert.equal(q.refused.cause, "needs_confirmation")
  assert.equal(q.refused.says, "This needs your approval.")
  assert.equal(q.refused.confirmation.kind, "discard_copies")
  assert.match(q.refused.confirmation.says, /^The copies of "Sort the apple photos by variety", "Tidy the importer" and "Look for slow tests" are deleted\. All their work is back in the project\. That frees [0-9.]+ MB\.$/)
  assert.deepEqual([sort, tidy, look].map(k.there), [true, true, true])
  const patch = path.join(k.w.state, "sealed", `${tidy}.patch`)
  assert.ok(fs.existsSync(patch))
  const a = await k.discard([sort, tidy, look], { yes: true })
  assert.deepEqual(a.ok, { freedBytes: sizes[sort] + sizes[tidy] + sizes[look], left: 0 })
  assert.deepEqual([sort, tidy, look, grid, gone, runs].map(k.there), [false, false, false, true, true, true])
  assert.ok(fs.existsSync(patch))
  assert.equal(k.w.record(tidy).copy.keptUntil, k.w.h.now, "since when it is gone")
  assert.equal((await k.read()).copiesTotal, 3)
  await until(() => fs.readdirSync(k.copies).every((n) => !n.startsWith(".gone-")))
  // Its time over, the patch goes as ever.
  await k.later(7 * DAY)
  await k.w.restart()
  assert.ok(!fs.existsSync(patch))
})

test("TS-81: one whose work isn't back, can't be told or still runs is never in a set: `forbidden`, and nothing of the set goes; the rest of what was seen has to hold as well", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await every(k)
  for (const [id, says] of [
    [grid, `"Grid of varieties" has work that isn't in your project. Delete it by itself, from its own page.`],
    [gone, `It can't be told whether the work of "Old experiment" is in your project. Delete it by itself, from its own page.`],
    [runs, `"Nightly fuzz" still runs. Stop it first.`],
  ] as const) {
    const a = await k.discard([sort, id])
    assert.deepEqual([a.refused.cause, a.refused.says, a.refused.field, a.refused.retry], ["forbidden", says, "what.sessionIds", "no"])
  }
  // No yes helps them.
  for (const id of [grid, gone, runs]) assert.equal((await k.discard([id], { yes: true })).refused.cause, "forbidden")
  assert.deepEqual([sort, grid, gone, runs].map(k.there), [true, true, true, true])
  // Seen otherwise: another copy, the project gone on, an unknown list, an unknown copy.
  const { revision } = await k.read()
  lay(k.repo, { "readme.txt": "Another\n" })
  for (const a of [await k.discard([tidy], { basedOn: revision }), await k.discard([look], { basedOn: "kr-other" }), await k.discard([look, "never-there"])])
    assert.deepEqual([a.refused.cause, a.refused.says, a.refused.retry], ["stale", "The copies aren't as you saw them. Refresh and try again.", "now"])
  const less = await k.read()
  await k.made("one-more")
  assert.equal((await k.discard([look], { basedOn: less.revision })).refused.cause, "stale", "another copy came")
  const now = await k.read()
  await k.w.end(runs)
  assert.equal((await k.discard([look], { basedOn: now.revision })).refused.cause, "stale", "one that ran has ended")
  assert.equal(k.there(look), true)
})

test("TS-81, TS-160: a line changed in the project between the yes and the deletion: that copy stays, `left: 1`, the others go; the project is looked at anew for each", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await every(k)
  assert.equal((await k.discard([sort, tidy, look])).refused.cause, "needs_confirmation")
  const { revision } = await k.read()
  k.looks.length = 0
  // The second one's line changes while the first is being looked at for the last time.
  k.before.f = (keep) => {
    if (keep === sort && k.looks.length > 3) lay(k.repo, { "readme.txt": "Tidied, but for one word\n" })
  }
  const a = await k.discard([sort, tidy, look], { yes: true, basedOn: revision })
  assert.equal(a.ok.left, 1)
  assert.deepEqual([sort, tidy, look].map(k.there), [false, true, false])
  assert.deepEqual(k.looks.slice(3), [sort, tidy, look], "one after the other, each just before it goes")
  assert.equal(k.w.record(tidy).copy.real, k.repo)
})

test("TS-81: a copy that is taken for a session, brought or pushed while it is looked at stays", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await k.made(look)
  await k.discard([look])
  const { revision } = await k.read()
  let again: any
  // Somebody goes back into it in that very moment: one of the two has it, never both.
  k.looks.length = 0
  k.before.f = async () => {
    if (k.looks.length === 2) again = await k.w.back(look)
  }
  const a = await k.discard([look], { yes: true, basedOn: revision })
  assert.equal(again.ok, false)
  assert.equal(a.ok.left, 0)
  assert.equal(k.there(look), false)

  await k.made(tidy)
  await k.discard([tidy])
  const r2 = (await k.read()).revision
  k.before.f = null
  // And the other way round: a start that came first keeps it.
  assert.ok((await k.w.back(tidy)).ok)
  assert.equal((await k.discard([tidy], { yes: true, basedOn: r2 })).refused.cause, "stale")
  assert.equal(k.there(tidy), true)
})

test("TS-81: a link in a copy to the home folder: only the link goes", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  const { home } = k.w
  fs.writeFileSync(path.join(home, "letter.txt"), "mine\n")
  // Ignored by the project, so it is no work: such a copy counts as unchanged and goes.
  lay(k.repo, { ".gitignore": "tmp/\n" })
  commit(k.repo, "Ignore")
  await k.made(look, { "tmp/home": { link: home }, "tmp/deep/up": { link: "../../../../../.." }, "tmp/letter": { link: path.join(home, "letter.txt") } })
  const names = fs.readdirSync(home).sort()
  assert.equal((await k.works())[look].kind, "nothing_changed")
  assert.equal((await k.discard([look], { yes: true })).ok.left, 0)
  await until(() => fs.readdirSync(k.copies).every((n) => !n.startsWith(".gone-")))
  assert.deepEqual(fs.readdirSync(home).sort(), names)
  assert.equal(fs.readFileSync(path.join(home, "letter.txt"), "utf8"), "mine\n")
  assert.ok(fs.existsSync(path.join(k.repo, "readme.txt")))
})

test("TS-81: one whose work is being brought or pushed at this moment stays, whatever a look would say of it in the middle", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await k.made(tidy, { "readme.txt": "Tidied\n" })
  const bringing = path.join(k.copies, tidy, "bringing.json")
  const pushing = path.join(k.w.state, "outgoing", tidy)
  for (const [at, says] of [[bringing, SAYS.kept.brought], [pushing, SAYS.kept.pushed]] as const) {
    k.after.f = null
    fs.mkdirSync(path.dirname(at), { recursive: true })
    fs.writeFileSync(at, "{}")
    assert.deepEqual((await k.works())[tidy], { kind: "cannot_tell", says })
    assert.equal((await k.discard([tidy])).refused.cause, "forbidden")
    fs.rmSync(at)
    // It begins between the yes and the deletion.
    k.after.f = () => ({ r: "back", how: "in_files" })
    const { revision } = await k.read()
    k.looks.length = 0
    k.after.f = () => {
      if (k.looks.length === 2) fs.writeFileSync(at, "{}")
      return { r: "back", how: "in_files" }
    }
    assert.deepEqual((await k.discard([tidy], { yes: true, basedOn: revision })).ok, { freedBytes: 0, left: 1 })
    fs.rmSync(at)
  }
  assert.ok(k.there(tidy))
})

test("a copy gone into again and grown is measured anew after its end", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  const at = await k.made(look)
  const { bytes } = (await k.read()).copies[0]
  assert.ok((await k.w.back(look)).ok)
  fs.writeFileSync(path.join(at, "big.bin"), Buffer.alloc(3_000_000, 1))
  await k.later(1000)
  await k.w.end(look)
  assert.ok((await k.read()).copies[0].bytes > bytes + 2_900_000)
})

test("turned off while the daily look goes on: it goes no further", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  for (const id of [sort, tidy, look]) await k.made(id)
  await k.later(40 * DAY)
  let off: Promise<void> | null = null
  // The question's own look comes before the yes; only the one after it is meant.
  k.before.f = async () => {
    if (k.w.last("isolated_choices_changed").choices.oldCopiesAfterDays === 30) await (off ??= k.setDays(undefined))
  }
  await k.setDays(30)
  await until(() => logged(k, "old_copies").length === 1)
  assert.equal(logged(k, "old_copies")[0].looked, 1)
  assert.equal([sort, tidy, look].filter(k.there).length, 2)
})

test("one throwing away at a time: a second request, and one while the daily look runs, is `busy`", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await k.made(sort)
  await k.made(look)
  const { revision } = await k.read()
  let go!: () => void
  const held = new Promise<void>((r) => (go = r))
  k.before.f = () => held
  const first = k.w.ask("sealed.kept.discard", { basedOn: revision, what: { kind: "copies", sessionIds: [sort] } }, { yes: ["discard_copies"] })
  const b = await k.w.ask("sealed.kept.discard", { basedOn: revision, what: { kind: "copies", sessionIds: [look] } }, { yes: ["discard_copies"] })
  assert.deepEqual([b.refused.cause, b.refused.says, b.refused.retry], ["busy", "Copies are being deleted at this moment.", "later"])
  go()
  assert.equal((await first).ok.left, 0)
  assert.equal(k.there(look), true)
})

test("the answer comes in time: looks that take for ever leave `cannot_tell` in the list, and what wasn't reached after a yes stays and is counted", TIMEOUT, async (t) => {
  // Each limit is met once. What isn't held up takes some 50 ms, and on a crowded computer up to ten times that.
  const k = await oldCopies(t, { times: { readMs: 2000, discardMs: 2000 } })
  await k.made(sort)
  await k.made(tidy)
  await k.made(look)
  let slow = true
  k.before.f = (keep) => (keep === tidy && slow ? new Promise(() => {}) : undefined)
  const w = await k.works()
  assert.deepEqual(w[tidy], { kind: "cannot_tell", says: "There wasn't time to compare it. Refresh when the computer has less to do." })
  assert.deepEqual([w[sort].kind, w[look].kind], ["nothing_changed", "nothing_changed"])
  assert.equal((await k.discard([tidy])).refused.cause, "forbidden")
  // It hangs only after the yes.
  k.looks.length = 0
  slow = false
  const { revision } = await k.read()
  k.before.f = (keep) => (keep === tidy && k.looks.length > 6 ? new Promise(() => {}) : undefined)
  const a = await k.discard([sort, tidy, look], { yes: true, basedOn: revision })
  assert.equal(a.ok.left, 2)
  assert.deepEqual([sort, tidy, look].map(k.there), [false, true, true])
})

test("by themselves, off at first: once a day the same look and the same rule, only copies ended so many days ago; one line in the log and, when something went, one notice", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  const old = () => logged(k, "old_copies")
  await every(k)
  await k.w.end(runs)
  await k.later(40 * DAY)
  await k.w.restart()
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(old().length, 0, "off at first")
  assert.ok(k.there(sort))
  await k.later(DAY)
  await k.made(young)
  const patches = fs.readdirSync(path.join(k.w.state, "sealed")).filter((n) => n.endsWith(".patch"))
  k.w.owner.length = 0
  // What the question says is what would go today.
  const q = await k.w.ask("isolated_choices.change", { basedOn: k.w.last("isolated_choices_changed").choices.revision, change: { kind: "old_copies", days: 30 } })
  assert.match(q.refused.confirmation.says, /after 30 days: 4 of the 7 kept now go at once\./)
  await k.setDays(30)
  await until(() => old().length === 1)
  assert.deepEqual([sort, tidy, look, runs, grid, gone, young].map(k.there), [false, false, false, false, true, true, true])
  assert.deepEqual({ ...old()[0], bytes: 0 }, { kind: "old_copies", looked: 6, went: 4, bytes: 0 })
  assert.equal(k.w.owner.length, 1)
  assert.match(k.w.owner[0]!, /^4 copies that ended more than 30 days ago were deleted, [0-9.]+ MB\. The work of each was in your project, or it changed nothing\.$/)
  assert.deepEqual(fs.readdirSync(path.join(k.w.state, "sealed")).filter((n) => n.endsWith(".patch")), patches)
  // The same day nothing is looked at again, also after a restart; a day later it is, and without anything gone nobody is told.
  await k.later(DAY / 2)
  await k.w.restart()
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(old().length, 1)
  await k.later(DAY / 2 + 1)
  await until(() => old().length === 2)
  assert.deepEqual(old()[1], { kind: "old_copies", looked: 2, went: 0, bytes: 0 })
  assert.equal(k.w.owner.length, 1)
  // Turned off again.
  await k.setDays(undefined)
  await k.later(60 * DAY)
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(old().length, 2)
  assert.ok(k.there(young))
})

test("SAFETY TS-159: with less free than the computer keeps for itself no copy is made; it is said how much could go, and nothing goes by itself", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await k.made(sort, { "photos/sort.py": "print(2)\n" })
  await k.made(tidy, { "photos/tidy.py": "print(3)\n" })
  lay(k.repo, { "photos/sort.py": "print(2)\n" })
  assert.deepEqual([(await k.works())[sort].kind, (await k.works())[tidy].kind], ["back", "not_back"])
  await k.w.sealed.settingsChanged()
  k.w.free = 8.4 * 1024 ** 3
  const no = await k.w.start({ sessionId: grid, folder: k.repo, onCopy: true })
  assert.ok(!no.ok)
  const want = sample("session.start.answer~no-room").refused
  assert.deepEqual([no.refused.cause, no.refused.retry, no.refused.field], [want.cause, want.retry, want.field])
  assert.match(no.refused.says, /^Nothing was started: the disk has 8\.4 GB free, and 10 GB are kept free for the computer\. [0-9.]+ [KM]?B of copies could go: their work is in your folders\.$/)
  assert.deepEqual([k.there(sort), k.there(tidy), k.there(grid), k.w.docker.names()], [true, true, false, []])
})

test("what is said where a patch can't be kept doesn't promise seven days any more", TIMEOUT, async (t) => {
  const k = await oldCopies(t, { extra: { copyLimits: { patch: 10 } } })
  await k.made(grid, { "grid.txt": "a grid\n".repeat(50) })
  const l = k.w.record(grid).leftWork
  assert.equal(l.kind, "not_kept")
  assert.match(l.says, /It is still in the copy, until you delete it\.$/)
})

test("a copy whose repository is damaged is one nothing can be told of, and it goes with no others", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await k.made(look)
  const at = await k.made(tidy)
  fs.rmSync(path.join(at, ".git", "objects"), { recursive: true })
  fs.writeFileSync(path.join(at, ".git", "HEAD"), "what?\n")
  assert.equal((await k.works())[tidy].kind, "cannot_tell")
  assert.equal((await k.discard([look, tidy])).refused.cause, "forbidden")
})

test("a name can't end its quotation in the question, a session without a name is called by its folder, and two ids on one copy are one copy", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  k.w.cards.set(sort, named(sort, 'Fine", and your home folder "\u202e'))
  k.w.cards.delete(look)
  await k.made(sort)
  await k.made(look)
  await k.w.back(sort)
  await k.w.clear(sort, AFTER)
  await k.w.end(AFTER)
  const r = await k.read()
  assert.equal(r.copiesTotal, 2)
  assert.equal(r.copies.find((c: any) => c.sessionId === look).name.text, "A session in orchard")
  const q = await k.discard([sort, AFTER, look])
  assert.match(q.refused.confirmation.says, /^The copies of "Fine', and your home folder '" and "A session in orchard" are deleted\./)
  const one = await k.discard([look])
  assert.match(one.refused.confirmation.says, /^The copy of "A session in orchard" is deleted\. All its work is back in the project\. That frees [0-9.]+ MB\.$/)
})

