/** What a session of the fake Claude Code set going and what still runs of it, and the types of helpers it knows. */
import { randomBytes } from "node:crypto"
import type { ListAtStop } from "../play.ts"
import type { ClaudeHelper } from "./conversation.ts"

export interface HelperType { name: string; tools?: string[] }
/** Its own ones, with the tools its list gives them; those with none said have all. */
export const OWN_TYPES: HelperType[] = [{ name: "claude" }, { name: "claude-code-guide", tools: ["Bash", "Read", "WebFetch", "WebSearch"] }, { name: "Explore", tools: ["Bash", "Glob", "Grep", "Read"] }, { name: "general-purpose" }, { name: "Plan", tools: ["Bash", "Glob", "Grep", "Read"] }, { name: "statusline-setup", tools: ["Read", "Edit"] }]
/** The short names a helper's call may give for a model; any other is an error. */
export const HELPER_MODELS: Record<string, string> = { sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5", haiku: "claude-haiku-5-5", fable: "claude-fable-5-2" }

/**
 * The list of types as it stands in the conversation, with every field that all 331 recorded ones have. Of a line was
 * recorded only `(Tools: …)`; the words before it are made up. One that somebody else made isn't the agent's own, even under such a name.
 */
export function typesListed(types: HelperType[]): Record<string, unknown> {
  const own = OWN_TYPES.filter((o) => !types.some((t) => t.name === o.name))
  const all = [...own, ...types]
  return {
    type: "agent_listing_delta", addedTypes: all.map((t) => t.name), addedLines: all.map((t) => `- ${t.name}: Made up. (Tools: ${t.tools?.join(", ") ?? "*"})`),
    builtInTypes: own.map((t) => t.name), builtInPluginTypes: [], removedTypes: [], isInitial: true, showConcurrencyNote: false,
  }
}

export const taskId = (first: "m" | "w"): string => first + randomBytes(5).toString("hex").slice(0, 8)

export interface Task {
  id: string
  kind: "local_agent" | "local_bash" | "local_workflow" | "tool_call"
  /** What a play calls it by: its description, or `server/tool`. */
  name: string
  command?: string
  /** What the hook at a stop tells of it besides its id and `running`. */
  told: Record<string, unknown> & { type: string }
  /** The helper that set it going. */
  owner?: ClaudeHelper
  /** A helper that only waits for what it set going: said to be completed, and in no list of the main turn. */
  waits?: boolean
  /** Ends what really runs. */
  stop(): void
}

export class Running {
  readonly #tasks = new Map<string, Task & { over: () => void; gone: Promise<void> }>()
  readonly #ended = new Map<string, string>()

  add(task: Task): void {
    let over!: () => void
    const gone = new Promise<void>((d) => (over = d))
    this.#tasks.set(task.id, Object.assign(task, { over, gone }))
  }
  /** It is over; false when it was already. `untold`: whoever waits for it never hears of it. */
  end(id: string, o: { untold?: boolean } = {}): boolean {
    const task = this.#tasks.get(id)
    if (!task) return false
    this.#tasks.delete(id)
    this.#ended.set(task.name, id)
    if (!o.untold) task.over()
    return true
  }
  named(name: string): Task | undefined {
    return [...this.#tasks.values()].find((t) => t.name === name)
  }
  /** The id of one that has ended. */
  ended(name: string): string | undefined {
    return this.#ended.get(name)
  }
  get all(): Task[] {
    return [...this.#tasks.values()]
  }
  of(helper: ClaudeHelper): Task[] {
    return this.all.filter((t) => t.owner === helper)
  }
  /** Until all that a helper set going has ended and it was told of it. */
  async goneOf(helper: ClaudeHelper): Promise<void> {
    await Promise.all([...this.#tasks.values()].filter((t) => t.owner === helper).map((t) => t.gone))
  }
  /** What the hook at a stop says of it, as the play wants it; nothing at all when the list is to be missing. */
  list(wish: ListAtStop = {}): { background_tasks?: Record<string, unknown>[] } {
    if (wish.missing) return {}
    return { background_tasks: this.all.filter((t) => !t.waits && !wish.without?.includes(t.name)).map((t) => ({ id: t.id, status: "running", ...t.told })) }
  }
}
