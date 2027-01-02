/**
 * Long runs of anything in any order. The seeds are printed; `LIVE_SEED=<seed>` repeats one run exactly.
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { ok, refuse, type SessionSummary } from "../../codec/src/index.ts"
import { FEATURES } from "../../../contract/ts/connection.ts"
import { listSamples } from "../../codec/src/testing/index.ts"
import {
  assertSamePicture, builtServer, causeOf, chance, confirmationOf, mistakes, OWNER, PHONE, sample, serves, session, THIEF, wholePicture, without, type FakeApp, type Json, type TestServer,
} from "./helpers.ts"

const DEVICES = [PHONE, OWNER, THIEF]
const FIXED = [1, 20261214]
const SEEDS = process.env.LIVE_SEED ? [Number(process.env.LIVE_SEED)] : [Date.now() % 2_147_483_647, ...FIXED]
/** Runs `body` once for each seed. */
function runs(title: string, body: (seed: number, tell: (what: string) => void) => Promise<void>) {
  for (const seed of SEEDS) it(`${title} (seed ${seed})`, (t) => body(seed, (what) => t.diagnostic(`LIVE_SEED=${seed}: ${what}`)))
}

/** One change to the picture, of any unit, or news. */
function change(s: TestServer, rnd: () => number): void {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]
  const p = s.core.picture
  const v = p.view()
  /** Any sample of an event that the server may send. */
  const any = (type: string, field: string) => sample(pick(listSamples().filter((x) => x.message === type && !x.name.includes("unknown"))).name)[field] as never
  const fetching = sample("speech_changed~fetching").speech as Json
  const at = Math.floor(rnd() * 1_000)
  const { settings } = wholePicture()
  const changes: (() => unknown)[] = [
    () => p.setSession(session(`s-${at % 9}`, { refusedCalls: at % 20, stirredAt: s.time.now() })),
    () => v.sessions.length && p.setSession({ ...pick(v.sessions), stirredAt: s.time.now() + at } as SessionSummary),
    () => v.sessions.length && p.setSession({ ...pick(v.sessions), callsOut: { running: at % 3, background: 0 } } as SessionSummary),
    () => v.sessions.length && p.setSession({ ...pick(v.sessions), agentSeconds: at } as SessionSummary),
    () => v.sessions.length && p.setSession({
      ...pick(v.sessions), state: at % 4 ? { kind: "under_way", because: "set_going" } : { kind: "at_rest", outcome: "done" },
      awaited: { counted: at % 4 ? [{ kind: "agent_program", count: at % 4 }] : [], alsoRuns: at % 2 ? [{ kind: "command", count: 1 }] : [], ended: 0, endedBadly: 0 },
      turn: undefined, // its own is over
    } as SessionSummary),
    () => v.sessions.length && p.removeSession(pick(v.sessions).id, at % 2 ? { why: "ended" } : { why: "moved", moved: { to: "s-x", how: "cleared", old: "still_there", at: 1 } }),
    () => v.sessions.length && p.setActivity(pick(v.sessions).id, any("session_activity", "activity")),
    () => p.setSettings({ ...settings, allowedFolders: at % 2 === 0 ? [{ folder: "/home/priya/songs", since: 1, deviceName: "Priya's phone" }] : [] }, at % 3 ? "Priya's phone" : undefined),
    () => p.setDevices(v.devices.map((d) => ({ ...d, connectedNow: rnd() < 0.5 }))),
    () => p.setServer({ ...v.server, battery: { kind: "reading", percent: at % 100, power: "on_battery", readAt: 1 } } as never),
    () => p.setAgent({ ...v.agents[0], version: `2.1.${at % 5}` }),
    () => p.setAppOffer(at % 2 ? null : any("app_offer_changed", "appOffer")),
    () => p.setSignIn(any("signin_changed", "signIn")),
    () => p.setSchedules(any("schedules_changed", "schedules")),
    () => p.setSealedLine(any("sealed_line_changed", "line")),
    () => p.setSealedStatus(any("sealed_status_changed", "status")),
    () => p.setAccounts(any("accounts_changed", "accounts")),
    () => p.setSpeech(at % 3 ? ({ ...fetching, state: { ...(fetching.state as Json), got: at } } as never) : any("speech_changed", "speech")),
    () => p.setIsolatedChoices(any("isolated_choices_changed", "choices")),
    () => p.setIsolatedAnswers(any("isolated_answers_changed", "answers")),
    () => p.setCompanions(any("companions_changed", "companions")),
    () => p.setToolServerSignIn(any("toolserver_signin_changed", "signIn")),
    () => p.setServerUpdate(any("server_update_changed", "serverUpdate")),
    () => p.setProviders(any("providers_changed", "providers")),
    () => s.core.tell(without(sample("ask_settled"), "seq") as never),
    () => (at % 2 ? s.core.withdraw(pick(FEATURES)) : s.core.offer(...FEATURES)),
    () => {
      s.notices.push({ kind: "set_aside", says: `File ${s.notices.length} was set aside.`, at: s.notices.length })
      if (at % 2) s.core.noticesFound()
    },
  ]
  pick(changes)()
}

describe("the picture", () => {
  runs("two devices hold the same picture as the server after a thousand events, whoever came late", async (seed, tell) => {
    const rnd = chance(seed)
    const s = builtServer()
    const [a, b] = [s.app(PHONE).hello().alive(s.time), s.app(OWNER).hello().alive(s.time)]
    let late: FakeApp | undefined
    for (let n = 0; a.lastSeq < 1_000 && n < 20_000; n++) {
      change(s, rnd)
      if (rnd() < 0.2) await s.time.advance(Math.floor(rnd() * 1_500))
      if (a.lastSeq > 500) late ??= s.app(OWNER).hello().alive(s.time)
    }
    assert.ok(a.lastSeq >= 1_000)
    await s.time.advance(61_000)
    s.core.noticesFound()
    assert.ok(s.notices.length > 0)
    const heard = (...apps: FakeApp[]) => apps.flatMap((x) => x.of("server_changed").flatMap((e) => ((e.notices ?? []) as Json[]).map((n) => n.at as number))).sort((x, y) => x - y)
    for (const device of [[a], [b, late!]]) assert.deepEqual(heard(...device), s.notices.map((n) => n.at), "each device heard each notice once")
    const bare = (x: FakeApp) => ({ ...x.view(), devices: (x.view().devices as Json[]).map((d) => without(d, "thisDevice")) })
    for (const app of [a, b, late!]) {
      assert.equal(app.gap, false)
      assert.deepEqual(bare(app), bare(a))
      assertSamePicture(s, app)
    }
    assert.deepEqual(mistakes(s), [])
    tell(`${a.lastSeq} events`)
    s.core.stop()
  })

  runs("an event that is lost on the way is noticed at the next one; the app comes again and is right", async (seed, tell) => {
    const rnd = chance(seed)
    const s = builtServer()
    let app = s.app().hello()
    let gaps = 0
    for (let n = 0; n < 1_500; n++) {
      const lost = rnd() < 0.05
      let wrong = false
      app.lose = (f) => lost && f.seq !== undefined && f.type !== "answer" && !wrong && (wrong = true)
      const seen = app.lastSeq
      change(s, rnd)
      app.lose = () => false
      if (!wrong && app.lastSeq === seen) continue
      if (app.gap) {
        gaps++
        app.socket.drop(1000)
        app = s.app().hello()
        assert.equal(app.gap, false)
        assertSamePicture(s, app)
      }
    }
    assert.ok(gaps > 10, `${gaps}`)
    // What was lost last is noticed by the next event, whichever it is.
    s.core.picture.setSettings({ ...s.core.picture.view().settings, newestModel: !s.core.picture.view().settings.newestModel } as never)
    if (app.gap) app = s.app().hello()
    assertSamePicture(s, app)
    tell(`${gaps} gaps`)
    s.core.stop()
  })
})

describe("requests", () => {
  runs("VS-1, TS-6, CS-55: with repeats, drops, slow readers, removals and yeses of every kind: nothing is done twice or without its own yes, and no app sees a gap", async (seed, tell) => {
    const rnd = chance(seed)
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]
    const pause = async () => {
      if (rnd() < 0.4) await new Promise((r) => setImmediate(r))
    }
    /** How often each device was paired again: what it asked before is new then. */
    const paired = new Map<string, number>()
    /** How often each request did its thing, by device, pairing and id. */
    const renamed = new Map<string, number>()
    /** Every job ended: by whom, which, with which tokens. */
    const ended: { deviceId: string; sessionId: string; yes: string[] }[] = []
    const removed = new Set<string>()
    const s: TestServer = builtServer({
      handlers: {
        ...serves("session.rename", async (req, ctx) => {
          const key = `${ctx.deviceId} ${paired.get(ctx.deviceId) ?? 0} ${ctx.requestId}`
          await pause()
          const cur = s.core.picture.view().sessions.find((x) => x.id === req.sessionId)
          if (!cur) return refuse("gone", "x")
          renamed.set(key, (renamed.get(key) ?? 0) + 1)
          s.core.picture.setSession({ ...cur, refusedCalls: Math.floor(rnd() * 9) })
          return ok({ taken: "now" })
        }),
        ...serves("session.end", async (req, ctx) => {
          const q = { kind: "end_job" as const, says: `End ${String(req.sessionId)}?` }
          let refused = ctx.ask(q)
          if (refused) return refused
          await pause()
          refused = ctx.ask(q)
          if (refused) return refused
          assert.ok(!removed.has(ctx.deviceId), `not for a removed device (seed ${seed})`)
          ended.push({ deviceId: ctx.deviceId, sessionId: req.sessionId as string, yes: (req.confirmed ?? []) as string[] })
          return ok({ done: true, already: false })
        }),
      },
    })
    const all = s.core.picture.view().devices
    const apps: FakeApp[] = []
    const live = () => apps.filter((a) => a.open)
    /** An app: seldom one whose device was removed and which nobody has closed yet. */
    const anyApp = () => {
      const paired = live().filter((x) => !removed.has(x.deviceId))
      return pick(paired.length && rnd() < 0.9 ? paired : live())
    }
    const sent: { deviceId: string; frame: Json }[] = []
    const send = (a: FakeApp, frame: Json) => (sent.push({ deviceId: a.deviceId, frame }), a.send(frame))
    /** Every yes offered: to whom, for which job. */
    const offered = new Map<string, { deviceId: string; sessionId: string }>()
    const JOBS = ["job-1", "job-2"]
    for (let step = 0; step < 700; step++) {
      const r = rnd()
      if (rnd() < 0.2) s.core.picture.setSession(session(`s-${step % 9}`))
      const a = live().length ? anyApp() : undefined
      if (r < 0.25) change(s, rnd)
      else if (r < 0.33) {
        const d = pick(DEVICES)
        if (!removed.has(d)) apps.push(s.app(d).hello().alive(s.time))
      } else if (r < 0.37) a?.socket.drop(1006)
      else if (r < 0.38 && a) a.socket.queued = 9 * 1024 * 1024
      else if (r < 0.41) {
        const d = pick(DEVICES)
        if (removed.delete(d)) paired.set(d, (paired.get(d) ?? 0) + 1)
        else {
          removed.add(d)
          s.core.forgetDevice(d)
          for (const x of apps) if (x.deviceId === d && rnd() < 0.9) x.socket.drop(4330)
        }
        s.core.picture.setDevices(all.filter((x) => !removed.has(x.deviceId)))
      } else if (r < 0.5 && a) send(a, { type: "session.rename", requestId: `r-${step}`, sessionId: `s-${step % 9}`, name: `marked ${step}` })
      else if (r < 0.75 && a) {
        for (const x of apps) for (const [id, answers] of x.answers) for (const answer of answers) {
          if (causeOf(answer) !== "needs_confirmation") continue
          const { frame } = sent.find((q) => q.deviceId === x.deviceId && q.frame.requestId === id)!
          offered.set(confirmationOf(answer).id as string, { deviceId: x.deviceId, sessionId: frame.sessionId as string })
        }
        const token = offered.size && rnd() < 0.8 ? pick([...offered.keys()].slice(-4)) : undefined
        const sessionId = token && rnd() < 0.8 ? offered.get(token)!.sessionId : pick(JOBS)
        send(a, { type: "session.end", requestId: `r-${step}`, sessionId, ...(token ? { confirmed: [token] } : {}) })
      } else if (r < 0.88 && sent.length) {
        const old = pick(sent.slice(-20))
        live().find((x) => x.deviceId === old.deviceId)?.send(old.frame)
      } else await s.time.advance(Math.floor(rnd() * 1_500))
      if (rnd() < 0.5) await s.core.idle()
    }
    for (const d of DEVICES) if (!removed.has(d)) apps.push(s.app(d).hello().alive(s.time))
    await s.core.idle()
    await s.time.advance(61_000)
    for (const app of apps) assert.equal(app.gap, false)
    for (const app of live()) assertSamePicture(s, app)
    for (const [key, n] of renamed) assert.equal(n, 1, `${key} once`)
    const used = new Set<string>()
    for (const e of ended) {
      const [token] = e.yes
      assert.ok(token && !used.has(token), "a yes, and one not used before")
      used.add(token)
      assert.deepEqual(offered.get(token), { deviceId: e.deviceId, sessionId: e.sessionId }, "its own device's, for this very job")
    }
    for (const app of apps) for (const [id, list] of app.answers) assert.ok(list.filter((x) => !x.repeat && x.ok).length <= 1, `${id}: one first answer`)
    assert.ok(!JSON.stringify(s.problems).includes("marked"))
    assert.deepEqual(mistakes(s), [])
    tell(`${apps.length} apps, ${sent.length} requests, ${ended.length} yeses used of ${offered.size}, ${renamed.size} renamed`)
    // A seed by the clock may be one whose apps are away most of the time.
    if (FIXED.includes(seed)) assert.ok(ended.length > 3 && renamed.size > 10, "the run did something")
    s.core.stop()
  })
})
