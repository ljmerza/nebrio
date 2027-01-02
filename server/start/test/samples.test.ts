/** The contract's samples: each request this part gets does what it says, and each sentence that stands in a sample is this part's, letter for letter. */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { SAYS } from "../src/says.ts"
import { refused, sample } from "./kit/samples.ts"
import { begin, refusal, talked, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const PRIYA = "/home/priya/code"
/** The sample's folders and files, made in the made-up home. */
function here(w: Bench, fields: any): any {
  const text = JSON.stringify(fields).replaceAll(PRIYA, path.join(w.home, "code"))
  for (const [p] of text.matchAll(new RegExp(`${path.join(w.home, "code")}/[^"]+`, "g"))) {
    if (/\.[a-z]+$/.test(p)) {
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, "made up")
    } else fs.mkdirSync(p, { recursive: true })
  }
  const { type: _t, requestId: _r, confirmed: _c, trust: _q, ...rest } = JSON.parse(text)
  return rest
}
const there = (w: Bench, says: string): string => says.replaceAll(path.join(w.home, "code"), PRIYA)

test("every sample of `session.start` starts what it asks for, after as many yeses as it has", LIMIT, async (t) => {
  const w = await world(t)
  w.runner.ownNames = ["docs.python.org"]
  for (const name of ["clean-start", "clean-with-home-network", "fewer-tools", "never-by-itself-with-browser", "no-internet", "no-internet-and-clean", "places", "sealed", "sealed-on-copy", "sealed-write", "small-image"]) {
    const s = sample(`session.start.request~${name}`)
    const fields = here(w, s)
    const n = w.runner.ops("prepare").length
    const a = await w.app.yes("session.start", fields)
    assert.ok(a.ok, `${name}: ${JSON.stringify(a.refused)}`)
    if (name !== "sealed-write") assert.equal(a.asked.length, s.confirmed.length, name)
    const { record } = w.runner.ops("prepare")[n]!
    assert.deepEqual([record.network, record.less, !!record.copy], [fields.sealed.network, fields.sealed.less, fields.sealed.onCopy === true], name)
    if (name === "no-internet") assert.equal(there(w, a.asked[0].says), refused("session.start.answer~less-needs-confirmation").confirmation.says)
  }
})

test("every sample of `schedule.put` is kept as it was set, after as many yeses as it has; one with folders to change asks for each", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  w.runner.ownNames = ["docs.python.org"]
  for (const name of ["", "~start", "~start-folders", "~start-no-internet", "~start-on-copy", "~start-places", "~weekdays"]) {
    const it = sample(`schedule.put.request${name}`)
    const fields = here(w, it)
    if (fields.what.kind === "message") fields.what.sessionId = s.id
    const a = await w.app.yes("schedule.put", fields)
    assert.ok(a.ok, `${name}: ${JSON.stringify(a.refused)}`)
    assert.deepEqual([a.ok.schedule.what, a.ok.schedule.when, a.ok.schedule.paused], [fields.what, fields.when, false], name)
    assert.deepEqual(Object.keys(a.ok.schedule).filter((k) => !["nextAt", "last"].includes(k)), Object.keys(sample("schedule.put.answer").ok.schedule).filter((k) => !["nextAt", "last"].includes(k)))
    assert.equal(a.asked.length > 0, fields.what.sealed !== undefined, name)
  }
  const first = w.app.news("schedules_changed").at(-1).schedules.find((x: any) => x.id === "sch-backup-1")
  const again = { ...here(w, sample("schedule.put.request")), basedOn: first.revision, when: { kind: "at", at: Date.now() + 3_600_000 }, paused: true }
  again.what.sessionId = s.id
  assert.equal((await w.app.ask("schedule.put", again)).ok.schedule.paused, true)
  for (const paused of [false, true]) assert.deepEqual((await w.app.ask("schedule.pause", { scheduleId: "sch-backup-1", paused })).ok, sample("schedule.pause.answer").ok)
  assert.deepEqual((await w.app.ask("schedule.remove", { scheduleId: "sch-backup-1" })).ok, { done: true, already: false })
  assert.deepEqual((await w.app.ask("schedule.remove", { scheduleId: "sch-backup-1" })).ok, sample("schedule.remove.answer").ok)
})

test("the noes of `schedule.put` in the samples' words: what would ask at a moment when nobody is there isn't set (NS-17, TS-114)", LIMIT, async (t) => {
  const w = await world(t)
  const when = { kind: "daily", time: "23:40" }
  const start = (more: object = {}) => ({ kind: "start", folder: w.folder, agent: "claude_code", caution: "ask", firstMessage: { text: "Go.", attachments: [] }, ...more })
  const isolated = (sealed: object = {}, more: object = {}) => start({ caution: "skip_asking", sealed: { network: "internet_only", readFolders: [], ...sealed }, ...more })
  const like = async (name: string, what: object, change: (s: string) => string = (s) => s): Promise<void> => {
    const r = refusal(await w.app.ask("schedule.put", { scheduleId: `sch-${randomUUID()}`, what, when }))
    const want = refused(`schedule.put.answer~${name}`)
    assert.deepEqual([r.cause, change(r.says), r.retry, r.field, r.wouldAsk], [want.cause, want.says, want.retry, want.field, want.wouldAsk], name)
  }
  await like("never-asks", start({ caution: "skip_asking" }))
  await like("folder-gone", start({ folder: path.join(w.home, "code", "gone") }))
  await like("session-gone", { kind: "message", sessionId: randomUUID(), text: "x", attachments: [] })
  await like("paid", start({ providerId: "prov-a", model: "claude-opus-5-5" }))
  w.accounts.untrusted = new Set([w.folder])
  await like("would-ask", start())
  w.accounts.untrusted = new Set()
  w.runner.asks = { kind: "own_question", title: "Choose the text style" }
  await like("own-questions", isolated())
  w.runner.asks = null
  const yes = refusal(await w.app.ask("schedule.put", { scheduleId: "sch-isolated", what: isolated({ onCopy: true }), when }))
  const want = refused("schedule.put.answer~needs-confirmation")
  assert.deepEqual([yes.says, yes.confirmation.says.replace("orchard", "choirbook"), yes.confirmation.kind], [want.says, want.confirmation.says, want.confirmation.kind])
  assert.equal(SAYS.lessWithProvider("Basalt relay"), refused("schedule.put.answer~less-with-provider").says)
  assert.equal(SAYS.ranOwnQuestion, sample("schedules_changed~own-question").schedules[0].last.says)
  await like("feature-off", isolated({ network: "less", less: { network: "places", clean: "no", places: { lists: [], names: ["docs.python.org"] } } }, { agent: "codex" }))
  w.runner.says.weigh = { refused: refused("schedule.put.answer~busy") }
  const busy = refusal(await w.app.ask("schedule.put", { scheduleId: "sch-isolated", what: isolated(), when }))
  assert.deepEqual(busy, refused("schedule.put.answer~busy"), "with when to try again")
  delete w.runner.says.weigh
  const { runner } = w
  w.options.isolated = { runner: null, says: refused("schedule.put.answer~machine-cannot").says }
  await like("machine-cannot", isolated())
  w.options.isolated = { runner }
  const notSetUp = refused("schedule.put.answer~provider-not-set-up")
  notSetUp.says = notSetUp.says.replace("attic-box", "desk-pc")
  const nobody = refusal(await w.app.ask("schedule.put", { scheduleId: "sch-nobody", what: start({ providerId: "nobody" }), when }))
  assert.deepEqual(nobody, notSetUp, "`machine_cannot` would hide isolated starts in the app")
  const inIt = refusal(await w.app.ask("schedule.put", { scheduleId: "sch-nobody", what: isolated({}, { providerId: "nobody" }), when }))
  assert.deepEqual(inIt, notSetUp)
  const unnamed = refusal(await w.app.ask("schedule.put", { scheduleId: "sch-nobody", what: start({ providerId: "prov-x" }), when }))
  assert.equal(unnamed.says, SAYS.providerNotThere("desk-pc", "prov-x"), "one whose name nobody knows is still told")
  const less = refusal(await w.app.ask("schedule.put", { scheduleId: "sch-isolated", what: isolated({ network: "less", less: { network: "maker_only", clean: "no" } }, { providerId: "prov-a" }), when }))
  assert.deepEqual([less.cause, less.field], ["forbidden", "what.providerId"])
  assert.equal((await w.storage.schedules.list()).length, 0)
})

test("the noes of `schedule.pause` in the samples' words: what couldn't be set any more isn't started again, whether it was paused or had stopped (NS-17, TS-114)", LIMIT, async (t) => {
  const w = await world(t)
  const when = { kind: "daily", time: "23:40" }
  const { runner } = w
  const orchard = w.project("ledger")
  const plain = { kind: "start", folder: orchard, agent: "claude_code", caution: "ask", firstMessage: { text: "Go.", attachments: [] } }
  const isolated = { ...plain, caution: "skip_asking", sealed: { network: "internet_only", readFolders: [] } }
  const cases: [string, object, () => unknown, () => unknown][] = [
    ["would-ask", plain, () => (w.accounts.untrusted = new Set([orchard])), () => (w.accounts.untrusted = new Set())],
    ["feature-off", { ...isolated, agent: "codex" }, () => (runner.says.weigh = { refused: { cause: "not_shut", says: "x", retry: "no", field: "sealed.less" } as never }), () => delete runner.says.weigh],
    ["machine-cannot", isolated, () => (w.options.isolated = { runner: null, says: refused("schedule.pause.answer~machine-cannot").says }), () => (w.options.isolated = { runner })],
    ["busy", isolated, () => (runner.says.weigh = { refused: refused("schedule.pause.answer~busy") }), () => delete runner.says.weigh],
    ["forbidden", plain, () => w.storage.schedules.update((f) => void ((f.schedules.at(-1)!.schedule.what as { caution: string }).caution = "skip_asking")), () => {}],
    ["folder-gone", plain, () => fs.rmSync(orchard, { recursive: true }), () => w.project("ledger")],
  ]
  for (const [name, what, breaks, mends] of cases) {
    for (const stopped of [false, true]) {
      const scheduleId = `sch-${name}-${stopped}`
      assert.ok((await w.app.yes("schedule.put", { scheduleId, what, when, paused: true })).ok, name)
      if (stopped) await w.storage.schedules.update((f) => void Object.assign(f.schedules.at(-1)!.schedule, { paused: false, state: { kind: "stopped", why: "failures", at: 1, says: "x" } }))
      await breaks()
      const r = refusal(await w.app.ask("schedule.pause", { scheduleId, paused: false }))
      const want = refused(`schedule.pause.answer~${name}`)
      assert.deepEqual({ ...r, says: there(w, r.says).replace("ledger", "choirbook") }, want, `${name} ${stopped}`)
      assert.deepEqual([w.storage.schedules.get(scheduleId)!.schedule.paused, (w.storage.schedules.get(scheduleId)!.schedule.state as { kind: string }).kind], stopped ? [false, "stopped"] : [true, "waiting"])
      await mends()
    }
  }
})

test("an isolated schedule that has no yes any more asks for it when it is started again, and takes the one that comes back (`schedule.pause`)", LIMIT, async (t) => {
  const w = await world(t)
  const want = refused("schedule.pause.answer~needs-confirmation")
  const request = sample("schedule.pause.request~with-yes")
  const folder = w.project("choirbook")
  const what = { kind: "start", folder, agent: "claude_code", caution: "skip_asking", firstMessage: { text: "Go.", attachments: [] }, sealed: { network: "internet_only", readFolders: [], onCopy: true } }
  assert.ok((await w.app.yes("schedule.put", { scheduleId: request.scheduleId, what, when: { kind: "daily", time: "23:40" }, paused: true })).ok)
  await w.storage.schedules.update((f) => void (f.schedules[0]!.agreed.length = 0))
  const r = refusal(await w.app.ask("schedule.pause", { scheduleId: request.scheduleId, paused: false }))
  const { id: _i, expiresAt: _e, ...asked } = r.confirmation
  const { id: _j, expiresAt: _f, ...wanted } = want.confirmation
  assert.deepEqual({ ...r, confirmation: asked }, { ...want, confirmation: wanted })
  const a = await w.app.ask("schedule.pause", { scheduleId: request.scheduleId, paused: false }, { confirmed: [r.confirmation.id] })
  assert.ok(a.ok, JSON.stringify(a.refused))
  assert.equal(request.confirmed.length, 1)
})
