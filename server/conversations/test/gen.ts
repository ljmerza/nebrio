/**
 * Conversations for long random runs. Each agent has a table of what may come next, with how many shares of a hundred or so it has;
 * among it is what makes reading hard: answers late or never, going back, damaged lines, kinds nobody knows. And one very long, ordinary
 * conversation, for what big.test.ts measures.
 */
import * as fs from "node:fs"
import { iso } from "./fixtures.ts"
import { Claude } from "./work-lines.ts"

type Way = [shares: number, line: () => unknown]
interface Chance {
  pick: <T>(from: readonly T[]) => T
  upTo: (n: number) => number
  odds: (share: number) => boolean
  words: () => string
}

function chance(rand: () => number, vocabulary: string[]): Chance {
  const upTo = (n: number): number => Math.floor(rand() * n)
  const pick = <T>(from: readonly T[]): T => from[upTo(from.length)]!
  return { upTo, pick, odds: (share) => rand() < share, words: () => Array.from({ length: 1 + upTo(12) }, () => pick(vocabulary)).join(" ") }
}
/** One of the ways, each as likely as its shares. */
function next(ways: Way[], { upTo }: Chance): unknown {
  let left = upTo(ways.reduce((sum, [shares]) => sum + shares, 0))
  return ways.find(([shares]) => (left -= shares) < 0)![1]()
}
/** Calls that have no answer yet; `answered` takes one of them, whichever. */
class Open {
  ids: string[] = []
  add = (id: string): string => (this.ids.push(id), id)
  answered = (c: Chance): string => this.ids.splice(c.upTo(this.ids.length), 1)[0]!
}

export function claudeGenerator(rand: () => number): () => unknown {
  // What a reader stumbles over: letters of several bytes and units, a line's end, marks of a list, a sign that turns the direction, a key.
  const c = chance(rand, ["pear", "água", "✓", "**bold**", "line\nbreak", "🌳", "a\u202eb", `sk-${"Q".repeat(30)}`])
  const { pick, upTo, odds, words } = c
  const open = new Open()
  const said: string[] = []
  let second = 0
  let reply = 0
  let working = false
  const line = (type: string, more: Record<string, unknown>): unknown => {
    const uuid = `g${said.length + 1}`
    const o = { parentUuid: said.at(-1) ?? null, isSidechain: false, type, uuid, timestamp: iso((second += upTo(5))), cwd: "/w/orchard", sessionId: "rand", version: "2.1.346", ...more }
    said.push(uuid)
    return o
  }
  const user = (content: unknown, more = {}) => line("user", { message: { role: "user", content }, ...more })
  const agent = (content: unknown[], more: Record<string, unknown> = {}, beside = {}) => line("assistant", { message: { id: `r${reply}`, model: odds(0.05) ? "claude-sonnet-5-5" : "claude-opus-5-5", content, stop_reason: null, ...more }, ...beside })
  const over = (l: unknown): unknown => ((working = false), (open.ids = []), l)
  const tools: [string, () => unknown][] = [
    ["Agent", () => ({ description: words(), prompt: "x", run_in_background: odds(0.5) })],
    ["AskUserQuestion", () => ({ questions: [{ question: words() }] })],
    ["Bash", () => ({ command: words() })],
    ["Edit", () => ({ file_path: "/w/orchard/rows.ts", old_string: "a", new_string: "b" })],
    ["Grep", () => ({ pattern: "pear" })],
    ["Read", () => ({ file_path: "/w/orchard/rows.ts" })],
    ["TodoWrite", () => ({ todos: [{ content: "Prune", status: "in_progress" }] })],
  ]
  const person = () => {
    working = true
    return said.length > 4 && odds(0.15) ? user(words(), { parentUuid: pick(said.slice(0, -2)) }) : user(words())
  }
  const ways: Way[] = [
    [10, person],
    [16, () => (reply++, agent([{ type: "text", text: words() }], { stop_reason: odds(0.3) ? "end_turn" : null, usage: { input_tokens: 10, output_tokens: upTo(100) } }))],
    [16, () => agent([{ type: "text", text: words() }])],
    [10, () => {
      const [name, input] = pick(tools)
      reply++
      return agent([{ type: "tool_use", id: open.add(`t${said.length}`), name, input: input() }], { stop_reason: "tool_use" })
    }],
    [15, () => {
      if (!open.ids.length) return agent([{ type: "text", text: words() }])
      const failed = odds(0.3)
      const text = failed ? "Exit code 2\nno such row" : words()
      const block = { type: "tool_result", tool_use_id: open.answered(c), content: text, ...(failed ? { is_error: true } : {}) }
      return user([block], { toolUseResult: odds(0.2) ? { status: "async_launched", agentId: `a${said.length}` } : failed ? `Error: ${text}` : { stdout: text, stderr: "" } })
    }],
    [8, () => over(line("system", { subtype: "turn_duration", durationMs: upTo(60_000) }))],
    [4, () => over(user([{ type: "text", text: "[Request interrupted by user]" }]))],
    [4, () => (reply++, agent([{ type: "thinking", thinking: "" }], {}, { thinkingDurationMs: upTo(9000) }))],
    [4, () => line("system", { subtype: "compact_boundary" })],
    [3, () => ({ type: "queue-operation", operation: pick(["dequeue", "enqueue", "popAll"]), content: words(), timestamp: iso(second) })],
    [3, () => '{"type":"user","message":{"content":"damaged'],
    [3, () => ({ type: `future-${upTo(3)}`, x: words() })],
    [3, () => user("<command-name>/model</command-name><command-message>model</command-message><command-args>x</command-args>")],
  ]
  return () => (working ? next(ways, c) : person())
}

export function codexGenerator(rand: () => number): () => unknown {
  const c = chance(rand, ["alto", "bar", "tenor", "ünï", "`code`", "🎶"])
  const { pick, upTo, odds, words } = c
  const open = new Open()
  let second = 0
  let made = 0
  const line = (type: string, payload: Record<string, unknown>) => ({ timestamp: iso((second += upTo(4))), type, payload })
  const event = (type: string, more: Record<string, unknown> = {}) => line("event_msg", { type, ...more })
  const item = (type: string, block: string) => event("item_completed", { item: { type, id: `i${++made}`, content: [{ type: block, text: words() }] } })
  const over = (l: unknown): unknown => ((open.ids = []), l)
  const ways: Way[] = [
    [10, () => event("task_started", { turn_id: `t${second}`, model_context_window: 200_000 })],
    [15, () => item("UserMessage", "text")],
    [5, () => event("user_message", { message: words(), local_images: odds(0.2) ? ["/w/leaf.png"] : [] })],
    [15, () => item("AgentMessage", "Text")],
    [5, () => line("response_item", { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: words() }), call_id: open.add(`c${++made}`) })],
    [5, () => line("response_item", { type: "custom_tool_call", name: "apply_patch", call_id: open.add(`c${++made}`), input: `*** Begin Patch\n*** Update File: row${made}.ts\n@@\n-a\n+b\n*** End Patch` })],
    [13, () => (open.ids.length ? line("response_item", { type: "function_call_output", call_id: open.answered(c), output: odds(0.2) ? "aborted by user" : `Process exited with code ${odds(0.3) ? 1 : 0}\nOutput:\n${words()}` }) : item("AgentMessage", "Text"))],
    [7, () => over(event("task_complete", { duration_ms: upTo(9000) }))],
    [3, () => over(event("turn_aborted", { reason: "interrupted" }))],
    [4, () => event("agent_reasoning", { text: words() })],
    [3, () => line("compacted", { message: "" })],
    [3, () => event("token_count", { info: { total_token_usage: { input_tokens: second * 10, cached_input_tokens: second, output_tokens: second }, last_token_usage: { input_tokens: second }, model_context_window: 200_000 } })],
    [3, () => '{"type":"event_msg","payload":{"type":"user_mess'],
    [3, () => event(`new_${upTo(3)}`)],
    [6, () => line("turn_context", { approval_policy: pick(["never", "on-request"]), sandbox_policy: { type: "workspace-write" }, model: pick(["gpt-5.5", "gpt-5.5-mini"]) })],
  ]
  let begun = false
  return () => (begun ? next(ways, c) : ((begun = true), line("session_meta", { id: "rand", cwd: "/w/choir", cli_version: "0.169.0" })))
}

/** Writes an ordinary conversation of Claude Code's of about `target` bytes: turn after turn a file read whole (30 kB) and a command (9 kB). */
export function writeBig(file: string, target: number): { bytes: number; lines: number } {
  const row = "export const row = { tree: 'pear', planted: 1987, bears: true }\n"
  const code = row.repeat(Math.ceil(30_000 / row.length))
  const printed = "row 12 counted: 41 trees\n".repeat(360)
  const words = "The orchard needs another row of apple trees along the northern fence, and the soil there is good. ".repeat(8)
  const fd = fs.openSync(file, "w")
  const written = { bytes: 0, lines: 0 }
  for (let turn = 1; written.bytes < target; turn++) {
    const c = new Claude(`b${turn}`)
    const s = turn * 10
    c.person(`Turn ${turn}: ${words.slice(0, 120)}`, s)
    const reply = (part: string, content: unknown[], stop: string | null, usage?: Record<string, number>) => c.add("assistant", s, { message: { id: `m${turn}${part}`, role: "assistant", model: "claude-opus-5-5", content, stop_reason: stop, ...(usage ? { usage } : {}) } })
    reply("a", [{ type: "thinking", thinking: "", signature: "s".repeat(400) }], null, { input_tokens: 10, cache_read_input_tokens: 90_000, output_tokens: 50 })
    reply("a", [{ type: "text", text: words }], null)
    reply("a", [{ type: "tool_use", id: `r${turn}`, name: "Read", input: { file_path: "/w/orchard/rows.ts" } }], "tool_use")
    c.result(`r${turn}`, s, code, { type: "text", file: { filePath: "/w/orchard/rows.ts", content: code, numLines: code.length / row.length } })
    reply("b", [{ type: "tool_use", id: `b${turn}`, name: "Bash", input: { command: "make count" } }], "tool_use")
    c.result(`b${turn}`, s, printed, { stdout: printed, stderr: "", interrupted: false })
    reply("c", [{ type: "text", text: `Turn ${turn} is done.` }], "end_turn", { input_tokens: 10, cache_read_input_tokens: 91_000, output_tokens: 80 })
    c.end(s + 9, 9000)
    const text = Buffer.from(c.lines.map((l) => `${JSON.stringify(l)}\n`).join(""))
    fs.writeSync(fd, text)
    written.bytes += text.length
    written.lines += c.lines.length
  }
  fs.closeSync(fd)
  return written
}
