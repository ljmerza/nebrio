/** The names this part gives to folders, variables, commands and its lines on a terminal (DESIGN §9.2, §10.1; STORAGE §1, §2.8), and at the end the variables of other programs that a new agent isn't given. */

/** The folder in the user's run folder, and what stands in the marks around the shell's line. */
export const HOST_NAME = "nebrio-host"
/** Set in every agent a berth runs, to the berth's id: a shell inside one holds nothing again. */
export const BERTH_VARIABLE = "NEBRIO_BERTH"
/**
 * Set beside it, to a key that only the server, this berth and what runs in it have: by it `nebrio work` finds the session of a script whose processes
 * don't tell (DESIGN §10.31). It is a secret: never shown, logged, written or sent to an app (SAFETY TS-139).
 */
export const SESSION_KEY_VARIABLE = "NEBRIO_SESSION_KEY"
/** In an isolated session, whatever it holds (DESIGN §10.27). */
export const SEALED_VARIABLE = "NEBRIO_SEALED"
/** The state folder of the server that holds it, where that isn't the usual one: by it our command finds that server. */
export const STATE_VARIABLE = "NEBRIO_STATE"
/** Every name of ours in an environment begins so. */
export const OUR_VARIABLES = "NEBRIO_"
/** What each line of the command's own begins with (PROTOCOL §11.10). */
export const COMMAND_SAYS = "nebrio: "
/** What each line of an agent's begins with while the command follows it (SAFETY NS-22). */
export const AGENT_SAYS = "│ "
export const ATTACH_COMMAND = "nebrio attach"
export const AGENTS_COMMAND = "nebrio agents"

/**
 * LISTS §14, by the alphabet: what tells a child whose child it is. Inherited, it makes a new session take itself for part of the old one; and a size
 * left behind by an outer terminal wins over the new one's own, so that the agent draws for a window that isn't there (recorded).
 * Beside each where it was seen; a source on the network couldn't be opened again from here, so its date is the list's.
 */
export const NOT_INHERITED: readonly string[] = [
  "CLAUDECODE", // Claude Code 2.1.357, a tool's process (Linux)
  "CLAUDE_AFK_COUNTDOWN_MS", // facts/terminal.md 5.6: a form nobody answers would go on by itself
  "CLAUDE_AFK_TIMEOUT_MS", // the same
  "CLAUDE_CODE_CHILD_NOTES_DIR", // the same
  "CLAUDE_CODE_CHILD_SESSION", // the same
  "CLAUDE_CODE_ENTRYPOINT", // the same
  "CLAUDE_CODE_EXECPATH", // the same
  "CLAUDE_CODE_MESSAGING_SOCKET", // the same
  "CLAUDE_CODE_MESSAGING_TOKEN", // the same
  "CLAUDE_CODE_PERSONS_COREDUMP_FILTER", // the same
  "CLAUDE_CODE_SESSION_ATTENDED", // the same
  "CLAUDE_CODE_SESSION_ID", // the same
  "CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS", // the same
  "CLAUDE_EFFORT", // the same
  "CLAUDE_JOB_DIR", // code.claude.com/docs/en/env-vars, read 2026-12-24
  "CLAUDE_PID", // Claude Code 2.1.357, a tool's process (Linux)
  "COLUMNS", // node-pty 1.1.0, its own list
  "LINES", // the same
  "STY", // the same
  "TMUX", // the same
  "TMUX_PANE", // the same
  "WINDOW", // the same
]

/** Whether a new agent gets this variable of whoever starts it. */
export function isInherited(name: string): boolean {
  return !name.startsWith(OUR_VARIABLES) && !NOT_INHERITED.includes(name)
}
