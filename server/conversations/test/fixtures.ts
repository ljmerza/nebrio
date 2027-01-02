/**
 * Made-up conversation files, one per agent, with every kind of line this part reads, in the shapes
 * recorded of both.
 */

const T0 = Date.parse("2027-03-04T09:00:00.000Z")
export const iso = (s: number): string => new Date(T0 + s * 1000).toISOString()

// ---------------------------------------------------------------------------------------------------------------- Claude

export function claudeSink(): unknown[] {
  const lines: unknown[] = []
  let n = 0
  let prev: string | null = null
  const base = (extra: Record<string, unknown>, s: number, parent?: string | null) => {
    const uuid = `u${++n}`
    const o = { parentUuid: parent === undefined ? prev : parent, isSidechain: false, uuid, timestamp: iso(s), cwd: "/w/orchard", sessionId: "c-sink", version: "2.1.346", ...extra }
    prev = uuid
    return o
  }
  const user = (content: unknown, s: number, extra: Record<string, unknown> = {}, parent?: string | null) =>
    base({ type: "user", message: { role: "user", content }, ...extra }, s, parent)
  const asst = (id: string, content: unknown[], s: number, o: { stop?: string | null; model?: string; usage?: Record<string, number>; extra?: Record<string, unknown> } = {}) =>
    base(
      {
        type: "assistant",
        message: { id, type: "message", role: "assistant", model: o.model ?? "claude-opus-5-5", content, stop_reason: o.stop === undefined ? null : o.stop, usage: o.usage ?? { input_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50, output_tokens: 20 } },
        ...o.extra,
      },
      s,
    )
  const result = (id: string, content: unknown, s: number, tur: unknown, isError = false, extra: Record<string, unknown> = {}) =>
    user([{ type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }], s, { toolUseResult: tur, ...extra })
  const system = (extra: Record<string, unknown>, s: number) => base({ type: "system", isMeta: false, ...extra }, s)

  lines.push({ type: "permission-mode", permissionMode: "default" }) // 0
  lines.push(user("Mend the count in @src/rows.ts please", 0, { origin: { kind: "human" }, promptSource: "typed" }, null)) // 1
  lines.push(asst("m1", [{ type: "thinking", thinking: "", signature: "x" }], 1, { extra: { thinkingDurationMs: 3000 } })) // 2
  lines.push(asst("m1", [{ type: "text", text: "Looking." }], 4)) // 3
  lines.push(asst("m1", [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/w/orchard/src/rows.ts" } }], 4, { stop: "tool_use" })) // 4
  lines.push(result("t1", "1\tconst a = 1", 5, { type: "text", file: { filePath: "/w/orchard/src/rows.ts", content: "const a = 1\n", numLines: 10, startLine: 1, totalLines: 10 } })) // 5
  lines.push(asst("m2", [{ type: "tool_use", id: "t2", name: "Bash", input: { command: "make count", description: "Count the rows" } }], 6, { stop: "tool_use" })) // 6
  lines.push(result("t2", "Exit code 1\nrow 3 is short", 9, "Error: Exit code 1\nrow 3 is short", true)) // 7
  lines.push(asst("m3", [{ type: "tool_use", id: "t3", name: "Edit", input: { file_path: "/w/orchard/src/rows.ts", old_string: "1", new_string: "2" } }], 10, { stop: "tool_use" })) // 8
  lines.push(
    result("t3", "The file has been updated.", 11, {
      filePath: "/w/orchard/src/rows.ts",
      oldString: "1",
      newString: "2",
      structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-const a = 1", "+const a = 2"] }],
    }),
  ) // 9
  lines.push(asst("m4", [{ type: "text", text: "Mended. Shall I commit?" }], 12, { stop: "end_turn", usage: { input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0, output_tokens: 300 } })) // 10
  lines.push(system({ subtype: "turn_duration", durationMs: 12000, messageCount: 9 }, 12)) // 11
  lines.push({ type: "custom-title", customTitle: "Mending the count", sessionId: "c-sink" }) // 12
  lines.push(user("<command-name>/model</command-name>\n            <command-message>model</command-message>\n            <command-args>opus</command-args>", 20)) // 13
  lines.push(user("<local-command-stdout>Set model to \u001b[1mopus\u001b[22m</local-command-stdout>", 20)) // 14
  lines.push(user("<bash-input>head -1 rows.csv</bash-input>", 21)) // 15
  lines.push(user("<bash-stdout>oak &lt; elm &amp; ash</bash-stdout><bash-stderr></bash-stderr>", 21)) // 16
  lines.push(user("Start a helper and a background job", 30, { origin: { kind: "human" } })) // 17
  lines.push(asst("m5", [{ type: "tool_use", id: "t4", name: "Agent", input: { description: "Count trees", prompt: "Count the trees", subagent_type: "general-purpose", run_in_background: true } }], 31, { stop: "tool_use" })) // 18
  lines.push(result("t4", "Async agent launched successfully.", 31, { isAsync: true, status: "async_launched", agentId: "a111", description: "Count trees" })) // 19
  lines.push(asst("m6", [{ type: "tool_use", id: "t5", name: "Bash", input: { command: "make water", run_in_background: true } }], 32, { stop: "tool_use" })) // 20
  lines.push(result("t5", "Command running in background with ID: b222.", 32, { stdout: "", stderr: "", interrupted: false, backgroundTaskId: "b222" })) // 21
  lines.push(asst("m7", [{ type: "tool_use", id: "t6", name: "AskUserQuestion", input: { questions: [{ question: "Which colour?", header: "Colour", options: [{ label: "Green" }, { label: "Red" }] }] } }], 33, { stop: "tool_use" })) // 22
  lines.push(result("t6", 'Your questions have been answered: "Which colour?"="Green".', 40, { questions: [], answers: { "Which colour?": "Green" } })) // 23
  lines.push(asst("m8", [{ type: "tool_use", id: "t7", name: "mcp__drawing__chart", input: { title: "Trees by kind", spec: { mark: "bar", data: [1, 2] } } }], 41, { stop: "tool_use" })) // 24
  lines.push(result("t7", "Chart drawn.", 41, [{ type: "text", text: "Chart drawn." }])) // 25
  lines.push(asst("m9", [{ type: "tool_use", id: "t8", name: "TodoWrite", input: { todos: [{ content: "Count", activeForm: "Counting", status: "completed" }, { content: "Report", activeForm: "Reporting", status: "in_progress" }] } }], 42, { stop: "tool_use" })) // 26
  lines.push(result("t8", "Todos have been modified successfully.", 42, { oldTodos: [], newTodos: [] })) // 27
  lines.push(asst("m10", [{ type: "text", text: "Done for now." }], 43, { stop: "end_turn" })) // 28
  lines.push(system({ subtype: "turn_duration", durationMs: 5000, messageCount: 20, pendingBackgroundAgentCount: 1 }, 43)) // 29
  lines.push(
    user(
      "<task-notification>\n<task-id>a111</task-id>\n<tool-use-id>t4</tool-use-id>\n<status>completed</status>\n<summary>Agent \"Count trees\" completed</summary>\n<result>Found 12 trees</result>\n<usage><subagent_tokens>4100</subagent_tokens></usage>\n</task-notification>",
      60,
      { origin: { kind: "task-notification" } },
    ),
  ) // 30
  lines.push(asst("m11", [{ type: "text", text: "The helper found 12 trees." }], 61, { stop: "end_turn" })) // 31
  lines.push(system({ subtype: "turn_duration", durationMs: 1000, messageCount: 22 }, 61)) // 32
  const before = prev
  lines.push(user("Plan it", 70)) // 33
  lines.push(asst("m12", [{ type: "tool_use", id: "t9", name: "ExitPlanMode", input: { plan: "# Plan\n1. Plant\n2. Water" } }], 71, { stop: "tool_use" })) // 34
  lines.push(result("t9", "User has approved exiting plan mode. You can now start coding.", 75, { plan: "# Plan", isAgent: false })) // 35
  lines.push(asst("m13", [{ type: "tool_use", id: "t10", name: "Bash", input: { command: "sleep 100" } }], 76, { stop: "tool_use" })) // 36
  lines.push(user([{ type: "text", text: "[Request interrupted by user for tool use]" }], 80)) // 37
  lines.push(user("Now the plums too", 90)) // 38
  lines.push(
    asst("m14", [{ type: "text", text: "You've hit your session limit · resets 11:15am (Europe/Lisbon)" }], 91, {
      model: "<synthetic>",
      stop: "stop_sequence",
      extra: { isApiErrorMessage: true, error: "rate_limit", apiError: "usage_limit_reached", apiErrorStatus: 429 },
    }),
  ) // 39
  lines.push(system({ subtype: "informational", content: "Usage limit reached · continuing automatically at 4pm (Europe/Lisbon) · esc to cancel", level: "notice" }, 95)) // 40
  lines.push(system({ subtype: "informational", content: "Usage limit available again · continuing now", level: "notice" }, 200)) // 41
  lines.push(system({ subtype: "compact_boundary", content: "Conversation compacted", compactMetadata: { trigger: "auto", preTokens: 168000 } }, 201)) // 42
  lines.push(user("This session is being continued from a previous conversation…", 201, { isCompactSummary: true, isVisibleInTranscriptOnly: true })) // 43
  lines.push({ type: "queue-operation", operation: "enqueue", timestamp: iso(202), sessionId: "c-sink", content: "and then rest" }) // 44
  lines.push({ type: "queue-operation", operation: "dequeue", timestamp: iso(203), sessionId: "c-sink" }) // 45
  lines.push(base({ type: "attachment", attachment: { type: "queued_command", prompt: "and then rest", commandMode: "prompt" } }, 203)) // 46
  lines.push(asst("m15", [{ type: "text", text: "Resting." }], 204, { stop: "end_turn", model: "claude-sonnet-5-5" })) // 47
  lines.push(system({ subtype: "turn_duration", durationMs: 4000, messageCount: 30 }, 204)) // 48
  lines.push(user("Try again <pasted_content id=\"ab12\">\npasted words\n</pasted_content id=\"ab12\">", 300, {}, before)) // 49: went back to line 32
  lines.push({ type: "future-kind", what: "something new", timestamp: iso(300) }) // 50
  lines.push('{"type":"assistant","message":{"id":"broken') // 51: damaged
  lines.push(asst("m16", [{ type: "server_tool_use", id: "s1", name: "web_search" }, { type: "text", text: "Again." }], 301, { stop: "end_turn" })) // 52
  lines.push(system({ subtype: "turn_duration", durationMs: 2000, messageCount: 40 }, 302)) // 53
  lines.push({ type: "cost-state", totalCostUSD: 0.42, sessionId: "c-sink" }) // 54
  lines.push({ type: "continued-in", continuedInSessionId: "c-next", sessionId: "c-sink" }) // 55
  return lines
}

/** The entries the Claude sink must give, in order. */
export const CLAUDE_SINK_ENTRIES = [
  "L1.0 person[terminal] Mend the count in @src/rows.ts please +rows.ts",
  "L2.0 thinking 3s",
  "L3.0 reply Looking.",
  'L4.0 tool Read/read succeeded "Read src/rows.ts" read=10',
  'L6.0 tool Bash/run failed "Ran make count" !Exit code 1 exit=1 out="row 3 is short"',
  'L8.0 tool Edit/edit succeeded "Edited src/rows.ts" change=src/rows.ts+1-1',
  "L10.0 reply Mended. Shall I commit?",
  "L11.0 turn_end 12s",
  "L13.0 command /model opus => Set model to opus",
  "L15.0 shell head -1 rows.csv => oak < elm & ash",
  "L17.0 person[terminal] Start a helper and a background job",
  'L18.0 tool Agent/helper succeeded "Started a sub-agent: Count trees" helper=a111',
  'L18.1 helper a111 succeeded "Count trees" report="Found 12 trees"',
  'L20.0 tool Bash/run succeeded "Ran make water"',
  'L22.0 ask/question "Which colour?" answered by computer',
  "L24.0 chart Chart: Trees by kind",
  'L26.0 tool TodoWrite/todo succeeded "Wrote down what is to be done"',
  "L28.0 reply Done for now.",
  "L29.0 turn_end 5s",
  "L30.0 event started_again",
  "L31.0 reply The helper found 12 trees.",
  "L32.0 turn_end 1s",
  "L49.0 event went_back_here",
  "L49.1 person[terminal] Try again \npasted words",
  'L52.0 event model_changed "claude-opus-5-5"',
  "L52.1 reply Again.",
  "L53.0 turn_end 2s",
]

/** The entries of lines 33–48, there until the conversation goes back at line 49 (read the file up to line 48). */
export const CLAUDE_SINK_BEFORE_GOING_BACK = [
  "L33.0 person[terminal] Plan it",
  'L34.0 ask/plan "Plan" plan_approved by computer',
  'L36.0 tool Bash/run stopped "Ran sleep 100"',
  "L37.0 event stopped",
  "L38.0 person[terminal] Now the plums too",
  "L39.0 event limit_reached \"You've hit your session limit · resets 11:15am (Europe/Lisbon)\"",
  'L40.0 event limit_reached "Usage limit reached · continuing automatically at 4pm (Europe/Lisbon) · esc to cancel"',
  'L41.0 event limit_lifted "Usage limit available again · continuing now"',
  "L42.0 event condensed",
  "L46.0 person[terminal] and then rest",
  'L47.0 event model_changed "claude-sonnet-5-5"',
  "L47.1 reply Resting.",
  "L48.0 turn_end 4s",
]

// ---------------------------------------------------------------------------------------------------------------- Codex

export function codexSink(): unknown[] {
  let ord = 0
  const line = (type: string, payload: Record<string, unknown>, s: number) => ({ timestamp: iso(s), ordinal: ord++, type, payload })
  const ev = (payload: Record<string, unknown>, s: number) => line("event_msg", payload, s)
  const item = (it: Record<string, unknown>, s: number, extra: Record<string, unknown> = {}) => ev({ type: "item_completed", thread_id: "x-sink", turn_id: "turn-1", item: it, ...extra }, s)
  const ri = (payload: Record<string, unknown>, s: number) => line("response_item", payload, s)
  const startSec = Math.floor((T0 + 0) / 1000)
  return [
    line("session_meta", { id: "x-sink", timestamp: iso(0), cwd: "/w/kite", originator: "codex_cli", cli_version: "0.169.0", source: "cli", model_provider: "openai" }, 0), // 0
    ev({ type: "task_started", turn_id: "turn-1", started_at: startSec, model_context_window: 258400, collaboration_mode_kind: "default", turn_attribution: { turn_trigger: null } }, 0), // 1
    line("turn_context", { turn_id: "turn-1", cwd: "/w/kite", approval_policy: "on-request", sandbox_policy: { type: "workspace-write", network_access: false }, model: "gpt-5.5", effort: "medium" }, 0), // 2
    ri({ type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>…</environment_context>" }] }, 0), // 3
    item({ type: "UserMessage", id: "um1", content: [{ type: "text", text: "Mend the missing bar", text_elements: [] }] }, 1), // 4
    ev({ type: "user_message", message: "Mend the missing bar", images: [], local_images: [] }, 1), // 5: the same words told twice
    ev({ type: "agent_reasoning", text: "**Looking at the bar**" }, 2), // 6
    ri({ type: "reasoning", summary: [{ type: "summary_text", text: "**Looking at the bar**" }], encrypted_content: "gAAAA" }, 2), // 7
    ri({ type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "make count" }), call_id: "c1" }, 3), // 8
    item({ type: "CommandExecution", id: "c1", command: ["/bin/bash", "-lc", "make count"], status: "failed", aggregated_output: "1 bar is missing\n", exit_code: 1, duration: { secs: 2, nanos: 0 } }, 5), // 9
    ri({ type: "function_call_output", call_id: "c1", output: "Process exited with code 1\nOutput:\n1 bar is missing\n" }, 5), // 10
    ri({ type: "custom_tool_call", status: "completed", call_id: "c2", name: "apply_patch", input: "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old\n+new\n*** Add File: src/b.ts\n+hello\n*** End Patch" }, 6), // 11
    ri({ type: "custom_tool_call_output", call_id: "c2", output: "Exit code: 0\nWall time: 0 seconds\nOutput:\nSuccess." }, 6), // 12
    ri({ type: "function_call", name: "update_plan", arguments: JSON.stringify({ plan: [{ step: "Mend", status: "completed" }, { step: "Sing", status: "in_progress" }] }), call_id: "c3" }, 7), // 13
    ri({ type: "function_call_output", call_id: "c3", output: "Plan updated" }, 7), // 14
    ri({ type: "web_search_call", id: "ws1", status: "completed", action: { type: "search", query: "grafting wax" } }, 8), // 15
    ev({ type: "mcp_tool_call_end", call_id: "c4", invocation: { server: "almanac", tool: "today", arguments: { valley: "north" } }, duration: { secs: 0, nanos: 250000000 }, result: { Ok: { content: [{ type: "text", text: "Frost" }], isError: false } } }, 9), // 16
    ri({ type: "function_call", name: "request_user_input", arguments: JSON.stringify({ questions: [{ id: "q", header: "Go", question: "Sing all verses?", options: [{ label: "Yes" }] }] }), call_id: "c5" }, 10), // 17
    ri({ type: "function_call_output", call_id: "c5", output: JSON.stringify({ answers: { q: { answers: ["Yes"] } } }) }, 40), // 18
    item({ type: "AgentMessage", id: "msg_1", content: [{ type: "Text", text: "The bar is there now. Anything else?" }] }, 41), // 19
    ev({ type: "agent_message", message: "The bar is there now. Anything else?", phase: "final_answer" }, 41), // 20: told twice
    ev({ type: "token_count", info: { total_token_usage: { input_tokens: 5400, cached_input_tokens: 3000, output_tokens: 610, total_tokens: 6010 }, last_token_usage: { input_tokens: 4100, cached_input_tokens: 2900, output_tokens: 140 }, model_context_window: 258400 }, rate_limits: null }, 41), // 21
    ev({ type: "task_complete", turn_id: "turn-1", last_agent_message: "The bar is there now.", completed_at: startSec + 41, duration_ms: 41000 }, 41), // 22
    // An older version's turn: no start or end lines.
    ev({ type: "user_message", message: "Look at this", images: [], local_images: ["/home/priya/leaf.png"] }, 50), // 23
    ev({ type: "agent_message", message: "It is a pear." }, 51), // 24
    ev({ type: "task_started", turn_id: "turn-3", started_at: startSec + 60, model_context_window: 258400 }, 60), // 25
    item({ type: "UserMessage", id: "um3", content: [{ type: "text", text: "count slowly" }] }, 60, { turn_id: "turn-3" }), // 26
    ri({ type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "sleep 9" }), call_id: "c6" }, 61), // 27
    ri({ type: "function_call_output", call_id: "c6", output: "Wall time: 5.6 seconds\naborted by user" }, 66), // 28
    ev({ type: "turn_aborted", reason: "interrupted", turn_id: "turn-3" }, 66), // 29
    line("compacted", { message: "", replacement_history: [{ type: "message", role: "user", content: [{ type: "input_text", text: "Mend the missing bar" }] }] }, 70), // 30
    ev({ type: "context_compacted" }, 70), // 31
    ev({ type: "task_started", turn_id: "turn-4", started_at: startSec + 80 }, 80), // 32
    item({ type: "UserMessage", id: "um4", content: [{ type: "text", text: "hit wall" }] }, 80, { turn_id: "turn-4" }), // 33
    ev({ type: "task_complete", turn_id: "turn-4", last_agent_message: null, error: { message: "You've hit your usage limit.", codex_error_info: "usage_limit_exceeded" }, duration_ms: 2000 }, 81), // 34
    ev({ type: "sub_agent_activity", event_id: "e1", occurred_at_ms: T0 + 90000, agent_thread_id: "h-1", agent_path: "/root/reader", kind: "started" }, 90), // 35
    ev({ type: "sub_agent_activity", event_id: "e2", occurred_at_ms: T0 + 95000, agent_thread_id: "h-1", agent_path: "/root/reader", kind: "completed" }, 95), // 36
    line("future_line", { anything: true }, 96), // 37
    "not json at all", // 38
    ev({ type: "some_new_event", value: 1 }, 97), // 39
  ]
}

export const CODEX_SINK_ENTRIES = [
  "L4.0 person[terminal] Mend the missing bar",
  "L6.0 thinking",
  'L8.0 tool exec_command/run failed "Ran make count" !1 bar is missing exit=1 out="1 bar is missing"',
  'L11.0 tool apply_patch/edit succeeded "Edited src/a.ts" change=src/a.ts+1-1',
  'L11.1 tool apply_patch/edit succeeded "Edited src/b.ts" change=src/b.ts+1-0',
  'L13.0 tool update_plan/todo succeeded "Updated the plan"',
  'L15.0 tool web_search/search succeeded "Searched the web for grafting wax"',
  'L16.0 tool almanac.today/tool_server succeeded "Used almanac: today"',
  'L17.0 ask/question "Sing all verses?" answered by computer',
  "L19.0 reply The bar is there now. Anything else?",
  "L22.0 turn_end 11s",
  "L23.0 person[terminal] Look at this +leaf.png",
  "L24.0 reply It is a pear.",
  "L26.0 person[terminal] count slowly",
  'L27.0 tool exec_command/run stopped "Ran sleep 9"',
  "L29.0 event stopped",
  "L30.0 event condensed",
  "L33.0 person[terminal] hit wall",
  "L34.0 event limit_reached \"You've hit your usage limit.\"",
  "L34.1 turn_end 2s",
  'L35.0 helper h-1 succeeded "/root/reader"',
]
