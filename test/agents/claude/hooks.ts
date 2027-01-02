/** Calls hooks as Claude Code does (recorded): over HTTP or as a command, from every settings file that counts. */
import { spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { request as http } from "node:http"
import { request as https } from "node:https"
import { join } from "node:path"

const DEFAULT_TIMEOUT_S = 600
/** Events with a shorter one of their own. */
const TIMEOUT_S: Record<string, number> = { UserPromptSubmit: 30, MessageDisplay: 10 }

interface Entry { type: string; url?: string; command?: string; timeout?: number; headers?: Record<string, string>; allowedEnvVars?: string[]; if?: string; onFailure?: string }
interface Group { matcher?: string; hooks: Entry[] }

export const KNOWN = ["ConfigChange", "CwdChanged", "DirectoryAdded", "Elicitation", "ElicitationResult", "FileChanged", "InstructionsLoaded", "Interrupt", "MessageDisplay", "Notification", "PermissionDenied", "PermissionRequest", "PostCompact", "PostToolBatch", "PostToolUse", "PostToolUseFailure", "PreCompact", "PreModelSwitch", "PreToolUse", "SessionEnd", "SessionStart", "Setup", "Stop", "StopFailure", "SubagentStart", "SubagentStop", "TaskCompleted", "TaskCreated", "TeammateIdle", "UserPromptExpansion", "UserPromptSubmit", "WorktreeCreate", "WorktreeRemove"]
/** `Interrupt` is new in 2.1.335; an older one doesn't know it. */
const NEW_IN: Record<string, string> = { Interrupt: "2.1.335" }

/** From this version on `onFailure: "block"` stops what the hook was asked about when it fails; an older one passes the word over. */
const BLOCKS_FROM = "2.1.295"

export const olderThan = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number))
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0)
  return false
}

export interface HookAnswer {
  event: string
  entry: Entry
  /** What it said; undefined when it failed, which counts as nothing said. */
  said?: any
  error?: string
  exitCode: number
}

/** What stops the thing asked about, whichever event it is. */
const refusal = (event: string, reason: string) => ({ decision: "block", reason, hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: reason, decision: { behavior: "deny", message: reason } } })

export class Hooks {
  readonly #groups: Record<string, Group[]> = {}
  /** The first event this version doesn't know, and the file that names it: that stops a start. */
  readonly unknown: { event: string; file: string } | undefined
  readonly settings: Record<string, any>[] = []
  readonly #version: string

  constructor(o: { config: string; cwd: string; extra?: string; version: string }) {
    this.#version = o.version
    const files = [join(o.config, "settings.json"), join(o.cwd, ".claude", "settings.json"), join(o.cwd, ".claude", "settings.local.json")].filter(existsSync)
    const read: [string, any][] = []
    for (const f of files) {
      try {
        read.push([f, JSON.parse(readFileSync(f, "utf8"))])
      } catch {
        // One that doesn't parse is passed over here; what the real one draws then isn't recorded.
      }
    }
    if (o.extra) read.push(["--settings", JSON.parse(o.extra.trimStart().startsWith("{") ? o.extra : readFileSync(o.extra, "utf8"))])
    let off = false
    for (const [file, s] of read) {
      this.settings.push(s)
      off ||= s.disableAllHooks === true
      for (const [event, groups] of Object.entries((s.hooks ?? {}) as Record<string, Group[]>)) {
        if (!KNOWN.includes(event) || (NEW_IN[event] && olderThan(o.version, NEW_IN[event]))) this.unknown ??= { event, file }
        else (this.#groups[event] ??= []).push(...groups)
      }
    }
    if (off) this.#groups = {}
  }

  /** Calls every hook of an event at once and gives what they said. `stop` closes those still open. */
  async call(event: string, on: string, body: Record<string, unknown>, stop?: AbortSignal): Promise<HookAnswer[]> {
    const answers = await Promise.all(this.#of(event, on).map((e) => this.#one(event, e, body, stop)))
    // Closed by us it has not failed.
    return answers.map((a) => (a.error === undefined || a.entry.onFailure !== "block" || stop?.aborted || olderThan(this.#version, BLOCKS_FROM) ? a : { ...a, said: refusal(event, `${on ? `${event}:${on}` : event} hook failed`) }))
  }
  has(event: string, on = ""): boolean {
    return this.#of(event, on).length > 0
  }
  #of(event: string, on: string): Entry[] {
    const matches = (m: string | undefined) => !m || m === "*" || new RegExp(`^(?:${m})$`).test(on)
    return (this.#groups[event] ?? [])
      .filter((g) => matches(g.matcher))
      .flatMap((g) => g.hooks)
      // The start of a session calls commands only.
      .filter((h) => !(event === "SessionStart" && h.type === "http") && (h.type === "http" || h.type === "command"))
  }

  #one(event: string, entry: Entry, body: unknown, stop?: AbortSignal): Promise<HookAnswer> {
    const limit = (entry.timeout ?? TIMEOUT_S[event] ?? DEFAULT_TIMEOUT_S) * 1000
    const signal = AbortSignal.any([AbortSignal.timeout(limit), ...(stop ? [stop] : [])])
    const text = JSON.stringify(body)
    const answer = (exitCode: number, out: string, error?: string): HookAnswer => {
      let said: any
      try {
        said = error === undefined && out.trim() ? JSON.parse(out) : undefined
      } catch {
        error = "the answer isn't JSON"
      }
      return { event, entry, exitCode, ...(said && typeof said === "object" ? { said } : {}), ...(error === undefined ? {} : { error }) }
    }
    if (entry.type === "http")
      return new Promise((done) => {
        const headers: Record<string, string> = { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) }
        for (const [k, v] of Object.entries(entry.headers ?? {})) headers[k] = v.replaceAll(/\$(\w+)/g, (all, n) => (entry.allowedEnvVars?.includes(n) ? (process.env[n] ?? "") : all))
        const q = (entry.url!.startsWith("https:") ? https : http)(entry.url!, { method: "POST", headers, signal, agent: false }, (r) => {
          const parts: Buffer[] = []
          r.on("data", (d) => parts.push(d))
          r.on("end", () => done(answer(r.statusCode ?? 0, Buffer.concat(parts).toString("utf8"), r.statusCode === 200 ? undefined : `HTTP ${r.statusCode}`)))
          r.on("error", (e) => done(answer(1, "", e.message)))
        })
        q.on("error", (e) => done(answer(1, "", e.message)))
        q.end(text)
      })
    return new Promise((done) => {
      const child = spawn("/bin/sh", ["-c", entry.command!], { stdio: ["pipe", "pipe", "pipe"], signal, env: { ...process.env, CLAUDECODE: "1" } })
      let out = ""
      let err = ""
      child.stdout.on("data", (d) => (out += d))
      child.stderr.on("data", (d) => (err += d))
      child.stdin.on("error", () => {})
      child.on("error", (e) => done(answer(1, "", e.message)))
      child.on("close", (code) => {
        // 2 refuses, with what stands on standard error as the reason; any other code is a failure that stops nothing.
        if (code === 2) return done({ event, entry, exitCode: 2, said: refusal(event, err.trim()) })
        done(answer(code ?? 1, out, code === 0 ? undefined : err.trim() || `exit code ${code}`))
      })
      child.stdin.end(text)
    })
  }
}
