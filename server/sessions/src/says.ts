/** Every sentence this part sends. Those the contract has a sample of stand letter for letter as there (`test/says.test.ts` compares). */

export const SAYS = {
  /** `session.board.answer~gone` */
  gone: "This session is no longer there.",
  /** `session.tool_calls.answer~gone` */
  ended: "Nothing runs in this session any more: it is over.",
  callsNotKnown: "Which tool calls run in this session isn't known right now.",
  /** What a session waits for: `session.awaited.count.answer~gone`, `~forbidden`, `~invalid`; the others are ours. */
  waitsNotKnown: "What this session waits for isn't known right now.",
  thingEnded: (name: string) => `“${name}” has ended in the meantime.`,
  thisEnded: "This has ended in the meantime.",
  helpersCount: "The session always waits for its own sub-agents. Stop the sub-agent if it isn't needed.",
  workflowsCount: "The session always waits for its workflows. Stop the workflow if it isn't needed.",
  isolatedCount: "The session always waits for its isolated sessions. Stop the isolated session if it isn't needed.",
  callsCount: "This can't be said of a call to an MCP server. Ask to stop the call if it isn't needed.",
  nothingAlike: "This can only be said for this one: nothing else could be told to be like it.",
  takeOffJob: "This background job is still working. Taking it off ends the job first; its conversation stays in history.",
  cannotEndJob: "This background job can't be ended from here.",
  nameEmpty: "A name needs at least one character that can be seen.",
  /** `session.tool_call.stop.answer~only-watched` */
  watchedOnly: "The server sees this session's terminal but can't type there.",
  renameThere: "Type /rename and the new name in its terminal.",
  codexKeepsName: "Codex can't be given another name from here.",
  /** As `session.start.answer~folder-gone`. */
  folderAway: (computer: string) => `That folder no longer exists on ${computer}.`,
  jobFailed: "The job stopped with an error.",
} as const

/** Names for what has none (as the conversations' piece calls them in the history and in the chat). */
export const NAMELESS = { session: "Unnamed conversation", workflow: "Unnamed workflow", helper: "A sub-agent", command: "A command", place: "(no name)" } as const

/** `session_changed~stopped-only-watched`. While the agent works, Ctrl+C stops the turn as Esc does (recorded). */
const STOP_IN_TERMINAL = "In that terminal, press Ctrl+C once."
/** How to stop a session the server can't stop itself; a job as in `session_changed~pull-requests`. `folder`: the configuration folder a job has to be opened with, where it isn't the usual one. */
export function howToStop(o: { job: boolean; jobId?: string; folder?: string }): string {
  if (!o.job) return STOP_IN_TERMINAL
  const added = o.folder === undefined ? "" : `CLAUDE_CONFIG_DIR='${o.folder.replaceAll("'", "'\\''")}' `
  return `On the computer, run ${added}claude attach${o.jobId === undefined ? "" : ` ${o.jobId}`} and press Esc there.`
}

/** Claude Code's own commands, in our words (most are named in `facts/terminal.md` §6.5 and `claude-code.md`; no paper names `/doctor` or `/init`; `/clear` as in `commands.list.answer`). `takes` is in the form `<…>`. By the alphabet. */
export const OWN_COMMANDS: { name: string; does: string; takes?: string; terminalOnly?: true; sweeping?: true; signsOutAll?: true }[] = [
  { name: "/agents", does: "Open the sub-agents' settings", terminalOnly: true },
  { name: "/clear", does: "Start a new conversation here", sweeping: true },
  { name: "/compact", does: "Free up context by summarizing the conversation", takes: "<what to keep>", sweeping: true },
  { name: "/config", does: "Open the settings", terminalOnly: true },
  { name: "/context", does: "Show how much context is used" },
  { name: "/cost", does: "Show what this session cost" },
  { name: "/doctor", does: "Check the installation", terminalOnly: true },
  { name: "/hooks", does: "Open the hooks", terminalOnly: true },
  { name: "/init", does: "Write a CLAUDE.md for this project" },
  { name: "/login", does: "Sign in", terminalOnly: true },
  { name: "/logout", does: "Sign out of every session on this computer", signsOutAll: true },
  { name: "/mcp", does: "Open the MCP servers", terminalOnly: true },
  { name: "/memory", does: "Edit the memory files", terminalOnly: true },
  { name: "/model", does: "Change the model", takes: "<model>" },
  { name: "/permissions", does: "Open the permission rules", terminalOnly: true },
  { name: "/resume", does: "Resume another conversation", terminalOnly: true },
  { name: "/review", does: "Review a pull request", takes: "<pr number>" },
  { name: "/rewind", does: "Rewind to an earlier point", terminalOnly: true },
  { name: "/status", does: "Show version, model and account", terminalOnly: true },
  { name: "/usage", does: "Show how much of the plan is used" },
]
