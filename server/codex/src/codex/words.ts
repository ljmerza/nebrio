/**
 * Codex's own words, turned into the server's: what a step is, how a turn ended, what an error means, what became of a helper. Whatever isn't known gives
 * nothing. A step's words are as the agent wrote them: whoever shows them guards them. Nothing here is logged.
 */
import { STEP_MAX } from "../numbers.ts"
import type { AwaitedList } from "../../../codec/src/index.ts"
import type { HelperEnd } from "../ports.ts"
import { isObject, type RpcError } from "./rpc.ts"

/** The answer to a request of Codex's that can't be met, by the numbers of JSON-RPC: no such method here. */
export const NOT_SUPPORTED = { code: -32601, message: "not supported by this client" } as const

/** Codex tells these apart only by its sentence. */
export const saysNoRollout = (e: RpcError): boolean => /no rollout found/i.test(e.says ?? "")
export const saysNoThread = (e: RpcError): boolean => saysNoRollout(e) || /thread not (?:found|loaded)/i.test(e.says ?? "")
export const saysNoTurn = (e: RpcError): boolean => /no active turn/i.test(e.says ?? "")
export const saysNoReviewer = (e: RpcError): boolean => /auto_review|reviewer/i.test(e.says ?? "")

/**
 * Whether Codex gave a turn up because a limit was reached: a wall, not a failure. By its machine word alone, never by its sentence, and by the same
 * words that the conversations' reader takes for a limit in Codex's own file, so that both say one thing.
 */
export function isLimit(error: unknown): boolean {
  const info = isObject(error) ? error.codexErrorInfo : undefined
  const word = typeof info === "string" ? info : isObject(info) ? Object.keys(info)[0] : undefined
  return word === "usageLimitExceeded" || word === "rateLimitExceeded"
}

export function howEnded(status: unknown): "done" | "failed" | "stopped" | undefined {
  switch (status) {
    case "completed":
      return "done"
    case "failed":
      return "failed"
    case "interrupted":
      return "stopped"
    case "inProgress":
      // Still "in progress" in a thread no longer running: Codex was killed in the middle of it.
      return "stopped"
    default:
      return undefined
  }
}

/** How a helper's own turn ended, as one of the things its session waits for. */
export const helperEnd = (status: unknown): HelperEnd => {
  const how = howEnded(status)
  return how === undefined ? "ended_unknown" : how === "done" ? "succeeded" : how
}

/** Codex's app-server keeps no record of commands in the background, and what they start hangs below that one server for all its sessions. */
export const CANT_SEE: AwaitedList["cantSee"] = ["agent_programs", "commands", "left_running"]

/** What an item says of a helper. `key`: the same word said twice is one. `seen`: only that this thread is a helper's. */
export interface HelperSaid {
  helperId: string
  key: string
  what: "began" | "ended" | "seen"
  summary: string
  /** What Codex calls it. */
  name?: string
  /** With `ended`: how. */
  how?: HelperEnd
  /** With `seen`: it runs, by what is said here. */
  runs?: true
}

const HELPER_OVER: Readonly<Record<string, HelperEnd>> = { completed: "succeeded", errored: "failed", interrupted: "stopped", notFound: "ended_unknown", shutdown: "stopped" }
const HELPER_ON = new Set(["pendingInit", "running"])

export function helpersOf(item: Record<string, unknown>): HelperSaid[] {
  if (item.type === "subAgentActivity" && typeof item.agentThreadId === "string") {
    const over = item.kind === "completed" ? "succeeded" : item.kind === "interrupted" ? "stopped" : undefined
    const name = typeof item.agentPath === "string" && item.agentPath ? item.agentPath : undefined
    return [{
      helperId: item.agentThreadId.toLowerCase(), key: `item:${String(item.id)}`, what: item.kind === "started" ? "began" : over ? "ended" : "seen",
      summary: name !== undefined ? `Sub-agent ${name}` : "A sub-agent", ...(name !== undefined ? { name } : {}), ...(over ? { how: over } : {}),
    }]
  }
  if (item.type !== "collabAgentToolCall") return []
  const ids = (Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds : []).filter((x): x is string => typeof x === "string")
  const states = Object.entries(isObject(item.agentsStates) ? item.agentsStates : {}).map(([id, s]) => [id, isObject(s) ? String(s.status) : ""] as const)
  const on = new Set(states.filter(([, s]) => HELPER_ON.has(s)).map(([id]) => id))
  // One just started runs, unless its state says otherwise.
  if (item.tool === "spawnAgent" && item.status !== "failed") for (const id of ids) if (!states.some(([x]) => x === id)) on.add(id)
  return [
    ...[...new Set([...ids, ...on])].map((id): HelperSaid => ({ helperId: id.toLowerCase(), key: `seen:${id}`, what: "seen", summary: "", ...(on.has(id) ? { runs: true } : {}) })),
    ...states.filter(([, s]) => Object.hasOwn(HELPER_OVER, s)).map(([id, s]): HelperSaid => ({ helperId: id.toLowerCase(), key: `over:${id}`, what: "ended", summary: "", how: HELPER_OVER[s]! })),
  ]
}

function cut(s: string): string {
  const one = s.replace(/\s+/g, " ").trim()
  return one.length > STEP_MAX ? `${one.slice(0, STEP_MAX - 1)}…` : one
}

/** The command without Codex's shell wrapper: `/bin/bash -lc 'rm notes.txt'` → `rm notes.txt`. */
export function unwrapCommand(command: string): string {
  const m = /^\s*(?:\/\S*\/)?(?:ba|z|da|k)?sh\s+-l?c\s+([\s\S]+)$/.exec(command)
  if (!m) return command
  let rest = m[1]!.trim()
  if (rest.length >= 2 && rest.startsWith("'") && rest.endsWith("'")) rest = rest.slice(1, -1).replace(/'\\''/g, "'")
  else if (rest.length >= 2 && rest.startsWith('"') && rest.endsWith('"')) rest = rest.slice(1, -1).replace(/\\"/g, '"')
  return rest
}

export interface Step {
  tool: string
  summary: string
}

/** A step for an item that is a use of a tool; undefined for words, thinking, plans and anything not known. */
export function stepOf(item: Record<string, unknown>): Step | undefined {
  const s = (v: unknown) => (typeof v === "string" ? v : undefined)
  switch (item.type) {
    case "commandExecution": {
      const command = s(item.command) ?? ""
      const actions = Array.isArray(item.commandActions) ? item.commandActions.filter(isObject) : []
      if (actions.length === 1) {
        const a = actions[0]!
        if (a.type === "read" && s(a.path)) return { tool: "shell", summary: cut(`Reading ${a.path}`) }
        if (a.type === "listFiles") return { tool: "shell", summary: cut(`Listing ${s(a.path) ?? "files"}`) }
        if (a.type === "search") return { tool: "shell", summary: cut(`Searching${s(a.query) ? ` for ${a.query}` : ""}${s(a.path) ? ` in ${a.path}` : ""}`) }
        if (s(a.command)) return { tool: "shell", summary: cut(`Running ${a.command}`) }
      }
      return { tool: "shell", summary: cut(`Running ${unwrapCommand(command)}`) }
    }
    case "fileChange": {
      const changes = Array.isArray(item.changes) ? item.changes.filter(isObject) : []
      const paths = changes.map((c) => s(c.path)).filter((p): p is string => !!p)
      const kinds = new Set(changes.map((c) => (isObject(c.kind) ? s(c.kind.type) : s(c.kind))))
      const verb = kinds.size === 1 && kinds.has("add") ? "Adding" : kinds.size === 1 && kinds.has("delete") ? "Removing" : "Changing"
      return { tool: "edit", summary: cut(paths.length ? `${verb} ${paths.join(", ")}` : "Changing files") }
    }
    case "mcpToolCall": {
      const server = s(item.server) ?? "an MCP server"
      const tool = s(item.tool) ?? "a tool"
      return { tool: `mcp:${server}/${tool}`, summary: cut(`Using ${tool} from ${server}`) }
    }
    case "dynamicToolCall":
      return { tool: s(item.tool) ?? "tool", summary: cut(`Using ${s(item.tool) ?? "a tool"}`) }
    case "webSearch": {
      const q = s(item.query) ?? (isObject(item.action) ? s(item.action.query) : undefined)
      return { tool: "web_search", summary: cut(q ? `Looks on the web for ${q}` : "Looks on the web") }
    }
    case "imageView":
      return { tool: "view_image", summary: cut(`Looking at ${s(item.path) ?? "a picture"}`) }
    case "imageGeneration":
      return { tool: "image_generation", summary: "Making a picture" }
    case "collabAgentToolCall":
      if (item.tool === "spawnAgent") return { tool: "helper", summary: "Starting a sub-agent" }
      return undefined
    default:
      return undefined
  }
}
