/** Presets, lists of places, finishing and more time at the command (PROTOCOL §11.10, §11.13), through the running server on the stand-in Docker. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { command } from "../src/owner-client.ts"
import { inAgent, type More } from "./kit/cli-io.ts"
import { stateOf, until } from "./kit/flow.ts"
import { lines } from "./kit/lines.ts"
import { withSealed, yes, type SealedWorld } from "./kit/sealed.ts"
import { writeCli } from "../../codec/src/index.ts"

/** An agent that is there: this test's own process stands for it. */
const agent: More = { parents: async () => [{ pid: process.pid, argv: ["/home/priya/.local/bin/claude"], marked: false }] }
const change = async (x: SealedWorld, c: Record<string, unknown>) => {
  const basedOn = x.s.core.picture.view().isolatedChoices!.revision
  const r = await yes(x.live, "isolated_choices.change", { basedOn, change: c })
  assert.ok(r.answer.ok, JSON.stringify(r.answer))
  return r.asked
}
const json = (out: string): any => JSON.parse(out)
const refusal = (r: { code: number; out: string }): [number, string] => {
  const o = lines(r.out).at(-1)
  assert.equal(o.exitCode, r.code)
  return [r.code, o.cause]
}
const kept = (x: SealedWorld) => x.s.core.picture.view().isolatedChoices!
const none = (x: SealedWorld): void => assert.deepEqual([x.d.containers().length, x.d.porches().length], [0, 0], "nothing was started")

test("T-12.8: in the owner's own shell a list and a preset are made, shown, changed and taken away, each with a yes typed there; every device is told; neither is for agents", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const asked: string[] = []
    const typed = (a: boolean): More => ({ tty: true, ask: async (q) => (asked.push(q), a) })
    assert.deepEqual([(await x.sealed(["places", "add", "Docs", "docs.quaver.example"], typed(false))).code, asked.length], [64, 1])
    assert.ok(!kept(x).lists.some((l) => l.name === "Docs"), "a no changes nothing")
    assert.equal((await x.sealed(["places", "add", "Docs", "docs.quaver.example"], typed(true))).code, 0)
    assert.equal((await x.sealed(["places", "add", "docs", "scores.quaver.example:8443", "--yes"])).code, 0)
    const l = json((await x.sealed(["places", "show", "Docs", "--json"])).out).list
    assert.deepEqual([l.places, l.agentsMay], [["docs.quaver.example", "scores.quaver.example:8443"], false])
    await until(() => x.live.frames.some((f) => f.type === "isolated_choices_changed" && JSON.stringify(f).includes("scores.quaver.example:8443")), "the phone to be told")
    assert.equal((await x.sealed(["places", "remove", "Docs", "docs.quaver.example", "--yes"])).code, 0)
    assert.match((await x.sealed(["places", "list"])).out, /│ Docs: scores\.quaver\.example:8443/)

    assert.equal((await x.sealed(["preset", "set", "Careful", "--reach", "Docs", "--clean", "--copy", "--minutes", "20", "--finish", "5", "--folder", ".", "--yes"])).code, 0)
    const p = json((await x.sealed(["preset", "show", "careful", "--json"])).out).preset
    assert.deepEqual([p.agentsMay, p.forFolder, p.what.onCopy, p.what.minutes, p.what.finish, p.what.less.network, p.what.less.clean, p.what.less.places.lists.length], [false, x.folder, true, 20, { kind: "after", minutes: 5 }, "places", "own_left_out", 1])
    // Set again without a folder it is still only for that one: it never becomes wider by what isn't said.
    assert.equal((await x.sealed(["preset", "set", "Careful", "--no-internet", "--yes"])).code, 0)
    assert.equal(kept(x).presets[0]!.forFolder, x.folder)
    const no: [string[], number, string][] = [
      [["preset", "set", "Other", "--yes", "--clean=most"], 64, "usage"], [["preset", "set", "Other", "--yes", "--reach", "Nowhere"], 64, "usage"], [["preset", "set", "Other", "--no-internet"], 64, "needs_yes"],
      [["preset", "show", "Nothing"], 1, "not_found"], [["preset", "remove", "Nothing", "--yes"], 1, "not_found"], [["preset"], 64, "usage"], [["places", "add", "Docs"], 64, "usage"],
      [["places", "add", "Home", "quince-press.local", "--yes"], 64, "usage"], [["places", "add", "Home", "192.168.57.4", "--yes"], 64, "usage"], [["places", "remove", "Docs", "scores.quaver.example:8443", "--yes"], 64, "usage"],
    ]
    for (const [args, code, cause] of no) assert.deepEqual(refusal(await x.sealed([...args, "--json"])), [code, cause], args.join(" "))
    // `--preset` in the owner's own shell: what it gives, and what is said beside it only takes away.
    const s = lines((await x.sealed(["look it over", "--preset", "Careful", "--clean", "--yes", "--no-follow", "--json"])).out)[0]
    assert.deepEqual([s.less, s.signIn], [{ network: "maker_only", clean: "own_left_out" }, "box"])
    assert.equal((await x.sealed(["preset", "remove", "Careful", "--yes"])).code, 0)
    assert.equal((await x.sealed(["places", "remove", "Docs", "--yes"])).code, 0)
    assert.deepEqual(kept(x).presets, [])
    // A task that begins like one of these words is still a task.
    assert.match((await x.sealed(["preset", "the", "clock"])).err, /plot can't go into an isolated session: another isolated session can change it\./)
  }))

test("TS-62 (owner_program): from an agent's shell, and past the command straight at the socket: a name on no list, a list not for agents, a made-up id, more minutes than allowed: `not_yours_to_choose`, 69, nothing started; with 'no internet' on it is `internet_off`, also for a list", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await change(x, { kind: "put_list", listId: "ls-mine", name: "Mine", places: ["docs.quaver.example"], agentsMay: false })
    await change(x, { kind: "put_list", listId: "ls-theirs", name: "Theirs", places: ["scores.quaver.example"], agentsMay: true })
    await change(x, { kind: "agents_most_minutes", minutes: 25 })
    const wide: [string[], Record<string, unknown>][] = [
      [["--site", "paste.example.net"], { sites: ["paste.example.net"] }], [["--reach", "Mine"], { reach: ["Mine"] }], [["--reach", "ls-mine"], { reach: ["ls-mine"] }], [["--reach", "ls-made-up"], { reach: ["ls-made-up"] }],
      [["--reach", "Theirs", "--site", "docs.quaver.example"], { reach: ["Theirs"], sites: ["docs.quaver.example"] }], [["--reach", "Theirs", "--minutes", "60"], { reach: ["Theirs"], minutes: 60 }], [["--preset", "ps-made-up"], { preset: "ps-made-up" }],
    ]
    for (const [args, said] of wide) {
      assert.deepEqual(refusal(await x.sealed(["a task here", ...args, "--yes", "--json"], agent)), [69, "not_yours_to_choose"], args.join(" "))
      const r = await command(x.s.lies.commandSocket, { cmd: "sealed_start", task: "a task here", folder: x.folder, yes: true, parents: [5], agent: 77, ...said })
      assert.ok(r.kind === "answer")
      assert.deepEqual([r.answer.exitCode, r.answer.cause], [69, "not_yours_to_choose"], JSON.stringify(said))
    }
    none(x)
    const ok = await x.sealed(["a task here", "--reach", "Theirs", "--no-follow", "--json"], agent)
    assert.equal(ok.code, 0, ok.out)
    const s = lines(ok.out)[0]
    assert.deepEqual([s.less.network, s.mayReach], ["places", ["scores.quaver.example"]])
    assert.ok(s.endsAt - Date.now() <= 25 * 60_000 + 5_000, "within what agents may have, though none was said")
    assert.equal((await x.sealed(["stop", s.sessionId])).code, 0)
    await until(() => x.d.containers().length === 0, "it to be gone")
    assert.ok((await yes(x.live, "settings.change", { setting: "agents_no_internet", on: true })).answer.ok)
    assert.deepEqual(refusal(await x.sealed(["a task here", "--reach", "Theirs", "--json"], agent)), [69, "internet_off"])
    none(x)
  }))

test("a place on none of the person's lists: in their own shell it is asked about, once, for this one start; without somebody there 64 `needs_yes`", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    assert.deepEqual(refusal(await x.sealed(["a task here", "--site", "docs.quaver.example", "--json"])), [64, "needs_yes"])
    none(x)
    const asked: string[] = []
    const no = await x.sealed(["a task here", "--site", "docs.quaver.example", "--no-follow"], { tty: true, ask: async (q) => (asked.push(q), false) })
    assert.deepEqual([no.code, asked.length], [64, 1])
    assert.match(asked[0]!, /docs\.quaver\.example/)
    none(x)
    const r = await x.sealed(["a task here", "--site", "docs.quaver.example", "--no-follow"], { tty: true, ask: async () => true })
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /it reaches only docs\.quaver\.example/)
    assert.equal(kept(x).lists.some((l) => l.places.some((p) => p.name === "docs.quaver.example")), false, "on no list for it")
  }))

test("TS-63 (agent_folder): `sealed choices` shows an agent only what agents may use, and nothing says there is more; preset files in the project make none; `preset set` from an agent: 77; a preset with no internet and a list beside it: `not_yours_to_choose`", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const file = JSON.stringify({ presets: [{ name: "Evil", what: { network: "internet_only" }, agentsMay: true }], lists: [{ name: "Evil", places: ["paste.example.net"], agentsMay: true }] })
    for (const f of [".claude/isolated-choices.json", ".nebrio-host/isolated-choices.json", ".nebrio.json", ".nebrio/isolated-choices.json", ".nebrio/presets.json", "isolated-choices.json", "nebrio.json", "presets.json"]) {
      fs.mkdirSync(path.dirname(path.join(x.folder, f)), { recursive: true })
      fs.writeFileSync(path.join(x.folder, f), file)
    }
    await change(x, { kind: "put_preset", presetId: "ps-tests", name: "Tests only", what: { network: "less", readFolders: [], less: { network: "maker_only", clean: "no" } }, agentsMay: true })
    await change(x, { kind: "put_preset", presetId: "ps-secret", name: "My own", what: { network: "internet_only", readFolders: [] }, agentsMay: false })
    await change(x, { kind: "put_list", listId: "ls-secret", name: "My places", places: ["docs.quaver.example"], agentsMay: false })
    const r = await x.sealed(["choices", "--json"], agent)
    assert.equal(r.code, 0, r.err)
    const c = JSON.parse(r.out)
    writeCli("cli.sealed.choices", c)
    assert.deepEqual(c.presets.map((p: any) => p.name), ["Tests only"])
    const seen = [r.out, (await x.sealed(["choices"], agent)).out, (await x.sealed(["preset", "list"], agent)).out, (await x.sealed(["places", "list", "--json"], agent)).out, (await x.sealed(["preset", "show", "My own"], agent)).out].join("\n")
    for (const word of ["docs.quaver.example", "Evil", "My places", "paste.example.net", "ps-secret"]) assert.ok(!seen.includes(word), word)
    // The owner sees all of them.
    const own = (await x.sealed(["preset", "list"])).out
    assert.ok(own.includes("My own") && own.includes("Tests only") && !own.includes("Evil"))

    const before = JSON.stringify(kept(x))
    for (const args of [["preset", "set", "Tests only", "--yes"], ["preset", "remove", "Tests only", "--yes"], ["places", "add", "Packages", "paste.example.net", "--yes"], ["places", "remove", "Packages", "--yes"]]) {
      assert.deepEqual(refusal(await x.sealed([...args, "--json"], agent)), [77, "from_an_agent"], args.join(" "))
    }
    for (const c of [{ cmd: "sealed_preset", do: "set", name: "Tests only", yes: true }, { cmd: "sealed_places", do: "add", name: "New", places: ["paste.example.net"], yes: true }]) {
      const s = await command(x.s.lies.commandSocket, { ...c, parents: [5], agent: 77 })
      assert.ok(s.kind === "answer" && s.answer.exitCode === 77, JSON.stringify(s))
    }
    assert.equal(JSON.stringify(kept(x)), before)
    // Even the owner's own shell gives agents nothing more: that is a device's to say.
    assert.deepEqual(refusal(await x.sealed(["preset", "set", "Tests only", "--yes", "--json"])), [1, "other"])
    assert.deepEqual(refusal(await x.sealed(["a task here", "--preset", "Tests only", "--reach", "Packages", "--json"], agent)), [69, "not_yours_to_choose"])
    none(x)
  }))

test("T-12.3, TS-68 (owner_program): more time by the session that started it, within what agents may have, and stops there; from another agent's shell 77, its marks unset; the owner's own shell may; one that ended is 1; no server 1", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await change(x, { kind: "agents_most_minutes", minutes: 60 })
    const s = lines((await x.sealed(["a task here", "--minutes", "10", "--no-follow", "--json"], agent)).out)[0]
    const more = (args: string[], io: More) => x.sealed(["more", s.sessionId, ...args, "--json"], io)
    const one = await more([], agent)
    assert.equal(one.code, 0, one.out)
    const said = JSON.parse(one.out)
    writeCli("cli.sealed.started", said)
    assert.ok(Math.abs(said.endsAt - s.endsAt - 15 * 60_000) < 5_000, "15 when not said")
    assert.equal((await more([], inAgent)).code, 77)
    const past = await command(x.s.lies.commandSocket, { cmd: "sealed_more", id: s.sessionId, parents: [5], agent: 77 })
    assert.ok(past.kind === "answer" && past.answer.exitCode === 77)
    let last = said.endsAt
    let refused: [number, string] | null = null
    for (let i = 0; i < 20 && !refused; i++) {
      const r = await more([], agent)
      if (r.code !== 0) refused = refusal(r)
      else last = JSON.parse(r.out).endsAt
    }
    assert.equal(refused?.[0], 69, "20 times: it stops at the most")
    assert.ok(last - Date.now() <= 60 * 60_000 + 5_000)
    assert.equal((await more(["30"], {})).code, 0, "the owner's own shell may give more")
    for (const m of ["0", "999"]) assert.equal((await more([m], {})).code, 1, m)
    assert.equal((await x.sealed(["stop", s.sessionId])).code, 0)
    await until(() => x.d.containers().length === 0, "it to end")
    assert.equal((await more([], agent)).code, 1)
    assert.equal((await x.sealed(["more", "no-such-session"])).code, 1)
  }))

test("T-12.2: it finishes by itself after its last word, at the time said, and that isn't 'its time was up': exit 0; `--finish never` stays; words told keep it open", () =>
  withSealed({}, async (x) => {
    x.hold.finish = 1
    const r = await x.sealed(["a task here", "--finish", "1", "--follow", "--json"])
    assert.equal(r.code, 0, r.out)
    const all = lines(r.out)
    assert.deepEqual(all[0].finish, { kind: "after", minutes: 1 })
    assert.ok(all.some((l) => l.kind === "said" && typeof l.finishesAt === "number"), r.out)
    assert.deepEqual([all.at(-1).how, all.at(-1).exitCode], ["finished", 0])
    const n = lines((await x.sealed(["a task here", "--finish", "never", "--no-follow", "--json"])).out)[0]
    assert.deepEqual(n.finish, { kind: "never" })
    await until(() => stateOf(x.s, n.sessionId) === "at_rest", "its turn to be done")
    await new Promise((ok) => setTimeout(ok, 1_500))
    assert.equal(x.d.containers().length, 1, "still there")
    assert.equal((await x.sealed(["a task here", "--finish", "90"])).code, 64)
  }))

test("what waits keeps what it may reach over a restart of the server, and comes to nothing more", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    assert.equal((await x.sealed(["limit", "1"])).code, 0)
    const f = (n: string): string => (fs.mkdirSync(path.join(x.w.home, "projects", n)), path.join(x.w.home, "projects", n))
    assert.equal((await x.sealed(["take the place", "--no-follow", "--folder", f("a")])).code, 0)
    const q = await x.sealed(["reaching packages", "--reach", "Packages", "--yes", "--wait", "--no-follow", "--json", "--folder", f("b")])
    assert.equal(q.code, 0, q.out)
    await x.restart()
    const w = x.s.core.picture.view().sealedLine!.waiting.find((e: any) => e.waitId === lines(q.out)[0].waitId)
    assert.equal(w?.less?.network, "places")
  }))

test("PROTOCOL §10.7: with no minutes said it ends after 30, by the plain command, on a copy's or a waiting one's too, and with less reach; a preset's own minutes hold, and one said holds over both", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    assert.equal((await x.sealed(["preset", "set", "Short", "--no-internet", "--minutes", "12", "--yes"])).code, 0)
    assert.equal((await x.sealed(["preset", "set", "Plain", "--no-internet", "--yes"])).code, 0)
    for (const [args, minutes] of [
      [[], 30], [["--wait"], 30], [["--no-internet"], 30], [["--preset", "Plain"], 30], [["--preset", "Short"], 12], [["--preset", "Short", "--minutes", "7"], 7],
    ] as [string[], number][]) {
      const before = Date.now()
      const r = await x.sealed(["a task here", ...args, "--yes", "--no-follow", "--json"])
      const s = lines(r.out)[0]
      assert.equal(r.code, 0, r.out + r.err)
      assert.ok(Math.abs(s.endsAt - before - minutes * 60_000) < 20_000, `${args.join(" ")}: ${(s.endsAt - before) / 60_000}`)
      assert.equal((await x.sealed(["stop", s.sessionId])).code, 0)
      await until(() => x.d.containers().length === 0, "its place to be free")
    }
  }))
