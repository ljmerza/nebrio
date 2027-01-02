/** What the owner's log may hold: kinds, ids and fixed words (SAFETY AS-1, AS-6, AS-7). Marked words go into everything a person, an agent or a provider can say. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { appendLines, startProvider, until, writeLines, type Frame } from "./kit/world.ts"
import { boxWorld, finish, named, use } from "./kit/many.ts"
import { askToGoOn, failed, person, session, stopOf } from "./kit/stopped.ts"

const mark = (n: number): string => `planted${n}word`

test("AS-1 / AS-6 / AS-7: names, keys, codes, addresses, paths, conversations, settings and errors: none of it is in the log", { timeout: 90_000 }, async () => {
  const p = await startProvider({ keys: [`sk-${mark(1)}-0001`] })
  const { w } = await boxWorld({}, { claudeSettings: { model: mark(2), env: { SOMETHING: mark(3) } } })
  try {
    const save = (more: Frame) => w.app.ask("provider.save", { kind: "anthropic_compatible", name: mark(4), address: `${p.url}/${mark(5)}`, key: { kind: "set", key: `sk-${mark(1)}-0001` }, models: { main: mark(6) }, ...more })
    await save({})
    await save({ name: `${mark(7)}`, key: { kind: "set", key: `sk-${mark(8)}` } })
    await save({ address: `http://${mark(9)}.quaver.example` })
    const a = await w.app.ask("accounts.add", { agent: "claude_code", name: mark(10), shares: ["settings", "skills"] })
    await finish(w, a.ok.attemptId)
    await use(w, mark(10))
    await w.app.ask("accounts.rename", { agent: "claude_code", accountId: named(w, mark(10)).accountId, name: mark(11) })
    await w.app.askConfirmed("signin.start", { kind: "plan" })
    await until(() => w.app.picture.signIn?.step?.at === "page", 30_000, "the page")
    const { attemptId, step } = w.app.picture.signIn
    const { searchParams } = new URL(step.address)
    await w.app.ask("signin.code", { attemptId, code: `${mark(12)}#${searchParams.get("state")}` })
    await w.app.ask("signin.cancel", { attemptId })
    await session(w, "s-1", [person(w.time.now(), mark(13)), failed(w.time.now(), `It broke: ${mark(14)}`, { status: 418 })], { terminal: "not_running", over: { name: { text: { text: mark(15), cut: false, covered: false, cleaned: false }, source: "given" } } as never })
    await until(() => stopOf(w, "s-1") !== undefined, 30_000, "a stop")
    await askToGoOn(w, "s-1", "when_clear")
    await askToGoOn(w, "s-1", "now")
    await w.app.ask("models.list", { agent: "claude_code", query: mark(16) })
    const talk = path.join(w.configDir, "projects", `-${mark(17)}`, `${mark(18)}.jsonl`)
    writeLines(talk, [{ ...person(w.time.now(), mark(19)), cwd: `/${mark(17)}` }])
    appendLines(talk, [{ odd: mark(20) }])
    await w.app.ask("activity.report", { period: "fortnight" })
    fs.writeFileSync(path.join(w.dir, "state", "providers.json"), `{ "${mark(21)}`)
    await w.app.askConfirmed("accounts.use", { agent: "claude_code", accountId: named(w, "Usual").accountId, basedOn: w.app.picture.accounts[0].revision })
    await w.app.askConfirmed("accounts.remove", { agent: "claude_code", accountId: named(w, mark(11)).accountId })
    await w.time.advance(31 * 60_000)
    const log = JSON.stringify(w.problems)
    assert.ok(w.problems.length > 5, "something was logged")
    assert.doesNotMatch(log, /planted\d+word/)
    for (const s of [searchParams.get("state")!, "authorize", w.dir, "priya", "pascha", "@"]) assert.equal(log.includes(s), false, s)
    const frames = JSON.stringify(w.app.frames)
    for (const n of [1, 3, 8, 12, 19, 20]) assert.equal(frames.includes(mark(n)), false, `${mark(n)} reached a device`)
  } finally {
    await w.close()
    await p.close()
  }
})
