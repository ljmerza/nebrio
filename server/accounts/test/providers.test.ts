/**
 * Providers end to end through the real live core, against a stand-in provider on a loopback port: keys typed once
 * and never shown again, addresses judged, checks that cost nothing, credit, trouble, removal.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { loadSample, assertSameMeaning } from "../../codec/src/testing/index.ts"
import { LIMIT, baseSummary, makeWorld, startProvider, until, type Frame, type World } from "./kit/world.ts"
import { MODELS_GAP } from "../src/says.ts"
import { PRIVATE_4, judgeAddress, judgeKey, privateIp } from "../src/providers/address.ts"

const KEY = "sk-or-good-key-0001"

function keyNowhere(w: World, key: string): void {
  const frames = JSON.stringify(w.app.frames)
  assert.equal(frames.includes(key), false, "the key went to a phone (AS-1)")
  assert.equal(JSON.stringify(w.problems).includes(key), false, "the key was logged (AS-1)")
  const stateDir = path.join(w.dir, "state")
  for (const f of fs.readdirSync(stateDir)) {
    const p = path.join(stateDir, f)
    if (!fs.statSync(p).isFile() || f === "providers.json") continue
    assert.equal(fs.readFileSync(p, "utf8").includes(key), false, `the key is in ${f}`)
  }
}

function withoutRequestId(f: Frame, sample: Frame): Frame {
  return { ...f, requestId: sample.requestId, seq: sample.seq }
}

test("provider.save: an OpenRouter key typed once is checked, kept 0600 and never shown again (AS-1, AS-2)", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  try {
    const a = await w.app.ask("provider.save", { kind: "openrouter", name: "Quincegate", address: `${p.url}/api`, key: { kind: "set", key: KEY }, models: { main: "quince/large" } })
    assert.equal(a.ok.check.result, "works")
    assert.equal(a.ok.provider.hasKey, true)
    assert.equal(a.ok.provider.name, "Quincegate")
    assert.deepEqual(a.ok.check.credit.keyRemaining, { microUsd: 18_600_000 })
    assert.deepEqual(a.ok.check.credit.spentToday, { microUsd: 940_000 })
    assert.equal(a.ok.check.credit.freeRequestsLeftToday, 61)
    await until(() => (w.app.picture.providers ?? []).some((x: Frame) => x.name === "Quincegate"), 3000, "providers_changed")
    assert.equal(w.app.picture.providers[0].id, "subscription", "the subscription first")
    const file = path.join(w.dir, "state", "providers.json")
    assert.equal(fs.statSync(file).mode & 0o777, 0o600)
    assert.ok(fs.readFileSync(file, "utf8").includes(KEY))
    keyNowhere(w, KEY)
    // Only its own address got it, and the public catalogue is read without it.
    assert.ok(p.requests.every((r) => r.key === undefined || r.key === KEY))
    const m = await w.app.ask("models.list", { agent: "claude_code", providerId: a.ok.provider.id })
    assert.equal(m.ok.models[0].model.id, "quince/large", "the person's named model first")
    assert.ok(m.ok.models.some((x: Frame) => x.model.id === "quince/small:free" && x.free === true))
    assert.ok(!m.ok.models.some((x: Frame) => x.model.id === "quince/notools"), "models that can't use tools are left out")
    assert.ok(!m.ok.models.some((x: Frame) => x.model.id.endsWith(":batch")))
    assert.ok(p.requests.filter((r) => r.path === "/api/v1/models").every((r) => r.key === undefined), "the public catalogue without the key")
    w.app.assertValid()
  } finally {
    await w.close()
    await p.close()
  }
})

test("AS-4: a key with a line break at its end is kept without it; one inside is refused and never stored", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  try {
    const a = await w.app.ask("provider.save", { kind: "openrouter", name: "Quincegate", address: `${p.url}/api`, key: { kind: "set", key: `${KEY}\r\n` }, models: {} })
    assert.equal(a.ok.check.result, "works")
    assert.ok(fs.readFileSync(path.join(w.dir, "state", "providers.json"), "utf8").includes(`"${KEY}"`))
    const b = await w.app.ask("provider.save", { kind: "openrouter", name: "Other", address: `${p.url}/api`, key: { kind: "set", key: "sk-or-abc\ndef" }, models: {} })
    const sample = loadSample("provider.save.answer~line-break").value as Frame
    assertSameMeaning(withoutRequestId(b, sample), sample)
    assert.equal(judgeKey("sk or key").ok, false)
    assert.equal(judgeKey("sk-é").ok, false)
    assert.equal(w.storage.providers.active().length, 1)
  } finally {
    await w.close()
    await p.close()
  }
})

test("AS-2: a new host with the key left empty: refused, everything stored is as it was, and the new host never got the key", LIMIT, async () => {
  const p = await startProvider({ keys: [KEY] })
  const q = await startProvider({ keys: [KEY] })
  const w = await makeWorld()
  try {
    const a = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Quincegate", address: p.url, key: { kind: "set", key: KEY }, models: {} })
    assert.equal(a.ok.check.result, "works")
    const id = a.ok.provider.id
    const before = structuredClone(w.storage.providers.get(id))
    // The host isn't changed by a different port on the same host? It is: the port is part of the host.
    const b = await w.app.ask("provider.save", { kind: "anthropic_compatible", providerId: id, basedOn: a.ok.provider.revision, name: "Quincegate", address: q.url.replace("127.0.0.1", "localhost"), key: { kind: "keep" }, models: {} })
    const sample = loadSample("provider.save.answer~new-host").value as Frame
    assertSameMeaning(withoutRequestId(b, sample), sample)
    assert.equal(q.requests.length, 0, "the new host received nothing")
    assert.deepEqual(w.storage.providers.get(id), before, "the entry with its key is as it was")
    assert.equal(w.app.picture.providers.find((x: Frame) => x.id === id)?.hasKey, true)
    // A check with `keep` toward another host is refused the same way.
    const c = await w.app.ask("provider.check", { kind: "anthropic_compatible", providerId: id, address: q.url, key: { kind: "keep" } })
    assert.equal(c.refused.cause, "invalid")
    assert.equal(c.refused.field, "key")
    assert.equal(c.refused.says, b.refused.says, "a check says the same as a save")
    // It still works where it belongs, and with a key of its own the entry moves.
    assert.equal((await w.app.ask("provider.check", { kind: "anthropic_compatible", providerId: id, address: p.url, key: { kind: "keep" } })).ok.result, "works")
    assert.equal(q.requests.length, 0)
    const d = await w.app.ask("provider.save", { kind: "anthropic_compatible", providerId: id, basedOn: a.ok.provider.revision, name: "Quincegate", address: q.url, key: { kind: "set", key: KEY }, models: {} })
    assert.equal(d.ok.check.result, "works")
    assert.equal(w.storage.providers.get(id)!.address, q.url)
  } finally {
    await w.close()
    await p.close()
    await q.close()
  }
})

test("AS-3: a plain address on the public internet isn't saved, because the key could be read on the way", LIMIT, async () => {
  const w = await makeWorld({ lookup: async (h) => (h === "gateway.lan" ? ["192.168.6.50"] : h === "sneaky.lan" ? ["203.0.113.78"] : []) })
  try {
    const a = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Quincegate", address: "http://api.quincegate.example", key: { kind: "set", key: KEY }, models: {} })
    const sample = loadSample("provider.save.answer~plain-address").value as Frame
    assertSameMeaning(withoutRequestId(a, sample), sample)
    const b = await w.app.ask("provider.check", { kind: "anthropic_compatible", address: "http://sneaky.lan:4000", key: { kind: "set", key: KEY } })
    assert.equal(b.refused.cause, "forbidden", "a private-looking name that leads to the internet")
    const c = await w.app.ask("provider.check", { kind: "anthropic_compatible", address: "https://priya:acorn@api.quincegate.example", key: { kind: "set", key: KEY } })
    assert.equal(c.refused.cause, "forbidden", "no user name or password in an address")
    assert.equal(w.storage.providers.active().length, 0)
    // One address out of the middle of each private network, and one of the ranges the standards keep for examples (RFC 5737, 3849).
    for (const ok of [...PRIVATE_4.map(([first]) => `http://${first.replace(/0$/, "77")}:9191`), "http://[fd3c:9a::77]:9191", "http://localhost:9191", "http://attic.heron.ts.net", "https://quincegate.example/anthropic/v1"]) assert.equal(judgeAddress(ok).ok, true, ok)
    for (const no of ["ftp://attic.lan", "http://198.51.100.77", "http://[2001:db8::77]", "http://quincegate.example"]) assert.equal(judgeAddress(no).ok, false, no)
    const v1 = judgeAddress("https://quincegate.example/anthropic/v1/")
    assert.equal(v1.ok && v1.address, "https://quincegate.example/anthropic", "a /v1 at the end would double")
    assert.equal(privateIp("169.254.63.8"), true)
    assert.equal(privateIp("::ffff:203.0.113.77"), false)
  } finally {
    await w.close()
  }
})

test("AS-3: the private networks stand in the order of their numbers, and each ends where it ends", () => {
  const number = (ip: string): number => ip.split(".").reduce((n, part) => n * 256 + Number(part), 0)
  const address = (n: number): string => [24, 16, 8, 0].map((bits) => Math.floor(n / 2 ** bits) % 256).join(".")
  const firsts = PRIVATE_4.map(([first]) => number(first))
  assert.deepEqual(firsts, [...firsts].sort((a, b) => a - b))
  for (const [first, bits] of PRIVATE_4) {
    const from = number(first), next = from + 2 ** (32 - bits)
    assert.deepEqual([from - 1, from, next - 1, next].map((n) => privateIp(address(n))), [false, true, true, false], first)
  }
})

test("AS-3: a plain name saved while it led home gets no key any more once it leads to the internet, by whatever asks", LIMIT, async () => {
  const p = await startProvider()
  let leadsTo = "127.0.0.1"
  const w = await makeWorld({ lookup: async () => [leadsTo] })
  try {
    const address = p.url.replace("127.0.0.1", "localhost")
    const a = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Quincegate", address, key: { kind: "set", key: KEY }, models: {} })
    assert.equal(a.ok?.check.result, "works", JSON.stringify(a))
    const before = p.requests.length
    leadsTo = "203.0.113.78"
    const { id } = a.ok.provider
    assert.equal((await w.app.ask("models.list", { agent: "claude_code", providerId: id })).ok.gap, MODELS_GAP.provider("Quincegate"))
    await w.accounts.providers.troubleHeard(id, "silent")
    await w.time.advance(6 * 60_000)
    assert.equal(p.requests.length, before, "nothing went there")
    leadsTo = "127.0.0.1"
    await w.time.advance(6 * 60_000)
    await until(() => p.requests.length > before, 30_000, "asked again once it leads home")
  } finally {
    await w.close()
    await p.close()
  }
})

test("an unreachable provider is saved, and told the key wasn't tried", LIMIT, async () => {
  const p = await startProvider()
  const url = p.url
  await p.close()
  const w = await makeWorld()
  try {
    const a = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Quincegate", address: url, key: { kind: "set", key: KEY }, models: {} })
    assert.deepEqual(a.ok.check, { result: "not_tried", why: "no_answer" })
    assert.equal(a.ok.provider.hasKey, true)
    assert.equal(w.storage.providers.active().length, 1)
  } finally {
    await w.close()
  }
})

test("AS-2: a provider that takes too long counts as silent, and one that points to another address isn't asked there", LIMIT, async () => {
  const slow = await startProvider({ mode: "slow" })
  const redirect = await startProvider({ mode: "redirect" })
  const w = await makeWorld({ waits: { key: 1_000 } })
  try {
    const t0 = Date.now()
    const a = await w.app.ask("provider.check", { kind: "anthropic_compatible", address: slow.url, key: { kind: "set", key: KEY } })
    assert.deepEqual(a.ok, { result: "not_tried", why: "no_answer" })
    assert.ok(Date.now() - t0 < 5_000)
    const b = await w.app.ask("provider.check", { kind: "anthropic_compatible", address: redirect.url, key: { kind: "set", key: KEY } })
    assert.deepEqual(b.ok, { result: "address_wrong", says: "Something else is at this address: it answered with 302." })
    assert.equal(redirect.requests.length, 1)
  } finally {
    await w.close()
    await slow.close()
    await redirect.close()
  }
})

test("provider.check: a refused key, no credit, a cap the person set on the key told apart from it, a pause, another service", LIMIT, async () => {
  const w = await makeWorld()
  const made: Awaited<ReturnType<typeof startProvider>>[] = []
  try {
    const cases: [Parameters<typeof startProvider>[0], "anthropic_compatible" | "openrouter", Frame][] = [
      [{ mode: "refuses" }, "anthropic_compatible", { result: "key_refused", says: "this key isn't known here" }],
      [{ mode: "no_credit" }, "anthropic_compatible", { result: "empty", says: "Insufficient credits" }],
      [{ mode: "no_credit" }, "openrouter", { result: "empty", says: "Insufficient credits" }],
      ...["api_key", "key_limit", "workspace"].map((scope): (typeof cases)[number] => [{ mode: "own_cap", scope }, "openrouter", { result: "cap_reached" }]),
      [{ mode: "rate_limited" }, "anthropic_compatible", { result: "not_tried", why: "paused", says: "slow down", retryAfterSeconds: 120 }],
      [{ mode: "not_this_api" }, "anthropic_compatible", { result: "address_wrong", says: "no such page" }],
      [{ mode: "something_else" }, "anthropic_compatible", { result: "address_wrong", says: "A web page is at this address, not a service for Claude Code." }],
      [{ mode: "no_list" }, "anthropic_compatible", { result: "works", noList: true }],
      [{ mode: "no_list", keys: ["another"] }, "anthropic_compatible", { result: "key_refused", says: "this key isn't known here" }],
      [{ mode: "works" }, "anthropic_compatible", { result: "works", models: [{ id: "medlar-large", label: "Medlar Large" }, { id: "medlar-small", label: "Medlar Small" }] }],
      [{ mode: "works" }, "openrouter", { result: "works", models: [{ id: "quince/large", label: "Quince Large" }, { id: "quince/small:free", label: "Quince Small (free)" }] }],
    ]
    for (const [mode, kind, want] of cases) {
      const p = await startProvider(mode)
      made.push(p)
      const r = await w.app.ask("provider.check", { kind, address: kind === "openrouter" ? `${p.url}/api` : p.url, key: { kind: "set", key: KEY } })
      const { credit, ...said } = r.ok
      assert.deepEqual(said, want, JSON.stringify(mode))
      assert.equal(credit !== undefined, kind === "openrouter" && mode?.mode !== "no_credit")
      const version = kind === "openrouter" ? [] : ["anthropic-version"]
      assert.deepEqual(p.requests[0]!.headers, ["accept", ...version, "authorization", "connection", "host", "user-agent"], "the key in the one place the agent will give it")
    }
    assert.equal(w.storage.providers.active().length, 0, "a check saves nothing")
  } finally {
    await w.close()
    for (const p of made) await p.close()
  }
})

test("provider.save: a refused key keeps the form open and nothing is saved; a change based on an older one, a name that is taken or empty and a missing key are refused in words", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  try {
    const bad = await w.app.ask("provider.save", { kind: "openrouter", name: "Quincegate", address: `${p.url}/api`, key: { kind: "set", key: "sk-or-wrong" }, models: {} })
    assert.equal(bad.ok.check.result, "key_refused")
    assert.equal(w.storage.providers.active().length, 0)
    const a = await w.app.ask("provider.save", { kind: "openrouter", name: "Quincegate", address: `${p.url}/api`, key: { kind: "set", key: KEY }, models: {} })
    const b = await w.app.ask("provider.save", { kind: "openrouter", name: "quincegate", address: `${p.url}/api`, key: { kind: "set", key: KEY }, models: {} })
    const taken = loadSample("provider.save.answer~name-taken").value as Frame
    assert.deepEqual([b.refused.cause, b.refused.says, b.refused.field], [taken.refused.cause, taken.refused.says.replace(/"[^"]+"/, '"Quincegate"'), taken.refused.field])
    assert.deepEqual(w.storage.providers.active().map((x) => x.name), ["Quincegate"])
    const none = await w.app.ask("provider.save", { kind: "openrouter", name: "Third", address: `${p.url}/api`, key: { kind: "keep" }, models: {} })
    assert.deepEqual([none.refused.cause, none.refused.field], ["invalid", "key"])
    const edit = await w.app.ask("provider.save", { kind: "openrouter", providerId: a.ok.provider.id, basedOn: a.ok.provider.revision, name: "Quincegate", address: `${p.url}/api`, key: { kind: "keep" }, models: { main: "quince/large" } })
    assert.equal(edit.ok.provider.models.main, "quince/large")
    const stale = await w.app.ask("provider.save", { kind: "openrouter", providerId: a.ok.provider.id, basedOn: a.ok.provider.revision, name: "Q", address: `${p.url}/api`, key: { kind: "keep" }, models: {} })
    const sample = loadSample("provider.save.answer~stale").value as Frame
    assert.deepEqual([stale.refused.cause, stale.refused.says, stale.refused.retry], [sample.refused.cause, sample.refused.says, sample.refused.retry])
    const long = await w.app.ask("provider.save", { kind: "openrouter", name: " \t ", address: `${p.url}/api`, key: { kind: "none" }, models: {} })
    assert.deepEqual([long.refused.cause, long.refused.says], ["invalid", "A provider's name has 1 to 36 characters."])
    keyNowhere(w, KEY)
  } finally {
    await w.close()
    await p.close()
  }
})

test("provider.credit: OpenRouter keys only, read again once the figure is older than 30 seconds; others have none, never zero", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  try {
    const a = await w.app.ask("provider.save", { kind: "openrouter", name: "Quincegate", address: `${p.url}/api`, key: { kind: "set", key: KEY }, models: {} })
    p.credit = 3.5
    assert.deepEqual((await w.app.ask("provider.credit", { providerId: a.ok.provider.id })).ok.keyRemaining, { microUsd: 18_600_000 }, "as read just now")
    await w.time.advance(30_001)
    const c = await w.app.ask("provider.credit", { providerId: a.ok.provider.id })
    assert.deepEqual(c.ok.keyRemaining, { microUsd: 3_500_000 })
    const g = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Home", address: p.url, key: { kind: "set", key: KEY }, models: {} })
    assert.equal(g.ok.check.result, "works")
    const n = await w.app.ask("provider.credit", { providerId: g.ok.provider.id })
    assert.equal(n.refused.cause, "machine_cannot")
    assert.equal((await w.app.ask("provider.credit", { providerId: "pv-nope" })).refused.cause, "gone")
  } finally {
    await w.close()
    await p.close()
  }
})

const [MINUTE, HOUR, DAY] = [60_000, 3600_000, 24 * 3600_000]
const shown = (w: World, id: string): Frame | undefined => w.app.picture.providers.find((x: Frame) => x.id === id)
const quincegate = async (w: World, url: string): Promise<string> =>
  (await w.app.ask("provider.save", { kind: "openrouter", name: "Quincegate", address: `${url}/api`, key: { kind: "set", key: KEY }, models: {} })).ok.provider.id

test("AS-27: once the money is gone it is read every 5 minutes for an hour, then every hour; when some was added that is noticed, and the trouble ends", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  const reads = () => p.requests.filter((r) => r.path.endsWith("/key")).length
  /** On to the next reading, which is planned once the one before was answered and handled. */
  const next = async (min: number): Promise<void> => {
    const before = reads()
    const ms = min * 60_000
    await until(() => w.time.dueIn().some((due) => due > ms - 10_000 && due <= ms), 3000, `a reading planned in ${min} minutes`)
    await w.time.advance(ms + 10)
    await until(() => reads() > before, 3000, "read again")
  }
  try {
    const id = await quincegate(w, p.url)
    p.mode = "no_credit"
    await w.time.advance(30_001)
    await w.app.ask("provider.credit", { providerId: id })
    await until(() => shown(w, id)?.trouble?.kind === "empty", 3000, "no credit shown")
    const { occurrence } = shown(w, id)!.trouble
    for (let i = 0; i < 12; i++) await next(5)
    await next(60)
    assert.equal(shown(w, id)!.trouble.occurrence, occurrence, "one trouble all along")
    p.mode = "works"
    await next(60)
    await until(() => !shown(w, id)?.trouble, 3000, "trouble ended")
    const last = reads()
    await w.time.advance(3 * 3600_000)
    assert.equal(reads(), last, "and never by a clock besides")
  } finally {
    await w.close()
    await p.close()
  }
})

test("a key without a cap of its own says nothing about money: the trouble stands until a session on it has an answer again", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  try {
    const id = await quincegate(w, p.url)
    await w.accounts.providers.troubleHeard(id, "empty")
    p.mode = "no_cap"
    await w.time.advance(30_001)
    const credit = await w.app.ask("provider.credit", { providerId: id })
    assert.equal(credit.ok.keyRemaining, undefined)
    assert.equal(shown(w, id)?.trouble?.kind, "empty", "reading it says nothing")
    const tried = await w.app.ask("provider.check", { providerId: id, kind: "openrouter", key: { kind: "keep" } })
    assert.equal(tried.ok.result, "works", "the key does")
    assert.equal(shown(w, id)?.trouble?.kind, "empty", "and trying it no more")
    const { since } = shown(w, id)!.trouble
    await w.accounts.providers.replied(id, since - 1)
    assert.equal(shown(w, id)?.trouble?.kind, "empty", "an answer from before")
    await w.accounts.providers.replied(id, since + 1)
    await until(() => !shown(w, id)?.trouble, 3000, "an answer was paid for")
  } finally {
    await w.close()
    await p.close()
  }
})

test("nobody added money for a week: it isn't asked for ever, and is read again once somebody looks", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  const reads = () => p.requests.filter((r) => r.path.endsWith("/key")).length
  try {
    const id = await quincegate(w, p.url)
    p.mode = "no_credit"
    await w.accounts.providers.troubleHeard(id, "empty")
    // As if the server were started again when it had been empty for a week but an hour and a half.
    const { store } = w.accounts.providers.o
    const e = store.get(id)!
    await store.save({ ...e, trouble: { ...(e.trouble as { since: number }), since: w.time.now() - 7 * DAY + 90 * MINUTE } } as never)
    // Each time they plan a reading. The stand-in counts a question as it comes; the next one is planned only when its answer is there:
    // as the trouble is heard once more, and again, in that one's place, when the reading is over.
    let planned = 0
    Object.assign(w.accounts.providers.o, { timer: { after: (ms: number, fn: () => void) => (planned++, w.time.after(ms, fn)) } })
    w.accounts.providers.start()
    const before = reads()
    await w.time.advance(HOUR + 10)
    await until(() => reads() === before + 1, 3000, "asked while the week lasts")
    await until(() => planned === 3, 3000, "the next reading planned")
    await w.time.advance(HOUR + 10)
    await until(() => reads() === before + 2, 3000, "and by the reading planned then")
    await w.time.advance(5 * HOUR)
    assert.equal(reads(), before + 2)
    p.mode = "works"
    await w.app.ask("provider.credit", { providerId: id })
    await until(() => !shown(w, id)?.trouble, 3000, "noticed by whoever looks")
  } finally {
    await w.close()
    await p.close()
  }
})

test("what is left is read afresh when something that costs is about to begin with it, unless it was just read", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  try {
    const id = await quincegate(w, p.url)
    const left = () => shown(w, id)?.credit?.keyRemaining?.microUsd
    await until(() => left() === 18_600_000, 3000, "read while it was saved")
    p.credit = 2.05
    assert.equal(w.accounts.forStarts.providers.get(id)?.name, "Quincegate")
    await w.time.advance(30_001)
    assert.equal(left(), 18_600_000, "a figure of a moment ago isn't read again")
    w.accounts.forStarts.providers.get(id)
    await until(() => left() === 2_050_000, 3000, "the card shows the new figure")
  } finally {
    await w.close()
    await p.close()
  }
})

test("AS-25: removing a provider asks remove_provider (saying how many sessions stop); its sessions say it's gone and never fall back", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  try {
    const a = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Basalt relay", address: p.url, key: { kind: "set", key: KEY }, models: {} })
    const id = a.ok.provider.id
    for (const n of [1, 2]) {
      const s = baseSummary(`sess-${n}-quince`, { provider: { id, name: "Basalt relay" }, state: { kind: "at_rest", outcome: "done" } as never })
      w.sessions.add({ id: s.id, at: null, summary: s })
    }
    const { first, answer } = await w.app.askConfirmed("provider.remove", { providerId: id })
    assert.equal(first.refused.confirmation.kind, "remove_provider")
    assert.equal(first.refused.confirmation.says, (loadSample("provider.remove.answer~needs-confirmation").value as Frame).refused.confirmation.says)
    assert.deepEqual(answer.ok, { done: true, already: false })
    await until(() => [1, 2].every((n) => w.app.session(`sess-${n}-quince`)?.stop?.wall?.kind === "provider_gone"), 5000, "provider_gone on both")
    for (const n of [1, 2]) {
      const s = w.app.session(`sess-${n}-quince`)!
      assert.deepEqual(s.stop.whatNext, { kind: "something_first", first: "provider" })
      assert.equal(s.provider.id, id, "still on the removed provider: never the subscription")
    }
    assert.equal(w.storage.providers.get(id)!.key, undefined, "its key deleted")
    assert.ok(!w.app.picture.providers.some((x: Frame) => x.id === id))
    const again = await w.app.ask("provider.remove", { providerId: id })
    assert.deepEqual(again.ok, { done: true, already: true })
    assert.equal(w.accounts.forStarts.providers.get(id), null)
    const no = await w.app.ask("provider.remove", { providerId: "subscription" })
    assert.deepEqual([no.refused.cause, no.refused.says], ["invalid", "The subscription can't be removed."])
    assert.equal((await w.app.ask("provider.remove", { providerId: "pv-nope" })).refused.cause, "gone")
    w.app.assertValid()
  } finally {
    await w.close()
    await p.close()
  }
})

test("a damaged providers file: providers shown as none, their sessions say the provider is gone", LIMIT, async () => {
  const dir = (await makeWorld({ start: false }).then(async (w) => {
    const d = w.dir
    await w.accounts.stop()
    w.core.stop()
    w.terminals.stop()
    await w.storage.idle()
    return d
  }))
  fs.writeFileSync(path.join(dir, "state", "providers.json"), "{ not json")
  const w = await makeWorld({ dir })
  try {
    assert.deepEqual(w.app.picture.providers.map((x: Frame) => x.id), ["subscription"])
    const s = baseSummary("sess-lost-1", { provider: { id: "pv-old", name: "Old relay" } })
    w.sessions.add({ id: s.id, at: null, summary: s })
    await until(() => w.app.session("sess-lost-1")?.stop?.wall?.kind === "provider_gone", 5000, "provider_gone")
    assert.ok(w.problems.some((x) => (x as { kind: string }).kind === "provider_lost"))
  } finally {
    await w.close()
  }
})
