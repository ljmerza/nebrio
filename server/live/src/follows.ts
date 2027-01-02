/**
 * Who follows a target's changes (PROTOCOL.md §10.1): `changes_changed` goes only to the connection that follows.
 *
 * The changes piece opens a follow in its `changes.follow` handler with `ctx.followChanges(target, view)`, where `view` is the
 * very view it answers with. From then on it puts each new whole view with `put`; the core
 * - refuses a view the contract wouldn't carry, or one of another target (`WriteError`, nothing sent);
 * - doesn't send a view equal to the last one sent (its reading time `readAt` aside);
 * - sends the latest, at most one every `CHANGES_VIEW_MS`, counted from the answer, which carries the first view;
 * - holds what is put before the answer is sent until just after it; a refused follow ends unused;
 * - ends it with `changes.unfollow` (`ctx.unfollowChanges`), with the connection, and when its device is removed
 *   (SAFETY.md NS-18), telling the piece through `onEnd`; the piece ends it itself when the target goes.
 * At most `CHANGES_FOLLOWED_MAX` targets per connection: `followChanges` gives `null` for one more, and the handler
 * answers `wait_first`. Following a target already followed gives the same follow back, not ended: views put meanwhile
 * wait for that request's answer, and only an answer that was really given counts as what the app holds.
 */
import { writeEvent, WriteError, writeWhole, type ChangesTarget, type ChangesView, type ServerEvent } from "../../codec/src/index.ts"
import { numbered, type EventOut, type Numbered } from "./events.ts"
import { CHANGES_VIEW_MS } from "./limits.ts"
import { timeSince, type Clock, type Timer } from "./ports.ts"

/** One connection following one target. */
export interface ChangesFollow {
  readonly target: ChangesTarget
  readonly connectionId: string
  readonly deviceId: string
  /** False once ended. */
  readonly open: boolean
  /** The whole new view of this target. Throws `WriteError` for a bad view or another target; does nothing once ended. */
  put(view: ChangesView): void
  /** The target went (or the piece stops following): nothing more is sent. */
  end(): void
  /** Told once when it ends, however it ends (at once if it already has). */
  onEnd(fn: () => void): void
}

/** The canonical key of a target: the same target always gives the same key, whatever the order of its fields. */
export function targetKey(target: ChangesTarget): string {
  const t = target as { kind?: unknown; sessionId?: unknown; folder?: unknown }
  if (t.kind === "session" && typeof t.sessionId === "string") return `session\u0000${t.sessionId}`
  if (t.kind === "folder" && typeof t.folder === "string") return `folder\u0000${t.folder}`
  throw new WriteError("$.target", "not a changes target the contract has")
}

/** What a follow needs of its channel (connection.ts): numbered sends on its connection, and the channel's end. */
export interface FollowChannel {
  readonly connectionId: string
  readonly deviceId: string
  readonly open: boolean
  sendWriter(write: Numbered): void
  end(): void
  onEnd(fn: () => void): void
}

/** A view as it would be sent, checked; and its text without `readAt` for comparing. */
function checkedView(target: ChangesTarget, view: ChangesView): { event: EventOut; same: string } {
  if (typeof view !== "object" || view === null) throw new WriteError("$.view", "not a changes view")
  let viewKey: string
  try {
    viewKey = targetKey((view as ChangesView).target as ChangesTarget)
  } catch {
    throw new WriteError("$.view.target", "not a changes target the contract has")
  }
  if (viewKey !== targetKey(target)) throw new WriteError("$.view.target", "a view of another target than the one followed")
  const text = writeWhole({ type: "changes_changed", seq: 1, target, view } as unknown as ServerEvent, writeEvent)
  const event = JSON.parse(text) as EventOut
  delete event.seq
  const { readAt: _r, ...rest } = event.view as Record<string, unknown>
  return { event, same: JSON.stringify(rest) }
}

export class ChangesFollowImpl implements ChangesFollow {
  readonly target: ChangesTarget
  readonly #ch: FollowChannel
  readonly #clock: Clock
  readonly #timer: Timer
  #lastSame: string
  #lastSentAt: number
  #pending: { event: EventOut; same: string } | undefined
  #cancel: (() => void) | undefined
  /** Requests following this target again, not yet answered: until then nothing is sent. */
  #answering = 0

  constructor(o: { target: ChangesTarget; view: ChangesView; channel: FollowChannel; clock: Clock; timer: Timer }) {
    const first = checkedView(o.target, o.view)
    this.target = JSON.parse(JSON.stringify(o.target)) as ChangesTarget
    this.#ch = o.channel
    this.#clock = o.clock
    this.#timer = o.timer
    this.#lastSame = first.same
    this.#lastSentAt = o.clock.now()
    o.channel.onEnd(() => this.#drop())
  }

  get connectionId() {
    return this.#ch.connectionId
  }
  get deviceId() {
    return this.#ch.deviceId
  }
  get open() {
    return this.#ch.open
  }

  /**
   * A request follows this target again and will answer `view`. Call the returned function once it is answered, with
   * whether the app got the view: then it is what the app holds, else that is what it held before.
   */
  answering(view: ChangesView): (given: boolean) => void {
    const v = checkedView(this.target, view)
    // Older than the answer's view; needed only if that one isn't given.
    const before = this.#pending
    this.#drop()
    this.#answering += 1
    return (given) => {
      this.#answering -= 1
      if (!this.open) return
      if (given) {
        this.#lastSame = v.same
        this.#lastSentAt = this.#clock.now()
      } else this.#pending ??= before
      this.#next()
    }
  }

  put(view: ChangesView): void {
    const v = checkedView(this.target, view)
    if (!this.open) return
    this.#pending = v
    this.#next()
  }

  /** Sends what waits if its moment has come, drops it if the app holds it already, else waits. */
  #next(): void {
    if (this.#answering > 0 || !this.#pending) return
    // Back to what the app holds: nothing to send, and nothing waiting either.
    if (this.#pending.same === this.#lastSame) return this.#drop()
    const passed = timeSince(this.#clock, this.#lastSentAt)
    if (passed >= CHANGES_VIEW_MS) {
      const v = this.#pending
      this.#drop()
      this.#lastSame = v.same
      this.#lastSentAt = this.#clock.now()
      this.#ch.sendWriter(numbered(v.event))
      return
    }
    this.#cancel ??= this.#timer.after(CHANGES_VIEW_MS - passed, () => {
      this.#cancel = undefined
      this.#next()
    })
  }

  /** Nothing waits any more. */
  #drop(): void {
    this.#cancel?.()
    this.#cancel = undefined
    this.#pending = undefined
  }

  end(): void {
    this.#ch.end()
  }

  onEnd(fn: () => void): void {
    this.#ch.onEnd(fn)
  }
}
