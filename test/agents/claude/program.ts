/**
 * The fake Claude Code as a program. Nothing but the launcher that `installClaude` (`fake-agent.ts`) writes starts it; its
 * settings come as the first argument, whatever a person or a server typed follows.
 */
import { spawn } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs"
import { createConnection, createServer, type Socket } from "node:net"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { writeWhole } from "../../whole.ts"
import { leaveMark } from "../../marks.ts"
import { TERMINAL_START } from "../../numbers.ts"
import { endWithCommand, waitForGates } from "../command.ts"
import { Gates } from "../gates.ts"
import type { Play } from "../play.ts"
import { leaveAnother, runScripted } from "../scripted.ts"
import { CLAUDE_VERSION, ClaudeConversation, folderName, writeJob, type PermissionMode } from "./conversation.ts"
import { greets } from "./greets.ts"
import { Hooks } from "./hooks.ts"
import * as S from "./screens.ts"
import type { HelperType } from "./running.ts"
import { ClaudeSession, type Face } from "./session.ts"
import { ClaudeTerminal, type Window } from "./terminal.ts"

export interface ClaudeSettings { folder: string; path: string }

const settings: ClaudeSettings = JSON.parse(process.argv[2])
const play: Play = JSON.parse(readFileSync(join(settings.folder, "play.json"), "utf8"))
const gates = new Gates(join(settings.folder, "gates"))
// It ends with the test that made it: its folder is gone then.
setInterval(() => existsSync(settings.folder) || process.exit(0), 250).unref()
endWithCommand()
const argv = await waitForGates(play, gates, process.argv.slice(3))
const versionFile = join(settings.folder, "version")
const version = existsSync(versionFile) ? readFileSync(versionFile, "utf8") : (play.version ?? CLAUDE_VERSION)
const config = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude")
/** `.claude.json` stands in the configuration folder when one is set, else in the home. */
const own = join(process.env.CLAUDE_CONFIG_DIR || homedir(), ".claude.json")
const cwd = realpathSync(process.cwd())
const out = (text: string) => process.stdout.write(text + "\n")
const fail = (text: string, code = 1): never => {
  process.stderr.write(text + "\n")
  process.exit(code)
}

// The job it starts beside itself is the same run, not another.
if (argv[0] !== "--fake-job") leaveMark(settings.folder, "claude", argv)

// --- the command line ------------------------------------------------------------------------------------------------

const WITH_VALUE = ["--agent", "--agents", "--append-system-prompt", "--effort", "--fallback-model", "--input-format", "--model", "-n", "--name", "--output-format", "--permission-mode", "-r", "--resume", "--session-id", "--setting-sources", "--settings"]
/** They take every word up to the next option (recorded: `--disallowedTools WebSearch WebFetch`). */
const WITH_LIST = ["--add-dir", "--allowedTools", "--disallowedTools", "--mcp-config"]
const flags = new Map<string, string | true>()
const words: string[] = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === "--") {
    words.push(...argv.slice(i + 1))
    break
  }
  if (!a.startsWith("-") || a === "-") words.push(a)
  else if (a.includes("=") && a.startsWith("--")) flags.set(a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1))
  else if (WITH_VALUE.includes(a) && i + 1 < argv.length && !((a === "--resume" || a === "-r") && argv[i + 1].startsWith("-"))) flags.set(a, argv[++i])
  else if (WITH_LIST.includes(a) && i + 1 < argv.length && !argv[i + 1].startsWith("-")) {
    flags.set(a, argv[++i])
    while (i + 1 < argv.length && !argv[i + 1].startsWith("-")) i++
  } else flags.set(a, true)
}
const text = (...names: string[]): string | undefined => {
  for (const n of names) {
    const v = flags.get(n)
    if (typeof v === "string") return v
  }
  return undefined
}
const has = (...names: string[]) => names.some((n) => flags.has(n))

/** Helpers' types besides its own: the play's, and those the command line brings. */
const types: HelperType[] = [...(play.types ?? []), ...Object.entries(JSON.parse(text("--agents") ?? "{}") as Record<string, { tools?: string[] }>).map(([name, a]) => ({ name, ...(a.tools ? { tools: a.tools } : {}) }))]

const readOwn = (): any => (existsSync(own) ? JSON.parse(readFileSync(own, "utf8")) : {})
const writeOwn = (v: unknown) => {
  mkdirSync(process.env.CLAUDE_CONFIG_DIR || homedir(), { recursive: true })
  writeWhole(own, JSON.stringify(v, null, 2))
}

function modeFrom(hooks: Hooks): PermissionMode {
  const asked = has("--dangerously-skip-permissions") ? "bypassPermissions" : (text("--permission-mode") ?? hooks.settings.map((s) => s.permissions?.defaultMode).findLast((m) => m) ?? "default")
  return (asked === "manual" ? "default" : asked) as PermissionMode
}

interface Setup { conversation: ClaudeConversation; hooks: Hooks; resumed: boolean }
function setUp(o: { entrypoint: "cli" | "sdk-cli"; job?: boolean }): Setup {
  const extra = text("--settings")
  const hooks = new Hooks({ config, cwd, version, ...(extra ? { extra } : {}) })
  const wishes = { config, cwd, version, entrypoint: o.entrypoint, ...(o.job ? { job: true } : {}), ...(text("--model") ? { model: modelId(text("--model")!) } : {}) }
  const resume = text("--resume", "-r")
  let conversation: ClaudeConversation
  if (resume) {
    // A conversation goes on in its first file, whatever folder it is picked up from.
    const at = existsSync(join(config, "projects")) ? readdirSync(join(config, "projects")).find((f) => existsSync(join(config, "projects", f, `${resume}.jsonl`))) : undefined
    if (!at) fail(`No conversation found with session ID: ${resume}`)
    const first = readFileSync(join(config, "projects", at!, `${resume}.jsonl`), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.cwd)
    const from = first && folderName(first.cwd) === at ? first.cwd : cwd
    const there = ClaudeConversation.resume({ ...wishes, cwd: from, sessionId: resume })
    conversation = has("--fork-session") ? there.fork(text("--session-id")) : there
    conversation.cwd = cwd
  } else conversation = new ClaudeConversation({ ...wishes, ...(text("--session-id") && !o.job ? { sessionId: text("--session-id")! } : {}) })
  conversation.permissionMode = modeFrom(hooks)
  return { conversation, hooks, resumed: resume !== undefined }
}
const MODELS: Record<string, [string, string]> = { opus: ["claude-opus-5-5", "Opus 5.5"], sonnet: ["claude-sonnet-5-5", "Sonnet 5.5"], haiku: ["claude-haiku-5-5", "Haiku 5.5"], fable: ["claude-fable-5-2", "Fable 5.2"], default: ["claude-opus-5-5", "Opus 5.5"] }
const modelId = (name: string) => MODELS[name.replace("[1m]", "")]?.[0] ?? name
const modelWords = (name: string) => MODELS[name.replace("[1m]", "")]?.[1] ?? name

const FACE_OF_NOBODY: Face = {
  say: () => {}, sent: () => {}, reply: () => {}, working: () => {}, putBack: () => {}, changed: () => {},
  permission: () => new Promise(() => {}), questions: () => new Promise(() => {}), plan: () => new Promise(() => {}),
}

// --- a session in a window -------------------------------------------------------------------------------------------

async function playWindow(window: Window, o: { job?: string; first?: string; attended: boolean }): Promise<{ terminal: ClaudeTerminal; session: ClaudeSession; done: Promise<void> }> {
  const { conversation, hooks, resumed } = setUp({ entrypoint: "cli", ...(o.job ? { job: true } : {}) })
  const name = text("--name", "-n")
  const terminal = new ClaudeTerminal({ window, play, version, ...(name ? { name } : {}), mayBypass: has("--dangerously-skip-permissions", "--allow-dangerously-skip-permissions") || conversation.permissionMode === "bypassPermissions" })
  if (text("--model")) terminal.modelName = modelWords(text("--model")!)
  if (text("--effort")) terminal.effort = conversation.effort = text("--effort")!
  let finish!: () => void
  const done = new Promise<void>((d) => (finish = d))
  inputFor.set(window, (data) => terminal.take(data))
  terminal.open()

  // Seen on the real one: a project's settings count for it before its trust was asked about.
  if (play.greets) await greets(hooks.settings, cwd)
  // What stands before the box, in the recorded order: a settings file it can't take, the folder's trust, the project's new servers.
  if (hooks.unknown) await terminal.anyKey((w) => S.settingsWarning(hooks.unknown!.file, `hooks: ${hooks.unknown!.event}: Invalid key in record`, w))
  if (play.trust && !o.job && readOwn().projects?.[cwd]?.hasTrustDialogAccepted !== true) {
    const home = cwd === realpathSync(homedir())
    const yes = await terminal.choose((on, w) => S.trust({ folder: cwd, look: play.trust!, on, home, ...(play.repository ? { repository: play.repository } : {}) }, w), 2)
    if (yes !== 1) {
      terminal.close()
      process.exit(1)
    }
    if (!home) {
      const v = readOwn()
      ;((v.projects ??= {})[play.repository ?? cwd] ??= {}).hasTrustDialogAccepted = true
      if (play.repository) (v.projects[cwd] ??= {}).hasTrustDialogAccepted = true
      writeOwn(v)
    }
  }
  if (play.newServers?.length) {
    const file = join(cwd, ".claude", "settings.local.json")
    const kept = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
    const decided = [...(kept.enabledMcpjsonServers ?? []), ...(kept.disabledMcpjsonServers ?? [])]
    const fresh = play.newServers.filter((n) => !decided.includes(n)).map((n) => ({ name: n, ticked: true }))
    if (fresh.length) {
      if (o.job) jobState(o.job, { state: "blocked", tempo: "blocked", needs: `approve ${fresh.length} new project MCP servers (${fresh.map((f) => f.name).join(", ")}) — attach to respond`, sessionId: conversation.sessionId })
      const n = fresh.length
      const got = await terminal.choose((on, w) => S.newServers({ servers: fresh, on }, w), n + 1, {
        keys: (k, on) => {
          if (on < n && (k.key === "enter" || (k.key === "text" && k.text === " "))) {
            fresh[on].ticked = !fresh[on].ticked
            k.key = "answer" as never // ticked, and nothing else
          }
          return undefined
        },
      })
      kept.enabledMcpjsonServers = [...(kept.enabledMcpjsonServers ?? []), ...fresh.filter((f) => got !== undefined && f.ticked).map((f) => f.name)]
      kept.disabledMcpjsonServers = [...(kept.disabledMcpjsonServers ?? []), ...fresh.filter((f) => got === undefined || !f.ticked).map((f) => f.name)]
      mkdirSync(join(cwd, ".claude"), { recursive: true })
      writeWhole(file, JSON.stringify(kept, null, 2))
    }
  }

  const session = new ClaudeSession({ conversation, play, hooks, gates, face: terminal, config, tmp: process.env.TMPDIR ?? tmpdir(), folder: settings.folder, types, version, attended: o.attended, ...(name ? { name } : {}), ...(o.job ? { job: o.job } : {}), ...(text("--effort") ? { effort: text("--effort")! } : {}) })
  terminal.session = session
  if (name && !resumed) conversation.title(name)
  const quit = async (reason: "prompt_input_exit" | "other", leaves = false) => {
    terminal.close()
    await session.end(reason, { leaves })
    finish()
  }
  terminal.onQuit = () => void quit("prompt_input_exit")
  terminal.onShell = async (command) => {
    const child = spawn("/bin/bash", ["-c", command], { cwd, stdio: ["ignore", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (d) => (stdout += d))
    child.stderr.on("data", (d) => (stderr += d))
    const code = await new Promise<number>((d) => child.on("close", (c) => d(c ?? 1)).on("error", () => d(127)))
    session.conversation.shell(command, stdout.trimEnd(), stderr.trimEnd(), code)
    terminal.say("", `! ${command}`, ...S.answered((stdout + stderr).trimEnd() || "(no output)"))
  }
  session.onCommand = (typed) => command(typed, session, terminal, quit)
  for (const signal of ["SIGHUP", "SIGTERM"] as const) process.on(signal, () => void quit("other", o.job !== undefined).then(() => process.exit(0))) // a job that is stopped leaves its commands running
  await session.started(resumed && !has("--fork-session") ? "resume" : "startup")
  terminal.draw()
  if (o.first) void session.submit(o.first)
  return { terminal, session, done }
}
const inputFor = new Map<Window, (data: string) => void>()

async function command(typed: string, s: ClaudeSession, t: ClaudeTerminal, quit: (r: "prompt_input_exit") => Promise<void>): Promise<void> {
  const [, name, args = ""] = /^\/([\w.:-]+)\s*([\s\S]*)$/.exec(typed)!
  const answer = (words: string, how: "system" | "user" = "user") => {
    if (how === "user") s.conversation.command(name, args, words)
    else s.conversation.systemCommand(name, args, words)
    t.say("", `❯ ${typed}`, ...S.answered(words))
  }
  const skill = play.skills?.find((x) => x.name === name)
  if (skill) {
    s.conversation.skill(name, args, skill.text)
    return s.submit(typed, { already: true, skill: true })
  }
  switch (name) {
    case "clear":
    case "new":
    case "reset":
      return s.clear().then(() => t.say("", "❯ /clear", "  ⎿  (no content)"))
    case "compact":
      await s.compact(args || "What was done so far.", "manual")
      return answer("Compacted")
    case "rename":
      t.name = args
      s.conversation.title(args)
      s.process.set({ name: args, nameSource: "user" })
      t.title()
      return answer(`Session renamed to: ${args}`, "system")
    case "model": {
      let pick = args
      if (!pick) {
        const models = ["default", "opus", "fable", "sonnet", "haiku"]
        const what = ["Use the default model (currently Opus 5.5) · $4/$20 per Mtok", "Opus 5.5 · Best for everyday, complex tasks · $4/$20 per Mtok", "Fable 5.2 · Most capable for your hardest and longest-running tasks · $8/$40 per Mtok", "Sonnet 5.5 · Efficient for routine tasks · $2/$10 per Mtok", "Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok ($0.50/$2.50 for prompts over 100k)"]
        let here = false
        const got = await t.choose((on, w) => S.modelsScreen({ models: models.map((m, i) => ({ name: i ? m[0].toUpperCase() + m.slice(1) : "Default (recommended)", what: what[i] })), current: 0, on }, w), models.length, { keys: (k, on) => (k.key === "text" && k.text === "s" ? ((here = true), on) : undefined) })
        if (got === undefined) return answer(`Kept model as ${t.modelName}`)
        t.modelName = modelWords(models[got])
        s.conversation.model = modelId(models[got])
        // Enter makes it the default of every new session; `s` doesn't.
        if (!here) keepSetting("model", models[got] === "default" ? undefined : models[got])
        return answer(here ? `Set model to ${t.modelName} for this session only` : `Set model to ${t.modelName}`)
      }
      if (play.asksToSwitch && modelWords(pick) !== t.modelName && (await t.choose((on, w) => S.switchModel({ to: modelWords(pick), on, footer: true }, w), 2, { digits: true })) !== 0) return answer(`Kept model as ${t.modelName}`)
      t.modelName = modelWords(pick)
      s.conversation.model = modelId(pick)
      keepSetting("model", pick)
      return answer(`Set model to ${modelWords(pick)} (${modelId(pick)})`)
    }
    case "effort":
      if (!args) {
        let here = false
        const at = S.EFFORTS.indexOf(t.effort)
        const got = await t.choose((on, w) => S.effortSlider({ on }, w), S.EFFORTS.length, {
          from: at < 0 ? 1 : at, across: true, keys: (k, on) => (k.key === "text" && k.text === "s" ? ((here = true), on) : undefined),
        })
        if (got === undefined) return answer(`Kept effort level as ${t.effort}`)
        t.effort = S.EFFORTS[got]!
        s.w.effort = s.conversation.effort = t.effort
        // Enter makes it the default of every new session; `s` doesn't.
        if (!here) keepSetting("effortLevel", t.effort)
        return answer(`Set effort level to ${t.effort} ${here ? "for this session only" : "(saved as your default for new sessions)"}`)
      }
      t.effort = args || t.effort
      s.w.effort = s.conversation.effort = t.effort
      return answer(`Set effort level to ${t.effort} (saved as your default for new sessions)`)
    case "mcp": {
      const [verb, server] = args.split(" ")
      const at = play.servers?.find((x) => x.name === server)
      if (verb) {
        if (!at) return answer(`MCP server "${server}" not found`)
        if (verb === "reconnect") return answer(at.state === "failed" ? `Couldn't reconnect to ${server}` : at.state === "sign_in" ? `${server} needs sign-in.` : `Reconnected to ${server}`)
        const off = verb === "disable"
        if ((at.state === "off") === off) return answer(`MCP server "${server}" is already ${off ? "off" : "on"}`)
        at.state = off ? "off" : "ready"
        return answer(`Turned ${off ? "off" : "on"} MCP server "${server}"`)
      }
      const servers = play.servers ?? []
      if (!servers.length) return answer("No MCP servers loaded. If you just added one, restart Claude Code…")
      for (;;) {
        const got = await t.choose((on, w) => S.mcpList({ servers, on }, w), servers.length)
        if (got === undefined) return
        const picked = servers[got]
        const options = picked.state === "off" ? ["Enable", "Back"] : [...(picked.state === "sign_in" ? ["Authenticate"] : ["Reconnect"]), "Disable in this project", "Back"]
        const what = await t.choose((on, w) => S.mcpPage({ server: picked, rows: [["Status", picked.state === "ready" ? "✔ connected" : picked.state === "failed" ? "✘ failed" : picked.state], ["Config location", picked.where]], options, on }, w), options.length)
        if (what !== undefined && options[what] === "Enable") picked.state = "ready"
        if (what !== undefined && options[what].startsWith("Disable")) picked.state = "off"
      }
    }
    case "rewind": {
      const prompts = readFileSync(s.conversation.file, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((l) => l.type === "user" && l.origin?.kind === "human" && typeof l.message.content === "string")
      const messages = prompts.map((p) => p.message.content.split("\n")[0])
      const got = await t.choose((on, w) => S.rewindList({ messages, on }, w), messages.length + 1, { from: messages.length })
      if (got === undefined || got === messages.length) return
      const what = await t.choose((on, w) => S.rewindConfirm({ message: messages[got], on }, w), 4)
      if (what !== 0) return
      s.conversation.backBefore(prompts[got].uuid)
      s.conversation.permissionMode = prompts[got].permissionMode ?? "default"
      return t.putBack(prompts[got].message.content)
    }
    case "btw": {
      const answered = play.turns?.find((x) => x.when === "/btw")?.steps.find((x) => "say" in x)
      return t.anyKey((w) => S.sideQuestion({ earlier: [], question: args, answer: answered && "say" in answered ? answered.say : "Yes." }, w))
    }
    case "rate-limit-options": {
      await t.choose((on, w) => S.limitOptions({ until: "4:30pm (America/Toronto)", on }, w), 3)
      return
    }
    case "usage": {
      const used = play.usage
      if (used) return t.anyKey((w) => S.settingsScreen(w, S.usageRows(used)))
    }
    // falls through: without anything given it shows the first page
    case "status":
    case "stats":
    case "config":
    case "cost":
      return t.anyKey((w) => S.settingsScreen(w, [`  Version: ${version}`, `  Session ID: ${s.conversation.sessionId}`, `  cwd: ${s.conversation.cwd}`, `  Model: ${t.modelName}`]))
    case "resume":
      if (args) return s.goTo(args.trim()).then(() => t.changed())
      return
    case "exit":
    case "quit":
      return quit("prompt_input_exit")
    default:
      // It leaves only a warning on the screen: nothing in the file, nothing to the model.
      return t.say("", `❯ ${typed}`, `  ⎿  Unknown command: /${name}`)
  }
}
function keepSetting(key: string, value: string | undefined): void {
  const file = join(config, "settings.json")
  const v = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
  if (value === undefined) delete v[key]
  else v[key] = value
  mkdirSync(config, { recursive: true })
  writeWhole(file, JSON.stringify(v, null, 2))
}

// --- background jobs -------------------------------------------------------------------------------------------------

const socketOf = (job: string) => join(settings.folder, `job-${job}.sock`)
const jobFile = (job: string) => join(config, "jobs", job, "state.json")
const jobState = (job: string, change: Record<string, unknown>) => writeJob(config, job, { ...(existsSync(jobFile(job)) ? JSON.parse(readFileSync(jobFile(job), "utf8")) : {}), ...change })
const jobs = (): string[] => (existsSync(join(config, "jobs")) ? readdirSync(join(config, "jobs")).filter((j) => existsSync(jobFile(j))) : [])
/** Another program's own file: it may take it away, or be writing it, right now. */
const fileOfProcess = (file: string): any => {
  for (let left = 50; left > 0; left--) {
    try {
      const text = readFileSync(file, "utf8")
      try {
        return JSON.parse(text)
      } catch {
        // half written
      }
    } catch {
      return undefined
    }
  }
}
const pidOf = (job: string): number | undefined => {
  if (!existsSync(join(config, "sessions"))) return undefined
  for (const f of readdirSync(join(config, "sessions"))) {
    const v = fileOfProcess(join(config, "sessions", f))
    if (v?.jobId !== job) continue
    try {
      process.kill(v.pid, 0)
      return v.pid
    } catch {
      return undefined
    }
  }
  return undefined
}

function launchJob(job: string, args: string[]): void {
  const log = openSync(join(settings.folder, "jobs.log"), "a", 0o600)
  spawn(process.execPath, [fileURLToPath(import.meta.url), JSON.stringify(settings), "--fake-job", job, ...args], { cwd, detached: true, stdio: ["ignore", log, log], env: process.env }).unref()
}

/** The job itself: a session without a terminal of its own, drawn for whoever is attached, at the size of who came last. */
async function runJob(job: string): Promise<void> {
  const looking = new Set<Socket>()
  // What size it has before anybody attached was never recorded: the one the server's terminals start with stands in.
  const window: Window = { ...TERMINAL_START, write: (t) => looking.forEach((s) => s.write(t)) }
  let terminal: ClaudeTerminal | undefined
  const server = createServer((s) => {
    looking.add(s)
    s.on("close", () => looking.delete(s))
    s.on("error", () => {})
    s.write("\u001b[?1049h\u001b[?1003h\u001b[?1006h\u001b[?1004h\u001b[?2004h\u001b[?25l")
    createInterface({ input: s }).on("line", (l) => {
      const m = JSON.parse(l)
      if (m.size) {
        const [cols, rows] = m.size
        // The same size again draws nothing anew, but a new window is shown the whole.
        Object.assign(window, { cols, rows })
        terminal?.title()
        terminal?.draw()
      } else inputFor.get(window)?.(m.keys)
    })
  })
  rmSync(socketOf(job), { force: true })
  server.listen(socketOf(job))
  const first = words.join(" ") || undefined
  jobState(job, { state: first ? "working" : "blocked", tempo: first ? "active" : "blocked", ...(first ? { initialPrompt: first } : { needs: "send a prompt to start" }) })
  const run = await playWindow(window, { job, attended: false, ...(first ? { first } : {}) })
  terminal = run.terminal
  const { session } = run
  jobState(job, { sessionId: session.conversation.sessionId, name: terminal.name ?? first ?? "" })
  const looked = setInterval(() => {
    const state = session.process.value.status === "waiting" ? { state: "blocked", tempo: "blocked", needs: "approve Bash" } : session.working ? { state: "working", tempo: "active" } : session.conversation.parent ? { state: "done", tempo: "active" } : undefined
    if (state && JSON.stringify(state) !== last) jobState(job, state)
    last = JSON.stringify(state)
  }, 20)
  let last = ""
  await run.done
  clearInterval(looked)
  server.close()
  process.exit(0)
}

async function attach(job: string): Promise<void> {
  if (!jobs().includes(job)) fail(`No job found with id ${job}`)
  // Attaching to one that stopped wakes it.
  if (!pidOf(job)) {
    const { sessionId } = JSON.parse(readFileSync(jobFile(job), "utf8"))
    launchJob(job, ["--resume", sessionId])
    while (!existsSync(socketOf(job)) || !pidOf(job)) await new Promise((d) => setTimeout(d, 10))
  }
  const s = createConnection(socketOf(job))
  const say = (m: unknown) => s.write(JSON.stringify(m) + "\n")
  const size = () => say({ size: [process.stdout.columns ?? 80, process.stdout.rows ?? 24] })
  s.on("connect", size)
  s.on("data", (d) => process.stdout.write(d))
  s.on("close", () => process.exit(0))
  process.stdout.on("resize", size)
  rawInput((d) => say({ keys: d }))
}

function rawInput(take: (data: string) => void): void {
  process.stdin.setRawMode?.(true)
  process.stdin.setEncoding("utf8")
  process.stdin.on("data", (d) => take(d as unknown as string))
}

// --- headless --------------------------------------------------------------------------------------------------------

async function headless(): Promise<void> {
  const format = text("--output-format") ?? "text"
  const { conversation, hooks, resumed } = setUp({ entrypoint: "sdk-cli" })
  if (play.greets) await greets(hooks.settings, cwd)
  let last = ""
  let failed: string | undefined
  let turns = 0
  const began = Date.now()
  const line = (v: Record<string, unknown>) => out(JSON.stringify({ ...v, session_id: conversation.sessionId, uuid: randomUUID() }))
  const streams = format === "stream-json"
  const kept = !has("--no-session-persistence")
  // Every line of the conversation goes out as it is written, in the stream's own spelling.
  const write = conversation.raw.bind(conversation)
  conversation.raw = (raw) => {
    if (kept) write(raw)
    for (const l of raw.split("\n").filter(Boolean).map((x) => JSON.parse(x))) {
      if (l.type === "assistant") {
        const said = l.message.content[0]
        if (said.type === "text") last = said.text
        if (l.isApiErrorMessage) failed = l.error
        if (streams) line({ type: "assistant", message: { ...l.message, stop_reason: l.isApiErrorMessage ? l.message.stop_reason : null }, parent_tool_use_id: null, ...(l.isApiErrorMessage ? { is_api_error_message: true, error: l.error, api_error_status: l.apiErrorStatus ?? null } : {}) })
      } else if (streams && l.type === "user" && l.toolUseResult !== undefined) line({ type: "user", message: l.message, parent_tool_use_id: null, timestamp: l.timestamp, tool_use_result: l.toolUseResult })
    }
  }
  const session = new ClaudeSession({ conversation, play, hooks, gates, face: FACE_OF_NOBODY, config, tmp: process.env.TMPDIR ?? tmpdir(), folder: settings.folder, types, version, attended: false })
  for (const signal of ["SIGHUP", "SIGTERM"] as const) process.on(signal, () => void session.end("other").then(() => process.exit(143)))
  await session.started(resumed ? "resume" : "startup")
  const one = async (words: string) => {
    failed = undefined
    turns++
    if (streams) line({ type: "system", subtype: "init", cwd, tools: ["Bash", "Read", "Edit", "Write"], mcp_servers: [], model: conversation.model, permissionMode: conversation.permissionMode, slash_commands: [], apiKeySource: "none", claude_code_version: version, output_style: "default", agents: ["general-purpose"], skills: [], plugins: [] })
    await session.submit(words, { promptSource: "sdk" })
    const result = { type: "result", subtype: "success", is_error: failed !== undefined, duration_ms: Date.now() - began, duration_api_ms: 1, num_turns: turns, result: last, stop_reason: failed ? "stop_sequence" : "end_turn", ...(failed ? { terminal_reason: "api_error" } : {}), total_cost_usd: 0.0433, usage: { input_tokens: 21, cache_creation_input_tokens: 5000, cache_read_input_tokens: 64_000, output_tokens: 410 }, modelUsage: {}, permission_denials: [] }
    if (format !== "text") line(result)
    else out(last)
  }
  if (text("--input-format") === "stream-json") {
    for await (const l of createInterface({ input: process.stdin })) {
      if (!l.trim()) continue
      const m = JSON.parse(l)
      if (m.type === "user") void one(typeof m.message.content === "string" ? m.message.content : m.message.content.map((b: any) => b.text ?? "").join(""))
      else if (m.type === "control_request") {
        if (m.request.subtype === "interrupt") session.interrupt()
        out(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: m.request.subtype === "initialize" ? { commands: [], models: [], agents: [], output_style: "default", available_output_styles: ["default"] } : m.request.subtype === "mcp_status" ? { mcpServers: [] } : {} } }))
      }
    }
    while (session.working) await new Promise((d) => setTimeout(d, 5))
  } else {
    let words_ = words.join(" ")
    if (!words_) for await (const d of process.stdin) words_ += d
    await one(words_)
  }
  await session.end("other")
  process.exit(failed ? 1 : 0)
}

// --- its sign-in, its update -----------------------------------------------------------------------------------------

/** The sign-in is only looked up where it is stored: a file of the fake's own in the configuration folder, never a real one's name. */
const signInFile = join(config, "fake-sign-in.json")
const signedIn = (): any => (existsSync(signInFile) ? JSON.parse(readFileSync(signInFile, "utf8")) : (play.account ?? { signedIn: true, email: "priya@quaver.example", plan: "max", endsAt: null }))
async function auth(): Promise<void> {
  const now = signedIn()
  if (words[1] === "status") {
    out(JSON.stringify(now.signedIn ? { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email: now.email ?? "priya@quaver.example", orgId: "org-made-up", orgName: "Made up", subscriptionType: now.plan ?? "max", expiresAt: now.endsAt ?? null } : { loggedIn: false, authMethod: "none", apiProvider: "firstParty" }))
    process.exit(now.signedIn ? 0 : 1)
  }
  if (words[1] === "logout") {
    mkdirSync(config, { recursive: true })
    writeWhole(signInFile, JSON.stringify({ ...now, signedIn: false }))
    out("Successfully logged out from your Anthropic account.")
    process.exit(0)
  }
  if (words[1] !== "login") fail("unknown command")
  const state = randomBytes(8).toString("hex")
  out("To sign in, open a page in the browser.")
  out(`The page: https://claude.ai/oauth/authorize?code=true&client_id=made-up&state=${state}`)
  process.stdout.write("Paste code here if prompted > ")
  process.on("SIGINT", () => process.exit(0)) // it ends as if all were well
  for await (const l of createInterface({ input: process.stdin })) {
    const typed = l.trim()
    if (!/^[^#\s]+#[^#\s]+$/.test(typed)) {
      out("Invalid code. Copy the whole of it.")
      process.stdout.write("Paste code here if prompted > ")
      continue
    }
    if (play.account?.refuses || (play.account?.code && typed.split("#")[0] !== play.account.code)) {
      out(`Login failed: ${play.account.refuses ?? "Request failed with status code 400"}`)
      process.exit(1)
    }
    mkdirSync(config, { recursive: true })
    writeWhole(signInFile, JSON.stringify({ email: "priya@quaver.example", plan: "max", endsAt: null, ...play.account, signedIn: true }))
    writeOwn({ ...readOwn(), oauthAccount: { accountUuid: randomUUID(), emailAddress: play.account?.email ?? "priya@quaver.example" } })
    out("Login successful.")
    process.exit(0)
  }
  process.exit(0)
}
async function update(): Promise<void> {
  out(`Current version: ${version}`)
  if (play.update?.until) await gates.pass(play.update.until)
  if (play.update?.to) writeWhole(versionFile, play.update.to)
  if (play.update?.leaves !== undefined) leaveAnother(settings.path, play.update.leaves)
  out(play.update?.says ?? (play.update?.to ? `Successfully updated from ${version} to version ${play.update.to}` : `Claude Code is up to date (${version})`))
  process.exit(play.update?.exitCode ?? 0)
}

// --- what was asked for ----------------------------------------------------------------------------------------------

await runScripted(play, argv, settings.folder, gates)
if (has("--version", "-v")) {
  out(`${version} (Claude Code)`)
} else if (argv[0] === "--fake-job") {
  words.shift()
  await runJob(argv[1])
} else if (words[0] === "auth") await auth()
else if (words[0] === "update") await update()
else if (words[0] === "agents" && has("--json")) {
  out(JSON.stringify(jobs().map((job) => {
    const v = JSON.parse(readFileSync(jobFile(job), "utf8"))
    const pid = pidOf(job)
    return { id: job, sessionId: v.sessionId, cwd: v.cwd, name: v.name ?? "", kind: "background", state: v.state, startedAt: v.startedAt, ...(pid ? { pid } : {}) }
  })))
} else if (words[0] === "attach") await attach(words[1])
else if (words[0] === "stop" || words[0] === "respawn" || words[0] === "rm") {
  const job = words[1]
  if (!jobs().includes(job)) fail(`No job found with id ${job}`)
  const pid = pidOf(job)
  if (pid) {
    process.kill(pid, "SIGTERM")
    while (pidOf(job)) await new Promise((d) => setTimeout(d, 10))
  }
  if (words[0] === "stop") jobState(job, { state: "stopped" })
  if (words[0] === "rm") rmSync(join(config, "jobs", job), { recursive: true })
  if (words[0] === "respawn") launchJob(job, ["--resume", JSON.parse(readFileSync(jobFile(job), "utf8")).sessionId])
  out(`${words[0]} · ${job}`)
} else if (has("--bg", "--background")) {
  if (play.trust && readOwn().projects?.[cwd]?.hasTrustDialogAccepted !== true) fail(`Workspace not trusted. Run \`claude\` in ${cwd} once and accept the trust prompt, then retry.`)
  const job = randomBytes(4).toString("hex")
  jobState(job, { state: "working", tempo: "active", cwd, startedAt: Date.now(), initialPrompt: words.join(" ") })
  launchJob(job, argv.filter((a) => a !== "--bg" && a !== "--background"))
  out(`backgrounded · ${job} · ${words.join(" ").slice(0, 40)}`)
} else if (has("-p", "--print")) await headless()
else {
  if (process.getuid?.() === 0 && has("--dangerously-skip-permissions") && process.env.IS_SANDBOX !== "1") fail("--dangerously-skip-permissions cannot be used with root/sudo privileges for security reasons")
  const window: Window = {
    get cols() {
      return process.stdout.columns ?? 80
    },
    get rows() {
      return process.stdout.rows ?? 24
    },
    write: (t) => process.stdout.write(t),
  }
  rawInput((d) => inputFor.get(window)?.(d))
  const first = words.join(" ")
  const opened = playWindow(window, { attended: true, ...(first ? { first } : {}) })
  let terminal: ClaudeTerminal | undefined
  process.stdout.on("resize", () => terminal?.draw())
  const run = await opened
  terminal = run.terminal
  await run.done
  process.exit(0)
}
