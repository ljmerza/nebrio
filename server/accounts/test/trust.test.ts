/**
 * Claude Code's question whether to trust a folder, as the hidden look-ups and the hidden sign-in meet it (SAFETY AS-20, AS-31): answered only for
 * their own empty folder, named in the question and nothing else, by moving to the choice that says yes, seeing the cursor there and pressing Enter.
 * Anything else gets one Esc. The stand-in draws the question as recorded on 2.1.337 ("No, exit" first) and the older one (Yes first).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import path from "node:path"
import { type TerminalsServer } from "../../terminals/src/index.ts"
import { HiddenLookups, type LookupResult } from "../src/claude/lookup.ts"
import { namesOnly } from "../src/claude/trust.ts"
import { LIMIT, STANDIN, makeWorld, until, type World } from "./kit/world.ts"

/** How long a question may stay after its yes, in these tests. */
const ANSWERED = 2_000

let n = 0
/** One look-up of `/usage` in a folder of its own, and the keys the question got. */
async function lookWith(w: World, state: Record<string, unknown>, terminals: TerminalsServer = w.terminals): Promise<{ result: LookupResult<string>; keys: string[]; at: number[]; on: unknown }> {
  w.setStandin({ auth: { loggedIn: true }, usage: { session: { pct: 3, resets: "3pm (UTC)" } }, ...state })
  const from = w.calls().length
  const lookups = new HiddenLookups({
    terminals, claude: () => ({ command: process.execPath, argsBefore: [STANDIN] }), folder: path.join(w.dir, "own", `trust-${++n}`), configDir: () => w.configDir,
    env: () => ({ STANDIN_DIR: w.standinDir, CLAUDE_CONFIG_DIR: w.configDir }), clock: w.time, report: (p) => w.problems.push(p),
    startMs: 11_000, readMs: 3_600, trust: { answeredMs: ANSWERED, readMs: 1_100 },
  })
  const result = await lookups.look("/usage", (rows) => (rows.some((r) => r.includes("Current session")) ? "seen" : undefined))
  const keys = w.calls().slice(from).filter((c) => c.trustKey !== undefined)
  return { result, keys: keys.map((c) => c.trustKey as string), at: keys.map((c) => c.at as number), on: keys.find((c) => c.trustKey === "enter")?.on }
}
const SEEN = { kind: "read", value: "seen" }
const REFUSED = { kind: "not_read", why: "refused" }

test("the look-up's own folder: the cursor is moved to the yes where it isn't there, then Enter; it reads", LIMIT, async () => {
  const w = await makeWorld({ start: false })
  try {
    const now = await lookWith(w, { trust: true, trustStyle: "accessing" })
    assert.deepEqual([now.result, now.keys, now.on], [SEEN, ["down", "enter"], "Yes, I trust this folder"])
    const older = await lookWith(w, { trust: true, trustStyle: "old" })
    assert.deepEqual([older.result, older.keys, older.on], [SEEN, ["down", "up", "enter"], "Yes, proceed"], "Enter only after an arrow was seen to work")
  } finally {
    await w.close()
  }
})

test("a question that takes no keys yet: a lost arrow is seen to be lost and goes again, Enter never goes before one was taken", LIMIT, async () => {
  const w = await makeWorld({ start: false })
  try {
    for (const [style, keys] of [["accessing", ["down", "down", "enter"]], ["old", ["down", "down", "up", "enter"]]] as const) {
      const late = await lookWith(w, { trust: true, trustStyle: style, trustDeafMs: 1_200 })
      assert.deepEqual([late.result, late.keys], [SEEN, keys], style)
    }
    const deaf = await lookWith(w, { trust: true, trustStyle: "accessing", trustDeafMs: 60_000 })
    assert.deepEqual([deaf.result.kind, deaf.keys.filter((k) => k === "enter")], ["not_read", []])
    assert.equal(deaf.keys.filter((k) => k === "down").length, 3)
  } finally {
    await w.close()
  }
})

test("AS-31: another folder, one inside its own, one around it or none named; no last line, no yes among the choices: only Esc, and the look-up is refused", LIMIT, async () => {
  const w = await makeWorld({ start: false })
  try {
    for (const q of [
      { trustStyle: "accessing", trustFolder: "/w/orchard" },
      { trustStyle: "accessing", trustFolder: path.join(w.dir, "own", `trust-${n + 2}`, "inner") },
      { trustStyle: "old", trustFolder: path.join(w.dir, "own") },
      { trustStyle: "old", trustFolder: "" },
      { trustStyle: "accessing", trustFooter: false },
      { trustStyle: "accessing", trustOptions: ["No, exit", "Not now"] },
      { trustStyle: "old", trustOptions: ["Leave", "No, exit"] },
    ]) {
      const r = await lookWith(w, { trust: true, ...q })
      assert.deepEqual([r.result, r.keys], [REFUSED, ["esc"]], JSON.stringify(q))
    }
  } finally {
    await w.close()
  }
})

test("a question that stays a while after its yes is still the same one; a second one after it is closed; one that never goes wasn't taken", LIMIT, async () => {
  const w = await makeWorld({ start: false })
  try {
    const stays = await lookWith(w, { trust: true, trustStyle: "accessing", trustLingerMs: 1_000 })
    assert.deepEqual([stays.result, stays.keys], [SEEN, ["down", "enter"]], "nothing pressed while it stayed")
    const second = await lookWith(w, { trust: true, trustStyle: "accessing", trustAgain: true })
    assert.deepEqual([second.result, second.keys], [REFUSED, ["down", "enter", "esc"]])
    const never = await lookWith(w, { trust: true, trustStyle: "accessing", trustLingerMs: -1 })
    assert.deepEqual([never.result, never.keys], [REFUSED, ["down", "enter", "esc"]], "never a second yes")
    assert.ok(never.at[2]! - never.at[1]! >= ANSWERED - 300, `closed only once the wait was over (${never.at[2]! - never.at[1]!} ms)`)
  } finally {
    await w.close()
  }
})

test("the command's Enter goes only into a box seen holding it: a question that opens over it gets none", LIMIT, async () => {
  const w = await makeWorld({ start: false })
  try {
    const r = await lookWith(w, { dialogOn: "/usage" })
    assert.deepEqual(r.result, REFUSED)
    assert.equal(w.calls().some((c) => c.picked), false, "the question was answered")
    assert.deepEqual((await lookWith(w, {})).result, SEEN, "with nothing in the way the same look-up reads")
  } finally {
    await w.close()
  }
})

test("a terminal that isn't listed yet is waited for, not taken for one that has gone", LIMIT, async () => {
  const w = await makeWorld({ start: false })
  try {
    const hiddenUntil = new Map<string, number>()
    const hidden = (id: string): boolean => Date.now() < (hiddenUntil.get(id) ?? 0)
    const terminals: TerminalsServer = {
      ...w.terminals,
      start: async (req) => {
        const h = await w.terminals.start(req)
        hiddenUntil.set(h.terminalId, Date.now() + 800)
        return h
      },
      get: (id) => (hidden(id) ? undefined : w.terminals.get(id)),
      tracker: (id) => (hidden(id) ? undefined : w.terminals.tracker(id)),
    }
    const r = await lookWith(w, { trust: true, trustStyle: "old" }, terminals)
    assert.deepEqual([r.result, r.keys], [SEEN, ["down", "up", "enter"]])
  } finally {
    await w.close()
  }
})

test("the question must name the folder as a whole word, and no other path", LIMIT, () => {
  const own = ["/Users/priya/Library/Application Support/Nebrio/own/look-up", "~/Library/Application Support/Nebrio/own/look-up"]
  const q = (f: string): string => `Accessing workspace: ${f} Quick safety check: Is this a project you created or one you trust?`
  assert.equal(namesOnly(q(own[0]!), own), true, "a folder with a space in it")
  assert.equal(namesOnly(q(own[1]!), own), true, "written under ~")
  assert.equal(namesOnly(q(own[0] + "2"), own), false, "a folder whose name only starts with ours")
  assert.equal(namesOnly(q(own[0] + "/x"), own), false, "a folder inside ours")
  assert.equal(namesOnly(`${q(own[0]!)} This folder is part of the repository at: /Users/priya/Library`, own), false, "a repository around it")
  assert.equal(namesOnly("Do you trust the files in this folder?", own), false, "no folder named")
})

test("the hidden sign-in answers it for its own folder and goes on, also when the question stays a while; for another folder it stops in plain words", LIMIT, async () => {
  const signIn = async (state: Record<string, unknown>, at: "ended" | "page") => {
    const w = await makeWorld({ standin: { auth: { loggedIn: false }, loginTrust: true, trustStyle: "accessing", ...state } })
    try {
      assert.ok((await w.app.ask("signin.start", { kind: "plan" })).ok)
      await until(() => w.app.picture.signIn?.step?.at === at, 15_000, at)
      w.app.assertValid()
      return { step: w.app.picture.signIn.step, keys: w.calls().filter((c) => c.trustKey).map((c) => c.trustKey) }
    } finally {
      await w.close()
    }
  }
  assert.deepEqual((await signIn({ trustLingerMs: 1_000 }, "page")).keys, ["down", "enter"])
  const no = await signIn({ trustFolder: "/w/orchard" }, "ended")
  assert.deepEqual(no.keys, ["esc"])
  assert.deepEqual(no.step, { at: "ended", why: "agent_failed", says: "Claude Code asked whether to trust a folder that the sign-in can't answer for. Sign in at the computer instead." })
})
