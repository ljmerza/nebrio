/** What Claude Code gives its hooks, written by hand after what was recorded: made-up names and words. */

export type Event = Record<string, any>

const INPUTS: Record<string, Event> = {
  Agent: { description: "count the pears", prompt: "Count the pears in the ledger and say how many.", subagent_type: "general-purpose" },
  AskUserQuestion: { questions: [{ question: "Which fruit should the page show?", header: "Fruit", multiSelect: false, options: [{ label: "Pears", description: "The usual" }, { label: "Quinces", description: "In season" }] }] },
  Bash: { command: "rm notes.txt", description: "Remove the notes" },
  Edit: { file_path: "/w/orchard/a.txt", old_string: "pear", new_string: "quince" },
  ExitPlanMode: {},
  Glob: { pattern: "**/*.txt" },
  Grep: { pattern: "pear", path: "/w/orchard" },
  Read: { file_path: "/w/orchard/ledger.txt" },
  WebFetch: { url: "https://pears.example/list", prompt: "Which pears?" },
  Write: { file_path: "/w/orchard/b.txt", content: "quinces\n" },
}

const EXTRA: Record<string, (tool: string | undefined) => Event> = {
  PermissionDenied: () => ({ reason: "Sends the ledger out of the computer" }),
  PermissionRequest: (tool) =>
    tool === "Bash"
      ? { permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "rm *" }], behavior: "allow", destination: "localSettings" }] }
      : tool === "Write" ? { permission_suggestions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }] } : {},
  PostToolUse: () => ({ tool_response: { stdout: "", stderr: "", interrupted: false } }),
  PostToolUseFailure: () => ({ error: "Exit code 1" }),
  SessionStart: () => ({ source: "startup" }),
  SessionEnd: () => ({ reason: "prompt_input_exit" }),
  Stop: () => ({ stop_hook_active: false, last_assistant_message: "Done.", background_tasks: [] }),
  UserPromptSubmit: () => ({ prompt: "Tidy the orchard's papers" }),
}

/** One event of a session's, with a tool's usual input when it is about one. `PermissionRequest` carries no id of its call. */
export function hook(event: string, sessionId: string, tool?: string, more: Event = {}): Event {
  const e: Event = {
    session_id: sessionId, transcript_path: `/w/projects/${sessionId}.jsonl`, cwd: "/w/orchard", permission_mode: "default", hook_event_name: event,
    ...(tool !== undefined ? { tool_name: tool, tool_input: structuredClone(INPUTS[tool] ?? {}) } : {}),
    ...(tool !== undefined && event !== "PermissionRequest" ? { tool_use_id: `toolu_${tool.replace(/\W/g, "")}` } : {}),
    ...structuredClone(EXTRA[event]?.(tool) ?? {}),
    ...more,
  }
  return e
}

/** The same call's permission question: its words, without its id. */
export function permissionOf(call: Event): Event {
  const { tool_use_id: _id, ...rest } = call
  return { ...rest, hook_event_name: "PermissionRequest" }
}
