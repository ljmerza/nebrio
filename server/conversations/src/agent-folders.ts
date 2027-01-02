/**
 * What may be opened in an agent's own folder: its conversations. What an agent signs in with, and the box the isolated sessions sign in
 * from, are refused by their names wherever they stand in a path (SAFETY TS-15, TS-86).
 */
import * as path from "node:path"

type Agent = "claude_code" | "codex"

/** The folder each agent keeps its conversations in, below its own (Claude Code's, Codex's documentation, recorded). */
const CONVERSATIONS: Record<Agent, string> = { claude_code: "projects", codex: "sessions" }

/** The files the agents sign in with, as they document them (DESIGN §10.5); what Claude Code or a person puts beside one begins with its name (`….overflow`, `….bak`). */
export const SIGN_IN_FILES: readonly string[] = [".credentials.json", "auth.json"]

/** What belongs to isolated sessions is named so (DESIGN §11.1): volumes and folders `nebrio-box…`. */
export const BOX = "nebrio-box"

/** Whether a path has a sign-in's or the box's name in it. Nothing is looked at. Compared without case: some disks don't tell it apart. */
export function namesSignIn(file: string): boolean {
  return file.split(path.sep).some((part) => {
    const name = part.toLowerCase()
    return name.startsWith(BOX) || SIGN_IN_FILES.some((f) => name.startsWith(f))
  })
}

/** The folder in an agent's own where its conversations are, or null for one that nothing is opened in. */
export function conversationsIn(agent: Agent, home: string): string | null {
  const root = path.join(path.resolve(home), CONVERSATIONS[agent])
  return namesSignIn(root) ? null : root
}
