/**
 * What other parts' messages say of Codex: what "always" means for it, and why it wasn't started.
 */
import type { RefusalOf } from "../../../codec/src/index.ts"
import type { CodexRefused } from "./codex.ts"

/**
 * For the question of `isolated_note.set` and the setting beside it: nothing is known that sends a Codex helper back, so its sessions aren't told to
 * do what couldn't be kept to. Null where Codex isn't used.
 */
export function codexOfAlways(withCodex: boolean): string | null {
  return withCodex ? "This is for Claude Code. Codex sessions aren't told, and their sub-agents work as before." : null
}

/**
 * Why Codex wasn't started, as the answers to `session.start`, `session.restart` and `session.pick_up` have it. Undefined: the start says it in its own
 * way, or `hand_over`, after which the conversation is handed over instead of refused.
 */
export function startRefusal(e: CodexRefused): RefusalOf<"gone" | "machine_cannot" | "not_shut"> | undefined {
  if (e.why === "not_shut") return { cause: "not_shut", says: e.says, retry: "no", field: "sealed.less" }
  if (e.why === "cannot") return { cause: "machine_cannot", says: e.says, retry: "no" }
  if (e.why === "account_gone") return { cause: "gone", says: e.says, retry: "no", field: "accountId" }
  return undefined
}
