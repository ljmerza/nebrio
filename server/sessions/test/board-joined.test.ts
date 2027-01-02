/**
 * The board of a session whose files are as Claude Code writes them (recorded), with the real reader of conversations:
 * a helper's own file and an isolated session it started.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { appendFile, mkdir, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { ConversationFiles } from "../../conversations/src/index.ts"
import type { Board } from "../../codec/src/index.ts"
import type { Conversations } from "../src/ports.ts"
import { systemClock, systemTimer } from "../../live/src/index.ts"
import { conversationUses } from "../src/uses.ts"
import { World, uuid } from "./helpers/world.ts"

const HELPER = "a1b2c3d4e5f607182"
const KEY = "sk-ant-api03-pearplumquincesloe7"
const usage = (output: number) => ({ input_tokens: 6, cache_creation_input_tokens: 900, cache_read_input_tokens: 21000, output_tokens: output })
const REPLY = 6 + 900 + 21000 + 40

test("T-2.6, joined: a helper and an isolated session from real files, each reply's tokens once, the parent isolated then done", async () => {
  const reader = new ConversationFiles({ clock: systemClock, timer: systemTimer })
  const now = Date.now()
  const w = await World.make({ start: now, times: reader, uses: conversationUses(systemClock) })
  // The reader as it is, in place of the stand-in.
  const fake = w.conversations as unknown as Conversations
  fake.watch = (at, told) => reader.watch(at, told)
  fake.look = (at) => reader.look(at)
  try {
    const f = await w.makeFolder("orchard")
    const [parent, child] = [uuid(1), uuid(2)]
    let n = 0
    const line = (sessionId: string, at: number, o: Record<string, unknown>) =>
      JSON.stringify({ parentUuid: null, isSidechain: false, uuid: uuid(900 + n++), timestamp: new Date(at).toISOString(), userType: "external", entrypoint: "cli", cwd: f, sessionId, version: "2.1.355", ...o }) + "\n"
    const reply = (id: string, content: unknown[], stop: string) => ({ type: "assistant", message: { id, type: "message", role: "assistant", model: "claude-opus-5-6", content, stop_reason: stop, stop_sequence: null, usage: usage(40) } })
    const over = (ms: number) => ({ type: "system", subtype: "turn_duration", durationMs: ms, messageCount: 4, isMeta: false })
    const person = (text: string) => ({ type: "user", message: { role: "user", content: text }, origin: { kind: "human" }, promptSource: "typed" })

    const main = w.claudePath(parent, f)
    await mkdir(join(dirname(main), parent, "subagents"), { recursive: true })
    await writeFile(main, [
      line(parent, now - 60_000, person("Prune the pear trees")),
      line(parent, now - 59_000, reply("msg_1", [{ type: "text", text: "On it." }], "tool_use")),
      // The same reply on a second line, its counts repeated: they count once.
      line(parent, now - 59_000, reply("msg_1", [{ type: "tool_use", id: "toolu_pear", name: "Agent", input: { description: `Check ${KEY}`, prompt: "Run them.", subagent_type: "general-purpose" } }], "tool_use")),
      line(parent, now - 30_000, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_pear", content: [{ type: "text", text: "Both hold." }] }] }, toolUseResult: { status: "completed", agentId: HELPER, agentType: "general-purpose", content: [{ type: "text", text: "Both hold." }] } }),
      line(parent, now - 20_000, reply("msg_2", [{ type: "text", text: "Started one in its own place." }], "end_turn")),
      line(parent, now - 20_000, over(40_000)),
    ].join(""))
    const side = { isSidechain: true, agentId: HELPER }
    await writeFile(join(dirname(main), parent, "subagents", `agent-${HELPER}.jsonl`), [
      line(parent, now - 58_000, { ...side, type: "user", message: { role: "user", content: "Run them." } }),
      line(parent, now - 50_000, { ...reply("msg_h1", [{ type: "tool_use", id: "toolu_h", name: "Bash", input: { command: "pytest" } }], "tool_use"), ...side }),
      line(parent, now - 40_000, { ...reply("msg_h2", [{ type: "text", text: "Both hold." }], "end_turn"), ...side }),
    ].join(""))
    const kid = w.claudePath(child, f)
    await writeFile(kid, line(child, now - 25_000, person("Sort the photos")) + line(child, now - 24_000, reply("msg_c1", [{ type: "text", text: "Sorting." }], "tool_use")))

    await w.claudeRunning(5001, parent, f, { status: "idle", statusUpdatedAt: now - 20_000 })
    await w.claudeRunning(5002, child, f, { status: "busy", statusUpdatedAt: now - 24_000 })
    await w.start()
    await w.watcher.startedBy({ sessionId: child }, { kind: "session", sessionId: parent })
    const state = (id: string) => w.app!.sessions.get(id)?.state as { kind: string; because?: string } | undefined
    const until = async (what: () => boolean) => {
      for (const end = performance.now() + 15_000; !what(); ) {
        if (performance.now() > end) assert.fail(`it never came: ${JSON.stringify([state(parent), state(child)])}`)
        await new Promise((r) => setTimeout(r, 10))
        await w.advance(100)
      }
    }
    await until(() => state(parent)?.because === "isolated" && (w.app!.activity.get(parent)?.helpers.length ?? 0) > 0)
    // The reader names the session itself as the parent of its helpers .
    assert.equal((await reader.look({ agent: "claude_code", sessionId: parent, path: main }))!.helpers[0].parent, parent)
    assert.ok(!("parent" in w.app!.activity.get(parent)!.helpers[0]))

    const board = async (id: string): Promise<Board> => (await w.ask("session.board", { sessionId: id })).ok
    const b = await board(parent)
    assert.equal(b.total, 2)
    const [c, h] = b.rows as any[]
    assert.deepEqual([c.kind, c.sessionId, c.state, c.name.text, c.startedAt], ["isolated", child, "under_way", "Sort the photos", now - 25_000])
    assert.equal(c.use.tokens, REPLY)
    assert.deepEqual([h.kind, h.helperId, h.state, h.parent], ["helper", HELPER, "succeeded", undefined])
    assert.ok(c.use.microUsd > 0 && h.use.microUsd > 0, "at list prices")
    assert.equal(h.use.tokens, 2 * REPLY, "its own replies, and nobody else's")
    assert.ok(h.name.covered && !JSON.stringify(b).includes("sk-ant"))
    // What a whole session used has its helpers in it, as `session.use` does.
    assert.equal((await conversationUses(systemClock).use({ at: { agent: "claude_code", sessionId: parent, path: main }, paidElsewhere: false }))!.tokens, 4 * REPLY)

    const end = Date.now()
    await appendFile(kid, line(child, end, reply("msg_c2", [{ type: "text", text: "All sorted." }], "end_turn")) + line(child, end, over(1_000)))
    await w.processFile(5002, { sessionId: child, cwd: f, startedAt: now, procStart: String(5002 * 7), kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: end })
    await until(() => (state(parent) as any)?.outcome === "done" && (state(child) as any)?.outcome === "done")
    const after = (await board(parent)).rows.find((r: any) => r.sessionId === child) as any
    assert.deepEqual([after.state, after.last.text, after.use.tokens], ["done", "All sorted.", 2 * REPLY])
  } finally {
    await w.close()
    reader.stop()
    await rm(w.root, { recursive: true, force: true })
  }
})

test("use, joined: nothing for what isn't there", async () => {
  assert.equal(await conversationUses(systemClock).use({ at: { agent: "claude_code", sessionId: uuid(1), path: "/nowhere/a.jsonl" }, paidElsewhere: false }), null)
})
