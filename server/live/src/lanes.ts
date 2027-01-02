/**
 * The order of requests (PROTOCOL.md §4.5, §11.17): one device's requests about one session are done one after another, in the
 * order they arrived, on whichever of its connections. Requests about different sessions may run side by side and end in any order.
 *
 * What a request waits behind:
 * - about a session (`sessionId`, or `conversation.sessionId`): that device's earlier ones about it;
 * - any other change (switches, sign-ins, providers, setup): that device's earlier ones, so two switches flipped quickly land in the order
 *   pressed, and a start sent after `accounts.use` sees the switch;
 * - `changes.follow` and `changes.unfollow`: each other alone, so a follow and then its unfollow end unfollowed;
 * - looks, and what may take long: nothing, and nothing waits for them. A second push reaches its handler, which says `busy`.
 */
import { LOOKS, type AnyRequest, type RequestType } from "../../codec/src/index.ts"

/** What waits for nothing and holds nothing up, though it may name a session (§11.17). */
const FREE: readonly RequestType[] = [
  "accounts.signin.stop", "changes.diff", "sealed.kept.discard", "sealed.kept.read",
  "sealed.patch.open", "sealed.status", "sealed.work.diff", "sealed.work.proposal", "sealed.work.push",
  "sealed.work.read", "session.awaited", "session.board", "session.tool_calls", "speech.check", "speech.pass",
  "toolserver.details",
]

/** The line `request` stands in; `null`: none. */
export function laneOf(deviceId: string, request: AnyRequest): string | null {
  if (request.type === "changes.follow" || request.type === "changes.unfollow") return JSON.stringify([deviceId, "changes"])
  if (FREE.includes(request.type)) return null
  const r = request as unknown as { sessionId?: unknown; conversation?: { sessionId?: unknown } }
  const about = typeof r.sessionId === "string" ? r.sessionId : r.conversation?.sessionId
  if (typeof about === "string") return JSON.stringify([deviceId, "session", about])
  // What only looks and names no session is free; where it names one it sees what was done to it before.
  return LOOKS.includes(request.type) ? null : JSON.stringify([deviceId, "server"])
}

export class Lanes {
  readonly #tails = new Map<string, Promise<void>>()

  /** Waits for this line's turn; call the returned function to let the next one go. `null`: no line, at once. */
  async enter(lane: string | null): Promise<() => void> {
    if (lane === null) return () => {}
    const before = this.#tails.get(lane) ?? Promise.resolve()
    let release!: () => void
    const mine = new Promise<void>((r) => (release = r))
    const tail = before.then(() => mine)
    this.#tails.set(lane, tail)
    await before
    let done = false
    return () => {
      if (done) return
      done = true
      release()
      if (this.#tails.get(lane) === tail) this.#tails.delete(lane)
    }
  }
}
