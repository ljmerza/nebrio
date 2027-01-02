/** Sessions this server started nothing of: one in somebody's own terminal, one of Claude Code's background jobs, and what Codex wrote down. */
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { card, type Bench } from "./world.ts"

let made = 0
const lines = (l: object[]): string => l.map((x) => `${JSON.stringify(x)}\n`).join("")

function conversation(w: Bench, id: string, folder: string, words: string): void {
  const common = { isSidechain: false, userType: "external", entrypoint: "cli", cwd: folder, sessionId: id, version: "2.1.345" }
  const file = path.join(w.config, "projects", folder.replace(/[^A-Za-z0-9]/g, "-"), `${id}.jsonl`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const [a, b] = [randomUUID(), randomUUID()]
  const at = (n: number) => new Date(Date.now() - 60_000 + n * 1_000).toISOString()
  fs.writeFileSync(file, lines([
    { ...common, parentUuid: null, uuid: a, timestamp: at(0), type: "user", message: { role: "user", content: words }, origin: { kind: "human" }, promptSource: "typed" },
    { ...common, parentUuid: a, uuid: b, timestamp: at(1), type: "assistant", message: { id: `msg_${b.slice(0, 8)}`, type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Done." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } },
    { ...common, parentUuid: b, uuid: randomUUID(), timestamp: at(2), type: "system", subtype: "turn_duration", durationMs: 1000 },
  ]))
}

/** A program of Claude Code's: on the computer's list, and with its own file. What runs under its number is a sleep, which ends with the test. */
function program(w: Bench, sessionId: string, argv: string[], more: object): () => void {
  const { pid } = spawn("sleep", ["60"], { stdio: "ignore" })
  w.pids.add(pid!)
  w.besides.push({ pid: pid!, start: String(pid), argv, cwd: w.folder })
  fs.mkdirSync(path.join(w.config, "sessions"), { recursive: true })
  fs.writeFileSync(path.join(w.config, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: w.folder, startedAt: Date.now() - 90_000, version: "2.1.345", kind: "interactive", entrypoint: "cli", status: "idle", updatedAt: Date.now(), ...more }))
  return () => {
    process.kill(pid!)
    w.besides.splice(w.besides.findIndex((p) => p.pid === pid), 1)
    fs.rmSync(path.join(w.config, "sessions", `${pid}.json`))
  }
}

/** It runs in a terminal the server didn't open: it can only be watched. */
export async function watched(w: Bench, words = "Sweep the yard"): Promise<string> {
  const id = randomUUID()
  conversation(w, id, w.folder, words)
  program(w, id, ["claude"], {})
  await card(w, id, (c) => c.place === "outside_terminal" && c.control === "watches")
  return id
}

/** One of Claude Code's background jobs, of an older version than the one installed. */
export async function job(w: Bench, words = "Sort the shed"): Promise<{ id: string; jobId: string; ends(): void }> {
  const id = randomUUID()
  const jobId = `job${++made}`
  conversation(w, id, w.folder, words)
  fs.mkdirSync(path.join(w.config, "jobs", jobId), { recursive: true })
  fs.writeFileSync(path.join(w.config, "jobs", jobId, "state.json"), JSON.stringify({ state: "blocked", sessionId: id, name: words }))
  const ends = program(w, id, ["claude", "--bg-pty-host"], { kind: "bg", jobId })
  await card(w, id, (c) => c.place === "background_job" && c.agentBehind)
  return {
    id, jobId,
    ends: () => {
      ends()
      fs.writeFileSync(path.join(w.config, "jobs", jobId, "state.json"), JSON.stringify({ state: "stopped", sessionId: id, name: words }))
    },
  }
}

/** What Codex writes of a session it runs. */
export async function codexSaid(w: Bench, id: string, words: string): Promise<void> {
  const at = new Date(Date.now() - 60_000).toISOString()
  const file = path.join(w.dir, "cdx", "sessions", ...at.slice(0, 10).split("-"), `rollout-${at.slice(0, 19).replaceAll(":", "-")}-${id}.jsonl`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, lines([
    { timestamp: at, type: "session_meta", payload: { id, cwd: w.folder, timestamp: at, cli_version: "0.130.0", originator: "codex_cli_rs", source: "cli" } },
    { timestamp: at, type: "event_msg", payload: { type: "user_message", message: words } },
  ]))
  await card(w, id)
}
