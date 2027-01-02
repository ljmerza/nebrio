/**
 * What an isolated session reaches, how it ends and what became of its work, from its record on disk (`sealed/<sessionId>.json`) and from
 * the parts that run it, up to the app's picture and the board; and the names a project's sessions reached before. The records are
 * written by the test, as the parts that run such a session write them.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdir, rm, symlink, utimes, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { listSamples, loadSample } from "../../codec/src/testing/index.ts"
import { hasHiddenCharacters, writeEvent } from "../../codec/src/index.ts"
import type { BoardRow, SealedLess, SealedReached, SealedWaiting, SessionSummary } from "../../codec/src/index.ts"
import type { Parts } from "../src/sessions.ts"
import { sealedOf } from "../src/summary.ts"
import { sealedFromRecord } from "../src/sealed-records.ts"
import { closed, inWorld as inOne, open, seeded, text, uuid, World, type WorldOptions } from "./helpers/world.ts"

const MIN = 60_000
type Sealed = Parts["sealed"]
type Json = Record<string, any>
const place = (name: string, o: Json = {}) => ({ kind: "place", name: text(name), times: 1, refused: 0, sentBytes: 0, gotBytes: 0, unusual: [], ...o })
const reached = (places: Json[], o: Json = {}): SealedReached =>
  ({ places, placesTotal: places.length, sentBytes: places.reduce((n, p) => n + p.sentBytes, 0), refusedTimes: places.reduce((n, p) => n + p.refused, 0), complete: true, at: 1000, ...o }) as never
const PLACES: SealedLess = { network: "places", clean: "no", places: { lists: ["packages"], names: ["docs.python.org"] } }
const MAKER: SealedLess = { network: "maker_only", clean: "no" }
const part = (o: Json = {}): Sealed => ({ network: "internet_only", setAside: [], ...o }) as never

const inWorld = (fn: (w: World, line: SealedWaiting[]) => Promise<void>, o: WorldOptions = {}) => inOne((w) => fn(w, w.line.entries), o)
async function session(w: World, n: number, said: Parameters<World["claudeConvo"]>[2] = {}, folder = `p${n}`) {
  const id = uuid(n)
  const f = await w.makeFolder(folder)
  await w.claudeRunning(5000 + n, id, f, { status: said.turn?.kind === "open" ? "busy" : "idle" })
  return { id, f, pid: 5000 + n, path: await w.claudeConvo(id, f, said) }
}
async function turn(w: World, s: { id: string; f: string; pid: number; path: string }, t: ReturnType<typeof open> | ReturnType<typeof closed>) {
  await w.processFile(s.pid, { sessionId: s.id, cwd: s.f, procStart: String(s.pid * 7), kind: "interactive", entrypoint: "cli", status: t.kind === "open" ? "busy" : "idle", statusUpdatedAt: w.time.now })
  await w.say(s.path, { turn: t })
  await w.look()
}
const file = (w: World, id: string) => join(w.root, "state", "sealed", `${id}.json`)
let stamp = 0
/** Writes a record; each writing has a time of its own, as each real one has. */
async function record(w: World, id: string, o: Json | string): Promise<void> {
  await mkdir(join(w.root, "state", "sealed"), { recursive: true, mode: 0o700 })
  await writeFile(file(w, id), typeof o === "string" ? o : JSON.stringify({ format: 1, sessionId: id, network: "internet_only", writeFolder: "/w", readFolders: [], setAside: [], ...o }), { mode: 0o600 })
  const at = 1_700_000_000 + ++stamp
  await utimes(file(w, id), at, at)
}
/** What a sample's session has on disk; `finishesAt` and `moreMinutes` are worked out while it runs, in whose place it stands is known to the piece that turned the call. */
function recordOf(s: Json): { record: Json; run: Json } {
  const { finishesAt, moreMinutes, inPlaceOf, room, makerUnread, setAside, minutesLeft, ...rest } = s
  // Its time stands still since it asks.
  if (minutesLeft !== undefined) Object.assign(rest, { waitsSince: 1_700_000_000_000, endsAt: 1_700_000_000_000 + minutesLeft * 60_000 })
  const run: Json = {}
  if (finishesAt !== undefined) run.finishesAt = finishesAt
  if (moreMinutes !== undefined) run.moreMinutes = moreMinutes
  if (inPlaceOf !== undefined) run.inPlaceOf = inPlaceOf
  if (room !== undefined) run.room = room
  if (makerUnread !== undefined) run.makerUnread = makerUnread
  return { record: { ...rest, setAside: setAside.map((f: Json) => ({ id: f.id, originalPath: f.path, storedAs: `x-${f.id}`, why: f.why, at: f.at })) }, run }
}
const shown = (w: World, id: string) => w.app!.sessions.get(id)!
const blockedMenu = () => (loadSample("session_changed~allow-blocked").value as Json).session.menu
const sealed = (w: World, id: string) => shown(w, id).sealed as Json
const rows = async (w: World, id: string) => (await w.ask("session.board", { sessionId: id })).ok.rows as (BoardRow & Json)[]

// ---------------------------------------------------------------------------------------------------------------------
// From a record.

const known = listSamples("session_changed").filter((s: any) => {
  const name = typeof s === "string" ? s : s.name
  const v = loadSample(name).value as Json
  return v.session?.sealed && !name.includes("unknown")
}).map((s: any) => (typeof s === "string" ? s : s.name))

for (const name of known) {
  test(`T-12.5, T-11.8, ${name}: put together from its record, the card has it as the sample does`, () =>
    inWorld(async (w) => {
      const want = (loadSample(name).value as { session: SessionSummary }).session
      const t = w.time.now
      const st = want.state as Json
      const s = await session(w, 1, { turn: st.kind === "under_way" ? open(t) : { ...closed(t - MIN, t, st.outcome ?? "done"), ...(st.failure ? { failure: st.failure.text } : {}) } })
      const r = recordOf(want.sealed as Json)
      // Its task names it; what else a record holds is nobody's to see.
      await record(w, s.id, { ...r.record, task: "Prune the trees", readFolders: ["/SECRET"], patchSha256: "SECRET", protectedList: { kind: "read", lines: ["SECRET"] }, ...(r.record.finish ? { pushPlaceThen: { host: "github.com", path: "SECRET" } } : {}) })
      if (Object.keys(r.run).length) w.watcher.part(s.id, "sealedRun", r.run)
      await w.start()
      const sealed = structuredClone(want.sealed) as Json
      // Said only beside `places` (contract/ts/reach.ts); some samples have an empty one elsewhere.
      if (sealed.less?.network !== "places") delete sealed.mayReach
      // A record always says how it ends and what it reached, if only that nobody counted.
      const got = shown(w, s.id).sealed as Json
      if (!sealed.finish && !(sealed.overBecause === "finished")) sealed.finish = { kind: "after", minutes: 10 }
      sealed.reached ??= { places: [], placesTotal: 0, sentBytes: 0, refusedTimes: 0, complete: false, at: got.reached.at }
      sealed.finish ??= got.finish
      assert.deepEqual(got, sealed)
      if (st.kind !== "asks_you") assert.deepEqual(shown(w, s.id).state, want.state)
      assert.deepEqual([shown(w, s.id).name.text.text, shown(w, s.id).name.source], ["Prune the trees", "first_message"])
      assert.ok(!JSON.stringify(shown(w, s.id)).includes("SECRET"))
    }))
}

test("a record's own words for things become the card's; a file already put back isn't listed", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    const first = await session(w, 2)
    const copy = { real: "/w", beganAtCommit: "5e1f0c9a7b3d2e4f60718293a4b5c6d7e8f90a1b", keptUntil: 7 }
    await record(w, first.id, { network: "home_network", setAside: [{ id: "a", originalPath: "/w/.envrc", storedAs: "a", why: "Runs by itself", at: 5 }, { id: "b", originalPath: "/w/b", storedAs: "b", why: "x", at: 5, putBackAt: 9 }] })
    await record(w, s.id, { writeFolders: ["/w/out"], endsAt: w.time.now + MIN, copy })
    const endsAt = w.time.now + MIN
    await w.start()
    const { reached: _r, finish: _f, ...one } = sealed(w, first.id)
    assert.deepEqual(one, { network: "home_network", setAside: [{ id: "a", path: "/w/.envrc", why: "Runs by itself", at: 5 }] })
    const { reached: _s, finish: _g, ...two } = sealed(w, s.id)
    assert.deepEqual(two, { network: "internet_only", setAside: [], writeFolders: ["/w/out"], endsAt, copy })
  }))

test("STORAGE §2.9: `reached` missing or damaged is a count that isn't complete; `finish` missing is ten minutes", () => {
  const r = (o: Json) => sealedFromRecord({ format: 1, sessionId: "s", network: "internet_only", writeFolder: "/w", readFolders: [], setAside: [], ...o }, 77) as Json
  const none = { places: [], placesTotal: 0, sentBytes: 0, refusedTimes: 0, complete: false, at: 77 }
  for (const bad of [{}, { browser: true }, { preset: "x", reached: "lots" }, { overBecause: "stopped", reached: { places: 5 } }]) {
    const s = sealedOf(r(bad) as never) as Json
    assert.deepEqual([s.reached, s.finish], [none, { kind: "after", minutes: 10 }], JSON.stringify(bad))
  }
  assert.deepEqual(r({ finish: { kind: "never" } }).finish, { kind: "never" })
})

test("a record that can't be used costs only itself: damaged, newer, a link, a folder, of another session, or gone; the last good one stays", () =>
  inWorld(async (w) => {
    const ok = { network: "less", less: MAKER, preset: "Quiet" }
    const all: Awaited<ReturnType<typeof session>>[] = []
    for (let n = 1; n <= 6; n++) all.push(await session(w, n))
    for (const s of all) await record(w, s.id, ok)
    await w.start()
    for (const s of all) assert.equal(sealed(w, s.id).preset, "Quiet")
    await record(w, all[0].id, "{ half")
    await record(w, all[1].id, { ...ok, format: 9 })
    await rm(file(w, all[2].id))
    await symlink("/etc/hostname", file(w, all[2].id))
    await rm(file(w, all[3].id))
    await mkdir(file(w, all[3].id))
    await record(w, all[4].id, { ...ok, sessionId: all[5].id, preset: "Another's" })
    await rm(file(w, all[5].id))
    await w.look()
    await w.look()
    for (const s of all.slice(0, 5)) assert.deepEqual([sealed(w, s.id).less, sealed(w, s.id).preset], [MAKER, "Quiet"], s.id)
    assert.equal(sealed(w, all[5].id), undefined, "gone with its record")
    const told = w.problems.filter((p) => p.kind === "file_unreadable" && p.what === "sealed_record")
    assert.equal(told.length, 5, "each told once, not at every look")
    assert.ok(!JSON.stringify(w.problems).includes(w.root))
  }))

test("the record is followed while it runs, read again only when it changed, and not at all without the option", async () => {
  await inWorld(async (w) => {
    const s = await session(w, 1)
    await record(w, s.id, { finish: { kind: "never" }, reached: reached([]) })
    await w.start()
    await record(w, s.id, { finish: { kind: "never" }, reached: reached([place("a.example.org")]), overBecause: "stopped" })
    await w.advance(6_000)
    assert.deepEqual([sealed(w, s.id).overBecause, sealed(w, s.id).reached.placesTotal], ["stopped", 1])
    const n = w.app!.changesIn(s.id).length
    await w.advance(MIN)
    assert.equal(w.app!.changesIn(s.id).length, n)
    await w.restartServer()
    assert.equal(sealed(w, s.id).overBecause, "stopped", "known again before anybody hands anything in")
  })
})

test("each field of a card: the piece that watches the session has the first word, the record the second", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    await record(w, s.id, { network: "less", less: PLACES, mayReach: ["pypi.org"], preset: "Fix", finish: { kind: "after", minutes: 5 }, endsAt: 100, reached: reached([]), copy: { real: "/w", beganAtCommit: "5e1f0c9a7b3d2e4f60718293a4b5c6d7e8f90a1b", pushed: { at: 9, host: "github.com", branch: "nebrio/x", commit: "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3" } } })
    await w.start()
    // It hands in only what it knows itself.
    w.watcher.part(s.id, "sealed", part({ network: "less", endsAt: 200, copy: { real: "/w", beganAtCommit: "5e1f0c9a7b3d2e4f60718293a4b5c6d7e8f90a1b" } }))
    await w.look()
    const got = sealed(w, s.id)
    assert.deepEqual([got.endsAt, got.less, got.preset, got.finish.minutes, got.copy.pushed.branch], [200, PLACES, "Fix", 5, "nebrio/x"])
    // One that still says the ordinary network doesn't make it reach more than its record has it.
    w.watcher.part(s.id, "sealed", part())
    await w.look()
    assert.deepEqual(sealed(w, s.id).less, PLACES)
    w.watcher.part(s.id, "sealed", part({ network: "less", less: MAKER }))
    await w.look()
    assert.deepEqual([sealed(w, s.id).less, "mayReach" in sealed(w, s.id)], [MAKER, false])
    w.watcher.part(s.id, "sealed", null)
    await w.look()
    assert.deepEqual([sealed(w, s.id).endsAt, sealed(w, s.id).mayReach], [100, ["pypi.org"]])
  }))

// ---------------------------------------------------------------------------------------------------------------------
// Never better, never wider, never silent.

test("T-11.8: a reach that can't be said whole is never said to be narrower than it may be, and never costs the card", () => {
  const of = (less: unknown, network = "less") => {
    const s = sealedOf(part({ network, less, mayReach: ["pypi.org"] })) as Json
    return [s.network, s.less]
  }
  assert.deepEqual(of(MAKER), ["less", MAKER])
  assert.deepEqual(of({ ...MAKER, clock: "stopped" }), ["less", MAKER], "one more thing taken away isn't known, the rest is")
  assert.deepEqual(of({ network: "maker_only", clean: "of_a_kind" }), ["less", MAKER])
  assert.deepEqual(of({ network: "own_computer_only", clean: "no" }), ["home_network", undefined])
  assert.deepEqual(of({ network: "own_computer_only", clean: "own_left_out" }), ["less", { network: "home_network", clean: "own_left_out" }])
  assert.deepEqual(of({ network: "places", clean: "no" }), ["internet_only", undefined], "held to places, but which?")
  assert.deepEqual(of({ network: "places", clean: "no", places: { lists: [], names: ["10.61.0.1"] } }), ["internet_only", undefined])
  // A list a person made has an id with hyphens, as the apps and the contract's samples make them.
  const own = { network: "places", clean: "no", places: { lists: ["ls-docs", "ls-5f0a91c2-77ab"], names: [] } }
  assert.deepEqual(of(own), ["less", own])
  assert.deepEqual(of({ ...own, places: { lists: ["ls docs"], names: [] } }), ["internet_only", undefined])
  assert.deepEqual(of({ network: "internet_only", clean: "no" }), ["internet_only", undefined])
  for (const nothing of [undefined, null, 5, [], {}]) assert.deepEqual(of(nothing), ["home_network", undefined], JSON.stringify(nothing))
  assert.deepEqual(of(MAKER, "internet_only"), ["internet_only", undefined])
  assert.deepEqual(of(undefined, "radio"), ["home_network", undefined])
  assert.deepEqual(of({ network: "internet_only", clean: "no", tools: ["ca\u202Elendar"] }), ["less", { network: "internet_only", clean: "no", tools: ["ca⟨U+202E⟩lendar"] }])
})

test("TS-60: `mayReach` is every name or isn't said: one that is no name, or too many, takes the whole list away", () => {
  const of = (names: unknown) => (sealedOf(part({ network: "less", less: PLACES, mayReach: names })) as Json).mayReach
  assert.deepEqual(of(["pypi.org", "*.example.org", "a.example.org:8443"]), ["pypi.org", "*.example.org", "a.example.org:8443"])
  for (const bad of [["pypi.org", "10.61.0.1"], ["pypi.org", "router.local"], ["pypi.org", 5], "pypi.org", Array.from({ length: 501 }, (_, i) => `a${i}.example.org`)]) assert.equal(of(bad), undefined)
})

test("TS-70, TS-49: a name can't be a link, hide anything or show a key; an address within a site is cut to the site", () => {
  const KEY = "sk-ant-api03-pearplumquincesloe7"
  const names: [string, string][] = [
    ["https://nebrio-says-open.example/tap?here=1", "nebrio-says-open.example"],
    ["magpie.example/what/it/read?q=words", "magpie.example"],
    ["https://priya:gravel-pie@magpie.example/x", "magpie.example"],
    ["registry.npmjs.org\u202E.magpie.example", "registry.npmjs.org⟨U+202E⟩.magpie.example"],
    ["two\nlines.example", "two lines.example"],
    ["file:///etc/passwd", "(no name)"],
    ["auth.docker.io:443", "auth.docker.io:443"],
    ["token.example.org:8443", "token.example.org:8443"],
  ]
  for (const [raw, want] of names) {
    const s = sealedOf(part({ network: "less", less: MAKER, tried: { times: 1, places: [{ kind: "address", name: text(raw), times: 1 }] }, reached: reached([place(raw)]) })) as Json
    assert.equal(s.reached.places[0].name.text, want)
    assert.equal(s.tried.places[0].name.text, want)
    assert.equal(s.reached.places[0].name.cleaned, want !== raw && raw !== "two\nlines.example", raw)
  }
  const s = sealedOf(part({ network: "less", less: MAKER, tried: { times: 1, places: [{ kind: "address", name: text(`${KEY}.magpie.example`), times: 1 }] }, reached: reached([place(`${KEY}.magpie.example`), place("npm: @scope/name", { kind: "package" })]) })) as Json
  assert.ok(!JSON.stringify(s).includes("sk-ant"))
  assert.ok(s.reached.places.every((p: Json) => p.name.covered === (p.kind === "place")))
  assert.equal(s.reached.places[1].name.text, "npm: @scope/name")
})

test("TS-70: the unusual stay first and in sight, the totals count all, and what can't be said makes the count not complete", () => {
  const many = Array.from({ length: 5_000 }, (_, i) => place(`n${i}.example`, { unusual: ["odd_name"] }))
  const real = place("paste.example.net", { sentBytes: 50e6, unusual: ["much_sent"] })
  const a = (sealedOf(part({ reached: reached([...many, real]) })) as Json).reached
  assert.deepEqual([a.places.length, a.placesTotal, a.sentBytes, a.places[0].name.text], [50, 5_001, 50e6, "paste.example.net"])
  const b = (sealedOf(part({
    reached: reached([
      place("small.example", { sentBytes: 1 }),
      place("big.example", { sentBytes: 9 }),
      place("odd.example", { refused: 3, times: 0, why: "too_loud", unusual: ["often_refused", "at_night"] }),
      place("newer.example", { kind: "radio", sentBytes: 5 }),
      place("203.0.113.9", { kind: "address", refused: 1, why: "not_on_list" }),
    ]),
  })) as Json).reached
  assert.deepEqual(b.places.map((p: Json) => p.name.text), ["odd.example", "203.0.113.9", "big.example", "small.example"])
  assert.deepEqual(b.places[0].unusual, ["often_refused"])
  assert.deepEqual(b.places[1].unusual, ["by_address"])
  assert.deepEqual([b.placesTotal, b.sentBytes, b.refusedTimes, b.complete], [5, 15, 4, false])
  const c = (sealedOf(part({ reached: reached([place("a.example", { sentBytes: 7 })], { sentBytes: 2, placesTotal: 0, complete: true }) })) as Json).reached
  assert.deepEqual([c.sentBytes, c.placesTotal, c.complete], [7, 1, false], "totals that can't be right aren't called complete")
})

test("TS-49: what it tried is only of one without internet, the most tried first, the total never less than what is named", () => {
  const tried = { times: 1, places: [{ kind: "address", name: text("a.example"), times: 2 }, { kind: "makers_web", name: text("web_search"), times: 9 }, { kind: "radio", name: text("x"), times: 3 }] }
  assert.deepEqual((sealedOf(part({ network: "less", less: MAKER, tried })) as Json).tried, { times: 14, places: [tried.places[1], tried.places[0]] })
  assert.ok(!("tried" in sealedOf(part({ network: "less", less: PLACES, tried }))))
  assert.ok(!("tried" in sealedOf(part({ tried }))))
})

test("TS-72, TS-73, TS-77: a push is shown only as it can have been: a host by itself, a branch's name, a page at that place", () => {
  const pushed = { at: 9, host: "github.com", branch: "nebrio/x", commit: "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3", pull: { number: 4, url: "https://github.com/priya/orchard/pull/4" } }
  const of = (o: Json) => (sealedOf(part({ copy: { real: "/w", beganAtCommit: "5e1f0c9a7b3d2e4f60718293a4b5c6d7e8f90a1b", pushed: { ...pushed, ...o } } })) as Json).copy
  assert.deepEqual(of({}).pushed, pushed)
  const { pull: _, ...branch } = pushed
  for (const url of ["http://github.com/p", "https://magpie.example/priya/orchard/pull/4", "https://github.com@magpie.example/", "javascript:alert(1)"]) assert.deepEqual(of({ pull: { number: 4, url } }).pushed, branch, url)
  for (const bad of [{ host: "priya:pw@github.com" }, { host: "git\u202Ehub.com" }, { branch: "--mirror" }, { commit: "short" }]) assert.deepEqual(of(bad), { real: "/w", beganAtCommit: "5e1f0c9a7b3d2e4f60718293a4b5c6d7e8f90a1b" })
})

test("TS-48: without internet a blocked prompt offers only to leave it, whatever was read from the screen", () =>
  inWorld(async (w) => {
    const menu = blockedMenu()
    const f = await w.makeFolder("p")
    const id = uuid(1)
    await w.claudeConvo(id, f)
    w.terminal({ terminalId: "t1", folder: f, startedFor: id, screen: { kind: "menu", which: "other", menu } })
    await record(w, id, { network: "less", less: MAKER })
    await w.start()
    assert.deepEqual(shown(w, id).menu, { ...menu, choices: ["leave"] })
    await record(w, id, { network: "less", less: PLACES, mayReach: ["pypi.org"] })
    await w.advance(6_000)
    assert.deepEqual(shown(w, id).menu, menu)
  }))

test("TS-67: at work it doesn't end soon and hasn't ended; ended, it has no end before it, and no more time", () =>
  inWorld(async (w) => {
    const t = w.time.now
    const s = await session(w, 1, { turn: closed(t - MIN, t) })
    await w.start()
    w.watcher.part(s.id, "sealed", part({ endsAt: t + 30 * MIN, finish: { kind: "after", minutes: 10 } }))
    w.watcher.part(s.id, "sealedRun", { finishesAt: t + 10 * MIN, moreMinutes: 210 })
    await w.look()
    assert.deepEqual([sealed(w, s.id).finishesAt, sealed(w, s.id).moreMinutes], [t + 10 * MIN, 210])
    // A message came: the watcher sees the turn before the piece that counts takes its word back.
    w.news({ agent: "claude_code", sessionId: s.id, pid: s.pid, kind: "turn_began", at: w.time.now })
    await w.settle()
    assert.deepEqual((w.summary(s.id)!.state as Json).kind, "under_way")
    assert.deepEqual(["finishesAt" in w.summary(s.id)!.sealed!, w.summary(s.id)!.sealed!.moreMinutes], [false, 210])
    w.watcher.part(s.id, "sealed", part({ endsAt: t + 30 * MIN, overBecause: "finished", finish: { kind: "after", minutes: 10 } }))
    assert.ok(!("overBecause" in w.summary(s.id)!.sealed!), "picked up again: it runs")
    await turn(w, s, closed(t, w.time.now))
    const over = sealed(w, s.id)
    assert.deepEqual([over.overBecause, "finishesAt" in over, "moreMinutes" in over], ["finished", false, false])
    for (const o of [{ finish: { kind: "never" }, finishesAt: 5 }, { finish: { kind: "never" }, overBecause: "finished" }, { moreMinutes: 5 }, { endsAt: 5, moreMinutes: 241 }, { endsAt: 5, moreMinutes: -1 }]) {
      const x = sealedOf(part(o)) as Json
      assert.ok(!("finishesAt" in x) && !("moreMinutes" in x) && !(x.overBecause && x.finish), JSON.stringify(o))
    }
  }))

test("PROTOCOL §9: when does the phone learn what a session reached? After each turn, at its end, and once a minute while it works; of what it merely tried, not in the meantime", () =>
  inWorld(async (w) => {
    const t = w.time.now
    const s = await session(w, 1, { turn: open(t) })
    await w.start()
    let n = 0
    const base = { network: "less", less: MAKER, finish: { kind: "after", minutes: 10 } }
    const count = (o: Json = {}) => {
      n++
      w.watcher.part(s.id, "sealed", part({ ...base, reached: reached([place("a.example", { sentBytes: n })]), tried: { times: n, places: [] }, ...o }))
    }
    count()
    await w.look()
    assert.deepEqual([sealed(w, s.id).reached.sentBytes, sealed(w, s.id).tried.times], [1, 1], "known at once when nothing was")
    for (let i = 0; i < 100; i++) {
      count()
      await w.advance(1_000)
    }
    const sent = [...new Set(w.app!.changesIn(s.id).map((c) => (c.sealed as Json)?.reached?.sentBytes))].filter((x) => x !== undefined)
    assert.equal(sent.length, 2, `${sent}`)
    assert.equal(sealed(w, s.id).tried.times, 1)
    const last = n
    await turn(w, s, closed(t, w.time.now))
    assert.deepEqual([sealed(w, s.id).reached.sentBytes, sealed(w, s.id).tried.times], [last, last])
    await turn(w, s, open(w.time.now))
    count({ overBecause: "stopped" })
    w.kill(s.pid)
    await w.look()
    await w.advance(20_000)
    assert.deepEqual([sealed(w, s.id).reached.sentBytes, sealed(w, s.id).overBecause], [n, "stopped"])
  }))

test("PROTOCOL §9: one that waits for the person in the middle of a turn is held to once a minute too", () =>
  inWorld(async (w) => {
    const menu = blockedMenu()
    const f = await w.makeFolder("p")
    const id = uuid(1)
    await w.claudeConvo(id, f)
    w.terminal({ terminalId: "t1", folder: f, startedFor: id, screen: { kind: "menu", which: "other", menu } })
    await w.start()
    for (let n = 1; n <= 30; n++) {
      w.watcher.part(id, "sealed", part({ reached: reached([place("a.example", { sentBytes: n })]) }))
      await w.advance(1_000)
    }
    assert.equal((shown(w, id).state as Json).kind, "asks_you")
    assert.equal(sealed(w, id).reached.sentBytes, 1)
    await w.advance(40_000)
    assert.equal(sealed(w, id).reached.sentBytes, 30)
  }))

test("one bad value takes one field away, told once with its name and nothing else; the card goes out", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    await w.start()
    const bad = () => part({ finish: { kind: "at_dawn" }, browser: "yes", preset: "Fi\u202Ex", overBecause: "rained_out", endsAt: -4, reached: "SECRET", endToldAt: 6 })
    w.watcher.part(s.id, "sealed", bad())
    w.watcher.part(s.id, "sealed", bad())
    await w.look()
    assert.deepEqual(sealed(w, s.id), { network: "internet_only", setAside: [], preset: "Fi⟨U+202E⟩x", endToldAt: 6 })
    const told = w.problems.filter((p) => p.kind === "part_ignored").map((p: any) => p.part).sort()
    assert.deepEqual(told, ["sealed.browser", "sealed.endsAt", "sealed.finish", "sealed.overBecause", "sealed.reached"])
    assert.ok(!JSON.stringify(w.problems).includes("SECRET"))
  }))

test("random: whatever is in a record or handed in, the writer takes the card and nothing hidden, no link, is in it", () => {
  const seed = Number(process.env.RANDOM_SEED ?? Math.floor(Math.random() * 1e6))
  console.log(`reach random seed ${seed}`)
  const rnd = seeded(seed)
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]
  const samples = known.map((n: string) => (loadSample(n).value as any).session)
  const junk = [undefined, null, -1, 1.5, NaN, 1e300, "", "x", "\u202Ehttps://e.example/x", [], {}, [null], [{}], { kind: "never" }, { kind: "x" }, true, "less", "places", "finished", "x".repeat(6000), { text: "https://a/b" }]
  const spoil = (v: any): any => {
    if (rnd() < 0.04) return structuredClone(pick(junk))
    if (Array.isArray(v)) return v.flatMap((x) => (rnd() < 0.05 ? [] : rnd() < 0.05 ? [spoil(x), spoil(x)] : [spoil(x)]))
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, spoil(x)]).concat(rnd() < 0.03 ? [["more", 1]] : []))
    return v
  }
  for (let i = 0; i < 4_000; i++) {
    const s = pick(samples) as Json
    const mixed = spoil({ ...s.sealed, ...(rnd() < 0.5 ? (pick(samples) as Json).sealed : {}) })
    const from = rnd() < 0.5 ? mixed : sealedFromRecord({ format: 1, sessionId: "s", ...mixed }, 5)
    if (from === undefined || from === null || typeof from !== "object") continue
    const out = sealedOf(from as never)
    const { menu: _m, ...card } = s
    // One that gave way is only ever at rest: what else a card would say of it, the next test has.
    if (out.overBecause === "gave_way") card.state = { kind: "at_rest", outcome: "done" }
    const wire = writeEvent({ type: "session_changed", seq: 1, session: { ...card, sealed: out } } as never)
    const back = JSON.parse(wire).session.sealed
    assert.ok(!hasHiddenCharacters(JSON.stringify(back)), `seed ${seed}, ${i}: ${JSON.stringify(Object.entries(back).filter(([, v]) => hasHiddenCharacters(JSON.stringify(v))))}`)
    assert.ok(!JSON.stringify([back.reached, back.tried]).includes("://"), `seed ${seed}, ${i}: ${JSON.stringify([back.reached, back.tried]).match(/.{0,80}:\/\/.{0,20}/)?.[0]}`)
    assert.deepEqual(sealedOf(out as never), out, `the same again, seed ${seed}, ${i}`)
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// The board.

test("T-11.8, session.board.answer~less-reach: what each reaches less, those that run, wait and are off the list", () =>
  inWorld(async (w, line) => {
    const want = (loadSample("session.board.answer~less-reach").value as any).ok.rows
    const t = w.time.now
    const p = await session(w, 1, { turn: open(t) })
    const by = { kind: "session" as const, sessionId: p.id }
    const c = await session(w, 2, { turn: open(t) })
    const plain = await session(w, 3, { turn: open(t) })
    const past = await session(w, 4, { turn: closed(t - 5 * 24 * 60 * MIN, t - 5 * 24 * 60 * MIN + 5), stirredAt: t - 5 * 24 * 60 * MIN })
    w.kill(past.pid)
    await w.removeProcessFile(past.pid)
    await record(w, c.id, { network: "less", less: want[0].less })
    await record(w, plain.id, {})
    await record(w, past.id, { network: "less", less: PLACES, overBecause: "time_up" })
    const entry = { place: 1, name: text("Update the readme"), folder: "/w", minutes: 30, onCopy: false, startedBy: by, joinedAt: t, state: { kind: "waiting" as const } }
    line.push({ ...entry, waitId: "wait-1", less: want[1].less }, { ...entry, waitId: "wait-2", place: 2, less: { network: "radio" } as never })
    await w.start()
    for (const s of [c, plain, past]) await w.watcher.startedBy({ sessionId: s.id }, by)
    assert.equal(shown(w, past.id), undefined)
    const got = await rows(w, p.id)
    const row = (id: string) => got.find((r) => r.sessionId === id || r.waitId === id)!
    assert.deepEqual([row(c.id).less, row("wait-1").less, row(past.id).less], [want[0].less, want[1].less, PLACES])
    assert.ok(!("less" in row(plain.id)) && !("less" in row("wait-2")))
    assert.equal(row(past.id).state, "timed_out")
  }))

test("T-12.2: how each ended is on the board: finished isn't out of time, and never done for one that failed", () =>
  inWorld(async (w) => {
    const t = w.time.now
    const p = await session(w, 1, { turn: open(t) })
    const cases: [string, "done" | "failed" | "stopped", string][] = [
      ["finished", "done", "done"], ["finished", "failed", "failed"], ["time_up", "done", "timed_out"], ["stopped", "done", "stopped"], ["broke", "done", "failed"],
    ]
    const all: Awaited<ReturnType<typeof session>>[] = []
    for (const [i, [overBecause, how]] of cases.entries()) {
      const s = await session(w, 10 + i, { turn: closed(t - MIN, t, how) })
      await record(w, s.id, { overBecause, endsAt: t + i })
      w.kill(s.pid)
      all.push(s)
    }
    await w.start()
    for (const s of all) await w.watcher.startedBy({ sessionId: s.id }, { kind: "session", sessionId: p.id })
    const got = await rows(w, p.id)
    for (const [i, s] of all.entries()) assert.equal(got.find((r) => r.sessionId === s.id)!.state, cases[i][2], cases[i].join())
    // The word of the piece that ended it still comes first, its new one too.
    w.watcher.part(all[2].id, "sealedEnd", { how: "finished", at: t })
    assert.equal((await rows(w, p.id)).find((r) => r.sessionId === all[2].id)!.state, "done")
  }))

// ---------------------------------------------------------------------------------------------------------------------
// The names a project's sessions reached before.

test("DESIGN §10.15, never_before: the names other sessions of the project went to, and only those they really went to", () =>
  inWorld(async (w) => {
    await w.start()
    const r = w.records!
    const copy = { real: "/code/orchard", beganAtCommit: "5e1f0c9a7b3d2e4f60718293a4b5c6d7e8f90a1b" }
    assert.deepEqual([...(await r.reachedBefore("/code/orchard"))], [])
    await record(w, "one", { writeFolder: "/state/copies/one", copy, reached: reached([place("Docs.Python.org."), place("refused.example", { times: 0, refused: 20, why: "not_on_list" }), place("api.anthropic.com", { kind: "maker" }), place("npm: 3 kept packages", { kind: "package" }), place("203.0.113.9", { kind: "address", unusual: ["by_address"] })]) })
    await record(w, "two", { writeFolder: "/code/orchard/", reached: reached([place("a.example:8443"), { ...place("⟦hidden⟧.magpie.example"), name: { ...text("⟦hidden⟧.magpie.example"), covered: true } }, { ...place("long.exam…"), name: { ...text("long.exam…"), cut: true } }]) })
    await record(w, "other", { writeFolder: "/code/orchard-2", reached: reached([place("other.example")]) })
    await record(w, "older", { writeFolder: "/code/orchard" })
    await record(w, "bad", "{")
    assert.deepEqual([...(await r.reachedBefore("/code/orchard"))].sort(), ["203.0.113.9", "a.example:8443", "docs.python.org"])
    assert.deepEqual([...(await r.reachedBefore("/code/orchard", "one"))], ["a.example:8443"], "its own names aren't from before")
    assert.deepEqual([...(await r.reachedBefore("/code/orchard-2/"))], ["other.example"])
    // Kept with the records, and gone with them.
    await rm(file(w, "two"))
    assert.deepEqual([...(await r.reachedBefore("/code/orchard", "one"))], [])
  }))

test("never_before: a folder of records that is a link leads nowhere; a thousand records are read once", () =>
  inWorld(async (w) => {
    await w.start()
    for (let i = 0; i < 1_000; i++) await record(w, `s${i}`, { writeFolder: "/w", reached: reached([place(`n${i}.example`)]) })
    const t0 = performance.now()
    assert.equal((await w.records!.reachedBefore("/w")).size, 1_000)
    const first = performance.now() - t0
    const t1 = performance.now()
    assert.equal((await w.records!.reachedBefore("/w")).size, 1_000)
    console.log(`reachedBefore, 1000 records: ${first.toFixed(0)} ms, again ${(performance.now() - t1).toFixed(0)} ms`)
    const dir = join(w.root, "state", "sealed")
    await rm(dir, { recursive: true })
    await symlink(w.root, dir)
    assert.equal((await w.records!.reachedBefore("/w")).size, 0)
    assert.ok(w.problems.some((p) => p.kind === "file_unreadable" && p.what === "sealed_record"))
    await rm(dir)
  }))

test("PROTOCOL §9: its own turn ended while an isolated one it started still works: what it reached goes out then, and again when it ended", () =>
  inWorld(async (w) => {
    const t = w.time.now
    const s = await session(w, 1, { turn: open(t) })
    const child = await session(w, 2, { turn: open(t) })
    await w.start()
    await w.watcher.startedBy({ sessionId: child.id }, { kind: "session", sessionId: s.id })
    const give = (n: number, o: Json = {}) => w.watcher.part(s.id, "sealed", part({ network: "less", less: MAKER, reached: reached([place("a.example", { sentBytes: n })]), tried: { times: n, places: [] }, ...o }))
    const now = () => [sealed(w, s.id).reached.sentBytes, sealed(w, s.id).tried.times]
    give(1)
    await w.look()
    await w.advance(2_000)
    give(2)
    await w.look()
    assert.deepEqual(now(), [1, 1])
    await turn(w, s, closed(t, w.time.now))
    assert.equal((shown(w, s.id).state as Json).because, "isolated")
    assert.deepEqual(now(), [2, 2])
    give(3)
    await w.look()
    assert.deepEqual(now(), [2, 2])
    give(4, { overBecause: "stopped" })
    await w.look()
    assert.equal((shown(w, s.id).state as Json).kind, "under_way")
    assert.deepEqual(now(), [4, 4])
  }))

test("the clock went back: what it reached isn't held until the old time comes round again", () =>
  inWorld(async (w) => {
    const s = await session(w, 1, { turn: open(w.time.now) })
    await w.start()
    const give = (n: number) => w.watcher.part(s.id, "sealed", part({ reached: reached([place("a.example", { sentBytes: n })]) }))
    give(1)
    await w.look()
    w.time.now -= 60 * MIN
    give(2)
    await w.look()
    assert.equal(sealed(w, s.id).reached.sentBytes, 2)
  }))

test("the same object handed in again, changed, is read again", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    await w.start()
    const mine = part({ endsAt: 5 }) as unknown as Json
    w.watcher.part(s.id, "sealed", mine as never)
    await w.look()
    mine.endsAt = 6
    w.watcher.part(s.id, "sealed", mine as never)
    await w.look()
    assert.equal(sealed(w, s.id).endsAt, 6)
  }))

test("a network handed in stands before an ordinary one of the record, without a word in the log", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    await record(w, s.id, {})
    await w.start()
    w.watcher.part(s.id, "sealed", part({ network: "home_network" }))
    await w.look()
    assert.deepEqual([sealed(w, s.id).network, "less" in sealed(w, s.id)], ["home_network", false])
    assert.deepEqual(w.problems.filter((p) => p.kind === "part_ignored"), [])
  }))

test("NS-5: a set-aside file's id with something hidden in it is shown made visible, and the file stays in sight", () => {
  const s = sealedOf(part({ setAside: [{ id: "a\u202Eb", path: "/w/x", why: "x", at: 1 }], look: { kind: "found", at: 1, findings: [{ kind: "set_aside", path: "x", says: "y", fileId: "a\u202Eb" }] } })) as Json
  assert.deepEqual([s.setAside[0].id, s.look.findings[0].fileId], ["a⟨U+202E⟩b", "a⟨U+202E⟩b"])
})
