/**
 * The card and what a session does, once the contract's writer wouldn't take them: one field that doesn't pass never keeps the rest from the phone. What
 * doesn't pass goes, as little of it as will do: one entry of a list, else the field it stands in, else what holds that. What a card can't be without is
 * said in the plainest way there is (`bare`). Which parts went is given back, so that somebody can say it.
 */
import { LENGTHS } from "./limits.ts"
import { WriteError, writeEvent, type SessionActivity, type SessionSummary } from "../../codec/src/index.ts"

/** Two hundred helpers and fifty calls each wrong by itself: above that the whole field goes. */
const STEPS_MOST = 300

/** `$.session.sealed.look.findings[3].path` below `$.session`, in steps; null: it isn't about anything in there. */
function wayDown(at: string, root: string): (string | number)[] | null {
  if (!at.startsWith(`${root}.`)) return null
  return [...at.slice(root.length).matchAll(/\.([A-Za-z0-9_]+)|\[(\d+)\]/g)].map((m) => (m[1] !== undefined ? m[1] : Number(m[2])))
}
/** The value without what stands at `steps`; only what holds it is made anew, as anything may lie in the rest. Null: nothing stands there. */
function without(value: unknown, [step, ...deeper]: readonly (string | number)[]): unknown {
  if (Array.isArray(value)) {
    if (typeof step !== "number" || step >= value.length) return null
    if (deeper.length === 0) return value.toSpliced(step, 1)
    const inner = without(value[step], deeper)
    return inner === null ? null : value.with(step, inner)
  }
  if (typeof value !== "object" || value === null || step === undefined || !Object.hasOwn(value, step)) return null
  const { [step]: at, ...rest } = value as Record<string | number, unknown>
  if (deeper.length === 0) return rest
  const inner = without(at, deeper)
  return inner === null ? null : { ...value, [step]: inner }
}

export interface Passed<T> {
  value: T
  /** The fields something is gone from, by their names in the contract. */
  left: string[]
}

/** Throws the writer's own error where nothing helps. */
function passing<T extends object>(value: T, root: string, bare: Partial<T>, write: (v: T) => unknown, needs: readonly string[] = [], leans: readonly string[] = []): Passed<T> {
  const wrong = (v: T): WriteError | null => {
    try {
      write(v)
      return null
    } catch (e) {
      if (e instanceof WriteError) return e
      throw e
    }
  }
  let now = value
  let no = wrong(now)
  const left = new Set<string>()
  for (let n = 0; no !== null; n++) {
    const steps = wayDown(no.path, root)
    if (steps === null || steps.length === 0) throw no
    const top = String(steps[0])
    let next: { value: T; no: WriteError | null } | undefined
    for (let k = n < STEPS_MOST ? steps.length : 1; k > 0 && next === undefined; k--) {
      if (k === 1 && Object.hasOwn(bare, top)) break
      const some = steps.slice(0, k)
      const tried = without(now, some) as T | null
      if (tried === null) continue
      const then = wrong(tried)
      const after = then === null ? null : wayDown(then.path, root)
      // It was needed there: what is wrong now is that it isn't, so what holds it goes instead. One entry less of a list is always a step on.
      const needed = after !== null && after.length <= k && after.every((s, i) => s === some[i])
      if (!needed || typeof some.at(-1) === "number") next = { value: tried, no: then }
    }
    if (next === undefined && Object.hasOwn(bare, top) && JSON.stringify((now as Record<string, unknown>)[top]) !== JSON.stringify(bare[top as keyof T])) {
      const tried = { ...now, [top]: bare[top as keyof T] }
      next = { value: tried, no: wrong(tried) }
    }
    // Two that say different things of one matter: the plain one stands, and what leans on the other goes; at last whatever can be done without.
    if (next === undefined) for (const f of [...leans, ...Object.keys(now).filter((k) => !needs.includes(k) && !Object.hasOwn(bare, k))]) {
      if (!Object.hasOwn(now, f)) continue
      const tried = without(now, [f]) as T
      left.add(f)
      next = { value: tried, no: wrong(tried) }
      break
    }
    if (next === undefined || n > 2 * STEPS_MOST) throw no
    left.add(top)
    now = next.value
    no = next.no
  }
  return { value: now, left: [...left] }
}

const NO_NAME = "This session"
/** Without anything of what the session, its repository or its agent says. An isolated one stays one, and is never said to reach less than it does. */
export function passingSummary(s: SessionSummary): Passed<SessionSummary> {
  const bare: Partial<SessionSummary> = {
    name: { text: { text: NO_NAME, cut: true, covered: false, cleaned: false }, source: "agent" }, project: { folder: "", name: "", folderAccess: "closed" }, state: { kind: "at_rest", outcome: "done" },
    asks: [], queue: [], refusedCalls: 0, backgroundCommands: { running: 0, cantTell: 0 }, stirredAt: 0, canStop: false, agentBehind: false,
    ...(s.sealed !== undefined ? { sealed: { network: "home_network", setAside: [] } } : {}),
  }
  return passing(s, "$.session", bare, (session) => writeEvent({ type: "session_changed", seq: 1, session }), ["agent", "caution", "control", "id", "place", "provider", "shortId"], ["awaited", "menu", "turn", "workingWord"])
}
export function passingActivity(sessionId: string, a: SessionActivity): Passed<SessionActivity> {
  return passing(a, "$.activity", { helpers: [], workflows: [] }, (activity) => writeEvent({ type: "session_activity", seq: 1, sessionId, activity }))
}

/** What is said of it to every device: which parts, in a person's words. */
const PARTS: Record<string, string> = {
  name: "its name", project: "its folder", state: "what it does", asks: "a question it asks", menu: "a menu on its screen", queue: "a waiting message", sealed: "what is known of its isolation", lastWords: "its last words", pullRequests: "its pull requests",
  repo: "its repository", stop: "why it stopped", model: "its model", provider: "its provider", helpers: "one of its sub-agents", workflows: "one of its workflows", doing: "what it does", todo: "its list of tasks",
}
export function leftOutSays(name: string, left: readonly string[]): string {
  const what = [...new Set(left.map((f) => PARTS[f] ?? "a part of its card"))]
  return `Something of the session “${[...name].slice(0, LENGTHS.name).join("")}” couldn't be sent to your devices and was left out: ${what.length > 1 ? `${what.slice(0, -1).join(", ")} and ${what.at(-1)}` : what[0]}. The session itself goes on; at the computer you see all of it.`
}
