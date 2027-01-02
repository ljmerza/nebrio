/**
 * Which requests the fake server remembers, and where (PROTOCOL §4.2), and which wait for nothing (§4.5, §11.17). It keeps
 * nothing on a disk: what a real server has in memory only is gone here after `restart()`.
 */
import type { Refusal } from "../contract.ts"

/** Following is done again each time: the connection that follows is another one by then. */
export const DONE_AGAIN: ReadonlySet<string> = new Set(["changes.follow", "changes.unfollow", "chat.follow", "chat.unfollow"])

/** What changes nothing. A repeat of one is answered as things are then, once the first answer is forgotten. */
export const LOOKS: ReadonlySet<string> = new Set([
  "account.check", "activity.report", "agent.update.check", "agent.update.output", "allowance.refresh", "changes.diff", "chat.page",
  "commands.list", "files.list", "files.open", "files.view_private", "folders.suggest", "health.read", "history.page", "models.list", "provider.check",
  "provider.credit", "refused.list", "release.notes", "sealed.kept.read", "sealed.status", "sealed.work.diff", "sealed.work.proposal", "sealed.work.read",
  "search.history", "session.awaited", "session.background_commands", "session.board", "session.go_back.preview", "session.lookup", 
  "session.rules", "session.tool_calls", "session.tool_servers", "session.use", "setup.find_plugins", "setup.read", "setup.text", "speech.check",
  "toolserver.details",
])

/** Their answers hold a pass, a ticket or an address that opens something. */
const OPENS_SOMETHING: ReadonlySet<string> = new Set(["sealed.patch.open", "speech.pass", "web.open"])
/** The questions about an account. */
const ABOUT_AN_ACCOUNT: ReadonlySet<string> = new Set(["isolated_signin", "other_account", "remove_account", "replace_account", "sign_out_everywhere", "use_account"])

/** Whether a restart forgets this answer. */
export const inMemoryOnly = (request: string, refused: Refusal | undefined): boolean =>
  LOOKS.has(request) || OPENS_SOMETHING.has(request) || ABOUT_AN_ACCOUNT.has(refused?.confirmation?.kind ?? "")

/** These wait for no other request and hold none up, besides the looks. */
const MAY_TAKE_LONG: ReadonlySet<string> = new Set([
  "accounts.signin.stop", "changes.follow", "changes.unfollow", "sealed.kept.discard", "sealed.patch.open", "sealed.work.push", "speech.pass",
])
/**
 * What a request stands in line for: the device's earlier ones to the same session, whatever connection they came by. One that
 * waits for nothing, or is to no session, still waits for its own first sending.
 */
export const lineOf = (deviceId: string, request: { type: string; requestId: string; sessionId?: string }): string =>
  request.sessionId !== undefined && !LOOKS.has(request.type) && !MAY_TAKE_LONG.has(request.type) ? `${deviceId} s ${request.sessionId}` : `${deviceId} r ${request.requestId}`

export const REQUESTS_NAMED_HERE: readonly string[] = [...DONE_AGAIN, ...LOOKS, ...OPENS_SOMETHING, ...MAY_TAKE_LONG]
export const KINDS_NAMED_HERE: readonly string[] = [...ABOUT_AN_ACCOUNT]
