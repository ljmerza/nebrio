/** A stand-in for the set of running calls (the sessions piece's): it keeps what it is told, and has the calls a test gives it. */
import { shortText } from "../../../conversations/src/index.ts"
import type { RunningToolCall, ToolCallNews, ToolCallSet } from "../../src/tool-calls.ts"
import { hook } from "./hook-events.ts"

export class FakeCalls implements ToolCallSet {
  readonly news: ToolCallNews[] = []
  readonly calls = new Map<string, RunningToolCall[]>()
  readonly asked: { sessionId: string; callId: string; at: number }[] = []

  hearToolCall(news: ToolCallNews): void {
    this.news.push(news)
  }
  toolCall(sessionId: string, callId: string): RunningToolCall | undefined {
    return this.calls.get(sessionId)?.find((c) => c.callId === callId)
  }
  toolCallStopAsked(sessionId: string, callId: string, at: number): boolean {
    this.asked.push({ sessionId, callId, at })
    const c = this.toolCall(sessionId, callId)
    if (c) c.stopAskedAt ??= at
    return c !== undefined
  }

  /** One in the background, as that piece gives it. */
  add(sessionId: string, callId: string, o: { server?: string; tool?: string; taskId?: string; where?: "background" | "turn"; canStop?: boolean } = {}): RunningToolCall {
    const where = o.where ?? "background"
    const c: RunningToolCall = { callId, server: shortText(o.server ?? "tests", 60), tool: shortText(o.tool ?? "run_suite", 60), startedAt: 1, where, canStop: o.canStop ?? where === "background" }
    if (where === "background") c.taskId = o.taskId ?? "bk7x2m9q"
    this.calls.set(sessionId, [...(this.calls.get(sessionId) ?? []), c])
    return c
  }

  /** What it was told, without when and where from. */
  said(): Record<string, unknown>[] {
    return this.news.map(({ agent: _a, sessionId: _s, at: _t, path: _p, ...rest }) => rest)
  }
}

export const TOOL = "mcp__tests__run_suite"
/** A hook about a call to an MCP server. */
export function callHook(event: "PermissionDenied" | "PermissionRequest" | "PostToolUse" | "PostToolUseFailure" | "PreToolUse", sessionId: string, callId: string | undefined, more: Record<string, unknown> = {}): Record<string, any> {
  const { tool_use_id: _id, tool_response: _r, ...rest } = hook(event, sessionId, TOOL)
  return { ...rest, tool_input: { suite: "orchard" }, ...(callId !== undefined && event !== "PermissionRequest" ? { tool_use_id: callId } : {}), ...more }
}

/** The agent's own sentence. */
export const moved = (taskId: string, seconds = 120, name = "tests/run_suite") =>
  `MCP tool "${name}" is still running after ${seconds}s. It was moved to the background as task ${taskId} and keeps running. You will be notified when it completes.`
