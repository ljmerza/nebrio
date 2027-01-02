/** Reads the recipe as the builder would, as far as these files need it: a Dockerfile, its list of what the build may see, and Compose's files. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

export interface Step { word: string; /** `--name=value`, in their order. */ flags: string[]; text: string; line: number }
export interface Stage { from: string; name: string; steps: Step[] }
export interface Recipe { /** ARG before the first FROM. */ words: Record<string, string>; stages: Stage[] }

export function readDockerfile(text: string): Recipe {
  const steps: Step[] = []
  const lines = text.split("\n")
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.trim() || lines[i]!.trimStart().startsWith("#")) continue
    const line = i + 1
    let whole = lines[i]!
    while (whole.endsWith("\\")) {
      const next = lines[++i]
      if (next === undefined) throw new Error(`line ${line}: goes on after the end`)
      if (!next.trimStart().startsWith("#")) whole = `${whole.slice(0, -1)}${next.trim()}`
      else whole += "\\"
    }
    const m = /^([A-Z]+)\s+(.*)$/.exec(whole.trim())
    if (!m) throw new Error(`line ${line}: no instruction`)
    let rest = m[2]!
    const flags: string[] = []
    for (let f; (f = /^--[a-z-]+(?:=\S+)?\s+/.exec(rest)); rest = rest.slice(f[0].length)) flags.push(f[0].trim())
    steps.push({ word: m[1]!, flags, text: rest, line })
  }
  const recipe: Recipe = { words: {}, stages: [] }
  for (const s of steps) {
    const stage = recipe.stages.at(-1)
    if (s.word === "FROM") {
      const [from, as, name] = s.text.split(/\s+/)
      if (as !== undefined && as.toUpperCase() !== "AS") throw new Error(`line ${s.line}: FROM`)
      recipe.stages.push({ from: from!, name: name ?? "", steps: [] })
    } else if (stage) stage.steps.push(s)
    else if (s.word === "ARG") recipe.words[s.text.split("=")[0]!] = s.text.split("=").slice(1).join("=").replace(/^"|"$/g, "")
    else throw new Error(`line ${s.line}: ${s.word} before FROM`)
  }
  return recipe
}

/** The stages a step takes something out of: `COPY --from=…`, `RUN --mount=…,from=…`. */
export const broughtFrom = (s: Step): string[] => s.flags.flatMap((f) => /^--from=(.+)$/.exec(f)?.[1] ?? /^--mount=(?:.*,)?from=([^,]+)/.exec(f)?.[1] ?? [])

/** What makes a stage: its own steps, after those of the stages it goes on from. */
export function linesFor(r: Recipe, stage: Stage): Step[] {
  const under = r.stages.findLast((s, i) => s.name === stage.from && i < r.stages.indexOf(stage))
  return [...(under ? linesFor(r, under) : []), ...stage.steps]
}

/** The stages a build with these words goes through, the last first; a stage that isn't there is an image from outside. */
export function followed(r: Recipe, words: Record<string, string> = {}): { stages: Stage[]; outside: string[] } {
  const w = { ...r.words, ...words }
  const filled = (s: string): string => s.replace(/\$\{([A-Z_]+)\}/g, (_, n: string) => w[n] ?? "")
  const stages: Stage[] = []
  const outside = new Set<string>()
  const go = (name: string, at: number): void => {
    const i = r.stages.findLastIndex((s, n) => n < at && s.name === name)
    if (i < 0) return void outside.add(name)
    visit(i)
  }
  const visit = (i: number): void => {
    const s = r.stages[i]!
    if (stages.includes(s)) return
    stages.push(s)
    go(filled(s.from), i)
    for (const c of s.steps) for (const name of broughtFrom(c)) go(name, i)
  }
  visit(r.stages.length - 1)
  return { stages, outside: [...outside] }
}

/** Whether the build sees a file: the last line of the list that fits it, or a folder it lies in, decides. */
export function sees(ignore: string): (file: string) => boolean {
  const rules = ignore.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => {
    const not = l.startsWith("!")
    const p = (not ? l.slice(1) : l).split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")
    return { not, fits: new RegExp(`^${p}(?:/|$)`) }
  })
  return (file) => {
    let seen = true
    for (const r of rules) if (r.fits.test(file)) seen = r.not
    return seen
  }
}

/** Every file under a folder that the build sees, by its path from there. `node_modules` and `scratch` are never looked into. */
export function seenIn(root: string, sees: (file: string) => boolean): string[] {
  const out: string[] = []
  const look = (at: string): void => {
    for (const n of readdirSync(path.join(root, at))) {
      if (n === "node_modules" || n === "scratch") continue
      const p = at ? `${at}/${n}` : n
      if (statSync(path.join(root, p)).isDirectory()) look(p)
      else if (sees(p)) out.push(p)
    }
  }
  if (existsSync(root)) look("")
  return out.sort()
}

export type Yaml = string | Yaml[] | { [k: string]: Yaml }
/** The part of YAML the Compose files are written in: maps, lists, words, words in quotes, `[a, b]`. Anything else is an error. */
export function readYaml(text: string): Yaml {
  const lines = text.split("\n").map((l) => ({ at: l.length - l.trimStart().length, text: l.trim() })).filter((l) => l.text && !l.text.startsWith("#"))
  const word = (s: string): Yaml => {
    if (s.startsWith("[") && s.endsWith("]")) return s.slice(1, -1).split(",").map((x) => word(x.trim()))
    const q = /^"([^"\\]*)"$/.exec(s)
    if (q) return q[1]!
    if (/^["'&*!|>{%@`]/.test(s) || / #/.test(s)) throw new Error(`not read: ${s}`)
    return s
  }
  let i = 0
  const block = (at: number): Yaml => {
    if (lines[i]!.text.startsWith("- ")) {
      const list: Yaml[] = []
      while (i < lines.length && lines[i]!.at === at && lines[i]!.text.startsWith("- ")) list.push(word(lines[i++]!.text.slice(2)))
      return list
    }
    const map: { [k: string]: Yaml } = {}
    while (i < lines.length && lines[i]!.at === at) {
      const m = /^([A-Za-z0-9_-]+):(?:\s+(.*))?$/.exec(lines[i]!.text)
      if (!m || Object.hasOwn(map, m[1]!)) throw new Error(`not read: ${lines[i]!.text}`)
      i++
      map[m[1]!] = m[2] !== undefined ? word(m[2]) : i < lines.length && lines[i]!.at > at ? block(lines[i]!.at) : ""
    }
    return map
  }
  const all = block(0)
  if (i < lines.length) throw new Error(`not read: ${lines[i]!.text}`)
  return all
}
export const read = (file: string): string => readFileSync(file, "utf8")
