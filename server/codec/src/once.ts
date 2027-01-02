/**
 * The same request sent twice is done once (PROTOCOL.md §4.2, STORAGE.md §2.5).
 *
 * - A repeat (same device, same `requestId`, same fields) gets the first answer with `repeat: true`; nothing runs.
 * - The same `requestId` with other fields is refused `invalid`: an id never means two things.
 * - `server_broke` and `busy` are no outcome: a repeat is tried again.
 * - A repeat that comes while the first still runs waits for it, and hears the same.
 * - `message.send` is known by its `messageId` too, also under a new `requestId`.
 * - An answer is on disk before it is given to whoever sends it, so a restart in between still knows it. If the disk refuses,
 *   the answer is true all the same: it is given, and kept in memory.
 * - Some answers are kept in memory only (`OPENS_SOMETHING`, questions about an account), and following a chat or changes isn't
 *   remembered but done again.
 * - What only looks (`LOOKS`) is kept in memory only too, and only so much of it: such an answer can be a whole file or a page of
 *   a conversation, which has no business in a second file for eight days, and looking again does no harm.
 */
import type { DeviceId, RequestId } from "../../../contract/ts/common.ts"
import type { CheckedReply } from "./dispatch.ts"
import { REMEMBERED_LOOKS_MAX_CHARS, REMEMBERED_MS, REMEMBERED_PER_DEVICE_MAX } from "./limits.ts"
import type { Clock, RememberedEntry, RememberedStore } from "./ports.ts"
import { invalid } from "./refusals.ts"
import type { AnyRequest, RequestType } from "./requests.ts"

/** Done again each time: the connection that follows is another one by then. */
const DONE_AGAIN: readonly RequestType[] = ["changes.follow", "changes.unfollow", "chat.follow", "chat.unfollow"]

/** Answers with a pass, a ticket or a link that opens something: never on disk. */
const OPENS_SOMETHING: readonly RequestType[] = ["sealed.patch.open", "speech.pass", "web.open"]

/** What only looks. Tickets, a push's proposal and whose an account is are in answers of these, so none of them is ever on disk. */
export const LOOKS: readonly RequestType[] = [
  "account.check", "activity.report", "agent.update.check", "agent.update.output", "allowance.refresh", "changes.diff",
  "chat.page", "commands.list", "files.list", "files.open", "files.view_private", "folders.suggest", "health.read",
  "history.page", "models.list", "provider.check", "provider.credit", "refused.list", "release.notes", "runs_on.services",
  "sealed.kept.read", "sealed.status", "sealed.work.diff", "sealed.work.proposal", "sealed.work.read",
  "search.history", "session.awaited", "session.background_commands", "session.board", "session.go_back.preview",
  "session.lookup", "session.rules", "session.tool_calls", "session.tool_servers",
  "session.use", "setup.find_plugins", "setup.read", "setup.text", "speech.check", "toolserver.details",
]

/** What is asked about an account names it: never on disk either. */
const ABOUT_AN_ACCOUNT: readonly string[] = ["isolated_signin", "other_account", "other_entry", "remove_account", "replace_account", "sign_out_everywhere", "use_account", "use_entry"]

/** The `type` of the entry that remembers a message's id (STORAGE.md §2.5). No request has this name. */
export const MESSAGE_TAKEN = "message.taken"

/** What the caller answers with. */
export interface Answered {
  reply: CheckedReply
  repeat: boolean
}

export interface Once {
  /**
   * Runs `run` unless this is a repeat. `digest` is the one of `readAppFrame`. Never rejects when `run` doesn't
   * (`Dispatcher.run` never does).
   */
  answer(deviceId: DeviceId, request: AnyRequest, digest: string, run: () => Promise<CheckedReply>): Promise<Answered>
  /** A device was removed: nothing of it is known any more. */
  forget(deviceId: DeviceId): Promise<void>
}

export interface OnceOptions {
  clock: Clock
  store: RememberedStore
  /** What the store held when the server began. */
  known?: readonly RememberedEntry[]
  /** The disk refused to keep an answer. For the owner's log: it says nothing of the answer. */
  onNotKept?: (requestId: RequestId) => void
}

export function createOnce(options: OnceOptions): Once {
  const { clock, store } = options
  /** For each device, oldest first: a Map keeps the order in which things came. */
  const devices = new Map<DeviceId, Map<string, RememberedEntry>>()
  const running = new Map<string, Promise<unknown>>()
  /** What was only looked at, apart, with how long each answer is: it goes first when there is too much. */
  const looks = new Map<DeviceId, Map<string, { entry: RememberedEntry; chars: number }>>()

  /** Removed since the server began. What was still running for one of these is answered, and not remembered. */
  const removed = new Set<DeviceId>()

  const forRequest = (requestId: string) => `r ${requestId}`
  const forMessage = (messageId: string) => `m ${messageId}`

  function keep(entry: RememberedEntry): void {
    let kept = devices.get(entry.deviceId)
    if (!kept) devices.set(entry.deviceId, (kept = new Map()))
    const key = entry.type === MESSAGE_TAKEN ? forMessage(entry.requestId) : forRequest(entry.requestId)
    kept.delete(key)
    kept.set(key, entry)
    for (const [k, e] of kept) {
      if (kept.size <= REMEMBERED_PER_DEVICE_MAX && !pastRemembering(e)) break
      kept.delete(k)
    }
  }
  function keepLook(entry: RememberedEntry): void {
    let kept = looks.get(entry.deviceId)
    if (!kept) looks.set(entry.deviceId, (kept = new Map()))
    kept.set(forRequest(entry.requestId), { entry, chars: JSON.stringify(entry).length })
    let chars = 0
    for (const l of kept.values()) chars += l.chars
    for (const [k, l] of kept) {
      if (chars <= REMEMBERED_LOOKS_MAX_CHARS && !pastRemembering(l.entry)) break
      kept.delete(k)
      chars -= l.chars
    }
  }
  const pastRemembering = (e: RememberedEntry) => e.answeredAt <= clock.now() - REMEMBERED_MS
  function find(deviceId: DeviceId, key: string): RememberedEntry | undefined {
    const e = devices.get(deviceId)?.get(key) ?? looks.get(deviceId)?.get(key)?.entry
    return e && !pastRemembering(e) ? e : undefined
  }
  for (const e of [...(options.known ?? [])].sort((a, b) => a.answeredAt - b.answeredAt)) keep(e)

  async function remember(entry: RememberedEntry, onDisk: boolean): Promise<void> {
    keep(entry)
    if (!onDisk) return
    try {
      await store.add(entry, clock.now() - REMEMBERED_MS)
    } catch {
      try {
        options.onNotKept?.(entry.requestId)
      } catch {
        // A broken log must not take the answer with it.
      }
    }
  }

  async function answer(deviceId: DeviceId, request: AnyRequest, digest: string, run: () => Promise<CheckedReply>): Promise<Answered> {
    if (DONE_AGAIN.includes(request.type)) return { reply: await run(), repeat: false }
    const keys = [forRequest(request.requestId), ...(request.type === "message.send" ? [forMessage(request.messageId)] : [])]
    // Looking and taking the place happen without anything in between, so two at the same moment can't both run.
    for (;;) {
      const first = find(deviceId, keys[0])
      if (first) {
        if (first.type !== request.type || first.requestSha256 !== digest) return { reply: { refused: invalid() }, repeat: false }
        return { reply: outcome(first), repeat: true }
      }
      const taken = keys.length > 1 ? find(deviceId, keys[1]) : undefined
      if (taken) return { reply: outcome(taken), repeat: true }
      const other = keys.map((k) => running.get(`${deviceId} ${k}`)).find((r) => r !== undefined)
      if (!other) break
      await other
    }
    let done: () => void = () => {}
    const mine = new Promise<void>((resolve) => (done = resolve))
    for (const k of keys) running.set(`${deviceId} ${k}`, mine)
    try {
      const reply = await run()
      if (isOutcome(reply) && !removed.has(deviceId)) {
        const entry: RememberedEntry = { deviceId, requestId: request.requestId, type: request.type, requestSha256: digest, answeredAt: clock.now(), ...reply }
        if (LOOKS.includes(request.type)) keepLook(entry)
        else await remember(entry, mayBeOnDisk(request.type, reply))
        // Only a message that was taken counts as taken: one that was refused may be sent anew.
        if (request.type === "message.send" && reply.ok !== undefined) await remember({ ...entry, requestId: request.messageId, type: MESSAGE_TAKEN }, true)
      }
      return { reply, repeat: false }
    } finally {
      for (const k of keys) running.delete(`${deviceId} ${k}`)
      done()
    }
  }

  async function forget(deviceId: DeviceId): Promise<void> {
    removed.add(deviceId)
    devices.delete(deviceId)
    looks.delete(deviceId)
    await store.forget(deviceId)
  }

  return { answer, forget }
}

const outcome = (e: RememberedEntry): CheckedReply => (e.refused !== undefined ? { refused: e.refused } : { ok: e.ok })
const isOutcome = (reply: CheckedReply): boolean => reply.refused === undefined || (reply.refused.cause !== "server_broke" && reply.refused.cause !== "busy")
const mayBeOnDisk = (type: RequestType, reply: CheckedReply): boolean =>
  !OPENS_SOMETHING.includes(type) && !ABOUT_AN_ACCOUNT.includes(reply.refused?.confirmation?.kind ?? "")
