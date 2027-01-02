/**
 * Handing out: a table from each request type to its handler, typed so that a handler gets its own request's type and
 * can only answer with its own result's type or a refusal PROTOCOL.md lists for it (`Reply<K>`).
 *
 * Whatever a handler does, its request ends in an answer the writer sends:
 *
 * | What happened | Answer |
 * |---|---|
 * | the type is unknown, has no handler, or needs a feature that isn't `announced` | `server_too_old`, `update: "server"` (§1.6, §7); no handler runs |
 * | a field doesn't read, or is too large | `invalid` with `field`, or `too_large` (§1.6, §1.7); no handler runs |
 * | the handler throws, or never answers (its deadline is a little before the app's own, §4.3) | `server_broke`, `retry: "now"`; a later answer is thrown away |
 * | the handler answers what the writer would refuse, or what isn't for this very request (`NOT_TO_THIS`) | the same |
 *
 * `server_broke` isn't an outcome, so a repeat of the request is tried again (§4.2). Why it was given goes to `onProblem`, never into the answer.
 *
 * It knows nothing of sockets, sessions or the clock: the caller hands in a timer and its own context `C` (the device,
 * the connection), which every handler receives.
 */
import type { Refusal } from "../../../contract/ts/common.ts"
import { readAppFrame, type Inbound, type ReadOptions } from "./inbound.ts"
import { HANDLER_DEADLINE_MS, PUSH_HANDLER_DEADLINE_MS, SLOW_HANDLER_DEADLINE_MS, SLOW_REQUESTS } from "./limits.ts"
import type { Timer } from "./ports.ts"
import { noAnswer, serverBroke, serverTooOld } from "./refusals.ts"
import { causeAllowed, MAY_ASK_OTHER_ACCOUNT, requestMayAskFor, REQUEST_TYPES, type AnyRequest, type Reply, type RequestOf, type RequestType } from "./requests.ts"
import { featuresNeeded } from "./features.ts"
import { writeAnswer, writeRefusedAnswer, WriteError } from "./write.ts"
import { wholeText, writeWhole } from "./halves.ts"

/** A handler of requests of type `K`. May answer at once or later. */
export type Handler<K extends RequestType, C> = (request: RequestOf<K>, context: C) => Reply<K> | Promise<Reply<K>>

/**
 * One place for every request type of PROTOCOL.md, so that a type which is added later can't be forgotten: the table no longer compiles.
 * `null`: not handled by this server (answered `server_too_old`).
 */
export type HandlerTable<C> = { [K in RequestType]: Handler<K, C> | null }

/** Declares a handler table; only for the types it checks (each handler gets its own request and must give its own reply). */
export function defineHandlers<C>(table: HandlerTable<C>): HandlerTable<C> {
  return table
}

/** A table with no handler at all: every request is answered `server_too_old`. Spread it and fill in what you serve. */
export function emptyHandlers<C>(): HandlerTable<C> {
  const t: Partial<Record<RequestType, null>> = {}
  for (const k of REQUEST_TYPES) t[k] = null
  return t as HandlerTable<C>
}

/** What went wrong inside the server while answering. For the server's own log: never sent to an app. */
export type DispatchProblem =
  | { kind: "threw"; type: RequestType; error: unknown }
  | { kind: "no_answer"; type: RequestType; afterMs: number }
  | { kind: "late_answer"; type: RequestType }
  | { kind: "bad_reply"; type: RequestType; path: string; reason: string }
  | { kind: "cause_not_listed"; type: RequestType; cause: string }

export interface DispatcherOptions {
  timer: Timer
  /** How long a handler of `type` may take. Default 9 s, 38 s for the requests the app waits 40 s for, 100 s for a push. */
  deadlineMs?: (type: RequestType) => number
  onProblem?: (problem: DispatchProblem) => void
  /** Limits for reading frames (size, depth). */
  read?: ReadOptions
  /**
   * The features this server announces (`ServerFacts.features`, the live core's list). When given, a request that
   * needs a feature not in it is answered `server_too_old` without running its handler. Absent: nothing is gated.
   */
  announced?: readonly string[]
}

/** A reply that has been checked: writing it as an answer can't fail. */
export type CheckedReply = { ok: unknown; refused?: never } | { refused: Refusal; ok?: never }

/** What became of one frame. */
export type Handled =
  | Exclude<Inbound, { kind: "request" } | { kind: "refused" }>
  /** Answer this request: `writeReply(handled, seq, repeat)` gives the text. `request` and `digest` when it read. */
  | { kind: "answer"; requestId: string; to: string; reply: CheckedReply; request?: AnyRequest; digest?: string }

export interface Dispatcher<C> {
  /** Reads one frame from `/v1/live` (no handler runs). */
  read(raw: string | Uint8Array): Inbound
  /** Runs the request's handler and checks its reply. Never rejects. */
  run(request: AnyRequest, context: C): Promise<CheckedReply>
  /** Reads a frame and, if it is a request, runs its handler. Never rejects. */
  handle(raw: string | Uint8Array, context: C): Promise<Handled>
}

type Given = { ok?: unknown; refused?: unknown }
const field = (o: unknown, name: string): unknown => (typeof o === "object" && o !== null ? (o as Record<string, unknown>)[name] : undefined)

/** Which yes these ask for hangs on what is in them, and it is about an account (SAFETY.md TS-20, TS-88). */
const YES_BY_ITS_FIELDS: readonly RequestType[] = [...MAY_ASK_OTHER_ACCOUNT, "accounts.signin"]

/**
 * What a reply to this very request may not be. The writer knows the request's type alone, so what hangs on its fields is asked here. Each says
 * what is wrong, or nothing; the first that speaks is what the owner's log hears.
 */
const NOT_TO_THIS: readonly ((request: AnyRequest, given: Given) => DispatchProblem | undefined)[] = [
  function neitherOrBoth({ type }, given) {
    if ((given.ok === undefined) === (given.refused === undefined)) return { kind: "bad_reply", type, path: "$", reason: "exactly one of ok and refused" }
  },
  function causeOfAnother({ type }, given) {
    const cause = field(given.refused, "cause")
    if (typeof cause === "string" && !causeAllowed(type, cause)) return { kind: "cause_not_listed", type, cause }
  },
  function movedOnFromNothing(request, given) {
    if (field(given.refused, "cause") !== "moved_on" || (request.type === "message.send" && request.ifStill !== undefined)) return undefined
    return { kind: "cause_not_listed", type: request.type, cause: "moved_on" }
  },
  // Work changes accounts only for a request that names one (SAFETY.md TS-20, TS-94).
  function accountNobodyNamed(request, given) {
    if (request.type !== "session.restart" || request.accountId !== undefined || request.runsOn !== undefined) return undefined
    const { type } = request
    if (field(given.refused, "cause") === "forbidden") return { kind: "cause_not_listed", type, cause: "forbidden" }
    if (field(given.ok, "sessionId") !== undefined) return { kind: "bad_reply", type, path: "$.ok.sessionId", reason: "it goes on as another session only with an account or an entry the request names" }
    if (field(given.ok, "handedOver") === true) return { kind: "bad_reply", type, path: "$.ok.handedOver", reason: "in place the conversation itself goes on: only another account's may begin from a text" }
  },
  // SAFETY.md TS-103, TS-114.
  function ownQuestionsOutside(request, given) {
    if (request.type !== "schedule.put" || field(given.refused, "wouldAsk") !== "own_questions" || (request.what.kind === "start" && request.what.sealed)) return undefined
    return { kind: "bad_reply", type: request.type, path: "$.refused.wouldAsk", reason: "the agent's own questions are asked for isolated sessions only (PROTOCOL.md §11.15)" }
  },
  function yesToSomethingElse(request, given) {
    const kind = field(field(given.refused, "confirmation"), "kind")
    if (typeof kind !== "string" || !YES_BY_ITS_FIELDS.includes(request.type) || requestMayAskFor(request, kind)) return undefined
    return { kind: "bad_reply", type: request.type, path: "$.refused.confirmation.kind", reason: "not the yes this very request asks for (PROTOCOL.md §4.4, §11.5)" }
  },
]

/** What the app waits for, less a little (`limits.ts`). */
function usualDeadline(type: RequestType): number {
  if (type === "sealed.work.push") return PUSH_HANDLER_DEADLINE_MS
  return SLOW_REQUESTS.includes(type) ? SLOW_HANDLER_DEADLINE_MS : HANDLER_DEADLINE_MS
}

export function createDispatcher<C>(table: HandlerTable<C>, options: DispatcherOptions): Dispatcher<C> {
  const deadlineOf = options.deadlineMs ?? usualDeadline
  const tell = (p: DispatchProblem) => {
    try {
      options.onProblem?.(p)
    } catch {
      // A broken log must not break answering.
    }
  }
  const broke = (p: DispatchProblem): CheckedReply => {
    tell(p)
    return { refused: serverBroke() }
  }

  /** What the handler gave, held to its request and written once as a trial: afterwards writing it can't fail. */
  function checked(request: AnyRequest, reply: unknown): CheckedReply {
    const { type, requestId } = request
    if (typeof reply !== "object" || reply === null) return broke({ kind: "bad_reply", type, path: "$", reason: "not a reply ({ok} or {refused})" })
    for (const wrong of NOT_TO_THIS) {
      const problem = wrong(request, reply)
      if (problem) return broke(problem)
    }
    let sent = reply as Reply<RequestType>
    try {
      writeWhole(sent, (r) => writeAnswer({ requestId, to: type, seq: 0, repeat: false, ...r }), (e) => {
        tell({ kind: "bad_reply", type, path: e.path, reason: `${e.reason}; sent with a sign in its place` })
        sent = wholeText(sent)
      })
    } catch (error) {
      return broke(error instanceof WriteError ? { kind: "bad_reply", type, path: error.path, reason: error.reason } : { kind: "threw", type, error })
    }
    return sent.refused === undefined ? { ok: sent.ok } : { refused: sent.refused }
  }

  /** The end of the wait: `over` comes true when the deadline is there, and never once it was called off. */
  function deadline(type: RequestType, ms: number): { over: Promise<true>; callOff: () => void } {
    let callOff = () => {}
    const over = new Promise<true>((resolve) => {
      try {
        callOff = options.timer.after(ms, () => resolve(true))
      } catch (error) {
        // No timer: the handler is still waited for, only without an end.
        tell({ kind: "threw", type, error })
      }
    })
    return {
      over,
      callOff() {
        try {
          callOff()
        } catch {
          // One that fires after all resolves what nobody waits for any more.
        }
      },
    }
  }

  async function run(request: AnyRequest, context: C): Promise<CheckedReply> {
    const { type } = request
    const handler = table[type] as Handler<RequestType, C> | null | undefined
    const { announced } = options
    if (!handler || (announced && !featuresNeeded(request).every((f) => announced.includes(f)))) return { refused: serverTooOld() }
    const ms = deadlineOf(type)
    const wait = deadline(type, ms)
    // Both ends of the handler as values, so that one that comes too late is nobody's unhandled rejection.
    const given = Promise.try(handler, request as RequestOf<RequestType>, context).then((reply) => ({ reply }), (error: unknown) => ({ error }))
    const first = await Promise.race([given, wait.over])
    if (first === true) {
      void given.then(() => tell({ kind: "late_answer", type }))
      tell({ kind: "no_answer", type, afterMs: ms })
      return { refused: noAnswer() }
    }
    wait.callOff()
    return "error" in first ? broke({ kind: "threw", type, error: first.error }) : checked(request, first.reply)
  }

  const read = (raw: string | Uint8Array) => readAppFrame(raw, options.read)

  async function handle(raw: string | Uint8Array, context: C): Promise<Handled> {
    const inbound = read(raw)
    if (inbound.kind === "refused") return { kind: "answer", requestId: inbound.requestId, to: inbound.to, reply: { refused: inbound.refusal } }
    if (inbound.kind !== "request") return inbound
    const { request, digest } = inbound
    return { kind: "answer", requestId: request.requestId, to: request.type, reply: await run(request, context), request, digest }
  }

  return { read, run, handle }
}

/**
 * The text of an answer. `seq` is the last event sent on the connection before it; `repeat` is true when it is the
 * remembered answer to a request already handled (PROTOCOL.md §4.1, §4.2).
 */
export function writeReply(answer: { requestId: string; to: string; reply: CheckedReply }, seq: number, repeat: boolean): string {
  const { requestId, to, reply } = answer
  if (reply.refused !== undefined) return writeRefusedAnswer({ requestId, to, seq, repeat, refused: reply.refused })
  return writeAnswer({ requestId, to: to as RequestType, seq, repeat, ok: reply.ok as never })
}
