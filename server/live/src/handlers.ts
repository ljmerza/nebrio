/**
 * What a handler is given with its request, and what it can open for the connection that asked.
 */
import type { ChangesTarget, ChangesView, HandlerTable, Question, RefusalOf } from "../../codec/src/index.ts"
import type { FollowedEvent } from "./events.ts"
import type { ChangesFollow } from "./follows.ts"

/** What the core hands every handler with its request. */
export interface RequestContext {
  readonly deviceId: string
  readonly connectionId: string
  readonly requestId: string
  /**
   * Asks for the person's explicit yes (PROTOCOL.md §4.4). `undefined`: every one of `questions` has its yes, go on. Otherwise answer what it
   * gives back. Hand in all the yeses the request needs at once, in the order in which they are asked; none is needed for making things stricter.
   * A yes is for exactly what was shown (SAFETY.md TS-65), so a question's words name what will happen as it is now. Ask again just before doing what
   * can't be undone: the same questions pass then, others are asked anew, and none passes once the device was removed.
   * Throws for a kind this very request can't ask for.
   */
  ask(...questions: Question[]): { refused: RefusalOf<"needs_confirmation"> } | undefined
  /**
   * Opens (or replaces) a followed channel on this connection: events only it receives. Events sent before this
   * request's answer wait and follow it; if the request is refused, the channel ends unused. It ends by itself with the
   * connection.
   */
  follow(key: string): Channel
  /** Ends this connection's channel `key`, if there is one. */
  unfollow(key: string): boolean
  /** Runs once the answer has been sent (or would have been, had the connection not closed). */
  afterAnswer(fn: () => void): void
  /**
   * Follows a target's changes on this connection (`changes.follow`), with the view the handler answers. `null`
   * when this connection follows `CHANGES_FOLLOWED_MAX` others already: answer `wait_first`. A target already followed gives the
   * same follow back, not ended. Called after the request's deadline, a new follow comes back ended. See follows.ts.
   */
  followChanges(target: ChangesTarget, view: ChangesView): ChangesFollow | null
  /** Ends this connection's follow of `target` (`changes.unfollow`); false if it wasn't followed. */
  unfollowChanges(target: ChangesTarget): boolean
}

/** A followed channel: one connection, one key (e.g. a conversation). */
export interface Channel {
  readonly key: string
  readonly connectionId: string
  readonly deviceId: string
  /** False once ended: by `end`, by a newer follow of the same key, or by the connection closing. */
  readonly open: boolean
  /** Sends one whole event to this connection only, numbered in its place. Throws `WriteError` for a bad event; does nothing once ended. */
  send(event: FollowedEvent): void
  end(): void
  /** Told once when the channel ends, however it ends (at once if it already has). */
  onEnd(fn: () => void): void
}

export type Handlers = Partial<HandlerTable<RequestContext>>
