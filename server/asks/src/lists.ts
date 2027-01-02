/**
 * Lists of the contract this part works with (contract/LISTS.md 4 and 16), by the alphabet.
 */

/**
 * LISTS 4: tools that only look. By the agent's documentation such a tool can neither change a file, nor run a command, nor send anything out of
 * the computer (code.claude.com/docs/en/tools-reference, as of Claude Code 2.1.357). Codex has none.
 */
export const LOOKING_TOOLS: ReadonlySet<string> = new Set(["Glob", "Grep", "NotebookRead", "Read"])

/**
 * LISTS 16: tools of a helper that only reads. By the same documentation the tool changes nothing on the computer and starts nothing there;
 * reading web pages is among it.
 */
export const READING_TOOLS: ReadonlySet<string> = new Set(["Glob", "Grep", "NotebookRead", "Read", "TodoWrite", "WebFetch", "WebSearch"])
