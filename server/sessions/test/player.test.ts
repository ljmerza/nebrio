/**
 * The same story, its reports told in every way: as they come, all late, turned round, each twice, or with one kind never told. Whatever way,
 * once all is quiet the list is what truly happened.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { Player } from "./helpers/player.ts"
import { World, uuid, type NewsIn } from "./helpers/world.ts"

type Json = any
type Story = { name: string; play(p: Player): Promise<void>; end: Record<string, unknown> }
const done = { kind: "at_rest", outcome: "done" }
const stopped = { kind: "at_rest", outcome: "stopped" }
const works = { kind: "under_way", because: "main" }

const STORIES: Story[] = [
  {
    name: "works, ends, works again and is killed in the middle",
    async play(p) {
      const a = await p.start(1)
      await p.pause()
      await p.turn(a)
      await p.pause()
      await p.over(a)
      await p.pause()
      await p.turn(a)
      await p.pause()
      p.quit(a, { killed: true })
    },
    end: { [uuid(1)]: stopped },
  },
  {
    name: "cleared in its terminal, the new one works on",
    async play(p) {
      const a = await p.start(1, { held: true })
      await p.pause()
      await p.turn(a)
      await p.pause()
      await p.over(a)
      await p.pause()
      const b = await p.clear(a, 2)
      await p.pause()
      await p.turn(b)
    },
    end: { [uuid(1)]: done, [uuid(2)]: works },
  },
  {
    name: "went back, and ends by itself",
    async play(p) {
      const a = await p.start(1, { held: true })
      await p.pause()
      await p.turn(a)
      await p.pause()
      await p.over(a, "stopped")
      await p.pause()
      const b = await p.goBack(a, 2)
      await p.pause()
      await p.turn(b)
      await p.pause()
      await p.over(b, "failed")
      await p.pause()
      p.quit(b)
    },
    end: { [uuid(2)]: { kind: "at_rest", outcome: "failed" } },
  },
  {
    name: "two side by side, one left at work; what an agent started inside is no session",
    async play(p) {
      const a = await p.start(1)
      const b = await p.start(2, { held: true })
      const c = await p.start(3, { parent: a.pid })
      await p.pause()
      await p.turn(a)
      await p.turn(b)
      await p.pause()
      await p.over(b)
      await p.pause()
      p.quit(b)
      p.quit(c)
    },
    end: { [uuid(1)]: works, [uuid(2)]: done },
  },
]

type Way = (news: readonly NewsIn[]) => NewsIn[]
const KINDS = ["began", "turn_began", "step", "turn_ended", "left"]
/** `null`: told as they come. The others are told when all is over, as the way has it. */
const WAYS: Record<string, Way | null> = {
  "as they come": null,
  "all late": (all) => [...all],
  "turned round": (all) => all.toReversed(),
  "each twice": (all) => all.flatMap((n) => [n, structuredClone(n)]),
  "round after round, the second turned": (all) => [...all, ...all.toReversed()],
  ...Object.fromEntries(KINDS.map((k) => [`without "${k}"`, ((all) => all.filter((n) => n.kind !== k)) as Way])),
  "none at all": () => [],
}

for (const s of STORIES) {
  for (const [way, order] of Object.entries(WAYS)) {
    test(`${s.name}: reports ${way}`, async () => {
      const w = await World.make()
      try {
        await w.start()
        const p = new Player(w)
        const kept: NewsIn[] = []
        if (order) p.reports = (n) => void kept.push(n)
        await s.play(p)
        for (const n of order?.(kept) ?? []) {
          w.news(n)
          await w.settle()
        }
        await w.advance(60_000)
        const got = Object.fromEntries([...w.app!.sessions.values()].map((x) => [x.id, x.state]))
        assert.deepEqual(got, s.end)
      } finally {
        await w.close()
      }
    })
  }
}

test("A-52: the computer goes down in the middle of a turn: cut off by a restart; what rested, rested; picked up again it is at work", async () => {
  const w = await World.make()
  try {
    await w.start()
    const p = new Player(w)
    const [a, b] = [await p.start(1), await p.start(2, { held: true })]
    await p.turn(a)
    await p.turn(b)
    await p.pause()
    await p.over(b)
    await p.pause()
    await w.restartComputer()
    assert.deepEqual([w.appState(a.id), w.appState(b.id)], [{ kind: "at_rest", outcome: "computer_went_down" }, done])
    const again = new Player(w)
    w.process({ pid: 7001, argv: ["claude", "--resume", a.id], cwd: a.folder })
    await again.turn({ ...a, pid: 7001 })
    await w.advance(5_000)
    assert.deepEqual(w.appState(a.id), works)
  } finally {
    await w.close()
  }
})

test("V-19: cleared twice: each old one says which is the newest, and the newest where it came from", async () => {
  const w = await World.make()
  try {
    await w.start()
    const p = new Player(w)
    const a = await p.start(1, { held: true })
    await p.pause()
    const b = await p.clear(a, 2)
    await p.pause()
    const c = await p.clear(b, 3)
    await p.pause()
    const card = (id: string): Json => w.app!.sessions.get(id)
    assert.deepEqual([card(a.id).continuedAs.to, card(b.id).continuedAs.to, card(c.id).cameFrom], [c.id, c.id, { sessionId: b.id, how: "cleared" }])
    assert.deepEqual([card(a.id).place, card(c.id).place], ["outside_terminal", "own_terminal"])
  } finally {
    await w.close()
  }
})
