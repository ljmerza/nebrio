/**
 * What Codex's app-server says in one conversation, made up from what is known of its messages: their names, fields and order. No real one was asked. The
 * stand-in plays these frames with this run's ids put in place of the ones here.
 */
export type Frame = Record<string, unknown>

export const MADE = {
  thread: "019b0000-0000-7000-8000-000000000001",
  turn: "019b0000-0000-7000-8000-0000000000a1",
  cwd: "/w/orchard",
  home: "/w/home",
} as const
/** When it was all said. */
export const MADE_AT = 1_800_000_000_000

/** Replaces every occurrence of each key (anywhere in any string) with its value. */
export function substitute<T>(v: T, map: Map<string, string>): T {
  let s = JSON.stringify(v)
  for (const [a, b] of map) s = s.split(a).join(b)
  return JSON.parse(s) as T
}

const note = (method: string, params: Frame): Frame => ({ method, params: { threadId: MADE.thread, ...params }, emittedAtMs: MADE_AT })
export const status = (type: "active" | "idle", ...activeFlags: string[]): Frame => note("thread/status/changed", { status: { type, ...(type === "active" ? { activeFlags } : {}) } })
export const item = (kind: "completed" | "started", it: Frame): Frame => note(`item/${kind}`, { turnId: MADE.turn, item: it, ...(kind === "started" ? { startedAtMs: MADE_AT } : { completedAtMs: MADE_AT }) })
/** A request to the clients. */
export const request = (method: string, params: Frame): Frame => ({ id: 0, method, params: { threadId: MADE.thread, turnId: MADE.turn, startedAtMs: MADE_AT, ...params } })
const turn = (more: Frame): Frame => ({ id: MADE.turn, items: [], error: null, startedAt: MADE_AT / 1000, completedAt: null, durationMs: null, ...more })
const usage = (inputTokens: number): Frame => ({ totalTokens: inputTokens + 10, inputTokens, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 10, reasoningOutputTokens: 0 })

/** What `initialize` answers, before the names of the client and the version are put in. */
export const HELLO: Frame = { userAgent: "", codexHome: MADE.home, platformFamily: "unix", platformOs: "linux" }
/** Something said to everybody that is of no concern here. */
export const ASIDE: Frame = { method: "configWarning", params: { summary: "A made-up warning", details: null }, emittedAtMs: MADE_AT }
export const ASIDE_AT_JOINING: Frame = { method: "deprecationNotice", params: { summary: "A made-up notice", details: null }, emittedAtMs: MADE_AT }
export const TOKENS: Frame = note("thread/tokenUsage/updated", { turnId: MADE.turn, tokenUsage: { total: usage(900), last: usage(400), modelContextWindow: 200_000 } })
export const THREAD: Frame = { id: MADE.thread, preview: "", ephemeral: false, modelProvider: "pretend", createdAt: MADE_AT / 1000, updatedAt: MADE_AT / 1000, status: { type: "idle" }, path: null, cwd: MADE.cwd, source: "vscode", name: null, turns: [] }
export const TURN: Frame = turn({ status: "inProgress" })
/** No such method, as a refusal in words. */
export const NO_SUCH_METHOD: Frame = { code: -32600, message: "Invalid request: unknown variant `thread/nonsense`, expected one of `initialize`, `thread/start`" }

export const TURN_STARTED: Frame = note("turn/started", { turn: TURN })
export const spoken = (id: string): Frame[] => {
  const it = { type: "userMessage", id, clientId: null, content: [{ type: "text", text: "", text_elements: [] }] }
  return [item("started", it), item("completed", it)]
}
/** The answer to `turn/start`, the turn's start, and the person's words. */
export const START = (): Frame[] => [{ id: 1, result: { turn: TURN } }, status("active"), TURN_STARTED, ...spoken("item-1")]

const message = (text: string): Frame => ({ type: "agentMessage", id: "msg_1", text, phase: "final_answer" })
export const MESSAGE_STARTED = item("started", message(""))
export const delta = (text: string): Frame => note("item/agentMessage/delta", { turnId: MADE.turn, itemId: "msg_1", delta: text })
/** Codex's last words, `idle`, and only then the turn's end. */
export const REPLY = (): Frame[] => [MESSAGE_STARTED, delta("Done."), item("completed", message("Done."))]
export const OVER = (): Frame[] => [TOKENS, status("idle"), note("turn/completed", { turn: turn({ status: "completed", completedAt: MADE_AT / 1000, durationMs: 400 }) })]
export const END = (): Frame[] => [...REPLY(), ...OVER()]

export const WAITS = status("active", "waitingOnApproval")
export const GOES_ON = status("active")

const RM = "/bin/bash -lc 'rm notes.txt'"
export const command = (s: string, more: Frame = {}): Frame => ({
  type: "commandExecution", id: "call_2", command: RM, cwd: MADE.cwd, commandActions: [{ type: "unknown", command: "rm notes.txt" }], status: s, aggregatedOutput: null, exitCode: s === "completed" ? 0 : null, durationMs: null, ...more,
})
export const COMMAND_ASKED = request("item/commandExecution/requestApproval", {
  itemId: "call_2", command: RM, cwd: MADE.cwd, reason: "Do you want to remove the old notes?", commandActions: [{ type: "unknown", command: "rm notes.txt" }],
  proposedExecpolicyAmendment: ["rm", "notes.txt"], availableDecisions: ["accept", { acceptWithExecpolicyAmendment: { execpolicy_amendment: ["rm", "notes.txt"] } }, "cancel"],
})
export const edit = (s: string): Frame => ({ type: "fileChange", id: "call_6", status: s, changes: [{ path: `${MADE.cwd}/README.md`, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-# Orchard\n+# Orchard and trees\n" }] })
export const EDIT_ASKED = request("item/fileChange/requestApproval", { itemId: "call_6", reason: null, grantRoot: null })
export const QUESTION = request("item/tool/requestUserInput", {
  itemId: "call_11",
  questions: [{ id: "colour", header: "Colour", question: "Which colour should the gate be?", isOther: true, isSecret: false, options: [{ label: "Green (Recommended)", description: "Blends in." }, { label: "Red", description: "Stands out." }] }],
})
/** The turn ends because the account's limit is reached; the same trouble is told twice. */
export const WALL = (): Frame[] => {
  const error = { message: "You've hit your usage limit.", codexErrorInfo: "usageLimitExceeded", additionalDetails: null }
  return [...START(), note("error", { turnId: MADE.turn, willRetry: false, error }), status("idle"), note("turn/completed", { turn: turn({ status: "failed", error }) })]
}
export const COMPACT = (): Frame[] => {
  const it = { type: "contextCompaction", id: "item-c" }
  return [status("active"), TURN_STARTED, item("started", it), item("completed", it), ...OVER()]
}
export const THREAD_STARTED: Frame = { method: "thread/started", params: { thread: THREAD }, emittedAtMs: MADE_AT }

/** Every kind of frame here, for a look at each. */
export const ALL = (): Frame[] => [
  THREAD_STARTED, ASIDE, ASIDE_AT_JOINING, ...START(), item("started", command("inProgress")), WAITS, COMMAND_ASKED, GOES_ON, item("completed", command("completed")), item("started", edit("inProgress")),
  EDIT_ASKED, item("completed", edit("completed")), QUESTION, ...END(), ...WALL(), ...COMPACT(),
]
