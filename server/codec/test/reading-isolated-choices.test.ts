/**
 * Reading (PROTOCOL.md §11.13): places by name only (SAFETY.md TS-60, TS-61), what stands inside `less` is never
 * passed over (PROTOCOL §11.12), agents never get the home network (TS-62), a yes is for exactly what was sent (TS-65, TS-68, TS-72,
 * TS-74), and a branch's name is only that (TS-73).
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readAppFrame, isPlaceName, isPushBranch, SAYS, type Inbound } from "../src/index.ts"
import { listSamples, loadSample, assertSameMeaning } from "../src/testing/index.ts"
import { type Obj, sample } from "./helpers.ts"

const read = (v: unknown): Inbound => readAppFrame(JSON.stringify(v))
function refused(v: unknown, cause: string, field: string, note = "") {
  const r = read(v)
  assert.equal(r.kind, "refused", `${note} ${JSON.stringify(r)}`)
  if (r.kind === "refused") assert.deepEqual([r.refusal.cause, r.refusal.field], [cause, field], note)
}
function reads(v: unknown, note = ""): Obj {
  const r = read(v)
  assert.equal(r.kind, "request", `${note} ${JSON.stringify(r)}`)
  return (r as { request: unknown }).request as Obj
}
const changed = (v: Obj, f: (v: Obj) => void) => { const c = structuredClone(v); f(c); return c }
const digest = (v: Obj) => { const r = read(v); assert.equal(r.kind, "request", JSON.stringify(r)); return r.kind === "request" ? r.digest : "" }

const good = ["docs.python.org", "example.org", "example.org:8443", "a.b.c.example.org:1", "xn--bcher-kva.example", "1e100.net", "9.example.org", "x.xn--p1ai", "example.org:65535"]
const many = ["*.example.org", "*.a.example.org:443"]
const bad = [
  // TS-60: numbers, in every writing
  "80.0.0.9", "80.0.0.9:443", "127.0.0.1", "0x50000009", "0x50.0x0.0x0.0x9", "80.9", "1342177289", "[2a0c::50:9]", "2a0c::50:9", "::1", "0177.0.0.1", "80.0.0.0x9",
  // one word, and the names of a home network
  "localhost", "nas", "router.local", "nas.lan", "x.home", "a.internal", "a.localhost", "1.0.0.127.in-addr.arpa", "x.onion", "x.test", "router.local:80",
  // TS-61: what only looks right
  "Example.org", "exampl\u0435.org", "ex\u200Bample.org", "example.org.", ".example.org", "example..org", "-a.example.org", "a-.example.org", "a_b.example.org", " example.org", "example.org\n", "example.org ",
  "https://example.org", "example.org/path", "user@example.org", "example.org?x", "example.org#x", "example.org:0", "example.org:0443", "example.org:65536", "example.org:99999", "example.org:", "example.org:443:443", "example.org:https",
  // many by themselves, more widely than one owner's
  "*", "*.org", "*.*.example.org", "a.*.example.org", "*example.org", "**.example.org", "*.80.0.0.9", "*.local",
  "", "a.b", `${"a".repeat(64)}.example.org`, `${"a.".repeat(130)}org`,
]

test("TS-60, TS-61: isPlaceName takes whole names only, and `*.` only where many may stand", () => {
  for (const n of good) { assert.ok(isPlaceName(n), n); assert.ok(isPlaceName(n, { many: true }), n) }
  for (const n of many) { assert.ok(!isPlaceName(n), n); assert.ok(isPlaceName(n, { many: true }), n) }
  for (const n of bad) { assert.ok(!isPlaceName(n), n); assert.ok(!isPlaceName(n, { many: true }), n) }
  for (const n of [undefined, null, 1, {}, ["example.org"]]) assert.ok(!isPlaceName(n as never))
})

const starts: [string, string, (v: Obj) => Obj][] = [
  ["session.start.request~places", "", (v) => v],
  ["schedule.put.request~start-places", "what.", (v) => v.what],
]
for (const [name, at, of] of starts) {
  describe(`${name}`, () => {
    const start = (less: Obj, network = "less") => changed(sample(name), (v) => { of(v).sealed.network = network; of(v).sealed.less = less })
    const places = (names: unknown[], lists: unknown[] = []) => start({ network: "places", clean: "no", places: { lists, names } })

    test("TS-60, TS-61: names of places read; a number, a home name, many by themselves or a look-alike → invalid, `…less.places`", () => {
      for (const n of good) assert.deepEqual(of(reads(places([n]), n)).sealed.less.places.names, [n])
      for (const n of [...bad, ...many]) refused(places([n]), "invalid", `${at}sealed.less.places`, n)
      refused(places(["example.org", "80.0.0.9"]), "invalid", `${at}sealed.less.places`)
      for (const n of [1, null, {}, ["example.org"]]) refused(places([n]), "invalid", `${at}sealed.less.places`)
    })
    test("the refusal says nothing of what came", () => {
      const r = read(places(["https://secret.example/?token=SECRET"]))
      assert.ok(r.kind === "refused" && !JSON.stringify(r).includes("SECRET"))
    })
    test("places are said exactly when the network is `places`, and name at least one", () => {
      refused(places([]), "invalid", `${at}sealed.less.places`)
      refused(start({ network: "places", clean: "own_left_out" }), "invalid", `${at}sealed.less.places`)
      for (const network of ["home_network", "internet_only", "maker_only"]) {
        refused(start({ network, clean: "own_left_out", places: { lists: ["packages"], names: [] } }), "invalid", `${at}sealed.less.places`, network)
      }
      for (const network of ["internet_only", "home_network"]) refused(start({ network: "places", clean: "no", places: { lists: ["packages"], names: [] } }, network), "invalid", `${at}sealed.less`, network)
      assert.ok(reads(places([], ["packages"])))
      assert.ok(reads(places(["example.org"])))
    })
    test("at most 10 lists and 50 names", () => {
      const lists = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`)
      const names = (n: number) => Array.from({ length: n }, (_, i) => `h${i}.example.org`)
      assert.ok(reads(places(names(50), lists(10))))
      refused(places([], lists(11)), "invalid", `${at}sealed.less.places.lists`)
      refused(places(names(51)), "invalid", `${at}sealed.less.places.names`)
    })
    test("fewer tools take something away, none too; without them an open start isn't `less`", () => {
      for (const tools of [["issue-tracker"], []]) assert.deepEqual(of(reads(start({ network: "internet_only", clean: "no", tools }))).sealed.less.tools, tools)
      refused(start({ network: "internet_only", clean: "no" }), "invalid", `${at}sealed.less`)
      refused(start({ network: "internet_only", clean: "no", tools: "all" }), "invalid", `${at}sealed.less.tools`)
      refused(start({ network: "internet_only", clean: "no", tools: [""] }), "invalid", `${at}sealed.less.tools[0]`)
    })
    test("PROTOCOL §11.12: a field it doesn't know is refused, also deep inside `less`", () => {
      refused(start({ network: "places", clean: "no", places: { lists: ["packages"], names: [], onlyAtNight: true } }), "invalid", `${at}sealed.less`)
      refused(start({ network: "places_by_hour", clean: "no", places: { lists: ["packages"], names: [] } }), "invalid", `${at}sealed.less.network`)
    })
    test("how long, when it finishes, a browser, a preset: read as said, or refused; never passed over", () => {
      const more = (m: Obj) => changed(sample(name), (v) => Object.assign(of(v).sealed, m))
      for (const minutes of [1, 240]) assert.equal(of(reads(more({ minutes }))).sealed.minutes, minutes)
      for (const minutes of [0, 241, 1.5, -1, "30", null]) refused(more({ minutes }), "invalid", `${at}sealed.minutes`, String(minutes))
      for (const finish of [{ kind: "never" }, { kind: "after", minutes: 1 }, { kind: "after", minutes: 60 }]) assert.deepEqual(of(reads(more({ finish }))).sealed.finish, finish)
      for (const minutes of [0, 61]) refused(more({ finish: { kind: "after", minutes } }), "invalid", `${at}sealed.finish.minutes`)
      refused(more({ finish: { kind: "after" } }), "invalid", `${at}sealed.finish.minutes`)
      refused(more({ finish: { kind: "at_dawn" } }), "invalid", `${at}sealed.finish.kind`)
      refused(more({ browser: "yes" }), "invalid", `${at}sealed.browser`)
      refused(more({ presetId: "" }), "invalid", `${at}sealed.presetId`)
    })
    test("TS-65: every one of these is part of what a yes is for", () => {
      const v = places(["docs.python.org"], ["packages"])
      const all = [
        v,
        places(["docs.python.org", "example.org"], ["packages"]),
        places(["docs.python.org:8443"], ["packages"]),
        places(["docs.python.org"], ["packages", "project_code"]),
        ...[{ minutes: 240 }, { finish: { kind: "never" } }, { presetId: "other" }].map((m) => changed(v, (c) => Object.assign(of(c).sealed, m))),
        changed(v, (c) => { of(c).sealed.less.tools = [] }),
      ].map(digest)
      assert.equal(new Set(all).size, all.length)
    })
    test("§11.17: its own browser goes only with all of the internet", () => {
      const v = places(["docs.python.org"], ["packages"])
      of(v).sealed.browser = true
      refused(v, "forbidden", `${at}sealed.browser`)
      delete of(v).sealed.less
      of(v).sealed.network = "internet_only"
      assert.equal(of(reads(v)).sealed.browser, true)
    })
    test("held to places it may have another provider at its start; without internet not", () => {
      const v = places([], ["packages"])
      of(v).providerId = "or-main"
      assert.ok(reads(v))
      of(v).sealed.less = { network: "maker_only", clean: "no" }
      refused(v, "forbidden", `${at}providerId`)
    })
  })
}

describe("sealed.more_time (TS-68)", () => {
  const v = sample("sealed.more_time.request")
  test("it names the end the person saw, and that is part of what it means", () => {
    refused(changed(v, (c) => { delete c.endsAt }), "invalid", "endsAt")
    refused(changed(v, (c) => { c.endsAt = "soon" }), "invalid", "endsAt")
    assert.notEqual(digest(v), digest(changed(v, (c) => { c.endsAt += 1 })))
  })
  test("nobody says how much: a number of minutes reaches no handler", () => {
    assert.ok(!Object.hasOwn(reads({ ...v, minutes: 240 }), "minutes"))
  })
})

describe("isolated_choices.change", () => {
  const preset = sample("isolated_choices.change.request")
  const list = sample("isolated_choices.change.request~list")
  test("TS-65: it names the revision the person saw, and the yes is for the whole change", () => {
    refused(changed(preset, (c) => { delete c.basedOn }), "invalid", "basedOn")
    refused(changed(preset, (c) => { c.basedOn = "" }), "invalid", "basedOn")
    const all = [list, changed(list, (c) => { c.basedOn = "ch-8" }), changed(list, (c) => c.change.places.push("example.org")), changed(list, (c) => { c.change.agentsMay = false }), changed(list, (c) => { delete c.change.forFolder })].map(digest)
    assert.equal(new Set(all).size, all.length)
  })
  test("TS-60, TS-61: on a list `*.` may stand; numbers, home names and look-alikes not", () => {
    for (const n of [...good, ...many]) assert.deepEqual(reads(changed(list, (c) => { c.change.places = [n] }), n).change.places, [n])
    for (const n of bad) refused(changed(list, (c) => { c.change.places = ["example.org", n] }), "invalid", "change.places", n)
  })
  test("a preset says a place by itself only as a start does", () => {
    for (const n of [...many, "80.0.0.9"]) refused(changed(preset, (c) => { c.change.what.less.places.names = [n] }), "invalid", "change.what.less.places", n)
    refused(changed(preset, (c) => { delete c.change.what.less }), "invalid", "change.what.less")
    refused(changed(preset, (c) => { c.change.what.less.quietly = true }), "invalid", "change.what.less")
  })
  test("TS-62: a preset with the home network is never for agents, whatever is confirmed", () => {
    for (const what of [{ network: "home_network", readFolders: [] }, { network: "less", readFolders: [], less: { network: "home_network", clean: "own_left_out" } }]) {
      const v = changed(preset, (c) => { c.change.what = what })
      const r = read(v)
      assert.deepEqual(r.kind === "refused" && r.refusal, sample("isolated_choices.change.answer~home-network-for-agents").refused)
      assert.ok(reads(changed(v, (c) => { c.change.agentsMay = false })))
    }
    assert.equal(SAYS.homeNetworkNotForAgents, sample("isolated_choices.change.answer~home-network-for-agents").refused.says)
  })
  test("a name is one line with something to see in it", () => {
    for (const base of [preset, list]) {
      for (const name of ["", " ", "a\nb", "a\u202Eb", "a\u200Bb", "a\u001B[2J", "x".repeat(41)]) refused(changed(base, (c) => { c.change.name = name }), "invalid", "change.name", JSON.stringify(name))
      assert.ok(reads(changed(base, (c) => { c.change.name = "Äpfel & Birnen 🍐" })))
    }
  })
  test("an unknown kind, and numbers out of range → invalid", () => {
    refused(changed(preset, (c) => { c.change = { kind: "allow_all" } }), "invalid", "change.kind")
    refused(changed(preset, (c) => { c.change = { kind: "constructor" } }), "invalid", "change.kind")
    for (const minutes of [0, 241]) refused(changed(preset, (c) => { c.change = { kind: "agents_most_minutes", minutes } }), "invalid", "change.minutes")
    for (const days of [0, 366, null]) refused(changed(preset, (c) => { c.change = { kind: "old_copies", days } }), "invalid", "change.days")
  })
})

describe("sealed.work.push", () => {
  const v = sample("sealed.work.push.request")
  const asTheyAre = sample("sealed.work.push.request~branch-as-they-are")
  const branch = (b: string) => changed(v, (c) => { c.branch = b })
  test("TS-73: a branch's name is never an option, another ref or two of them", () => {
    for (const b of ["nebrio/sort-apple-photos", "fix", "a.b_c-D/9", "refs", "x".repeat(200)]) { assert.ok(isPushBranch(b), b); assert.ok(reads(branch(b), b)) }
    for (const b of [
      "--mirror", "-f", "+main", "main:prod", ":main", "refs/tags/v1", "refs/heads/main", "HEAD", "@", "a..b", "a@{1}", "", "/a", "a/", "a//b", ".a", "a/.b", "a.lock", "a.lock/b", "a.", "a b", "a~1", "a^", "a?", "a*", "a[b",
      "a\\b", "a\nb", "a\0", "ä", "a\u202Eb", "$(id)", "a;b", "a'b", "x".repeat(201),
    ]) { assert.ok(!isPushBranch(b), b); refused(branch(b), "invalid", "branch", JSON.stringify(b)) }
  })
  test("TS-73: nor the branch the pull request goes into", () => {
    refused(changed(v, (c) => { c.branch = "main" }), "invalid", "branch")
    refused(changed(v, (c) => { c.branch = c.pull.base = "release/2" }), "invalid", "branch")
    for (const base of ["--web", "a..b", "a b", "", "x".repeat(256)]) refused(changed(v, (c) => { c.pull.base = base }), "invalid", "pull.base", base)
  })
  test("TS-72, TS-74: it names the work, the place and the words the person saw, and the yes is for all of them", () => {
    for (const k of ["branch", "commits", "digest", "leaveOut", "placeMark", "text", "title"]) refused(changed(v, (c) => { delete c[k] }), "invalid", k)
    refused(changed(v, (c) => { c.commits = "all_of_them" }), "invalid", "commits")
    const all = [
      v, changed(v, (c) => { c.digest = "0".repeat(64) }), changed(v, (c) => { c.placeMark = "pm-4" }), branch("other"), changed(v, (c) => { c.title += "." }), changed(v, (c) => { c.text += " " }),
      changed(v, (c) => { c.leaveOut.pop() }), changed(v, (c) => { c.pull.draft = true }), changed(v, (c) => { c.pull.base = "next" }), changed(v, (c) => { delete c.pull }), asTheyAre,
    ].map(digest)
    assert.equal(new Set(all).size, all.length)
  })
  test("TS-74: title and text reach the handler exactly as they came; a title `--web` is a title", () => {
    const text = "Read this: @everyone #1\r\n\u202Eodd\u200D 👩‍💻\n-- \n$(id)"
    const r = reads(changed(v, (c) => { c.title = "--web"; c.text = text }))
    assert.deepEqual([r.title, r.text], ["--web", text])
    for (const title of ["", "  ", "a\nb", "a\rb", "a\u2028b", "a\0b", "x".repeat(257)]) refused(changed(v, (c) => { c.title = title }), "invalid", "title", JSON.stringify(title))
  })
  test("TS-75: commits as they are leave nothing out: a file said to stay would go all the same", () => {
    assert.ok(reads(asTheyAre))
    refused(changed(asTheyAre, (c) => { c.leaveOut = [".github/workflows/test.yml"] }), "invalid", "leaveOut")
  })
})

test("sealed.kept.discard names copies by their ids and the revision that was seen (TS-81)", () => {
  const v = sample("sealed.kept.discard.request")
  refused(changed(v, (c) => { delete c.basedOn }), "invalid", "basedOn")
  refused(changed(v, (c) => { c.what = { kind: "all" } }), "invalid", "what.kind")
  refused(changed(v, (c) => { c.what = { kind: "copies" } }), "invalid", "what.sessionIds")
  assert.notEqual(digest(v), digest(changed(v, (c) => c.what.sessionIds.push("a3a3a3a3-grid"))))
})

test("hostile: long names take no time", () => {
  const began = process.hrtime.bigint()
  for (const n of ["a.".repeat(500_000), "a-".repeat(500_000), `${"a".repeat(1_000_000)}.org`, "*.".repeat(500_000)]) assert.ok(!isPlaceName(n, { many: true }))
  for (const b of ["a/".repeat(500_000), "a.".repeat(500_000), ".lock".repeat(200_000)]) assert.ok(!isPushBranch(b))
  assert.ok(Number(process.hrtime.bigint() - began) / 1e6 < 500)
})

test("every request sample about isolated choices reads, whole", () => {
  let n = 0
  for (const s of listSamples().filter((x) => x.part === "request" && /^(sealed\.(more_time|kept|work\.(proposal|push))|isolated_choices)|~(places|fewer-tools|never-by-itself|start-places)/.test(x.name))) {
    assertSameMeaning(JSON.stringify(reads(sample(s.name), s.name)), loadSample(s.name).value, s.name)
    n++
  }
  assert.equal(n, 18)
})
