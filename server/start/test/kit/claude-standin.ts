/**
 * A made-up Claude Code: never the real one. It runs under a real berth in a real pseudo-terminal, takes Claude Code's arguments, keeps
 * `<config>/sessions/<pid>.json` and a conversation file as the real one does, and draws its
 * screens closely enough for the real screen reader: the box and mode line, the trust question, the model picker, the
 * effort slider, "Switch model?", `/rewind`'s list and chooser, the `/btw` panel and `/mcp`'s list. It answers `/clear`, `/model`, `/effort`,
 * `/mcp reconnect`, Shift+Tab and Esc; and, without a terminal, `stop <job>` and `--bg --resume <id>`.
 *
 * The person's default for new sessions is `<config>/settings.json`. As the real one does, Enter in the picker or on the slider, `/model <name>`
 * and `/effort <level>` save the choice there, which is reported as `defaultChanged`; `s`, `--model` and `--effort` are this session's only. A world
 * fails any test whose stand-in reported it.
 *
 * It is steered by variables:
 * CLAUDE_CONFIG_DIR its folder, else STANDIN_USUAL. STANDIN_CONTROL a socket the test listens on: JSON lines both ways (see `command` and `report`).
 * STANDIN_TRUST "1" asks to trust a folder not trusted yet, "repo" with the words for a repository around it; STANDIN_TRUST_IN only with that config
 * folder. STANDIN_START_MS draws nothing until then. STANDIN_DIE_AT_START ends at once. STANDIN_SIGNIN, STANDIN_SIGNIN_IN, or a file `signed-out` in
 * its folder: a sign-in screen. STANDIN_NEW_SERVERS asks about the project's MCP servers. STANDIN_SERVERS the list for `/mcp`, as JSON;
 * "silent" shows none.
 * STANDIN_NO_FORK can't read another account's conversation file. STANDIN_FORK_ID "1": `--resume` goes on under a new id.
 * STANDIN_SWITCH_ASKS asks before another model once something was answered. STANDIN_EFFORT_DEFAULTS the effort each model marks `(default)`, as JSON.
 * STANDIN_DEFAULT_MODEL the standard model. STANDIN_PICKER_NO_SESSION offers no `s`; STANDIN_S_SAVES `s` saves the default all the same;
 * STANDIN_PICKER_SLIPS the cursor slips back up. STANDIN_BTW_MS the answer to a side question, -1 never. STANDIN_NO_REPLY never answers by itself.
 * STANDIN_JOB_FAILS one of its own commands (`stop`, `bg`) fails. STANDIN_RECONNECT finds the test again after its server started anew.
 */
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { randomUUID } from "node:crypto"

const ESC = "\x1b"
const NBSP = " "
const argv = process.argv.slice(2)
const arg = (name: string): string | undefined => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const config = process.env.CLAUDE_CONFIG_DIR ?? process.env.STANDIN_USUAL ?? path.join(process.cwd(), ".standin-config")
const cwd = process.cwd()

type Mode = "acceptEdits" | "auto" | "bypassPermissions" | "default" | "dontAsk" | "plan"
const MODE_LINE: Record<Mode, string> = {
  default: "⏸ manual mode on", acceptEdits: "⏵⏵ accept edits on", plan: "⏸ plan mode on", auto: "⏵⏵ auto mode on",
  bypassPermissions: "⏵⏵ bypass permissions on", dontAsk: "⏵⏵ don't ask on",
}
const startMode = (arg("--permission-mode") ?? "default") as Mode
/** Shift+Tab's round as measured (terminal §6.3): bypass stands before auto, and only where the start allowed it. */
const mayBypass = startMode === "bypassPermissions" || argv.includes("--allow-dangerously-skip-permissions") || process.env.STANDIN_MAY_BYPASS === "1"
const ROUND: Mode[] = ["default", "acceptEdits", "plan", ...(mayBypass ? (["bypassPermissions"] as Mode[]) : []), "auto"]
const MODELS = [
  { label: "Default (recommended)", id: "claude-opus-5-5", name: "Opus 5.5" },
  { label: "Opus", id: "claude-opus-5-5", name: "Opus 5.5" },
  { label: "Fable", id: "claude-fable-5-2", name: "Fable 5.2" },
  { label: "Sonnet", id: "claude-sonnet-5-5", name: "Sonnet 5.5" },
  { label: "Haiku", id: "claude-haiku-5-5", name: "Haiku 5.5" },
]
const EFFORTS = ["low", "medium", "high", "xhigh", "max"]
/** What each row says in the second column, shortened to fit a test's window. */
const MODEL_SAYS: Record<string, string> = {
  "Default (recommended)": "Use the default model (currently Opus 5.5)", Opus: "Opus 5.5 · For complex work", Fable: "Fable 5.2 · For your toughest challenges",
  Sonnet: "Sonnet 5.5 · Most efficient for simpler tasks", Haiku: "Haiku 5.5 · Fastest for quick answers",
}

/** Where it would go, and with what. */
const went = () => ({ base: process.env.ANTHROPIC_BASE_URL, token: process.env.ANTHROPIC_AUTH_TOKEN, key: process.env.ANTHROPIC_API_KEY })

// The person's own settings: the default for new sessions.
function personSettings(): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(path.join(config, "settings.json"), "utf8"))
  } catch {
    return {}
  }
}
function saveDefault(field: "effortLevel" | "model", value: string): void {
  fs.mkdirSync(config, { recursive: true })
  fs.writeFileSync(path.join(config, "settings.json"), JSON.stringify({ ...personSettings(), [field]: value }, null, 2))
  report({ defaultChanged: { [field]: value } })
}
/** The effort Claude Code marks `(default)` for a model (recorded: medium for most). */
function effortDefault(model: string): string {
  const table = JSON.parse(process.env.STANDIN_EFFORT_DEFAULTS ?? "{}") as Record<string, string>
  const m = model === "default" ? "opus" : model
  return table[m] ?? "medium"
}
function modelEntry(name: string): (typeof MODELS)[number] | undefined {
  const n = name.toLowerCase()
  return n === "default" ? MODELS[0] : MODELS.find((m) => m.label.toLowerCase() === n || m.id === n)
}
const modelWord = (m: (typeof MODELS)[number]): string => (m.label.toLowerCase().startsWith("default") ? "default" : m.label.toLowerCase())

type Dialog =
  | { kind: "trust"; cursor: number }
  | { kind: "signin" }
  | { kind: "new_servers"; cursor: number }
  | { kind: "model"; cursor: number; effort: number }
  | { kind: "effort"; at: number }
  | { kind: "switch"; cursor: number; what: "effort" | "model"; to: string; then: () => void; kept: string }
  | { kind: "rewind"; cursor: number }
  | { kind: "restore"; cursor: number; message: number }
  | { kind: "btw"; question: string; answer?: string }
  | { kind: "mcp"; at: number; page?: "server" | "tools"; row: number }
  | { kind: "permission"; cursor: number }

type StandInServer = { name: string; mark: string; rest?: string; heading: string; reconnect?: string; tools?: [string, string?][] }
const servers = JSON.parse(process.env.STANDIN_SERVERS === "silent" ? "[]" : process.env.STANDIN_SERVERS ?? "[]") as StandInServer[]
const TOOLS_SHOWN = 5
const pageOptions = (s: StandInServer | undefined): string[] => [...(s?.tools?.length ? ["View tools"] : []), "Reconnect", "Disable in this project", "Back"]

const S = {
  sessionId: (arg("--resume") ? (argv.includes("--fork-session") ? arg("--session-id") ?? randomUUID() : process.env.STANDIN_FORK_ID === "1" ? randomUUID() : arg("--resume")!) : arg("--session-id") ?? randomUUID()).toLowerCase(),
  mode: startMode,
  // `--model` and `--effort` are this session's only; without them, the person's default.
  model: arg("--model") ?? (typeof personSettings().model === "string" ? (personSettings().model as string) : "default"),
  effort: arg("--effort") ?? (typeof personSettings().effortLevel === "string" ? (personSettings().effortLevel as string) : ""),
  box: "",
  working: false,
  workStarted: 0,
  history: [] as string[],
  /** The person's messages in this conversation, oldest first. */
  messages: [] as string[],
  dialog: null as Dialog | null,
  ready: false,
  lastUuid: null as string | null,
  replied: false,
  /** The model it runs on, by its full id. */
  runs: "",
}
const STANDARD = process.env.STANDIN_DEFAULT_MODEL ?? "claude-opus-5-5"
const fullId = (word: string): string => (word === "default" ? STANDARD : MODELS.find((m) => modelWord(m) === word)?.id ?? word)
S.runs = fullId(S.model)
function wroteModel(name: string, standard: boolean, tail = ""): void {
  writeLine({ type: "system", subtype: "local_command", content: `<local-command-stdout>Set model to ${name}${standard ? " (default)" : ""}${tail}</local-command-stdout>`, level: "info", isMeta: false })
}

// ---------------------------------------------------------------------------------------------------------------------
// Files

function slug(dir: string): string {
  return dir.replace(/[^A-Za-z0-9]/g, "-")
}
function conversationFile(): string {
  return path.join(config, "projects", slug(cwd), `${S.sessionId}.jsonl`)
}
function writeLine(o: Record<string, unknown>): void {
  const uuid = randomUUID()
  const line = { parentUuid: S.lastUuid, isSidechain: false, ...o, uuid, timestamp: new Date().toISOString(), userType: "external", entrypoint: "cli", cwd, sessionId: S.sessionId, version: "2.1.345" }
  S.lastUuid = uuid
  fs.mkdirSync(path.dirname(conversationFile()), { recursive: true })
  fs.appendFileSync(conversationFile(), JSON.stringify(line) + "\n")
}
function readHistory(): void {
  try {
    for (const l of fs.readFileSync(conversationFile(), "utf8").split("\n")) {
      if (!l.trim()) continue
      const o = JSON.parse(l)
      S.lastUuid = o.uuid ?? S.lastUuid
      if (o.type === "user" && typeof o.message?.content === "string") {
        S.messages.push(o.message.content)
        S.history.push(`❯ ${o.message.content}`)
      }
      if (o.type === "assistant" && o.message?.model && !arg("--model")) S.runs = o.message.model
    }
  } catch {
    /* a new conversation */
  }
}
function processFile(): string {
  return path.join(config, "sessions", `${process.pid}.json`)
}
function writeProcessFile(): void {
  fs.mkdirSync(path.dirname(processFile()), { recursive: true })
  const o = { pid: process.pid, sessionId: S.sessionId, cwd, startedAt: Date.now() - Math.round(process.uptime() * 1000), version: "2.1.345", kind: "interactive", entrypoint: "cli", status: S.working ? "busy" : "idle", updatedAt: Date.now() }
  fs.writeFileSync(processFile() + ".tmp", JSON.stringify(o))
  fs.renameSync(processFile() + ".tmp", processFile())
}
function trustedFolders(): string[] {
  try {
    return JSON.parse(fs.readFileSync(path.join(config, "trusted.json"), "utf8"))
  } catch {
    return []
  }
}
function exit(code: number): never {
  try {
    fs.unlinkSync(processFile())
  } catch {
    /* gone */
  }
  process.exit(code)
}
process.on("SIGHUP", () => exit(129))
process.on("SIGTERM", () => exit(143))

// ---------------------------------------------------------------------------------------------------------------------
// The control socket

let ctl: net.Socket | null = null
function report(o: Record<string, unknown>): void {
  ctl?.write(JSON.stringify({ pid: process.pid, ...o }) + "\n")
}
if (process.env.STANDIN_CONTROL) connectControl()
function connectControl(): void {
  ctl = net.createConnection(process.env.STANDIN_CONTROL!)
  ctl.on("error", () => {})
  let buf = ""
  ctl.on("data", (d) => {
    buf += d.toString("utf8")
    let i: number
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      if (line.trim()) command(JSON.parse(line))
    }
  })
  ctl.on("connect", () => report({ hello: true, argv, sessionId: S.sessionId, given: process.env.CLAUDE_CONFIG_DIR ?? null, vars: Object.keys(process.env), went: went() }))
  if (process.env.STANDIN_RECONNECT === "1") ctl.on("close", () => setTimeout(connectControl, 150))
}

function command(c: Record<string, any>): void {
  switch (c.do) {
    case "work":
      S.working = !!c.on
      S.workStarted = Date.now()
      if (S.ready) writeProcessFile()
      break
    case "reply":
      writeLine({ type: "assistant", message: { id: `msg_${randomUUID().slice(0, 8)}`, type: "message", role: "assistant", model: S.runs, content: [{ type: "text", text: c.text }], stop_reason: "end_turn", usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 20 } } })
      writeLine({ type: "system", subtype: "turn_duration", durationMs: 1200, messageCount: 2, isMeta: false })
      S.history.push(`● ${c.text}`)
      S.replied = true
      break
    case "permission":
      S.dialog = { kind: "permission", cursor: 0 }
      break
    case "close":
      S.dialog = null
      break
    case "words":
      S.box = String(c.text)
      break
    // A message its list has and its file doesn't.
    case "unwritten":
      S.messages.push(String(c.text))
      break
    case "btw_answer":
      if (S.dialog?.kind === "btw") S.dialog.answer = c.text
      break
    case "die":
      exit(c.code ?? 1)
  }
  draw()
}

// ---------------------------------------------------------------------------------------------------------------------
// Keys

const JOB = argv[0] === "stop" ? "stop" : argv.includes("--bg") ? "bg" : null
if (JOB) {
  const code = process.env.STANDIN_JOB_FAILS === JOB ? 1 : 0
  ctl!.on("connect", () => {
    report({ job: JOB, argv, cwd, given: process.env.CLAUDE_CONFIG_DIR ?? null, vars: Object.keys(process.env), went: went() })
    ctl!.end(() => process.exit(code))
  })
}
process.stdin.setRawMode?.(true)
if (!JOB) process.stdin.resume()
let pending = ""
let inPaste: string | null = null
process.stdin.on("data", (d: Buffer) => {
  const s = d.toString("utf8")
  report({ keys: s })
  pending += s
  while (pending.length > 0) {
    if (inPaste !== null) {
      const end = pending.indexOf(`${ESC}[201~`)
      if (end < 0) {
        inPaste += pending
        pending = ""
        break
      }
      inPaste += pending.slice(0, end)
      pending = pending.slice(end + 6)
      if (!S.dialog) S.box += inPaste
      report({ pasted: inPaste })
      inPaste = null
      draw()
      continue
    }
    if (pending.startsWith(`${ESC}[200~`)) {
      inPaste = ""
      pending = pending.slice(6)
      continue
    }
    const m = /^\x1b\[[0-9;?]*[A-Za-z~]/.exec(pending)
    if (m) {
      pending = pending.slice(m[0].length)
      key(m[0])
      continue
    }
    if (pending === ESC) {
      setTimeout(() => {
        if (pending === ESC) {
          pending = ""
          key(ESC)
        }
      }, 30)
      break
    }
    const ch = String.fromCodePoint(pending.codePointAt(0)!)
    pending = pending.slice(ch.length)
    key(ch)
  }
})

function key(k: string): void {
  if (S.dialog) dialogKey(S.dialog, k)
  else boxKey(k)
  draw()
}

function boxKey(k: string): void {
  switch (k) {
    case "\r":
      if (S.box) enter(S.box)
      S.box = ""
      return
    case "\x15": {
      const i = S.box.lastIndexOf("\n")
      S.box = i >= 0 ? S.box.slice(0, i) : ""
      return
    }
    case "\x7f":
      S.box = [...S.box].slice(0, -1).join("")
      return
    case ESC:
      if (S.working) {
        S.working = false
        report({ interrupted: true })
      }
      return
    case `${ESC}[Z`: {
      const i = ROUND.indexOf(S.mode)
      S.mode = ROUND[(i + 1) % ROUND.length]!
      report({ mode: S.mode })
      // The mode line takes a moment to change (recorded).
      return
    }
    default:
      if (k.startsWith(ESC) || (k < " " && k !== "\n")) return
      S.box += k
  }
}

/** This session's effort: the one chosen, or the one the model marks `(default)`. */
function curEffort(): string {
  return S.effort || effortDefault(S.model)
}

function say(line: string): void {
  S.history.push(`  ⎿  ${line}`)
}

function enter(text: string): void {
  const t = text.trim()
  S.history.push(`❯ ${t}`)
  if (t === "/clear") {
    const from = S.sessionId
    S.sessionId = randomUUID()
    S.history = []
    S.messages = []
    S.lastUuid = null
    writeProcessFile()
    report({ cleared: { from, to: S.sessionId } })
    return
  }
  if (t.startsWith("/")) report({ command: t })
  if (t === "/model") {
    S.dialog = { kind: "model", cursor: Math.max(0, MODELS.findIndex((m) => m.label.toLowerCase().startsWith(S.model.toLowerCase()))), effort: EFFORTS.indexOf(curEffort()) }
    return
  }
  if (t === "/effort") {
    S.dialog = { kind: "effort", at: Math.max(0, EFFORTS.indexOf(curEffort())) }
    return
  }
  if (t.startsWith("/model ")) {
    // It skips the picker and saves the choice as the default for new sessions.
    const m = modelEntry(t.slice(7).trim())
    if (!m) {
      say(`Model '${t.slice(7).trim()}' not found`)
      return
    }
    const set = (): void => {
      S.model = modelWord(m)
      S.runs = fullId(S.model)
      say(`Set model to ${m.name} and saved as your default for new sessions`)
      wroteModel(m.name, S.model === "default", " and saved as your default for new sessions")
      saveDefault("model", S.model)
      report({ model: S.model, only: "default" })
    }
    const kept = `Kept model as ${modelEntry(S.model)?.name ?? "Opus 5.5"}`
    if (process.env.STANDIN_SWITCH_ASKS === "1" && S.replied) S.dialog = { kind: "switch", cursor: 0, what: "model", to: m.name, then: set, kept }
    else set()
    return
  }
  if (t.startsWith("/effort ")) {
    const e = t.slice(8).trim()
    if (!EFFORTS.includes(e)) {
      say(`Unknown effort level: ${e}`)
      return
    }
    S.effort = e
    say(`Set effort level to ${e} (saved as your default for new sessions)`)
    saveDefault("effortLevel", e)
    report({ effort: e, only: "default" })
    return
  }
  if (t === "/rewind") {
    S.dialog = { kind: "rewind", cursor: S.messages.length }
    return
  }
  if (t.startsWith("/btw ")) {
    const question = t.slice(5)
    S.dialog = { kind: "btw", question }
    report({ btw: question })
    const ms = Number(process.env.STANDIN_BTW_MS ?? 400)
    if (ms >= 0) setTimeout(() => {
      if (S.dialog?.kind === "btw" && S.dialog.question === question && S.dialog.answer === undefined) {
        S.dialog.answer = `About “${question}”: yes, it is.`
        draw()
      }
    }, ms)
    return
  }
  if (t === "/mcp") {
    if (process.env.STANDIN_SERVERS === "silent") return
    S.dialog = { kind: "mcp", at: 0, row: 0 }
    return
  }
  const mcp = /^\/mcp (enable|disable) (.+)$/.exec(t)
  if (mcp) {
    const on = mcp[1] === "enable"
    const s = servers.find((x) => x.name === mcp[2])
    report({ mcpSwitch: t })
    if (!s) say(`MCP server "${mcp[2]}" not found`)
    else if ((s.mark !== "◯") === on) say(`MCP server "${s.name}" is already ${on ? "on" : "off"}`)
    else {
      Object.assign(s, on ? { mark: "✔", rest: `${s.tools?.length ?? 0} tools` } : { mark: "◯", rest: "off" })
      say(`Turned ${on ? "on" : "off"} MCP server "${s.name}"`)
    }
    return
  }
  if (t.startsWith("/mcp reconnect ")) {
    const name = t.slice(15).trim()
    const s = servers.find((x) => x.name === name)
    if (!s) say(`MCP server "${name}" not found`)
    else if (s.reconnect === "fail") say(`Couldn't reconnect to ${name}`)
    else if (s.reconnect === "sign_in") say(`${name} needs sign-in`)
    else if (s.reconnect === "silent") { /* says nothing for a long while */ }
    else say(`Reconnected to ${name}`)
    report({ reconnect: name })
    return
  }
  if (t.startsWith("/")) {
    say(`Unknown command: ${t}`)
    return
  }
  S.messages.push(t)
  writeLine({ type: "user", message: { role: "user", content: t }, permissionMode: S.mode, origin: { kind: "human" }, promptSource: "typed" })
  report({ sent: t })
  // A short turn: the agent answers at once (STANDIN_NO_REPLY: it doesn't).
  if (process.env.STANDIN_NO_REPLY !== "1") command({ do: "reply", text: "Done." })
}

function dialogKey(dlg: Dialog, k: string): void {
  const up = k === `${ESC}[A`
  const down = k === `${ESC}[B`
  switch (dlg.kind) {
    case "trust":
      if (up) dlg.cursor = 0
      else if (down) dlg.cursor = 1
      else if (k === "\r") {
        report({ trust: dlg.cursor === 1 ? "yes" : "no" })
        if (dlg.cursor === 0) exit(1)
        fs.mkdirSync(config, { recursive: true })
        fs.writeFileSync(path.join(config, "trusted.json"), JSON.stringify([...trustedFolders(), cwd]))
        S.dialog = null
        becomeReady()
      } else if (k === ESC) exit(1)
      return
    case "new_servers":
      report({ serversKey: k })
      if (k === "\r") {
        S.dialog = null
        becomeReady()
      }
      return
    case "signin":
      return
    case "permission":
      if (up) dlg.cursor = Math.max(0, dlg.cursor - 1)
      else if (down) dlg.cursor = Math.min(2, dlg.cursor + 1)
      else if (k === "\r" || k === ESC) S.dialog = null
      return
    case "model":
      if (k === "s") report({ pressedS: { menu: "model", row: dlg.cursor } })
      if (up) dlg.cursor = Math.max(0, dlg.cursor - 1)
      else if (down) {
        dlg.cursor = Math.min(MODELS.length - 1, dlg.cursor + 1)
        if (process.env.STANDIN_PICKER_SLIPS === "1") setTimeout(() => {
          if (S.dialog === dlg) {
            dlg.cursor = Math.max(0, dlg.cursor - 1)
            draw()
          }
        }, 60)
      } else if ((k === `${ESC}[C` || k === `${ESC}[D`)) {
        // The effort row under the models.
        dlg.effort = Math.max(0, Math.min(4, dlg.effort + (k === `${ESC}[C` ? 1 : -1)))
      } else if (k === ESC) {
        S.dialog = null
      } else if ((k === "s" && process.env.STANDIN_PICKER_NO_SESSION !== "1") || k === "\r") {
        const m = MODELS[dlg.cursor]!
        const saves = k === "\r" || process.env.STANDIN_S_SAVES === "1"
        const effort = EFFORTS[dlg.effort]
        const set = (): void => {
          S.model = modelWord(m)
          if (effort && effort !== curEffort()) S.effort = effort
          S.runs = fullId(S.model)
          say(`Set model to ${m.name}${saves ? " and saved as your default for new sessions" : " for this session only"}`)
          wroteModel(m.name, S.model === "default", saves ? " and saved as your default for new sessions" : " for this session only")
          if (saves) saveDefault("model", S.model)
          report({ model: S.model, only: saves ? "default" : "session" })
        }
        if (process.env.STANDIN_SWITCH_ASKS === "1" && S.replied && modelWord(m) !== S.model) S.dialog = { kind: "switch", cursor: 0, what: "model", to: m.name, then: set, kept: `Kept model as ${modelEntry(S.model)?.name ?? "Opus 5.5"}` }
        else {
          S.dialog = null
          set()
        }
      }
      return
    case "effort":
      if (k === "s") report({ pressedS: { menu: "effort", at: dlg.at } })
      if (k === `${ESC}[C`) dlg.at = Math.min(4, dlg.at + 1)
      else if (k === `${ESC}[D`) dlg.at = Math.max(0, dlg.at - 1)
      else if (k === ESC) {
        S.dialog = null
        say("Cancelled")
      } else if (k === "s" || k === "\r") {
        const e = EFFORTS[dlg.at]!
        const saves = k === "\r" || process.env.STANDIN_S_SAVES === "1"
        const set = (): void => {
          S.effort = e
          say(`Set effort level to ${e}${saves ? " (saved as your default for new sessions)" : " for this session only"}`)
          if (saves) saveDefault("effortLevel", e)
          report({ effort: e, only: saves ? "default" : "session" })
        }
        if (process.env.STANDIN_SWITCH_ASKS === "1" && S.replied && e !== curEffort()) S.dialog = { kind: "switch", cursor: 0, what: "effort", to: e, then: set, kept: `Kept effort level as ${curEffort()}` }
        else {
          S.dialog = null
          set()
        }
      }
      return
    case "switch":
      if (up) dlg.cursor = 0
      else if (down) dlg.cursor = 1
      else if (k === "1" || k === "2" || k === "\r") {
        const yes = k === "1" || (k === "\r" && dlg.cursor === 0)
        S.dialog = null
        if (yes) dlg.then()
        else say(dlg.kept)
        report({ switch: yes ? "yes" : "no" })
      } else if (k === ESC) {
        S.dialog = null
        say(dlg.kept)
        report({ switch: "no" })
      }
      return
    case "rewind":
      if (up) dlg.cursor = Math.max(0, dlg.cursor - 1)
      else if (down) dlg.cursor = Math.min(S.messages.length, dlg.cursor + 1)
      else if (k === ESC) S.dialog = null
      else if (k === "\r" && dlg.cursor < S.messages.length) S.dialog = { kind: "restore", cursor: 0, message: dlg.cursor }
      return
    case "restore":
      if (up) dlg.cursor = Math.max(0, dlg.cursor - 1)
      else if (down) dlg.cursor = Math.min(3, dlg.cursor + 1)
      else if (k === ESC) S.dialog = { kind: "rewind", cursor: dlg.message }
      else if (k === "\r") {
        S.dialog = null
        if (dlg.cursor === 0) {
          const text = S.messages[dlg.message]!
          S.messages = S.messages.slice(0, dlg.message)
          const i = S.history.findIndex((h) => h === `❯ ${text}`)
          S.history = i >= 0 ? S.history.slice(0, i) : S.history
          S.box = text
          report({ rewound: { to: dlg.message, text } })
        }
      }
      return
    case "btw":
      if (k === " " || k === ESC) {
        S.dialog = null
        report({ btwClosed: k === " " ? "space" : "esc" })
      }
      return
    case "mcp": {
      const s = servers[dlg.at]
      const last = dlg.page === undefined ? servers.length - 1 : dlg.page === "server" ? pageOptions(s).length - 1 : (s?.tools?.length ?? 1) - 1
      const move = (n: number): number => Math.max(0, Math.min(last, n + (up ? -1 : down ? 1 : 0)))
      if (k === ESC) {
        if (dlg.page === undefined) S.dialog = null
        else {
          dlg.page = dlg.page === "tools" ? "server" : undefined
          dlg.row = 0
        }
      } else if (dlg.page === undefined) {
        dlg.at = move(dlg.at)
        if (k === "\r") dlg.page = "server"
      } else {
        dlg.row = move(dlg.row)
        if (k !== "\r") return
        const chosen = pageOptions(s)[dlg.row]
        report({ mcpChosen: dlg.page === "tools" ? "a tool" : chosen })
        if (dlg.page === "server" && chosen === "View tools") {
          dlg.page = "tools"
          dlg.row = 0
        }
      }
      return
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Drawing

const cols = (): number => process.stdout.columns || 100
const rows = (): number => process.stdout.rows || 30
const dim = (s: string): string => `${ESC}[2m${s}${ESC}[22m`
const grey = (s: string): string => `${ESC}[48;5;238m${s}${ESC}[49m`

function list(labels: string[], cursor: number, indent: number, numbered: boolean): string[] {
  return labels.map((l, i) => " ".repeat(indent) + (i === cursor ? "❯" : " ") + " " + (numbered ? dim(`${i + 1}. `) : "") + l)
}

function dialogRows(dlg: Dialog): string[] {
  const rule = "─".repeat(cols())
  const heavy = "▔".repeat(cols())
  switch (dlg.kind) {
    case "trust": {
      const repo = process.env.STANDIN_TRUST === "repo"
      return [rule, " Accessing workspace:", "", ` ${cwd}`, "", " Quick safety check: Is this a project you created or one you trust?", "", " Security guide", "",
        ...list(["No, exit", repo ? "Yes, I trust this folder and its repository" : "Yes, I trust this folder"], dlg.cursor, 1, false), "", dim(" enter to confirm · esc to cancel")]
    }
    case "new_servers":
      return [rule, "  2 new MCP servers found in this project", "  Select any you wish to enable.", "", ...list(["[✔] alpha", "[✔] bravo"], dlg.cursor, 2, false), "       Enable selected", dim(" Space to select · Esc to reject all")]
    case "signin":
      return [heavy, "   Login", "", "   Select login method:", "", "   1. Claude account", "   2. Console account", "", dim("   Esc to cancel")]
    case "permission":
      return [rule, " Bash command", " Remove the old notes", "", " Do you want to proceed?", ...list(["Yes", "Yes, and don't ask again for this command", "No"], dlg.cursor, 1, true), "", dim(" esc to cancel")]
    case "model": {
      const current = (m: (typeof MODELS)[number]): boolean => modelWord(m) === S.model
      const footer = process.env.STANDIN_PICKER_NO_SESSION === "1" ? "  ↑/↓ to navigate · enter to save · esc to cancel" : "  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel"
      const level = EFFORTS[dlg.effort] ?? curEffort()
      const effortRow = `  ◐ ${level[0]!.toUpperCase()}${level.slice(1)} effort${level === effortDefault(S.model) ? " (default)" : ""} ←/→ to adjust`
      return [heavy, "  Select model", "  Your pick is the default for new sessions. For other models, use --model.", "",
        ...list(MODELS.map((m) => m.label.padEnd(22) + (current(m) ? "✔" : " ") + "  " + MODEL_SAYS[m.label]), dlg.cursor, 2, true),
        "", effortRow, "", dim(footer)]
    }
    case "effort": {
      const words = "low     medium     high     xhigh      max"
      const centres = EFFORTS.map((w) => words.indexOf(w) + Math.floor(w.length / 2))
      const bar = "─".repeat(42).split("")
      bar[centres[dlg.at]!] = "▲"
      const ultra = ["      Ultracode  off", "      tab to toggle"]
      return [heavy, "  Effort", "", "     Faster                             Smarter", "     " + bar.join("") + ultra[0], "     " + words + ultra[1], "", "", dim("  ←/→ to adjust · s to use this session only · enter to save · esc to cancel")]
    }
    case "switch": {
      const ind = "  "
      return [heavy, ind + (dlg.what === "model" ? "Switch model?" : "Change effort level?"), ind + "Your next response will be slower and use more tokens", "",
        `${ind}This conversation is cached for the current ${dlg.what === "model" ? "model" : "effort level"}. Switching to ${dlg.to} means the full`, ind + "history gets re-read.", "",
        ...list([`Yes, switch to ${dlg.to}`, "No, go back"], dlg.cursor, ind.length, true),
        "", dim("  enter to confirm · esc to cancel")]
    }
    case "rewind":
      return [heavy, "   Rewind", "", "   Restore the code and/or conversation to the point before…", "",
        ...[...S.messages, "(current)"].map((m, i) => "   " + (i === dlg.cursor ? "❯" : " ") + " " + m.replace(/\s+/g, " ").slice(0, cols() - 8)), "", dim("   ↑/↓ to navigate · enter to continue · esc to cancel")]
    case "restore":
      return [heavy, "   Rewind", "", "   Restore to the point before you sent this message:", "",
        ...list(["Restore conversation", "Summarize from here", "Summarize up to here", "Never mind"], dlg.cursor, 3, true), "", dim("   enter to continue · esc to go back")]
    case "btw": {
      const body = dlg.answer === undefined ? ["    ⠋ Answering…"] : dlg.answer.split("\n").map((l) => "    " + l)
      return [`  /btw ${dlg.question.slice(0, cols() - 10)}`, "", ...body, "", dim(`  ↑/↓ to scroll ·${dlg.answer !== undefined ? " c to copy ·" : ""} f to fork · Esc to close`)]
    }
    case "mcp": {
      const one = servers[dlg.at]
      if (dlg.page === "server") {
        const options = pageOptions(one).map((o, i) => `  ${i === dlg.row ? "❯" : " "} ${o}`)
        return [heavy, `  ${one!.name}`, "  MCP server", "", "  Status:           ✔ connected", "  Command:          node view.mjs --token quince-ladder-41", "", ...options, "", dim("  ↑/↓ to navigate · enter to select · esc to go back")]
      }
      if (dlg.page === "tools") {
        // As many as fit, with the rest told of as Claude Code does it in its long lists.
        const all = one!.tools ?? []
        const from = Math.max(0, Math.min(dlg.row - TOOLS_SHOWN + 1, all.length - TOOLS_SHOWN))
        const shown = all.slice(from, from + TOOLS_SHOWN)
        const wide = Math.max(...shown.map(([n]) => n.length))
        const row = ([n, says]: [string, string?], i: number): string => `  ${from + i === dlg.row ? "❯" : i === 0 && from > 0 ? "↑" : i === shown.length - 1 && from + TOOLS_SHOWN < all.length ? "↓" : " "} ${n.padEnd(wide)}${says ? `   ${says}` : ""}`.trimEnd()
        return [heavy, `  Tools for ${one!.name}`, `  ${all.length} tools`, "", ...shown.map(row), "", dim("  ↑/↓ to navigate · enter to view · esc to go back")]
      }
      const out = [heavy, "   Manage MCP servers", `   ${servers.length} servers`, ""]
      let heading = ""
      servers.forEach((s, i) => {
        if (s.heading !== heading) {
          if (heading) out.push("")
          heading = s.heading
          out.push(`     ${heading}`)
        }
        out.push(`   ${i === dlg.at ? "❯" : " "} ${s.mark} ${s.name.padEnd(12)}${s.rest ?? ""}`)
      })
      if (servers.length === 0) out.push("   No MCP servers configured.")
      out.push(dim("  esc to go back"))
      return out
    }
  }
}

function screen(): { rows: string[]; cursor: [number, number] | null } {
  const c = cols()
  const rule = "─".repeat(c)
  const top = [" ✻ Claude Code " + dim("(a stand-in for tests)"), "", ...S.history.flatMap((h) => ["", h.startsWith("❯ ") ? grey(h) : h])]
  if (!S.ready) return { rows: [], cursor: null }
  if (S.dialog) return { rows: [...top, "", ...dialogRows(S.dialog)], cursor: null }
  const bottom: string[] = []
  if (S.working) bottom.push(`✻ Pondering… (${Math.floor((Date.now() - S.workStarted) / 1000)}s · esc to interrupt)`, "")
  bottom.push(rule)
  const lines = S.box ? S.box.split("\n") : [""]
  lines.forEach((l, i) => bottom.push((i === 0 ? "❯" + NBSP : "  ") + l))
  if (!S.box) bottom[bottom.length - 1] = "❯" + NBSP + dim('Try "list the pear trees by age"')
  const boxEnd = bottom.length - 1
  bottom.push(rule)
  bottom.push(`  ${MODE_LINE[S.mode]}${S.working ? " · esc to interrupt" : " · ? for shortcuts"}`)
  const lastWidth = S.box ? [...lines[lines.length - 1]!].length : 0
  return { rows: [...top, "", ...bottom], cursor: [boxEnd - bottom.length, 2 + lastWidth] }
}

function draw(): void {
  const r = rows()
  const scr = screen()
  const all = scr.rows.slice(-r)
  while (all.length < r) all.unshift("")
  let s = `${ESC}[?2026h`
  for (let i = 0; i < r; i++) s += `${ESC}[${i + 1};1H${ESC}[2K${all[i]}`
  if (scr.cursor) s += `${ESC}[?25h${ESC}[${r + scr.cursor[0] + 1};${scr.cursor[1] + 1}H`
  else s += `${ESC}[?25l`
  process.stdout.write(s + `${ESC}[?2026l`)
}

setInterval(() => {
  if (S.working && !S.dialog) draw()
}, 1000).unref()
process.stdout.on("resize", () => draw())

// ---------------------------------------------------------------------------------------------------------------------
// Starting

function becomeReady(): void {
  S.ready = true
  if (arg("--resume")) readHistoryFrom(arg("--resume")!)
  if (arg("--model") && process.env.STANDIN_MODEL_AT_START === "1") wroteModel(arg("--model")!, false)
  writeProcessFile()
  report({ ready: true, sessionId: S.sessionId, mode: S.mode, model: S.model, effort: curEffort() })
  draw()
}

function readHistoryFrom(id: string): void {
  if (id.toLowerCase() === S.sessionId) {
    readHistory()
    return
  }
  // A copy: the old conversation's lines, under the new id.
  const old = path.isAbsolute(id) ? id : path.join(config, "projects", slug(cwd), `${id}.jsonl`)
  try {
    const text = fs.readFileSync(old, "utf8").split("\n").filter((l) => l.trim()).map((l) => {
      const o = JSON.parse(l)
      o.sessionId = S.sessionId
      return JSON.stringify(o)
    })
    fs.mkdirSync(path.dirname(conversationFile()), { recursive: true })
    fs.writeFileSync(conversationFile(), text.join("\n") + "\n")
  } catch {
    /* nothing to copy */
  }
  readHistory()
}

if (!JOB) process.stdout.write(`${ESC}[?1049h${ESC}[?2004h`)
const startMs = Number(process.env.STANDIN_START_MS ?? 0)
if (!JOB) setTimeout(() => {
  if (process.env.STANDIN_DIE_AT_START === "1") exit(1)
  if (process.env.STANDIN_NO_FORK === "1" && argv.includes("--fork-session")) exit(1)
  if (process.env.STANDIN_SIGNIN === "1" || process.env.STANDIN_SIGNIN_IN === config || fs.existsSync(path.join(config, "signed-out"))) {
    S.ready = true
    S.dialog = { kind: "signin" }
    draw()
    return
  }
  const trust = process.env.STANDIN_TRUST ?? (process.env.STANDIN_TRUST_IN === config ? "1" : undefined)
  if (trust && !trustedFolders().includes(cwd)) {
    S.ready = true
    S.dialog = { kind: "trust", cursor: 0 }
    report({ asksTrust: cwd })
    draw()
    // No process file until the question is answered.
    return
  }
  if (process.env.STANDIN_NEW_SERVERS === "1") {
    // The project's MCP servers nobody approved yet : no process file until answered.
    S.ready = true
    S.dialog = { kind: "new_servers", cursor: 0 }
    report({ asksServers: cwd })
    draw()
    return
  }
  becomeReady()
}, startMs)
