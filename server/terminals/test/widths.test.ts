/**
 * The made-up agent's menus through a real pseudo-terminal and berth, read by a real `Terminals` at 40, 60, 100 and 160 columns: labels
 * with wide characters wrap on the narrow windows and are read whole, the same menu at every width, and a pick lands on the right choice.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { createTerminals, type TerminalsServer } from "../src/terminals.ts"
import { createTypist } from "../src/typing.ts"
import type { HeldTerminal } from "../src/ports.ts"
import { QUICK, conversation, endBerths, removeDir, startFake, tempDir, until, it, mask } from "./helpers.ts"

type Menu = Extract<HeldTerminal["screen"], { kind: "menu" }>
type Choices = Extract<Menu["menu"], { kind: "choices" }>

const GATE = "緑の門 Green gate, the one by the old orchard wall that faces the lane"

describe("menus at several widths, through a real terminal", () => {
  let dir: string
  let t: TerminalsServer
  const fakes: { close(): void }[] = []
  before(async () => {
    dir = tempDir("widths")
    t = createTerminals({ mask, dir, timing: { quietMs: 60, maxWaitMs: 250, confirmMs: 80 }, rescanMs: 200 })
    await t.ready()
  })
  after(async () => {
    t.stop()
    for (const f of fakes) f.close()
    await endBerths()
    removeDir(dir)
  })

  for (const cols of [40, 60, 100, 160]) {
    it(`reads a question with a wide, wrapped label, a permission and the model picker at ${cols} columns, and picks the right choice`, async () => {
      const { hello, fake } = await startFake(dir, { cols, rows: 40 })
      fakes.push(fake)
      const id = hello.id
      await t.rescan()
      await until(() => t.get(id)?.screen.kind === "box", 30_000, "the box")
      const typist = createTypist(t, { conversation, timing: QUICK })
      const shown = async (test: (m: Menu, c: Choices) => boolean): Promise<Choices> => {
        try {
          await until(() => {
            const s = t.get(id)?.screen
            return s?.kind === "menu" && s.menu.kind === "choices" && test(s, s.menu)
          }, 4_000, `the menu at ${cols}`)
        } catch (e) {
          throw new Error(`${(e as Error).message}; the screen reads ${JSON.stringify(t.get(id)?.screen)}`)
        }
        return (t.get(id)!.screen as Menu).menu as Choices
      }

      fake.send({
        do: "menu", menu: {
          kind: "question", steps: [{ title: "Colour", question: "Which colour should the gate be?", options: [{ label: GATE, description: "The one people pass every day on the way in" }, { label: "Red" }] }],
        },
      })
      let m = await shown((x) => x.which === "question")
      assert.deepEqual(m.options.map((o) => o.label.text), [GATE, "Red"], `at ${cols}`)
      assert.equal(m.options[0]!.description?.text, "The one people pass every day on the way in")
      assert.equal(m.question.text, "Which colour should the gate be?")
      assert.deepEqual(await typist.press(id, m.showingId, { kind: "pick", index: 0 }), { outcome: "done" })
      assert.deepEqual((await fake.waitFor((e) => e.answered)).answered, [GATE])
      await until(() => t.get(id)?.screen.kind === "box", 30_000, "the box again")

      fake.send({ do: "menu", menu: { kind: "permission" } })
      m = await shown((x) => x.which === "permission")
      assert.equal(m.options[0]!.label.text, "Yes")
      assert.equal(m.options.at(-1)!.label.text, "No")
      assert.deepEqual(await typist.press(id, m.showingId, { kind: "pick", index: m.options.length - 1 }), { outcome: "done" })
      assert.equal((await fake.waitFor((e) => e.picked?.menu === "permission")).picked.label, "No")
      await until(() => t.get(id)?.screen.kind === "box", 30_000, "the box again")

      fake.send({ do: "menu", menu: { kind: "model" } })
      m = await shown((x) => x.which === "model")
      assert.deepEqual(m.options.map((o) => o.label.text), ["Default (recommended)", "Opus", "Fable", "Sonnet", "Haiku"], `at ${cols}`)
      fake.send({ do: "close" })
      fake.close()
    })
  }
})
