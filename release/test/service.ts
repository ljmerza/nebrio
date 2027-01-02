/**
 * A made-up build service: it reads the workflow file itself and does what stands there, each job in a folder of its own with nothing in it but what the job
 * brings. What it knows of the real one: which job waits for which and when it is passed over, matrices, conditions, artifacts (which lose the right to run),
 * secrets that only the environment `release` has, and a token that writes only where the job says so.
 */
import { spawn } from "node:child_process"
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { asksItself, evaluate, fill, type Known } from "./expressions.ts"
import { readYaml } from "./yaml.ts"

export interface Step { name?: string; run?: string; uses?: string; with?: Record<string, string | boolean>; env?: Record<string, string>; if?: string; "working-directory"?: string; "continue-on-error"?: boolean }
export interface Job {
  needs?: string | string[]
  if?: string
  "runs-on": string
  environment?: string
  permissions?: Record<string, string>
  strategy?: { matrix: { include: Record<string, string>[] } }
  "timeout-minutes"?: number
  steps: Step[]
}
export interface Workflow { on: Record<string, unknown>; permissions: Record<string, string>; env?: Record<string, string>; defaults?: unknown; concurrency?: unknown; jobs: Record<string, Job> }
export const readWorkflow = (file: string): Workflow => readYaml(readFileSync(file, "utf8")) as unknown as Workflow

export type Outcome = "failure" | "skipped" | "success"
export interface Ran { job: string; matrix: Record<string, string>; outcome: Outcome; env: Record<string, string>[]; log: string }

export interface ServiceWishes {
  workflow: Workflow
  /** A folder of this run. */
  at: string
  ref: string
  repository: string
  repositoryId: string
  sha: string
  api: string
  secrets: Record<string, string>
  tokens: { read: string; write: string }
  /** What a computer of the service brings: its PATH and what it tells its programs. */
  computer: (runsOn: string, temp: string) => Record<string, string>
  /** Jobs at once. */
  most?: number
}

const list = (v: string | string[] | undefined): string[] => (v === undefined ? [] : typeof v === "string" ? [v] : v)

/** The service's own patterns: `*`, and `{a,b}`. */
const matches = (pattern: string, name: string): boolean =>
  new RegExp(`^${pattern.replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\{([^}]*)\}/g, (_, all: string) => `(?:${all.replaceAll(",", "|")})`).replaceAll("*", "[^/]*")}$`).test(name)

/** Copies as an artifact travels: no links, no hidden files, no rights but to read. */
function carry(from: string, to: string): number {
  let n = 0
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue
    if (e.isDirectory()) n += carry(join(from, e.name), join(to, e.name))
    else if (e.isFile()) {
      mkdirSync(to, { recursive: true })
      cpSync(join(from, e.name), join(to, e.name))
      chmodSync(join(to, e.name), 0o644)
      n++
    }
  }
  return n
}

export async function runWorkflow(o: ServiceWishes): Promise<{ jobs: Ran[]; outcome: (job: string) => Outcome; log: (job: string) => string }> {
  const { jobs } = o.workflow
  const done = new Map<string, Outcome>()
  const all: Ran[] = []
  const store = join(o.at, "artifacts")
  mkdirSync(store, { recursive: true })
  const before = (job: string): string[] => [...new Set(list(jobs[job]!.needs).flatMap((n) => [n, ...before(n)]))]

  let free = o.most ?? 4
  const waiting: (() => void)[] = []
  const place = async (): Promise<void> => { if (free > 0) free--; else await new Promise<void>((d) => waiting.push(d)) }
  const leave = (): void => { const w = waiting.shift(); if (w) w(); else free++ }

  const github = { ref: o.ref, repository: o.repository, repository_id: o.repositoryId, sha: o.sha }
  const failed = (known: string[]): boolean => known.some((n) => done.get(n) === "failure")

  async function one(name: string, job: Job, matrix: Record<string, string>, n: number): Promise<Ran> {
    await place()
    const ran: Ran = { job: name, matrix, outcome: "success", env: [], log: "" }
    try {
      const at = join(o.at, `${name}-${n}`)
      const [work, temp, home] = ["work", "temp", "home"].map((d) => join(at, d)) as [string, string, string]
      for (const d of [work, temp, home]) mkdirSync(d, { recursive: true })
      const files = { path: join(at, "path"), env: join(at, "env"), output: join(at, "output") }
      for (const f of Object.values(files)) writeFileSync(f, "")
      const permissions = job.permissions ?? o.workflow.permissions
      let bad = false
      const known: Known = {
        contexts: {
          github: { ...github, token: permissions.contents === "write" ? o.tokens.write : o.tokens.read }, matrix, secrets: job.environment === "release" ? o.secrets : {}, env: o.workflow.env ?? {},
          needs: Object.fromEntries(list(job.needs).map((x) => [x, { result: done.get(x) }])),
        },
        functions: { success: () => !bad, failure: () => bad, cancelled: () => false, always: () => true },
      }
      const computer = o.computer(fill(job["runs-on"], known), temp)
      for (const step of job.steps) {
        const when = String(step.if ?? "success()").replace(/^\$\{\{|\}\}$/g, "")
        if (!(asksItself(when) || !bad) || !evaluate(when, known)) continue
        const own = Object.fromEntries([...Object.entries(o.workflow.env ?? {}), ...Object.entries(step.env ?? {})].map(([k, v]) => [k, fill(String(v), known)]))
        const env: Record<string, string> = {
          ...computer, HOME: home, RUNNER_TEMP: temp, GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted", CI: "true", GITHUB_WORKSPACE: work, GITHUB_PATH: files.path, GITHUB_ENV: files.env, GITHUB_OUTPUT: files.output,
          GITHUB_REF: o.ref, GITHUB_REPOSITORY: o.repository, GITHUB_REPOSITORY_ID: o.repositoryId, GITHUB_SHA: o.sha, GITHUB_SERVER_URL: "https://github.com", GITHUB_API_URL: o.api,
          ...Object.fromEntries(readFileSync(files.env, "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])), ...own,
        }
        env.PATH = [...readFileSync(files.path, "utf8").split("\n").filter(Boolean).reverse(), computer.PATH!].join(":")
        ran.env.push(env)
        let code: number
        if (step.uses !== undefined) code = action(step, known, work)
        else {
          const script = join(at, "step.sh")
          writeFileSync(script, fill(step.run!, known))
          code = await bash(script, join(work, step["working-directory"] ?? "."), env)
        }
        if (code !== 0 && step["continue-on-error"] !== true) {
          bad = true
          ran.outcome = "failure"
        }
      }
    } catch (e) {
      ran.outcome = "failure"
      ran.log += `\n${(e as Error).stack}`
    } finally {
      leave()
    }
    all.push(ran)
    return ran

    function bash(script: string, cwd: string, env: Record<string, string>): Promise<number> {
      ran.log += `\n$ ${readFileSync(script, "utf8").trim()}\n`
      return new Promise((d) => {
        const p = spawn("/usr/bin/bash", ["--noprofile", "--norc", "-eo", "pipefail", script], { cwd, env, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 })
        for (const s of [p.stdout, p.stderr]) s.on("data", (b: Buffer) => void (ran.log += b.toString()))
        p.on("error", (e) => void (ran.log += e.message))
        p.on("close", (code) => d(code ?? 1))
      })
    }
    function action(step: Step, k: Known, work: string): number {
      const [action = "", at = ""] = step.uses!.split("@")
      const w = Object.fromEntries(Object.entries(step.with ?? {}).map(([x, v]) => [x, typeof v === "string" ? fill(v, k) : v]))
      if (!/^[0-9a-f]{40}$/.test(at)) throw new Error(`${step.uses} is no commit`)
      if (action === "actions/upload-artifact") {
        const from = join(work, String(w.path))
        const to = join(store, String(w.name))
        if (existsSync(to)) throw new Error(`there is an artifact ${String(w.name)} already`)
        const n = existsSync(from) && lstatSync(from).isDirectory() ? carry(from, to) : 0
        ran.log += `\nuploaded ${n} files as ${String(w.name)}\n`
        return n === 0 && w["if-no-files-found"] === "error" ? 1 : 0
      }
      if (action === "actions/download-artifact") {
        if (w["merge-multiple"] !== true) throw new Error("this service only knows artifacts laid into one folder")
        for (const a of readdirSync(store).sort()) if (matches(String(w.pattern), a)) carry(join(store, a), join(work, String(w.path)))
        return 0
      }
      throw new Error(`nobody knows ${action}`)
    }
  }

  const running = new Map<string, Promise<void>>()
  const start = (name: string): Promise<void> => {
    const there = running.get(name)
    if (there) return there
    const p = (async () => {
      const job = jobs[name]!
      await Promise.all(list(job.needs).map(start))
      const known: Known = {
        contexts: { github, needs: Object.fromEntries(list(job.needs).map((x) => [x, { result: done.get(x) }])) },
        functions: { success: () => before(name).every((n) => done.get(n) === "success"), failure: () => failed(before(name)), cancelled: () => false, always: () => true },
      }
      const when = String(job.if ?? "success()").replace(/^\$\{\{|\}\}$/g, "")
      if (!(asksItself(when) || known.functions.success!()) || !evaluate(when, known)) {
        done.set(name, "skipped")
        all.push({ job: name, matrix: {}, outcome: "skipped", env: [], log: "" })
        return
      }
      const each = await Promise.all((job.strategy?.matrix.include ?? [{}]).map((m, n) => one(name, job, m, n)))
      done.set(name, each.some((r) => r.outcome === "failure") ? "failure" : "success")
    })()
    running.set(name, p)
    return p
  }
  await Promise.all(Object.keys(jobs).map(start))
  return { jobs: all, outcome: (job) => done.get(job)!, log: (job) => all.filter((r) => r.job === job).map((r) => r.log).join("\n") }
}
