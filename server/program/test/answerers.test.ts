import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { REQUEST_TYPES } from "../../codec/src/index.ts"
import { featuresNeeded } from "../../codec/src/features.ts"
import { AnswererError, joinAnswerers } from "../src/answerers.ts"
import { pairedAndLive } from "./kit/flow.ts"
import { makeWorld, startTestServer } from "./kit/scratch.ts"
import { SAMPLES } from "../../../test/contract.ts"

/** Which piece answers what, by the names under which `server.ts` puts them side by side. */
const BY_PIECE: Record<string, string[]> = {
  "program": ["server.forget_me","settings.change"],
  "upkeep": ["agent.update.check","agent.update.output","agent.update.own","agent.update.start","agent.update.switch","health.read","release.notes","server_log.switch","session.tool_server.switch","setup.change","setup.find_plugins","setup.read","setup.text","setup.undo","speech.check","speech.fetch","speech.fetch.stop","speech.pass","speech.remove","toolserver.details","toolserver.signin.cancel","toolserver.signin.finish","toolserver.signin.start"],
  "conversations": ["chat.follow","chat.page","chat.unfollow","history.page","search.history","session.background_commands","session.lookup","session.use"],
  "starts": ["jobs.restart_behind","schedule.pause","schedule.put","schedule.remove","schedule.run_now","session.clear","session.end","session.go_back","session.go_back.preview","session.move_agent","session.move_provider","session.move_to","session.pick_up","session.restart","session.set_caution","session.set_model","session.side_question","session.start","session.tool_server.reconnect","session.tool_servers"],
  "asks": ["ask.allow_many","ask.answer","menu.choose","message.send","queue.change","queue.hold","queue.release","queue.remove","refused.dismiss","refused.let_through","refused.list","session.rules","session.stop","session.tool_call.stop"],
  "sessions": ["commands.list","session.awaited","session.awaited.count","session.board","session.rename","session.take_off","session.tool_calls"],
  "accounts": ["account.check","accounts.add","accounts.remove","accounts.rename","accounts.set_main","accounts.signin","accounts.signin.stop","accounts.use","activity.report","agent.sign_out","allowance.refresh","models.list","provider.check","provider.credit","provider.remove","provider.save","runs_on.services","runs_on.use","session.go_on","signin.cancel","signin.code","signin.on_computer","signin.start"],
  "isolated sessions": ["isolated_answers.give","isolated_answers.take_back","isolated_choices.change","isolated_note.set","isolated_room.read","isolated_room.set","sealed.image.build","sealed.kept.discard","sealed.kept.read","sealed.limit.set","sealed.line.remove","sealed.more_room","sealed.more_time","sealed.put_back","sealed.status"],
  "files": ["changes.diff","changes.follow","changes.unfollow","files.list","files.open","files.view_private","folders.allow","folders.create_project","folders.suggest","folders.take_back","sealed.patch.open","sealed.work.bring","sealed.work.diff","sealed.work.discard","sealed.work.proposal","sealed.work.push","sealed.work.read","web.open"],
}

/** Requests that would reach outside this test (a provider, an agent's updater, a sign-in) or end its device. */
const NOT_SENT = new Set(["accounts.add", "accounts.signin", "agent.update.start", "folders.create_project", "provider.check", "provider.credit", "provider.save", "server.forget_me", "session.start", "signin.code", "signin.on_computer", "signin.start", "web.open"])

test("every request of the contract has exactly one answerer, the piece that owns it, and its samples are answered: refused as unknown only where the feature isn't offered", async () => {
  const w = makeWorld()
  const s = await startTestServer(w)
  try {
    const answerers = s.answerers()
    const owner = Object.fromEntries(Object.entries(BY_PIECE).flatMap(([piece, types]) => types.map((t) => [t, piece])))
    assert.deepEqual(answerers, Object.fromEntries(REQUEST_TYPES.map((t) => [t, owner[t]])))

    // What the way in answers itself (`http.*`) never comes to a piece.
    const files = fs.readdirSync(SAMPLES).filter((f) => /\.request(~[^.]+)?\.json$/.test(f) && !f.startsWith("http.")).sort()
    const { live } = await pairedAndLive(s)
    const seen = new Set<string>()
    for (const f of files) {
      const { type, requestId: _id, ...fields } = JSON.parse(fs.readFileSync(path.join(SAMPLES, f), "utf8")) as { type: string; requestId: string }
      seen.add(type)
      if (NOT_SENT.has(type)) continue
      const a = await live.ask(type, fields, 40_000)
      assert.equal(a.to, type, f)
      const offered = s.core.picture.view().server.features as string[]
      const missing = featuresNeeded({ type, ...fields } as never).find((x) => !offered.includes(x))
      // A sample with a word nobody knows is no request at all, whatever is offered.
      if (missing) assert.equal(a.refused?.cause, f.includes("~unknown-kind") ? "invalid" : "server_too_old", `${f} needs ${missing}`)
      else assert.notEqual(a.refused?.cause, "server_too_old", `${f} is answered by ${owner[type]}`)
    }
    assert.deepEqual([...seen].sort(), [...REQUEST_TYPES].sort(), "the samples have every request")
    live.close()
  } finally {
    await s.stop()
    w.done()
  }
})

test("starting fails loudly when a request has no answerer, or two", () => {
  const h = async () => ({ ok: { done: true as const, already: false } })
  const all = Object.fromEntries(REQUEST_TYPES.map((t) => [t, h]))
  assert.equal(Object.keys(joinAnswerers({ one: all as never }).handlers).length, REQUEST_TYPES.length)
  const { ["chat.page"]: _gone, ...missing } = all
  assert.throws(() => joinAnswerers({ one: missing as never }), (e: unknown) => e instanceof AnswererError && /no answerer for chat\.page/.test(e.message))
  assert.throws(
    () => joinAnswerers({ one: all as never, two: { "session.start": h } as never }),
    (e: unknown) => e instanceof AnswererError && /session\.start answered by one and two/.test(e.message),
  )
  assert.throws(() => joinAnswerers({ one: { ...all, "made.up": h } as never }), /doesn't have/)
  // null means "not this part": it doesn't count.
  assert.doesNotThrow(() => joinAnswerers({ one: all as never, two: { "session.start": null } as never }))
})
