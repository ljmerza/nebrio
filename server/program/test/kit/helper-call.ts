/** A call for a helper as Claude Code's hooks tell of it while "always" holds, and what the go-between runs in its place (DESIGN §10.30). */
import assert from "node:assert/strict"
import http from "node:http"
import { run, type More } from "./cli-io.ts"
import { askYes, stateOf, until } from "./flow.ts"
import type { SealedWorld } from "./sealed.ts"

export interface HelperCall {
  asker: string
  below: More
  ticket: string
}
/** Where an event goes and with what, as the settings have it. */
export function hookFor(x: SealedWorld, event: string, gate = false): { url: string; headers: Record<string, string> } {
  const all = (x.s.hookSettings() as unknown as { hooks: Record<string, { hooks: { url?: string; headers?: Record<string, string> }[] }[]> }).hooks[event]!.flatMap((g) => g.hooks)
  const { url, headers = {} } = all.find((h) => h.url !== undefined && h.url.endsWith("/gate") === gate)!
  return { url: url!, headers }
}

async function hook(x: SealedWorld, gate: boolean, sessionId: string, event: string, fields: Record<string, unknown>): Promise<any> {
  const said = JSON.stringify({ session_id: sessionId, cwd: x.s.watcher.get(sessionId)!.summary.project.folder, permission_mode: "default", hook_event_name: event, ...fields })
  const text = await new Promise<string>((done, fail) => {
    const { url, headers } = hookFor(x, event, gate)
    const q = http.request(url, { method: "POST", headers: { ...headers, "content-type": "application/json", "content-length": String(Buffer.byteLength(said)) } }, (r) => {
      let got = ""
      r.setEncoding("utf8").on("data", (d: string) => (got += d)).on("end", () => done(got))
    })
    q.on("error", fail)
    q.end(said)
  })
  return text ? (JSON.parse(text).hookSpecificOutput ?? {}) : {}
}
/** An agent of the phone's asks for a helper: it is turned, and the go-between has its ticket. */
export async function helperCalled(x: SealedWorld, folder: string): Promise<HelperCall> {
  const a = await askYes(x.live, "session.start", { folder, agent: "claude_code", caution: "ask" }, 60_000)
  assert.ok(a.ok, JSON.stringify(a))
  const asker = a.ok.sessionId as string
  const pid = await until(() => (stateOf(x.s, asker) === "at_rest" ? x.s.watcher.get(asker)?.pid : undefined), "the session")
  const said = await hook(x, true, asker, "PreToolUse", { tool_name: "Agent", tool_use_id: "toolu_way", tool_input: { description: "count", prompt: "count the tests", subagent_type: "general-purpose" } })
  const ticket = /--ticket (\S+)$/.exec(said.updatedInput?.prompt ?? "")?.[1]
  assert.ok(ticket, JSON.stringify(said))
  return { asker, ticket, below: { cwd: () => folder, parents: async () => [{ pid: 9_400_002, argv: ["bash"], marked: false }, { pid, argv: ["/home/priya/.local/bin/claude"], marked: false }] } }
}
/** The go-between runs its command; the isolated session that began for it. */
export async function turnedInto(x: SealedWorld, c: HelperCall): Promise<string> {
  await hook(x, false, c.asker, "SubagentStart", { agent_id: "h-way", agent_type: "general-purpose" })
  const typed = `nebrio isolated run --ticket ${c.ticket}`
  const may = await hook(x, false, c.asker, "PreToolUse", { tool_name: "Bash", tool_use_id: "u-way", tool_input: { command: typed }, agent_id: "h-way", agent_type: "general-purpose" })
  assert.equal(may.permissionDecision, "allow", JSON.stringify(may))
  const before = new Set(x.s.watcher.list().map((k) => k.id))
  void run(x.w, ["isolated", "run", "--ticket", c.ticket, "--json"], c.below).catch(() => {})
  return until(() => x.s.watcher.list().find((k) => !before.has(k.id) && k.summary.sealed)?.id, "the session in its place", 30_000)
}
