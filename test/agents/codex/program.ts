/** The fake Codex as a program. The launcher that `installCodex` writes starts it; its settings come as the first argument. */
import { spawn } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { connect } from "node:net"
import { homedir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { writeWhole } from "../../whole.ts"
import { leaveMark } from "../../marks.ts"
import { endWithCommand, waitForGates, stopCommands } from "../command.ts"
import { Gates } from "../gates.ts"
import type { Play } from "../play.ts"
import { leaveAnother, runScripted } from "../scripted.ts"
import { CodexClient } from "./client.ts"
import { CodexConfig } from "./config.ts"
import { CODEX_VERSION, Rollout } from "./rollout.ts"
import { CodexServer } from "./server.ts"
import { CodexScreen } from "./window.ts"

const settings: { folder: string; path: string } = JSON.parse(process.argv[2])
const play: Play = JSON.parse(readFileSync(join(settings.folder, "play.json"), "utf8"))
const gates = new Gates(join(settings.folder, "gates"))
const versionFile = join(settings.folder, "version")
const version = existsSync(versionFile) ? readFileSync(versionFile, "utf8") : (play.version ?? CODEX_VERSION)
const home = process.env.CODEX_HOME || join(homedir(), ".codex")
const socket = join(home, "app-server-control", "app-server-control.sock")
const runs = `${socket}.pid`
const signIn = join(home, "fake-sign-in.json")
const out = (text: string) => process.stdout.write(text + "\n")
const fail = (text: string, code = 1): never => {
  process.stderr.write(text + "\n")
  process.exit(code)
}
/** An end of its own takes along what it still runs. */
const leave = (code: number): never => {
  stopCommands()
  process.exit(code)
}
// It ends with the test that made it: its folder is gone then.
setInterval(() => existsSync(settings.folder) || process.exit(0), 250).unref()
endWithCommand()
const argv = await waitForGates(play, gates, process.argv.slice(3))
// The server it starts beside itself is the same run, not another.
if (argv[0] !== "--fake-server") leaveMark(settings.folder, "codex", argv)

const WITH_VALUE = ["--add-dir", "-a", "--ask-for-approval", "-C", "--cd", "-c", "--config", "--disable", "--enable", "-i", "--image", "--local-provider", "-m", "--model", "-p", "--profile", "--remote", "--remote-auth-token-env", "-s", "--sandbox"]
const flags = new Map<string, string | true>()
const words: string[] = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === "--") {
    words.push(...argv.slice(i + 1))
    break
  }
  if (!a.startsWith("-") || a === "-") words.push(a)
  else if (a.startsWith("--") && a.includes("=")) flags.set(a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1))
  else if (WITH_VALUE.includes(a) && i + 1 < argv.length) flags.set(a, argv[++i])
  else flags.set(a, true)
}
const text = (...names: string[]) => names.map((n) => flags.get(n)).find((v) => typeof v === "string") as string | undefined
const answers = (path: string) => new Promise<boolean>((done) => {
  const s = connect(path, () => (s.destroy(), done(true)))
  s.on("error", () => done(false))
})
const newServer = (o: { version?: string } = {}) => {
  const server: CodexServer = new CodexServer({ home, folder: settings.folder, play, gates, version: o.version ?? version, crash: () => process.exit(1), heard: (h) => appendFileSync(join(settings.folder, "heard.jsonl"), JSON.stringify(h) + "\n", { mode: 0o600 }) })
  return server
}

async function appServer(): Promise<void> {
  const [, daemon, verb] = words
  if (daemon === undefined) {
    process.on("SIGTERM", () => leave(143))
    // One client, on standard input and output, with none of the shared server's threads loaded.
    const server = newServer()
    const line = server.attach({ send: (m) => void process.stdout.write(JSON.stringify(m) + "\n"), close: () => leave(0) })
    createInterface({ input: process.stdin }).on("line", (l) => line.take(l)).on("close", () => leave(0))
    return
  }
  if (daemon !== "daemon") return fail(`error: unrecognized subcommand '${daemon}'`, 2)
  const up = await answers(socket)
  if (verb === "version") {
    // In the order recorded with 0.180.0; the running server's version stands there only when one runs.
    const managedCodexPath = join(home, "packages/app-server-daemon/current/bin/codex")
    const running = up ? { appServerVersion: readFileSync(runs, "utf8").split(" ")[1] } : {}
    out(JSON.stringify({ status: up ? "running" : "notRunning", managedCodexPath, managedCodexVersion: null, socketPath: socket, cliVersion: version, ...running }))
    return process.exit(0)
  }
  if (verb !== "start") return fail(`error: unrecognized subcommand '${verb ?? ""}'`, 2)
  if (play.codex?.startUntil) await gates.pass(play.codex.startUntil)
  if (play.codex?.startFails) return fail(play.codex.startFails)
  if (!up) {
    const log = openSync(join(settings.folder, "server.log"), "a", 0o600)
    spawn(process.execPath, [fileURLToPath(import.meta.url), JSON.stringify(settings), "--fake-server"], { detached: true, stdio: ["ignore", log, log], cwd: homedir() }).unref()
    while (!(await answers(socket))) await new Promise((d) => setTimeout(d, 10))
  }
  process.exit(0)
}
async function sharedServer(): Promise<void> {
  const it = play.codex?.serverVersion ?? version
  process.on("SIGTERM", () => leave(143))
  mkdirSync(join(home, "app-server-control"), { recursive: true, mode: 0o700 })
  writeWhole(runs, `${process.pid} ${it}`)
  await newServer({ version: it }).listen(socket)
}

async function playWindow(start: "fork" | "resume" | "start", rest: string[]): Promise<void> {
  if (!process.stdin.isTTY) return fail("Error: No such device or address (os error 6)")
  const cwd = realpathSync(text("-C", "--cd") ?? process.cwd())
  const window = new CodexScreen({ folder: cwd, out: process.stdout })
  process.stdin.setRawMode(true)
  process.stdin.setEncoding("utf8").on("data", (d) => window.take(String(d)))
  process.stdout.on("resize", () => window.draw())
  const close = (code = 0) => {
    window.close()
    leave(code)
  }
  window.onQuit = () => close()
  for (const s of ["SIGHUP", "SIGTERM"] as const) process.on(s, () => close())
  const config = new CodexConfig(join(home, "config.toml"))
  if (play.trust && config.trusts(cwd) === undefined) {
    if (!(await window.trust())) return close()
    config.trust(cwd)
  }
  const remote = text("--remote")
  // `--remote` with no `--cd` works in the server's folder, not in this one.
  const at = remote && !text("-C", "--cd") ? {} : { cwd }
  const client = remote ? await CodexClient.connect(remote.replace(/^unix:\/\//, "") || socket) : CodexClient.inside(newServer())
  void client.closed.then(() => close(1))
  const id = start === "start" ? undefined : (rest.shift() ?? (flags.has("--last") ? lastThread() : undefined))
  if (start !== "start" && !id) return fail(`which thread to ${start} has to be said`)
  try {
    await window.show(client, start, { ...(at as { cwd: string }), ...(id ? { id } : {}), ...(rest.length ? { prompt: rest.join(" ") } : {}), params: { ...(text("-s", "--sandbox") ? { sandbox: text("-s", "--sandbox") } : {}), ...(text("-a", "--ask-for-approval") ? { approvalPolicy: text("-a", "--ask-for-approval") } : {}), ...(text("-m", "--model") ? { model: text("-m", "--model") } : {}) } })
  } catch (e) {
    window.close()
    fail((e as Error).message)
  }
}
/** One prompt and no window. open: what it prints; here the last words alone. */
async function headless(prompt: string): Promise<void> {
  for (const s of ["SIGHUP", "SIGTERM"] as const) process.on(s, () => leave(143))
  const client = CodexClient.inside(newServer())
  await client.hello("codex-exec")
  // Nobody is there to be asked.
  const { thread } = await client.ask("thread/start", { cwd: realpathSync(text("-C", "--cd") ?? process.cwd()), approvalPolicy: "never", ...(text("-s", "--sandbox") ? { sandbox: text("-s", "--sandbox") } : {}), ...(text("-m", "--model") ? { model: text("-m", "--model") } : {}) })
  await client.ask("turn/start", { threadId: thread.id, input: [{ type: "text", text: prompt }] })
  const { params } = await client.next("turn/completed")
  const said = client.told.filter((x) => x.method === "item/completed" && x.params.item.type === "agentMessage").at(-1)
  if (said) out(said.params.item.text)
  if (params.turn.error) process.stderr.write(params.turn.error.message + "\n")
  leave(params.turn.status === "completed" ? 0 : 1)
}
const lastThread = () => newServer().written()[0]

const NEW = ["app-server", "plugin", "doctor", "update"]
if (argv[0] === "--fake-server") await sharedServer()
else if (flags.has("--version") || flags.has("-V")) out(`codex-cli ${version}`)
else if (play.codex?.old && NEW.includes(words[0])) await playWindow("start", words)
else {
  await runScripted(play, argv, settings.folder, gates)
  switch (words[0]) {
    case "app-server":
      await appServer()
      break
    case "login":
    case "logout": {
      const now = existsSync(signIn) ? JSON.parse(readFileSync(signIn, "utf8")) : (play.account ?? { signedIn: true, email: "priya@quaver.example", plan: "plus" })
      const keep = (v: unknown) => (mkdirSync(home, { recursive: true }), writeWhole(signIn, JSON.stringify(v), 0o600))
      if (words[0] === "logout") {
        keep({ ...now, signedIn: false })
        out("Successfully logged out")
        break
      }
      if (words[1] === "status") {
        out(now.signedIn ? "Logged in using ChatGPT" : "Not logged in")
        process.exit(now.signedIn ? 0 : 1)
      }
      // open: its words. The address is all that is read of it; a line typed in ends it, as a browser's return would.
      out("Open this address to sign in:\n\nhttps://auth.openai.com/oauth/authorize?client_id=made-up&state=made-up\n")
      const lines = createInterface({ input: process.stdin })
      const code = await new Promise<string>((d) => lines.once("line", d).once("close", () => d("")))
      if (code.trim() !== (play.account?.code ?? "right")) fail(play.account?.refuses ?? "This code opens nothing.")
      keep({ ...now, signedIn: true })
      out("The stand-in is signed in.")
      process.exit(0)
      break
    }
    case "update": {
      const u = play.update ?? {}
      if (u.until) await gates.pass(u.until)
      if (u.to) writeWhole(versionFile, u.to)
      if (u.leaves !== undefined) leaveAnother(settings.path, u.leaves)
      if (u.says) out(u.says)
      process.exit(u.exitCode ?? 0)
      break
    }
    case "doctor":
      out(JSON.stringify({ schemaVersion: 1, codexVersion: version, checks: { "updates.status": { details: { "update action": "npm install -g @openai/codex", "latest version": play.update?.to ?? version } } } }))
      break
    case "archive":
    case "delete": {
      const file = Rollout.find(home, words[1] ?? "")
      if (!file) fail(`no rollout found for thread id ${words[1]}`)
      rmSync(file!)
      break
    }
    case "exec":
    case "e":
      await headless(words.slice(1).join(" "))
      break
    case "resume":
    case "fork":
      await playWindow(words[0], words.slice(1))
      break
    default:
      await playWindow("start", words)
  }
}
