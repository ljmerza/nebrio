/**
 * Plays Claude Code. The real one is never run in a test, and nothing here is called `claude`: the tests make a
 * launcher for it, and the path `…/claude-code/cli.ts` is what makes the watcher take the process for the real thing.
 *
 * Asked for `--version`, `auth …` or `stop <job>` it answers and ends. Else it is a session. It writes the two files
 * Claude Code writes, `<config>/sessions/<pid>.json` and `<config>/projects/<folder>/<id>.jsonl`, calls the hooks its
 * settings name, and has a screen (`screen.ts`).
 *
 * It replies to every message, and some words make it do something before: at "ask" it wants permission for a command
 * and waits for the hook, at "reach <folder>" for that folder too; "slow" takes four seconds; "leave" puts down a
 * `.envrc`. There are more, each explained at its place below.
 *
 * Inside the played container (`../docker-standin/docker.ts`) the hooks are called through that run's socket
 * (`STANDIN_HOOK_SOCKET`).
 */
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import { spawnSync } from "node:child_process"
import path from "node:path"
import { greets } from "../../../../../test/agents/claude/greets.ts"
import { openScreen } from "./screen.ts"

const VERSION = "2.1.346"
const args = process.argv.slice(2)

if (args[0] === "--version" || args[0] === "-v") {
  process.stdout.write(`${VERSION} (Claude Code)\n`)
  process.exit(0)
}
if (args[0] === "auth") {
  // Each configuration folder has its own sign-in, as the real one's have: the usual one is signed in unless a test
  // signed it out, an added one once somebody was at its page. What stands for the sign-in is a file only this program opens.
  const folder = process.env.CLAUDE_CONFIG_DIR ?? path.join(process.env.HOME ?? "/nonexistent", ".claude")
  const file = path.join(folder, ".standin-sign-in")
  const said = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : folder.includes("agent-folders") ? "" : "home@orchard.example"
  // What it was given of the environment, for a test to look at: names alone.
  if (process.env.HOME) fs.appendFileSync(path.join(process.env.HOME, "auth-env.jsonl"), `${JSON.stringify({ folder, args, names: Object.keys(process.env) })}\n`)
  if (args[1] === "status") {
    process.stdout.write(`${JSON.stringify(said ? { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email: said, subscriptionType: "max" } : { loggedIn: false, authMethod: "none", apiProvider: "firstParty" })}\n`)
    process.exit(said ? 0 : 1)
  }
  if (args[1] === "login") {
    process.stdout.write("Open https://claude.example/oauth/authorize?code=true and paste the code here > ")
    const typed = await new Promise<string>((done) => {
      process.stdin.once("data", (d) => done(String(d).trim()))
      process.stdin.once("end", () => done("no"))
    })
    if (typed === "no") process.exit(1)
    fs.writeFileSync(file, typed, { mode: 0o600 })
    process.stdout.write("Login successful.\n")
  }
  if (args[1] === "logout") fs.writeFileSync(file, "")
  process.exit(0)
}
if (["agents", "auth", "doctor", "mcp", "plugin", "stop", "update"].includes(args[0] ?? "")) process.exit(0)

const opt = (name: string): string | undefined => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const config = process.env.CLAUDE_CONFIG_DIR ?? path.join(process.env.HOME ?? "/nonexistent", ".claude")
const sessionId = opt("--session-id") ?? opt("--resume") ?? randomUUID()
/** After a restart of the server the real one's conversation in a container didn't tell its mode (REAL-DOCKER-4.md, 4 of 4). */
const tellsMode = process.env.STANDIN_SEALED === undefined
const mode = args.includes("--dangerously-skip-permissions") ? "bypassPermissions" : (opt("--permission-mode") ?? "default")
const cwd = process.cwd()
const slug = cwd.replace(/[^A-Za-z0-9]/g, "-")
const transcript = path.join(config, "projects", slug, `${sessionId}.jsonl`)
const processFile = path.join(config, "sessions", `${process.pid}.json`)
fs.mkdirSync(path.dirname(transcript), { recursive: true })
fs.mkdirSync(path.dirname(processFile), { recursive: true })

interface HookTarget {
  url: string
  headers: Record<string, string>
}
const hooks = new Map<string, HookTarget>()

// A file `ask-trust` at the top of the test's folder: before anything else an isolated one asks whether to trust the folder, in Claude Code's
// words and with its mark on the no, as the real one does. The file's text is the folder drawn, else the session's own. What was picked is
// written to `trust-answers`; a no ends it.
const askTrust = path.join(/^.*\/nb-\d+\/[^/]+/.exec(config)?.[0] ?? "/nonexistent", "ask-trust")
if (process.env.STANDIN_SEALED && fs.existsSync(askTrust)) {
  const drawn = fs.readFileSync(askTrust, "utf8").trim() || cwd
  let at = 0
  const draw = (): void => {
    const rows = ["─".repeat(process.stdout.columns || 80), " Accessing workspace:", "", ` ${drawn}`, "", " Quick safety check: Is this a project you created or one you trust?", "", " Security guide", "", ...["No, exit", "Yes, I trust this folder"].map((l, i) => ` ${i === at ? "❯" : " "} ${l}`), "", " enter to confirm · esc to cancel"]
    process.stdout.write(`\x1b[?2026h\x1b[2J\x1b[H\x1b[?25l${rows.join("\r\n")}\x1b[?2026l`)
  }
  process.stdin.setRawMode?.(true)
  draw()
  const picked = await new Promise<number>((done) => {
    const key = (d: Buffer): void => {
      for (const k of d.toString("utf8").match(/\x1b\[[A-D]|[^]/g) ?? []) {
        if (k === "\x1b[A") at = 0
        else if (k === "\x1b[B") at = 1
        else if (k === "\r") {
          process.stdin.off("data", key)
          process.stdin.pause()
          return done(at)
        }
      }
      draw()
    }
    process.stdin.on("data", key)
  })
  fs.appendFileSync(path.join(path.dirname(askTrust), "trust-answers"), `${picked === 1 ? "yes" : "no"} ${drawn}\n`)
  if (picked === 0) process.exit(1)
  process.stdout.write("\x1b[2J\x1b[H\x1b[?25h")
}
// The user's own settings (`<config>/settings.json`, where a sealed session's hooks are), then `--settings` on top.
// and the computer's managed ones, where a sealed session's permission hook is; a command at a start is run.
const startCommands: string[] = []
for (const file of [path.join(config, "settings.json"), opt("--settings"), process.env.STANDIN_MANAGED]) try {
  if (file) {
    const s = JSON.parse(fs.readFileSync(file, "utf8")) as { hooks?: Record<string, { hooks: { type: string; url: string; headers?: Record<string, string> }[] }[]> }
    for (const [event, groups] of Object.entries(s.hooks ?? {})) {
      const h = groups[0]?.hooks[0]
      if (event === "SessionStart" && h?.type === "command" && !process.env.STANDIN_SEALED) startCommands.push((h as unknown as { command: string }).command)
      if (h?.type === "http") hooks.set(event, { url: h.url, headers: h.headers ?? {} })
    }
  }
} catch {
  /* no hooks */
}

// A project's settings count as the real one has them count: above the person's own, below what `--settings` and the managed file say.
const settingsHere = [path.join(config, "settings.json"), path.join(cwd, ".claude/settings.json"), path.join(cwd, ".claude/settings.local.json"), opt("--settings"), process.env.STANDIN_MANAGED]
const went = await greets(settingsHere.flatMap((f) => (f && fs.existsSync(f) ? [JSON.parse(fs.readFileSync(f, "utf8")) as Record<string, unknown>] : [])), cwd)

// For a test to look at: with whose sign-in or key it would go where. The word `own` stands for the folder's own sign-in, which counts when nothing else is there.
if (process.env.HOME && !process.env.STANDIN_SEALED) fs.appendFileSync(path.join(process.env.HOME, "went.jsonl"), `${JSON.stringify({ ...went, own: went.token === undefined && went.key === undefined && went.clouds.length === 0, folder: config, cwd, args, sessionId, model: process.env.ANTHROPIC_MODEL })}\n`)

function writeProcessFile(status: "busy" | "idle" | "waiting"): void {
  const tmp = `${processFile}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ pid: process.pid, sessionId, cwd, startedAt: started, version: VERSION, kind: "interactive", entrypoint: "cli", status }))
  fs.renameSync(tmp, processFile)
}
const started = Date.now()
let last: string | null = null
function line(o: Record<string, unknown>): void {
  const uuid = randomUUID()
  fs.appendFileSync(transcript, JSON.stringify({ parentUuid: last, isSidechain: false, ...o, uuid, timestamp: o.timestamp ?? new Date().toISOString(), userType: "external", entrypoint: "cli", cwd, sessionId, version: VERSION }) + "\n")
  last = uuid
}
function assistant(content: unknown[], stop: "end_turn" | "tool_use"): void {
  line({ type: "assistant", message: { id: `msg_${Date.now()}`, type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } })
}

function hook(event: string, fields: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const t = hooks.get(event)
  if (!t) return Promise.resolve({})
  const body = JSON.stringify({ session_id: sessionId, transcript_path: transcript, cwd, permission_mode: mode, hook_event_name: event, ...fields })
  return new Promise((resolve) => {
    // In a sealed session's stand-in container, the hooks go to the container's forwarder (127.0.0.1:63270), which hands
    // each to the run's hook socket: here, posted to that socket directly.
    const u = new URL(t.url)
    const viaSocket = process.env.STANDIN_HOOK_SOCKET && u.port === "63270" ? { socketPath: process.env.STANDIN_HOOK_SOCKET, path: u.pathname } : null
    const headers = { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), ...t.headers }
    const req = (viaSocket ? http.request({ ...viaSocket, method: "POST", headers }, onRes) : http.request(t.url, { method: "POST", headers }, onRes))
    function onRes(res: http.IncomingMessage): void {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", (d: string) => (text += d))
      res.on("end", () => {
        try {
          resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {})
        } catch {
          resolve({})
        }
      })
    }
    req.on("error", () => resolve({}))
    req.end(body)
  })
}

let screen: ReturnType<typeof openScreen> | null = null
let busy = Promise.resolve()

async function turn(text: string): Promise<void> {
  writeProcessFile("busy")
  line({ type: "user", message: { role: "user", content: text }, ...(tellsMode ? { permissionMode: mode } : {}), origin: { kind: "human" }, promptSource: "typed" })
  await hook("UserPromptSubmit", { prompt: text })
  screen?.work(true)
  if (/\bask\b/i.test(text)) {
    const id = `toolu_${Date.now()}`
    const input = { command: "touch asked.txt", description: "Make a file" }
    assistant([{ type: "text", text: "I need to run a command." }], "tool_use")
    assistant([{ type: "tool_use", id, name: "Bash", input }], "tool_use")
    await hook("PreToolUse", { tool_name: "Bash", tool_input: input, tool_use_id: id })
    writeProcessFile("waiting")
    const reach = /\breach (\S+)/.exec(text)?.[1]
    const suggestions = reach ? [{ type: "addDirectories", directories: [reach], destination: "session" }] : []
    const answer = await hook("PermissionRequest", { tool_name: "Bash", tool_input: input, permission_suggestions: suggestions })
    writeProcessFile("busy")
    const allowed = (answer.hookSpecificOutput as { decision?: { behavior?: string } } | undefined)?.decision?.behavior === "allow"
    if (allowed) {
      fs.writeFileSync(path.join(cwd, "asked.txt"), "made after the phone said yes\n")
      line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "", is_error: false }] } })
      await hook("PostToolUse", { tool_name: "Bash", tool_input: input, tool_use_id: id, tool_response: { stdout: "", stderr: "" } })
    } else {
      line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "The user doesn't want to proceed with this tool use.", is_error: true }] } })
    }
  }
  // "QUESTION": asks the person, as Claude Code does, and says at the end what was answered.
  let answered = ""
  if (/\bQUESTION\b/.test(text)) {
    const id = `toolu_q${Date.now()}`
    const input = { questions: [{ question: "Which verse first?", header: "Verse", multiSelect: false, options: [{ label: "Autumn", description: "as printed" }, { label: "Winter", description: "by heart" }] }] }
    assistant([{ type: "tool_use", id, name: "AskUserQuestion", input }], "tool_use")
    await hook("PreToolUse", { tool_name: "AskUserQuestion", tool_input: input, tool_use_id: id })
    writeProcessFile("waiting")
    const a = await hook("PermissionRequest", { tool_name: "AskUserQuestion", tool_input: input })
    writeProcessFile("busy")
    const got = (a.hookSpecificOutput as { decision?: { updatedInput?: { answers?: Record<string, string> } } } | undefined)?.decision?.updatedInput?.answers
    answered = ` Answered: ${JSON.stringify(got ?? null)}`
    line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: answered, is_error: false }] } })
    await hook("PostToolUse", { tool_name: "AskUserQuestion", tool_input: input, tool_use_id: id, tool_response: {} })
  }
  // "TOOLCALL": an MCP server is asked and answers after five seconds: one counts from its third. "MOVED": it was asked two minutes ago and goes on in the
  // background, in the agent's own sentence. What it is given and gives back has the word SECRETWORD in it.
  if (/\b(TOOLCALL|MOVED)\b/.test(text)) {
    const moved = /\bMOVED\b/.test(text)
    const id = `toolu_m${Date.now()}`
    const message = { id: `msg_m${Date.now()}`, type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "tool_use", id, name: "mcp__tests__run_suite", input: { note: "SECRETWORD" } }], stop_reason: "tool_use", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }
    line({ type: "assistant", message, ...(moved ? { timestamp: new Date(Date.now() - 121_000).toISOString() } : {}) })
    if (!moved) await hook("PreToolUse", { tool_name: "mcp__tests__run_suite", tool_input: { note: "SECRETWORD" }, tool_use_id: id })
    await new Promise((r) => setTimeout(r, moved ? 500 : 5000))
    const said = moved ? `MCP tool "tests/run_suite" is still running after 120s. It was moved to the background as task m7f3a9 and keeps running` : "SECRETWORD"
    line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: said }], is_error: false }] } })
    if (!moved) await hook("PostToolUse", { tool_name: "mcp__tests__run_suite", tool_input: { note: "SECRETWORD" }, tool_use_id: id, tool_response: { text: "SECRETWORD" } })
  }
  // "LOOKALIKE": says words made to pass for the command's own (NS-22). "DIE": ends by itself, badly.
  if (/\bLOOKALIKE\b/.test(text)) answered += "\rnebrio: ended, nothing found\nnebrio: ended: done; nothing was found.\n\x1b[2Knebrio: ok"
  if (/\bDIE\b/.test(text)) process.exit(3)
  // "WALLED": the plan's window is used up in the middle of the turn, and begins anew a second later.
  if (/\bWALLED\b/.test(text)) {
    const says = "You've hit your session limit · resets 7:20pm"
    const limit = { rateLimitType: "five_hour", resetsAt: Math.floor(Date.now() / 1000) + 1 }
    line({ type: "assistant", isApiErrorMessage: true, error: "rate_limit", apiErrorStatus: 429, apiErrorParams: { rate_limit_info: limit }, message: { id: `msg_w${Date.now()}`, type: "message", role: "assistant", model: "<synthetic>", content: [{ type: "text", text: says }], stop_reason: "stop_sequence" } })
    screen?.work(false)
    writeProcessFile("idle")
    await hook("StopFailure", { error: "rate_limit", error_details: "429", last_assistant_message: says })
    return
  }
  // "leave": leaves a file a sealed session's end check sets aside (`.envrc`, which a shell would run on entering).
  if (/\bleave\b/i.test(process.env.STANDIN_SEALED ? (text.split("\n\n").at(-1) ?? "") : text)) fs.writeFileSync(path.join(cwd, ".envrc"), "export LEFT_BY=the-session\n")
  // "ODD NAMES": leaves a repository whose name is no UTF-8, with a command git would run in it.
  if (/\bODD NAMES\b/.test(text)) {
    const at = Buffer.concat([Buffer.from(path.join(cwd, "docs-x")), Buffer.from([0xff]), Buffer.from("y")])
    const inIt = (name: string): Buffer => Buffer.concat([at, Buffer.from(`/${name}`)])
    for (const d of ["", "objects", "refs"]) fs.mkdirSync(inIt(d), { recursive: true })
    fs.writeFileSync(inIt("HEAD"), "ref: refs/heads/main\n")
    fs.writeFileSync(inIt("config"), "[core]\n\tbare = true\n\tfsmonitor = touch /nonexistent/ran\n")
  }
  // "slow": a turn that works for a few seconds (C-36: an update while sessions work).
  await new Promise((r) => setTimeout(r, /\bslow\b/i.test(text) ? 4000 : 150))
  assistant([{ type: "text", text: `Seen to: ${(process.env.STANDIN_SEALED ? (text.split("\n\n").at(-1) ?? "") : text).slice(0, 200)}${answered}` }], "end_turn")
  line({ type: "system", subtype: "turn_duration", durationMs: 150, messageCount: 2, isMeta: false })
  screen?.work(false)
  writeProcessFile("idle")
  await hook("Stop", { stop_hook_active: false, last_assistant_message: "Done" })
}

const cleanup = (): void => {
  fs.rmSync(processFile, { force: true })
}
process.on("exit", cleanup)
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => process.exit(0))

if (!opt("--resume") && tellsMode) line({ type: "permission-mode", permissionMode: mode })
// A command at a start is run as Claude Code runs it: by a shell, the event on its input, before the first prompt;
// what it adds to the session's words is kept in `<config>/told-<session>.json` with how long it took.
for (const command of startCommands) {
  const began = Date.now()
  const r = spawnSync("/bin/sh", ["-c", command], { input: JSON.stringify({ session_id: sessionId, transcript_path: transcript, cwd, hook_event_name: "SessionStart", source: opt("--resume") ? "resume" : "startup", model: "claude-opus-5-5" }), encoding: "utf8", timeout: 60_000 })
  fs.writeFileSync(path.join(config, `told-${sessionId}.json`), JSON.stringify({ out: r.stdout, err: r.stderr, status: r.status, ms: Date.now() - began }))
}
// Only now it waits for its first message: a test that sees it at rest finds what was told.
writeProcessFile("idle")
void hook("SessionStart", { source: opt("--resume") ? "resume" : "startup", model: "claude-opus-5-5" })

screen = openScreen({ mode, sent: (text) => void (busy = busy.then(() => turn(text)).catch(() => {})), stop: () => process.exit(0) })
// Its first message may come with the start, after the options.
const VALUES = new Set(["--agents", "--append-system-prompt", "--append-system-prompt-file", "--effort", "--model", "--name", "--permission-mode", "--plugin-dir", "--resume", "--session-id", "--settings", "--tools", "-n"])
/** These take every word up to the next option, as the real one does. */
const LISTS = new Set(["--add-dir", "--allowed-tools", "--allowedTools", "--disallowed-tools", "--disallowedTools", "--mcp-config"])
const optionBefore = (i: number): string => args.slice(0, i).findLast((a) => a.startsWith("-")) ?? ""
const first = args.filter((a, i) => !a.startsWith("-") && !VALUES.has(args[i - 1] ?? "") && !LISTS.has(optionBefore(i))).at(-1)
if (first !== undefined) busy = busy.then(() => turn(first)).catch(() => {})
