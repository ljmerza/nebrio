/**
 * What the gate says to a call for a helper, as far as the call alone decides it (DESIGN §10.30, LISTS 16, SAFETY TS-126, TS-133): the honest marker,
 * and which types of helper only read for certain. Whatever isn't certain here counts as work that has to be shut in.
 */
import { READING_TOOLS } from "../../asks/src/lists.ts"
import type { OutsideNeed } from "../../asks/src/ports.ts"
import type { HelperTypeList } from "../../conversations/src/index.ts"
import { ANY_HELPER, LOOKERS } from "../../box/src/helper-types.ts"
import { isObj, type Json } from "../../box/src/util.ts"
import { OUTSIDE_REASON_CHARS } from "../../box/src/values.ts"

/** Tools of the agent's own that change a file. With one of them a looker is no looker. */
const CHANGING_TOOLS = ["Edit", "MultiEdit", "NotebookEdit", "Write"]
/** The type of the small helper that follows a session, given with every start of Nebrio's own; else the one every Claude Code has, held by the hooks. */
export const RUNNER = "nebrio-runner"
/** One that takes the conversation so far along, which an isolated session can't. */
export const FORK = "fork"

const NEEDS: Readonly<Record<string, OutsideNeed>> = { docker: "docker", "real-folder": "real_folder", "home-network": "home_network", "sign-in": "sign_in" }
const MARKER = new RegExp(`^NOT-ISOLATED\\((${Object.keys(NEEDS).join("|")})\\): ?(\\S.{0,${OUTSIDE_REASON_CHARS - 1}})$`, "u")

/** The one honest way out: it stands whole in the first line, with one of four words, or it isn't there. */
export function markerOf(task: string): { need: OutsideNeed; reason: string } | null {
  const m = MARKER.exec((/^[^\r\n\u2028\u2029]*/.exec(task)![0]).trimEnd())
  return m ? { need: NEEDS[m[1]!]!, reason: m[2]! } : null
}

/** With it a helper hands its report over; it does nothing on the computer (LISTS 16). */
const HANDS_OVER = "SubagentHandback"
/** Whether every tool a type has is known and none can change anything. */
export function onlyReads(type: string, list: HelperTypeList): boolean {
  if (!list.known) return false
  const t = list.types.get(type)
  if (!t) return false
  if (t.tools.kind === "only") {
    const { tools } = t.tools
    if (tools.every((x) => READING_TOOLS.has(x) || x === HANDS_OVER)) return true
    return t.fromTheAgent && LOOKERS.has(type) && !tools.some((x) => CHANGING_TOOLS.includes(x))
  }
  // Said as "all but these": what is left has nobody listed, so only the agent's own lookers, and only where no tool that changes a file is among it.
  return t.tools.kind === "all_but" && t.fromTheAgent && LOOKERS.has(type) && CHANGING_TOOLS.filter((x) => x !== "MultiEdit").every((x) => (t.tools as { tools: string[] }).tools.includes(x))
}

/** The type the go-between is started as; null: the agent has none that could be named without an error. */
export function runnerIn(list: HelperTypeList): string | null {
  if (!list.known) return ANY_HELPER
  return list.types.has(RUNNER) ? RUNNER : list.types.has(ANY_HELPER) ? ANY_HELPER : null
}

const STEPS_SHOWN = 50
/** A workflow as the person reads it before a yes: its name, its steps as it names them itself, and the whole of what it runs. */
export function workflowSaid(input: Json): string {
  const script = typeof input.script === "string" ? input.script : undefined
  const meta = script === undefined ? undefined : /export\s+const\s+meta\s*=\s*\{[\s\S]*?\n\}|export\s+const\s+meta\s*=\s*\{.*\}/.exec(script)?.[0]
  const quoted = (key: string): string[] => [...(meta ?? "").matchAll(new RegExp(`\\b${key}\\s*:\\s*(?:'([^'\\n]*)'|"([^"\\n]*)")`, "g"))].map((m) => m[1] ?? m[2] ?? "")
  const name = typeof input.name === "string" ? input.name : quoted("name")[0]
  const steps = quoted("title").slice(0, STEPS_SHOWN)
  const first = `Workflow${name ? ` "${name}"` : ""}${steps.length > 0 ? `: ${steps.length} ${steps.length === 1 ? "step" : "steps"}` : ""}`
  const more = script !== undefined ? `\n\nWhat it runs:\n${script}` : typeof input.scriptPath === "string" ? `\n\nIt runs the file ${input.scriptPath}` : ""
  return [first, ...steps.map((s, i) => `${i + 1}. ${s}`)].join("\n") + more
}

/** The words a message to a helper carries. */
export function messageSaid(input: Json): string {
  const m = input.message ?? input.content ?? input.prompt
  return typeof m === "string" ? m : JSON.stringify(isObj(m) || Array.isArray(m) ? m : input)
}
