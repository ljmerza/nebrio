/**
 * Stand-ins for what the setup pages' piece gives: who reads the files and covers their secrets, who judges a change, and the last changes.
 */
import type { AgentName, Cover, Judge, Judged, PastChange, Path, PlaceOf, SetupHistory, SetupReading } from "../src/ports.ts"
import { TEXTS } from "./texts.ts"

export const FINE: Judge = () => ({ kind: "fine" })
export const COVERS_NOTHING: SetupReading = { covers: () => [], place: () => undefined }

/** Asked and answered by a test: what it was asked stays to be looked at. */
export class StandInJudge {
  readonly asked: Judged[] = []
  answer: ReturnType<Judge> = { kind: "fine" }
  readonly judge: Judge = (j) => {
    this.asked.push(structuredClone(j))
    return this.answer
  }
}

export class Kept implements SetupHistory {
  readonly all: Partial<Record<AgentName, PastChange[]>> = {}
  #of(agent: AgentName): PastChange[] {
    return (this.all[agent] ??= [])
  }
  async last(agent: AgentName) {
    return this.#of(agent).at(-1)
  }
  async add(agent: AgentName, c: PastChange) {
    this.#of(agent).push(structuredClone(c))
  }
  async dropLast(agent: AgentName) {
    this.#of(agent).pop()
  }
  async clear(agent: AgentName) {
    this.#of(agent).length = 0
  }
}

/** Covers, as the page would, every value under these names, and part of an argument that begins with `--token=`. */
const SECRET = ["env", "headers", "http_headers"]
export class StandInReader implements SetupReading {
  covers(agent: AgentName, _level: string, _file: string, text: string): Cover[] {
    const out: Cover[] = []
    const walk = (v: unknown, path: Path, secret: boolean): void => {
      if (typeof v === "string") {
        const hides = secret ? v : /^--token=(.+)$/.exec(v)?.[1]
        if (hides) out.push({ cover: `⟦hidden:${out.length + 1}⟧`, path, hides })
      } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i], secret))
      else if (typeof v === "object" && v !== null) for (const [k, x] of Object.entries(v)) walk(x, [...path, k], secret || SECRET.includes(k))
    }
    walk(TEXTS[agent === "codex" ? "toml" : "json"].read(text), [], false)
    return out
  }
  /** Rules are numbered in the order allow, ask, deny. */
  place(_agent: AgentName, _level: string, of: PlaceOf, text: string): Path | undefined {
    if (of.what === "skill") return ["skills-of-the-test", of.name]
    if (of.what === "plugin_option") return ["options-of-the-test", of.id, of.key]
    if (of.what === "everyday") return of.key === "folder_freedom" ? undefined : ["everyday-of-the-test", of.key]
    const p = TEXTS.json.read(text).permissions as Record<string, string[]> | undefined
    const all = ["allow", "ask", "deny"].flatMap((l) => (p?.[l] ?? []).map((_, i): Path => ["permissions", l, i]))
    return all[Number(of.id.replace("rl-", "")) - 1]
  }
}
