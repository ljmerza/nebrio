/**
 * The agent program's own questions in isolated sessions (PROTOCOL §11.2, SAFETY TS-13, TS-48): each waits for the person like every other, and
 * without the whole internet nothing that was blocked can be allowed.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { SessionSummary } from "../../codec/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { OwnScreens } from "../src/own-screens.ts"
import type { HeldTerminal } from "../src/ports.ts"
import { question } from "./helpers/held.ts"
import { terminalRig } from "./helpers/terminal-world.ts"
import { DEVICES, FakeSessions, ManualTime, until } from "./helpers/world.ts"

const SID = "6b1f0e2a-orchard"
const T = "t-orchard"
const ISOLATED: NonNullable<SessionSummary["sealed"]> = { network: "internet_only", setAside: [] } as never

test("TS-48: without the whole internet a prompt that offers to allow what was blocked can only be left; with it, it stays as it is", { timeout: 60_000 }, () => {
  const menu = structuredClone((loadSample("session_changed~allow-blocked").value as any).session.menu)
  const shown = (isolated: object | null) => {
    const sessions = new FakeSessions()
    sessions.add(SID, { terminalId: T })
    if (isolated !== null) sessions.set(SID, (_k, s) => (s.sealed = isolated as never))
    const held: HeldTerminal = { terminalId: T, agent: "claude_code", pid: 7, folder: "/w/orchard", startedAt: 1, cols: 80, rows: 24, screen: { kind: "menu", which: "blocked", menu } }
    const own = new OwnScreens({ terminals: { list: () => [held], onChange: () => () => {} }, sessions: () => sessions })
    return (own.terminals.list()[0]!.screen as any).menu
  }
  for (const network of ["a_word_from_later", "chosen_sites", "maker_only"]) assert.deepEqual(shown({ network: "less", setAside: [], less: { network, clean: "no" } }), { ...menu, choices: ["leave"] }, network)
  for (const isolated of [null, ISOLATED, { network: "less", setAside: [], less: { network: "internet_only", clean: "yes" } }, { network: "home_network", setAside: [], less: { network: "home_network", clean: "no" } }]) assert.deepEqual(shown(isolated), menu)
})

test("TS-13 in a real terminal: a question of the program's own waits for thirty days, nothing is pressed, and the person's choice is taken then", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID, { manual: true, told: (terminals, rig) => new OwnScreens({ terminals, sessions: () => rig()?.sessions }).terminals })
  try {
    t.rig.sessions.set(SID, (_k, s) => (s.sealed = ISOLATED))
    const menu = () => t.rig.sessions.get(SID)!.summary.menu as any
    t.drawn.send({ do: "menu", menu: question("Install the terminal's key bindings?", ["Yes", "No"], 1) })
    await until(() => menu()?.kind === "choices", 30_000, "the question")
    assert.equal(menu().answersItself, undefined)
    const { showingId } = menu()
    for (let day = 0; day < 30; day++) await (t.rig.time as ManualTime).leap(86_400_000)
    assert.ok(!t.drawn.events.some((e) => e.picked !== undefined))
    const app = t.rig.appOn(DEVICES.laptop)
    const r = await app.request("menu.choose", { sessionId: SID, showingId, press: { kind: "pick", index: 0 } })
    assert.ok(r.ok, JSON.stringify(r))
    await t.drawn.waitFor((e) => e.picked === "Yes")
  } finally {
    await t.close()
  }
})
