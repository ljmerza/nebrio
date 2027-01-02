import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile, unlink } from "node:fs/promises"
import { join } from "node:path"
import {
  FileIndex, judgeClaudeHead, judgeCodexHead, readHead, readHeadLines, readJobText, readPrCacheText, readProcessFileText, sessionIdOfName, claudeFolderName, processFiles,
} from "../src/agent-files.ts"
import { HEAD_BYTES_AT_ONCE } from "../src/limits.ts"
import { SCRATCH, uuid } from "./helpers/world.ts"

test("the index finds conversation files in both agents' folders, and only lists a folder again when it changed", async () => {
  await mkdir(SCRATCH, { recursive: true })
  const root = await mkdtemp(join(SCRATCH, "idx-"))
  try {
    const claude = join(root, "claude")
    const codex = join(root, "codex")
    const p1 = join(claude, "projects", "-srv-app")
    const helperDir = join(p1, uuid(1), "subagents")
    const c1 = join(codex, "sessions", "2026", "12", "14")
    await mkdir(helperDir, { recursive: true })
    await mkdir(c1, { recursive: true })
    await writeFile(join(p1, `${uuid(1)}.jsonl`), "{}\n")
    await writeFile(join(helperDir, "agent-abc.jsonl"), "{}\n") // a helper's file: never a session
    await writeFile(join(c1, `rollout-2026-12-14T10-00-00-${uuid(2)}.jsonl`), "{}\n")
    await writeFile(join(p1, "notes.txt"), "x")
    const idx = new FileIndex({ claude: [claude], codex: [codex] })
    const first = await idx.refresh()
    assert.deepEqual(first.added.map((e) => e.sessionId).sort(), [uuid(1), uuid(2)])
    const again = await idx.refresh()
    assert.equal(again.added.length + again.removed.length, 0)
    assert.equal(idx.lastCost.listings, 0)
    await unlink(join(p1, `${uuid(1)}.jsonl`))
    const gone = await idx.refresh()
    assert.deepEqual(gone.removed.map((e) => e.sessionId), [uuid(1)])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("names and folders", () => {
  assert.equal(sessionIdOfName("claude_code", `${uuid(3)}.jsonl`), uuid(3))
  assert.equal(sessionIdOfName("codex", `rollout-2026-12-14T18-50-13-${uuid(4)}.jsonl`), uuid(4))
  assert.equal(sessionIdOfName("claude_code", "x.jsonl"), null)
  assert.equal(claudeFolderName("/srv/pear trees.v2"), "-srv-pear-trees-v2")
})

test("a file's first lines are whole wherever one reading ends and the next begins: no letter is torn", async () => {
  const root = await mkdtemp(join(SCRATCH, "head-"))
  try {
    const f = join(root, "a.jsonl")
    // Two bytes each, behind the eleven of `{"words":"a`: one stands across every border.
    const words = `a${"ü".repeat(HEAD_BYTES_AT_ONCE)}`
    await writeFile(f, `${JSON.stringify({ words })}\n{"cwd":"/w/Obstgärten"}\n{ half\n{"n":4}`)
    assert.deepEqual(await readHeadLines(f), [{ words }, { cwd: "/w/Obstgärten" }, undefined])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("whose session: a first prompt with pasted pictures says it too, however long its line, and nothing behind it is read", async () => {
  const root = await mkdtemp(join(SCRATCH, "head-"))
  try {
    const f = join(root, "a.jsonl")
    const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0K".repeat(1024 * 1024) } } // 8 MB
    const prompt = { type: "user", entrypoint: "sdk-ts", cwd: "/w/orchard", timestamp: "2027-03-04T09:00:00.000Z", message: { role: "user", content: [{ type: "text", text: "Which tree is this?" }, picture] } }
    await writeFile(f, `{"type":"mode","mode":"default"}\n${JSON.stringify(prompt)}\n{"type":"user","isSidechain":true}\n`)
    assert.deepEqual(await readHead("claude_code", f), { person: false, why: "program", cwd: "/w/orchard", beganAt: Date.parse("2027-03-04T09:00:00.000Z") })
    assert.equal((await readHeadLines(f)).length, 3)
    assert.equal((await readHeadLines(f, (l: any) => l.type === "user")).length, 2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("whose session: helpers, programs and Claude Code's own are not a person's", () => {
  assert.equal(judgeClaudeHead([{ type: "user", cwd: "/a", isSidechain: false, entrypoint: "cli" }]).person, true)
  assert.equal(judgeClaudeHead([{ type: "user", isSidechain: true }]).person, false)
  assert.equal(judgeClaudeHead([{ type: "user", entrypoint: "sdk-ts" }]).person, false)
  assert.equal(judgeClaudeHead([{ type: "user", sessionKind: "daemon" }]).person, false)
  assert.equal(judgeClaudeHead([{ type: "summary" }]).person, true)
  const meta = (payload: Record<string, unknown>) => [{ type: "session_meta", payload: { id: uuid(5), cwd: "/a", ...payload } }]
  assert.equal(judgeCodexHead(meta({ source: "cli" })).person, true)
  assert.equal(judgeCodexHead(meta({ source: "vscode" })).person, true)
  assert.equal(judgeCodexHead(meta({ source: "exec" })).person, false)
  assert.equal(judgeCodexHead(meta({ source: "mcp" })).person, false)
  assert.equal(judgeCodexHead(meta({ source: { subagent: "review" } })).person, false)
  assert.equal(judgeCodexHead(meta({ source: { custom: "x" } })).person, false)
  assert.equal(judgeCodexHead(meta({ source: "cli", parent_thread_id: uuid(6) })).person, false)
  assert.equal(judgeCodexHead(meta({ forked_from_id: uuid(7) })).forkedFrom, uuid(7))
})

test("process files, jobs and pull requests read whatever is missing; broken files give nothing", () => {
  const pf = readProcessFileText(JSON.stringify({ pid: 12, sessionId: uuid(8).toUpperCase(), status: "busy", procStart: 1234 }), 5)!
  assert.equal(pf.sessionId, uuid(8))
  assert.equal(pf.procStart, "1234")
  assert.equal(readProcessFileText("{half", 0), null)
  assert.equal(readProcessFileText("{}", 0), null)
  const j = readJobText("j1", "/c", JSON.stringify({ state: "done", sessionId: uuid(9), children: [{ kind: "pr", href: "https://github.com/priya/choirbook/pull/1" }], routine: { every: "1h" } }), 7)!
  assert.deepEqual(j.pullRequests, ["https://github.com/priya/choirbook/pull/1"])
  assert.equal(j.wakesItself, true)
  const prs = readPrCacheText(JSON.stringify({ "https://github.com/priya/choirbook/pull/1": { state: "OPEN", checks: { failed: 1, pending: 0 }, review: "CHANGES_REQUESTED" } }))
  assert.deepEqual(prs.get("https://github.com/priya/choirbook/pull/1"), { state: "OPEN", failedChecks: true, review: "CHANGES_REQUESTED" })
})

test("a process file half written keeps its last good value", async () => {
  const root = await mkdtemp(join(SCRATCH, "pf-"))
  try {
    await mkdir(join(root, "sessions"))
    const f = join(root, "sessions", "12.json")
    await writeFile(f, JSON.stringify({ pid: 12, sessionId: uuid(1), status: "busy" }))
    const pfs = processFiles()
    assert.equal((await pfs.read([root]))[0].status, "busy")
    await writeFile(f, `{"pid": 12, "sess`)
    const { utimes } = await import("node:fs/promises")
    await utimes(f, 2000, 2000)
    assert.equal((await pfs.read([root]))[0].status, "busy")
    await unlink(f)
    assert.equal((await pfs.read([root])).length, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
