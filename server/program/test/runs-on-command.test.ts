/** `nebrio accounts …` for what isn't a subscription (PROTOCOL §11.10, §11.21; SAFETY TS-166, TS-169, TS-170), against a running server. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { startProvider } from "../../accounts/test/kit/provider.ts"
import { SERVICES } from "../../accounts/src/providers/services.ts"
import { writeCli } from "../../codec/src/index.ts"
import { withAccounts, type AccountsWorld } from "./kit/accounts.ts"
import { inAgent, type More } from "./kit/cli-io.ts"
import { stateOf, until } from "./kit/flow.ts"
import { yes } from "./kit/sealed.ts"

const KEY = "loft-key-0001"
/** A terminal whose person types `key` where it isn't shown, and answers the questions. */
const at = (key: string, answers: boolean[] = [], hidden: string[] = []): More => ({ answers, askHidden: async (q: string) => (hidden.push(q), key) })
const kept = (x: AccountsWorld, name: string) => {
  const e = x.s.accounts.runsOn.list()!.entries.find((e) => e.name === name)
  return e && { ...e, it: x.s.accounts.providers.get(e.entryId) }
}

test("adding one with a key: who sees it and who is paid before the key is asked for; the key is typed unseen and said nowhere; tried first, and a refused one isn't kept", async () => {
  const p = await startProvider({ keys: [KEY] })
  try {
    await withAccounts(async (x) => {
      const hidden: string[] = []
      const bad = await x.run(["add", "Loft", "--as", "address", "--address", p.url], at("wrong-key-0009", [], hidden))
      assert.equal(bad.code, 1)
      assert.match(bad.out, /Whoever runs 127\.0\.0\.1:\d+ sees what you and Claude Code write\.\n.*You pay whoever runs/)
      assert.match(bad.err, /turned the key down.*Copy the key there once more\./)
      assert.deepEqual([hidden, kept(x, "Loft")], [['Key for "Loft" (it isn\'t shown): '], undefined])
      const good = await x.run(["add", "Loft", "--as", "address", "--address", p.url], at(KEY))
      assert.equal(good.code, 0, good.err)
      assert.match(good.out, /"Loft" is in the list\. Its key is kept on this server and shown nowhere again\./)
      assert.match(good.out, /It offers medlar-large, medlar-small\. Name one: nebrio accounts change "Loft" --model <name>/)
      const [all, whole] = [await x.run([]), await x.run(["--json"])]
      assert.match(all.out, /Claude Code also runs on:\n.*Loft {2}ready/)
      writeCli("cli.accounts", JSON.parse(whole.out))
      assert.ok(whole.out.includes('"Loft"'))
      for (const r of [bad, good, all, whole]) for (const k of [KEY, "wrong-key-0009"]) assert.ok(!(r.out + r.err).includes(k))
      const again = await x.run(["add", "loft", "--as", "openrouter"], at("k"))
      assert.deepEqual([again.code, /is in the list already/.test(again.err)], [64, true])
    })
  } finally {
    await p.close()
  }
})

test("the key is never an argument: without a terminal it comes on standard input, or the command says how; wrong words say what is right", async () => {
  const p = await startProvider({ mode: "no_list", keys: [KEY] })
  try {
    await withAccounts(async (x) => {
      const add = ["add", "Loft", "--as", "address", "--address", p.url]
      const none = await x.run(add)
      assert.deepEqual([none.code, /--key-from-stdin/.test(none.err)], [64, true])
      const piped = await x.run([...add, "--model", "medlar-large", "--small-model", "medlar-small", "--key-from-stdin"], { input: `${KEY}\n` })
      assert.equal(piped.code, 0, piped.err)
      assert.match(piped.out, /It doesn't say which models it has/)
      assert.deepEqual([kept(x, "Loft")!.it!.key, kept(x, "Loft")!.it!.models], [KEY, { main: "medlar-large", small: "medlar-small" }])
      for (const [args, says] of [
        [["add", "Pears", "--as", "quincegate"], /nebrio accounts services/], [["add", "Pears", "--as", "address"], /--address https/], [["add", "Pears", "--as", "anthropic", "--address", p.url], /Anthropic alone/],
        [["change", "Loft"], /Nothing to change was given/], [["try", "Usual"], /is a subscription/],
      ] as [string[], RegExp][]) {
        const r = await x.run(args, at("k"))
        assert.deepEqual([r.code, says.test(r.err)], [64, true], `${args.join(" ")}: ${r.err}`)
      }
      assert.equal((await x.run(["try", "Plums"])).code, 1)
      const signs = await x.run(["sign-in", "Loft"], { ...at("k"), runHere: () => assert.fail("nobody signs in to it") })
      assert.deepEqual([signs.code, /isn't a subscription/.test(signs.err)], [64, true], signs.err)
    })
  } finally {
    await p.close()
  }
})

test("changing one: a model without being asked again; another address wants the key again and never gets the old one; trying says how it stands", async () => {
  const [p, q] = [await startProvider({ keys: [KEY] }), await startProvider({ keys: ["other-key-0002"] })]
  try {
    await withAccounts(async (x) => {
      assert.equal((await x.run(["add", "Loft", "--as", "address", "--address", p.url], at(KEY))).code, 0)
      const asked = p.requests.length
      const m = await x.run(["change", "Loft", "--model", "medlar-large"])
      assert.deepEqual([m.code, p.requests.length, kept(x, "Loft")!.it!.models], [0, asked, { main: "medlar-large" }], m.err)
      const away = await x.run(["change", "Loft", "--address", q.url])
      assert.notEqual(away.code, 0)
      assert.ok(!q.requests.some((r) => r.key === KEY), "the old key went nowhere else")
      assert.deepEqual([kept(x, "Loft")!.it!.address, kept(x, "Loft")!.it!.key], [p.url, KEY], "and is still there")
      const moved = await x.run(["change", "Loft", "--address", q.url, "--key"], at("other-key-0002"))
      assert.equal(moved.code, 0, moved.err)
      assert.deepEqual([kept(x, "Loft")!.it!.address, kept(x, "Loft")!.it!.key], [q.url, "other-key-0002"])
      assert.match((await x.run(["try", "Loft"])).out, /"Loft" takes the key\./)
      q.keys.clear()
      const no = await x.run(["try", "Loft"])
      assert.match(no.out + no.err, /turned the key down/)
      assert.equal((await x.run(["rename", "Loft", "Attic"])).code, 0)
      assert.ok(kept(x, "Attic")!.it!.key && !kept(x, "Loft"))
    })
  } finally {
    await p.close()
    await q.close()
  }
})

test("using, moving and removing ask first and say what goes along and who is paid; what new sessions start on can't be removed; an agent may none of it", async () => {
  const p = await startProvider({ keys: [KEY] })
  try {
    await withAccounts(async (x) => {
      assert.equal((await x.run(["add", "Loft", "--as", "address", "--address", p.url], at(KEY))).code, 0)
      const folder = path.join(x.w.home, "projects", "orchard")
      fs.mkdirSync(folder, { recursive: true })
      const sid = (await yes(x.live, "session.start", { folder, agent: "claude_code", caution: "ask", firstMessage: { messageId: "m-1", text: "Prune the pears.", attachments: [] } })).answer.ok.sessionId
      await until(() => stateOf(x.s, sid) === "at_rest" && x.s.watcher.get(sid)!.summary.queue.length === 0, "it at rest")
      // It is moved by its name below, and that comes from the conversation a moment after.
      await until(() => x.s.watcher.get(sid)!.summary.name.text.text === "Prune the pears.", "its name")

      const no = await x.run(["move", sid, "Loft"])
      assert.deepEqual([no.code, /Claude Code starts again and reads the whole conversation again there\..*You pay whoever runs .* Add --yes to move it\./.test(no.err)], [64, true], no.err)
      const kept1 = await x.run(["move", "Prune the pears.", "Loft"], at("", [false]))
      assert.deepEqual([kept1.code, kept1.asked.length], [64, 1])
      const went = await x.run(["move", sid, "Loft", "--yes"])
      assert.equal(went.code, 0, went.err)
      await until(() => x.s.watcher.get(sid)?.summary.provider.name === "Loft", "its card to say so")
      assert.equal((await x.run(["move", "nothing", "Loft", "--yes"])).code, 1)

      const asks = await x.run(["use", "Loft"], at("", [false]))
      assert.match(asks.asked[0]!, /You pay whoever runs/)
      assert.equal((await x.run(["use", "Loft", "--yes"])).code, 0)
      assert.ok(kept(x, "Loft")!.forNew)
      const inUse = await x.run(["remove", "Loft", "--yes"])
      assert.deepEqual([inUse.code, kept(x, "Loft") !== undefined], [1, true], inUse.err)
      for (const args of [["add", "Pears", "--as", "openrouter"], ["change", "Loft", "--model", "x"], ["try", "Loft"], ["use", "Loft", "--yes"], ["move", sid, "Loft", "--yes"], ["remove", "Loft", "--yes"]]) {
        const r = await x.run(args, { ...at("k"), ...inAgent })
        assert.equal(r.code, 77, `${args[0]}: ${r.out}${r.err}`)
      }
      assert.equal((await x.run(["use", "--yes"])).code, 0, "back to the main subscription")
      assert.ok(!kept(x, "Loft")!.forNew)
      const gone = await x.run(["remove", "Loft", "--yes"])
      assert.equal(gone.code, 0, gone.err)
      assert.equal(kept(x, "Loft"), undefined)
    })
  } finally {
    await p.close()
  }
})

test("the services it knows, each with who sees what is written and who is paid; asked of nobody, so also without a server", async () => {
  await withAccounts(async (x) => {
    const r = await x.run(["services"])
    assert.equal(r.code, 0)
    for (const s of SERVICES) assert.ok(r.out.includes(s.name) && r.out.includes(s.sees) && r.out.includes(s.paid), s.name)
    assert.deepEqual(JSON.parse((await x.run(["services", "--json"])).out).services.length, SERVICES.length)
  })
})
