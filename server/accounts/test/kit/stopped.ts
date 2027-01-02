/** Sessions that stopped: Claude Code's lines as its conversation files have them, and a session whose terminal runs the made-up agent. */
import { OFFERED, UNARRANGED } from "../../src/says.ts"
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { fileURLToPath } from "node:url"
import type { SessionSummary } from "../../../codec/src/index.ts"
import { appendLines, baseSummary, conversationPath, until, type Frame, type World } from "./world.ts"

const BOX_AGENT = path.join(path.dirname(fileURLToPath(import.meta.url)), "box-agent.ts")

export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR

type Line = Record<string, unknown>
const seconds = (ms: number): number => Math.floor(ms / 1_000)

/** A failed request. */
export function failed(at: number, text: string, o: { error?: string; apiError?: string; status?: number; transient?: boolean; limit?: Line } = {}): Line {
  return {
    type: "assistant", uuid: crypto.randomUUID(), timestamp: new Date(at).toISOString(), isApiErrorMessage: true,
    ...(o.error ? { error: o.error } : {}), ...(o.apiError ? { apiError: o.apiError } : {}), ...(o.status ? { apiErrorStatus: o.status } : {}),
    ...(o.transient ? { apiErrorIsTransient: true } : {}), ...(o.limit ? { apiErrorParams: { rate_limit_info: o.limit } } : {}),
    message: { model: "<synthetic>", role: "assistant", content: [{ type: "text", text }] },
  }
}
/** One of the plan's windows is used up. */
export const limited = (at: number, endsAt: number, type = "five_hour", text = "You've hit your session limit · resets 7:20pm"): Line =>
  failed(at, text, { error: "rate_limit", status: 429, limit: { rateLimitType: type, resetsAt: seconds(endsAt) } })
export const refusedSignIn = (at: number, how: "ended" | "refused" = "ended"): Line =>
  failed(at, how === "ended" ? "Not logged in · Please run /login" : "Please run /login · API Error: 401 Invalid authentication credentials", { error: "authentication_failed", status: 401 })
export const person = (at: number, text = "please go on"): Line => ({ type: "user", uuid: crypto.randomUUID(), timestamp: new Date(at).toISOString(), message: { role: "user", content: text } })
export const reply = (at: number, quota?: Line): Line => ({
  type: "assistant", uuid: crypto.randomUUID(), timestamp: new Date(at).toISOString(), ...(quota ? { quotaLimits: quota } : {}),
  message: { model: "claude-sonnet-5-6", role: "assistant", content: [{ type: "text", text: "Done that." }] },
})
export const notice = (at: number, content: string): Line => ({ type: "system", uuid: crypto.randomUUID(), timestamp: new Date(at).toISOString(), content })

export interface Stopped {
  id: string
  file: string
  terminalId?: string
  /** What the made-up agent wrote down. */
  log: string
}

/**
 * A session whose conversation ends in `lines`, in a terminal the server holds. `only_watched`: in somebody's own terminal. `not_running`: as if
 * one were there, for a test in which nothing is typed.
 */
export async function session(w: World, id: string, lines: Line[], o: { terminal?: "not_running" | "only_watched"; over?: Partial<SessionSummary> } = {}): Promise<Stopped> {
  const folder = path.join(w.dir, "projects", "app")
  fs.mkdirSync(folder, { recursive: true })
  const file = conversationPath(w.configDir, folder, id)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  appendLines(file, [person(w.time.now() - 20 * MIN, "build the thing"), reply(w.time.now() - 19 * MIN)])
  const t: Stopped = { id, file, log: path.join(w.dir, `${id}.sent.jsonl`) }
  if (o.terminal === "not_running") t.terminalId = `t-${id}`
  else if (o.terminal === undefined) {
    const { terminalId } = await w.terminals.start({ agent: "claude_code", folder, program: process.execPath, args: [BOX_AGENT], env: { BOX_LOG: t.log }, cols: 100, rows: 34 })
    await until(() => w.terminals.get(terminalId)?.screen.kind === "box", 30_000, "the box")
    t.terminalId = terminalId
  }
  if (lines.length > 0) appendLines(file, lines)
  const summary = baseSummary(id, { ...(o.terminal === "only_watched" ? { place: "outside_terminal", control: "watches" } : {}), ...o.over } as Partial<SessionSummary>)
  w.sessions.add({ id, at: { agent: "claude_code", sessionId: id, path: file }, summary, ...(t.terminalId ? { terminalId: t.terminalId } : {}) })
  return t
}

export const stopOf = (w: World, id: string): Frame | undefined => w.app.session(id)?.stop
export const goesOn = (w: World, t: Stopped): boolean => stopOf(w, t.id)?.whatNext?.kind === "by_itself"
/** Which of the reasons the sentence gives. */
export const offered = (w: World, id: string): string | undefined => reasonOf(stopOf(w, id)?.whatNext?.says)
export const reasonOf = (says: string | undefined): string | undefined => Object.entries({ ...OFFERED, if_arranged: UNARRANGED }).find(([, s]) => s === says)?.[0]
export const askToGoOn = (w: World, id: string, action: "leave_it" | "now" | "when_clear", app = w.app): Promise<Frame> => app.ask("session.go_on", { sessionId: id, action })

export function setState(w: World, id: string, kind: "asks_you" | "at_rest" | "under_way"): void {
  const states = { under_way: { kind, because: "main" }, at_rest: { kind, outcome: "computer_went_down" }, asks_you: { kind, by: "ask" } }
  w.sessions.change(id, (s) => void (s.state = states[kind] as unknown as SessionSummary["state"]))
}
/** Its own turn is over, and what it set going runs on (PROTOCOL §11.18). */
export function waits(w: World, id: string, because: "helpers" | "isolated" | "set_going" | "watching"): void {
  w.sessions.change(id, (s) => void (s.state = { kind: "under_way", because }))
}
/** All that was sent to it, and `"esc"` for each Esc. */
export function sent(t: Stopped): string[] {
  if (!fs.existsSync(t.log)) return []
  return fs.readFileSync(t.log, "utf8").split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { sent?: string }).sent ?? "esc")
}
/** Somebody types at the computer. */
export const typeThere = (w: World, t: Stopped, keys: string): void => w.terminals.tracker(t.terminalId!)!.client.input(keys)
/** The half sentence somebody left in the box. */
export const wordsIn = (w: World, t: Stopped): string | undefined => (w.terminals.get(t.terminalId!)?.screen as { words?: string } | undefined)?.words
export const boxEmpty = (w: World, t: Stopped): boolean => w.terminals.get(t.terminalId!)?.screen.kind === "box" && !wordsIn(w, t)
