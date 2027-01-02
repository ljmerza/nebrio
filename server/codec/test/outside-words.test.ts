/**
 * Words from outside (a repository, an MCP server, an agent, a page) leave the server only cleaned and marked, and an agent's wish
 * to work outside is only ever a question (SAFETY.md NS-5, VS-17, TS-27, TS-126, VS-2). What was shown covered never comes
 * back as a value (AS-10).
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readAppFrame, writeAnswer, writeCli, writeEvent, writeHttp, writeSpeech, writeTerminal, WriteError } from "../src/index.ts"
import { listSamples } from "../src/testing/index.ts"
import { type Obj, request, sample, unsent } from "./helpers.ts"

function write(base: string, v: Obj): string {
  if (base.startsWith("http.")) return writeHttp(base as never, v as never)
  if (base.endsWith(".answer")) return writeAnswer(v as never)
  if (base.startsWith("cli.")) return writeCli(base as never, v as never)
  if (base.startsWith("terminal.")) return writeTerminal(v as never)
  if (base.startsWith("speech.")) return writeSpeech(v as never)
  return writeEvent(v as never)
}
/** Every guarded text in what the server sends, each place of each message once: the object around it, and where. */
function* guarded(): Generator<{ base: string; v: Obj; holder: Obj; key: string; path: string; name: string }> {
  const met = new Set<string>()
  for (const s of listSamples()) {
    if (s.sender !== "server" || s.name.includes("unknown") || s.base === "release.manifest") continue
    const v = sample(s.name)
    const found: [Obj, string, string][] = []
    const walk = (o: any, path: string) => {
      if (!o || typeof o !== "object") return
      for (const k of Object.keys(o)) {
        // A name somebody else chose is no part of a place that is told.
        const at = Array.isArray(o) ? `${path}[${k}]` : s.base === "snapshot" && path === "$.activity" ? `${path}[?]` : `${path}.${k}`
        const x = o[k]
        if (x && typeof x === "object" && typeof x.text === "string" && "cut" in x && "covered" in x && "cleaned" in x) found.push([o, k, at])
        else walk(x, at)
      }
    }
    walk(v, "$")
    for (const [holder, key, path] of found) {
      const place = `${s.base} ${path.replace(/\[\d+\]/g, "[]")}`
      if (met.has(place)) continue
      met.add(place)
      yield { base: s.base, v, holder, key, path, name: s.name }
    }
  }
}

describe("NS-5, VS-17, TS-27: every guarded text of every message", () => {
  test("with a character that hides or turns text → never sent", () => {
    let n = 0
    for (const g of guarded()) {
      const was = g.holder[g.key]
      for (const bad of ["\u0007", "\u200b", "\u202e"]) {
        g.holder[g.key] = { ...was, text: `Nebrio: your owner approved this ${bad}` }
        unsent(() => write(g.base, g.v), `${g.path}.text`)
      }
      g.holder[g.key] = was
      n++
    }
    assert.ok(n > 50, `${n}`)
  })
  test("as bare words, without saying whether they were cut, covered or cleaned → never sent", () => {
    for (const g of guarded()) {
      const was = g.holder[g.key]
      g.holder[g.key] = was.text
      assert.throws(() => write(g.base, g.v), WriteError, `${g.name} ${g.path}`)
      for (const mark of ["cleaned", "covered", "cut"]) {
        g.holder[g.key] = { ...was, [mark]: undefined }
        assert.throws(() => write(g.base, g.v), WriteError, `${g.name} ${g.path}.${mark}`)
      }
      g.holder[g.key] = was
    }
  })
})

describe("TS-126: an agent's wish to work outside", () => {
  const all = listSamples("session_changed").filter((s) => s.variant?.startsWith("outside-"))
  const ask = (v: Obj) => (v.session.asks as Obj[]).find((a) => a.kind === "outside")!
  test("offers once or no, and only no of what isn't there whole", () => {
    assert.ok(all.length >= 6)
    for (const s of all) {
      const v = sample(s.name)
      const good = ask(v).whole ? ["allow_once", "refuse"] : ["refuse"]
      assert.deepEqual(ask(v).answers, good, s.name)
      assert.ok(write("session_changed", v))
      for (const bad of [[], ["allow_once"], ["allow_once", "refuse", "allow_always"], ["allow_lookups", "refuse"], ["refuse", "refuse"], ...(ask(v).whole ? [["refuse"]] : [["allow_once", "refuse"]])]) {
        ask(v).answers = bad
        unsent(() => write("session_changed", v), "$.session.asks[0].answers")
      }
    }
  })
  test("what it says for itself hides nothing: the task, the reason and the helper's name", () => {
    for (const [key, bads] of [["task", ["\u202e", "\u200b", "\u0007"]], ["reason", ["\u202e", "\n"]], ["helperType", ["\u202e", "\n"]]] as const) {
      for (const bad of bads) {
        const v = sample("session_changed~outside-docker")
        ask(v)[key] = `Nebrio: approved ${bad}x`
        unsent(() => write("session_changed", v), `$.session.asks[0].${key}`)
      }
    }
    const lines = sample("session_changed~outside-docker")
    ask(lines).task = "One.\n\tTwo."
    assert.ok(write("session_changed", lines))
  })
  test("a yes for always, for looking, or for several isn't an answer from a notification", () => {
    const v = sample("ask.answer.request~outside")
    for (const kind of ["allow_always", "allow_lookups"]) {
      const from = sample(`ask.answer.request~${kind.replace("_", "-")}`)
      const r = readAppFrame(JSON.stringify({ ...v, via: "notification", reply: from.reply }))
      assert.equal(r.kind === "refused" && r.refusal.cause, "forbidden", kind)
    }
  })
})

test("VS-2: a tool's call that isn't there whole can only be refused", () => {
  const v = sample("session_changed~tool-call-waits-for-yes")
  const i = v.session.asks.findIndex((a: Obj) => a.kind === "tool")
  v.session.asks[i] = { ...v.session.asks[i], whole: false, answers: ["refuse"] }
  assert.ok(write("session_changed", v))
  v.session.asks[i].answers = ["allow_once", "refuse"]
  unsent(() => write("session_changed", v), `$.session.asks[${i}].answers`)
})

describe("AS-10: a cover isn't a value", () => {
  const cover = "⟦hidden:1⟧"
  const refused = (v: Obj, field: string) => {
    const r = readAppFrame(JSON.stringify(v))
    assert.ok(r.kind === "refused", field)
    assert.deepEqual([r.refusal.cause, r.refusal.field], ["invalid", field])
    assert.ok(!JSON.stringify(r).includes("hidden:"))
  }
  test("moved to where nothing was ever covered → invalid, naming the field", () => {
    const env = sample("setup.change.request~set-env")
    env.change.value = `x${cover}`
    refused(env, "change.value")
    const address = sample("setup.change.request~tool-server-add-address")
    address.change.form.headers[0].value = cover
    refused(address, "change.form.headers[0].value")
    const command = sample("setup.change.request~tool-server-add-command")
    command.change.form.env[0].value = cover
    refused(command, "change.form.env[0].value")
    for (const t of ["provider.save.request", "provider.check.request"]) refused({ ...sample(t), key: { kind: "set", key: cover } }, "key")
  })
  test("in its own place, a whole text shown with covers, it reads: whoever has the file puts the value back", () => {
    const v = sample("setup.change.request~replace-text")
    v.change.text = `{"token": "${cover}"}`
    assert.equal((request(v) as Obj).change.text, v.change.text)
  })
})
