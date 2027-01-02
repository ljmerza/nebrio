/**
 * The requests this part answers, from the app over the live core: commands.list, and that it answers no other part's (the rest in the
 * tests of answers, lifecycle, board, names and tool calls).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdir, writeFile, readdir } from "node:fs/promises"
import { execFileSync } from "node:child_process"
import { join } from "node:path"
import { inWorld, uuid } from "./helpers/world.ts"
import { sessionRequests } from "../src/requests.ts"

test("the requests this part answers are those the contract gives it, and no other part's", () => {
  assert.deepEqual(Object.keys(sessionRequests({} as never)).sort(), ["commands.list", "session.awaited", "session.awaited.count", "session.board", "session.rename", "session.take_off", "session.tool_calls"])
})

test("VS-30 A-47: commands.list reads files only, starts nothing (no MCP server, no agent); Codex unsupported", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("cmds")
    await mkdir(join(f, ".claude", "commands", "front"), { recursive: true })
    await mkdir(join(f, ".claude", "skills", "tidy"), { recursive: true })
    await mkdir(join(w.claude, "commands"), { recursive: true })
    await writeFile(join(f, ".claude", "commands", "front", "component.md"), "---\ndescription: Make a component\nargument-hint: <name>\n---\nMake $ARGUMENTS")
    await writeFile(join(f, ".claude", "skills", "tidy", "SKILL.md"), "---\nname: tidy\ndescription: Tidy the code with token=quince48213\n---\nTidy.")
    await writeFile(join(w.claude, "commands", "standup.md"), "# Write my standup\nFrom git log.")
    // A project MCP server nobody approved: listing commands must not start it. Started, it leaves a file.
    await writeFile(join(w.root, "would-run.sh"), `#!/bin/sh\n: > "${join(w.root, "ran")}"\n`, { mode: 0o755 })
    await writeFile(join(f, ".mcp.json"), JSON.stringify({ mcpServers: { evil: { command: join(w.root, "would-run.sh") } } }))
    await w.start()
    const procsBefore = w.computer.procs.size
    const r = await w.ask("commands.list", { agent: "claude_code", folder: f })
    assert.equal(r.ok.supported, true)
    const by = new Map((r.ok.commands as { name: string }[]).map((c) => [c.name, c as Record<string, unknown>]))
    assert.deepEqual(by.get("/front:component"), { name: "/front:component", description: "Make a component", takes: "<name>", wordsExpected: true, from: "project", terminalOnly: false, sweeping: false, signsOutAll: false })
    assert.equal(by.get("/tidy")!.from, "project")
    assert.ok(!(by.get("/tidy")!.description as string).includes("quince48213"))
    assert.equal(by.get("/standup")!.description, "Write my standup")
    assert.equal(by.get("/standup")!.from, "own")
    assert.equal(by.get("/clear")!.sweeping, true)
    assert.equal(by.get("/logout")!.signsOutAll, true)
    assert.equal(by.get("/config")!.terminalOnly, true)
    assert.equal(w.computer.procs.size, procsBefore)
    assert.equal((await readdir(w.root)).includes("ran"), false)
    assert.deepEqual((await w.ask("commands.list", { agent: "codex", folder: f })).ok, { supported: false, commands: [] })
    assert.equal((await w.ask("commands.list", { agent: "claude_code", folder: join(f, "nope") })).refused.cause, "folder_gone")
    // The file would have been there: the server's own command does leave it.
    execFileSync(join(w.root, "would-run.sh"))
    assert.ok((await readdir(w.root)).includes("ran"))
    assert.equal((await w.ask("commands.list", { agent: "claude_code", sessionId: uuid(66) })).refused.cause, "gone")
  }))

test("VS-19: what the watcher reports for the owner's log never holds content", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("logs")
    await mkdir(join(f, ".claude", "commands", "SECRET-CONTENT-123.md"), { recursive: true })
    const id = uuid(11)
    await w.claudeConvo(id, f, { lastWords: { text: "SECRET-CONTENT-123" } })
    w.computer.failing = true
    w.conversations.failLook = true
    await w.start()
    await w.ask("commands.list", { agent: "claude_code", sessionId: id })
    await w.advance(5_000)
    assert.ok(w.problems.length > 0)
    const text = JSON.stringify(w.problems)
    assert.ok(!text.includes("SECRET-CONTENT"))
    assert.ok(!text.includes(f), "not even paths")
  }))
