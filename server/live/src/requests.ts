/**
 * A request that was read, from its turn in the line to its answer (PROTOCOL.md §4). In this order: known by its id already, or its turn; the
 * handler; on disk; sent; and only then what waited for the answer.
 */
import { serverBroke, writeReply, WriteError, type AnyRequest, type CheckedReply, type Dispatcher } from "../../codec/src/index.ts"
import { Afterwards, type Call } from "./call.ts"
import { isTooLarge, type Asked, type Connection, type ConnectionChannel } from "./connection.ts"
import { ChangesFollowImpl, targetKey } from "./follows.ts"
import { laneOf, Lanes } from "./lanes.ts"
import { CHANGES_FOLLOWED_MAX, CLOSE, ORDER_HOLD_MS } from "./limits.ts"
import type { Picture } from "./picture.ts"
import { errorName, plainPlace, type Clock, type Report, type Timer } from "./ports.ts"
import type { RepeatsByDevice } from "./remembered.ts"
import { attemptIn, type SignIns } from "./sign-ins.ts"
import { yesNeeded, type Asking, type AskingByDevice } from "./yeses.ts"

/** An app's request while its handler is at work. */
interface Running extends Call {
  readonly asking: Asking
  /** The channels it opened, which wait for its answer. */
  readonly opened: ConnectionChannel[]
  /** The follows it asked for again: each is told whether the app got the view. */
  readonly again: ((given: boolean) => void)[]
  readonly after: Afterwards
  answered: boolean
}

/** Its device was removed before its turn came: it isn't done and isn't answered (SAFETY.md TS-6). The way in's close says why. */
const DEVICE_REMOVED = new Error("the device was removed")

/** Whether it came to something. After the two others the same request, sent again, is tried again (PROTOCOL.md §4.2). */
const isOutcome = ({ refused }: CheckedReply): boolean => refused?.cause !== "busy" && refused?.cause !== "server_broke"

/** What of the core a request goes through. */
interface Through {
  askings: AskingByDevice
  clock: Clock
  dispatcher: Dispatcher<Call>
  picture: Picture
  repeats: RepeatsByDevice
  report: Report
  safely(fn: () => void, where: string): void
  signIns: SignIns
  timer: Timer
}

export class Requests {
  readonly #o: Through
  readonly #lanes = new Lanes()

  constructor(o: Through) {
    this.#o = o
  }

  async take(connection: Connection, asked: Asked): Promise<void> {
    if (asked.kind === "refused") return this.#answer(connection, asked.requestId, asked.to, { refused: asked.refusal }, false)
    const { request, digest } = asked
    /** The one that is done now: a repeat has none. */
    const mine: { running?: Running; came?: true } = {}
    let answered: { reply: CheckedReply; repeat: boolean }
    try {
      // Kept on disk in there, before it is sent (STORAGE.md §2.5).
      answered = await this.#o.repeats.of(connection.deviceId).answer(connection.deviceId, request, digest, async () => {
        mine.came = true
        const next = await this.#lanes.enter(laneOf(connection.deviceId, request))
        if (connection.cutOff) {
          next()
          throw DEVICE_REMOVED
        }
        mine.running = this.#begin(connection, request)
        return this.#run(connection.deviceId, request, mine.running, next)
      })
      if (!mine.came && !answered.repeat) this.#o.report({ kind: "request_id_reused", type: request.type })
    } catch (e) {
      if (e === DEVICE_REMOVED) return
      this.#o.report({ kind: "core_broke", where: "request", errorName: errorName(e) })
      answered = { reply: { refused: serverBroke() }, repeat: false }
    }
    const { reply, repeat } = answered
    const { running } = mine
    if (running && reply.refused?.cause === "server_broke" && overLimit(request, running.value)) connection.close(CLOSE.broke, "too_large")
    this.#answer(connection, request.requestId, request.type, reply, repeat)
    if (running) this.#answered(running, reply.ok !== undefined)
  }

  async #run(deviceId: string, request: AnyRequest, running: Running, next: () => void): Promise<CheckedReply> {
    const { dispatcher, picture, report, signIns } = this.#o
    const attempts = picture.signInAttempts()
    let reply: CheckedReply
    try {
      const run = dispatcher.run(request, running)
      if (running.real) signIns.watch(deviceId, request.type, running.real, attempts)
      reply = await run
    } finally {
      this.#hold(running.real, next, request.type)
    }
    // Nothing was done for one that was so already, or for a sign-in that was under way: that needs no yes.
    const did = reply.ok !== undefined && (reply.ok as { already?: unknown }).already !== true && !attempts.has(attemptIn(reply) ?? "")
    const needed = yesNeeded(request, reply.ok)
    // It is done: the answer says so truthfully, and the owner's log says that nobody was asked.
    if (did && needed && !running.asking.kinds.has(needed)) report({ kind: "done_without_yes", type: request.type })
    running.asking.end(isOutcome(reply))
    return reply
  }

  /** Keeps the next one about the same session waiting until this handler has really finished, past its deadline too, but not for ever. */
  #hold(real: Promise<unknown> | undefined, next: () => void, type: string): void {
    if (!real) return next()
    const { clock, report, timer } = this.#o
    const since = clock.now()
    const cancel = timer.after(ORDER_HOLD_MS, () => {
      report({ kind: "order_held_too_long", type, afterMs: clock.now() - since })
      next()
    })
    const end = () => {
      cancel()
      next()
    }
    real.then(end, end)
  }

  #answer(connection: Connection, requestId: string, to: string, reply: CheckedReply, repeat: boolean): void {
    if (!connection.live) return
    const write = (r: CheckedReply) => connection.sendText(writeReply({ requestId, to, reply: r }, connection.seq, repeat))
    try {
      write(reply)
    } catch (e) {
      const wrong = e instanceof WriteError ? e : new WriteError("$", "could not be written")
      this.#o.report({ kind: "answer_unwritable", type: to, path: plainPlace(wrong), reason: wrong.reason })
      write({ refused: serverBroke("no") })
    }
  }

  /** The answer has gone, or would have, had the connection not closed. */
  #answered(running: Running, given: boolean): void {
    running.answered = true
    for (const channel of running.opened) channel.answered(given)
    for (const settle of running.again) this.#o.safely(() => settle(given), "changes_follow")
    running.after.begin()
  }

  #begin(connection: Connection, request: AnyRequest): Running {
    const { askings, clock, safely, timer } = this.#o
    const { deviceId, connectionId } = connection
    const channel = (key: string): ConnectionChannel => {
      const it = connection.channel(key, !running.answered)
      if (!running.answered) running.opened.push(it)
      return it
    }
    const running: Running = {
      asking: askings.begin(deviceId, request), opened: [], again: [], after: new Afterwards(safely), answered: false,
      ctx: {
        deviceId,
        connectionId,
        requestId: request.requestId,
        ask(...questions) {
          const refused = running.asking.ask(questions)
          return refused && { refused }
        },
        follow(key) {
          const it = channel(key)
          connection.channels.put(key, it)
          return it
        },
        unfollow: (key) => connection.channels.end(key),
        followChanges(target, view) {
          const key = targetKey(target)
          const there = connection.changes.get(key)
          if (there) {
            // Answered already (a late handler): the app didn't get this view, so nothing changes.
            if (!running.answered) running.again.push(there.answering(view))
            return there
          }
          if (connection.changes.size >= CHANGES_FOLLOWED_MAX) return null
          const it = channel(key)
          const follow = new ChangesFollowImpl({ target, view, channel: it, clock, timer })
          // After the answer (a handler past its deadline) the app was told it failed: it follows nothing.
          if (running.answered) it.end()
          connection.changes.put(key, follow)
          return follow
        },
        unfollowChanges: (target) => connection.changes.end(targetKey(target)),
        afterAnswer: (fn) => running.after.add(fn),
      },
    }
    return running
  }
}

/** Whether the handler's reply was one no frame of ours can carry: then it is neither cut nor sent (PROTOCOL.md §1.7). */
function overLimit(request: AnyRequest, value: unknown): boolean {
  if ((value as { ok?: unknown } | undefined)?.ok === undefined) return false
  try {
    writeReply({ requestId: request.requestId, to: request.type, reply: value as CheckedReply }, 0, false)
    return false
  } catch (e) {
    return isTooLarge(e)
  }
}
