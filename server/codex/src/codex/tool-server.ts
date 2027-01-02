/** One entry of `mcpServerStatus/list` (recorded), for whoever shows what an MCP server offers. What it says of itself is its claim. */
import { isObject } from "./rpc.ts"

export interface ToolServerTold {
  state: "connected" | "failed" | "needs_sign_in" | "off" | "pending"
  tools: { name: string; description?: string; readOnly?: boolean; destructive?: boolean }[]
}

const STATES: Readonly<Record<string, ToolServerTold["state"]>> = {
  authenticationRequired: "needs_sign_in", cancelled: "failed", connected: "connected", disabled: "off", failed: "failed", notStarted: "pending",
  starting: "pending",
}

/** Null: a word for its state that isn't known here. */
export function toolServerOf(x: Record<string, unknown>): ToolServerTold | null {
  const state = typeof x.runtimeStatus === "string" && Object.hasOwn(STATES, x.runtimeStatus) ? STATES[x.runtimeStatus]! : null
  if (state === null) return null
  // It is connected and its tools couldn't be listed: "none" would be wrong.
  if (state === "connected" && (!isObject(x.tools) || (x.toolsError !== null && x.toolsError !== undefined))) return null
  if (state !== "connected") return { state, tools: [] }
  return {
    state,
    tools: Object.entries(x.tools as Record<string, unknown>).map(([name, t]) => {
      const says = isObject(t) && isObject(t.annotations) ? t.annotations : {}
      return {
        name,
        ...(isObject(t) && typeof t.description === "string" ? { description: t.description } : {}),
        ...(typeof says.readOnlyHint === "boolean" ? { readOnly: says.readOnlyHint } : {}),
        ...(typeof says.destructiveHint === "boolean" ? { destructive: says.destructiveHint } : {}),
      }
    }),
  }
}
