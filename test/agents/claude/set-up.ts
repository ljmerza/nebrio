/** A fake Claude Code in a throwaway home, for this folder's tests. */
import { execFile } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { TestContext } from "node:test"
import { promisify } from "node:util"
import { folder } from "../../folder.ts"
import { installClaude, type FakeAgent } from "../fake-agent.ts"
import { HookListener } from "../hook-listener.ts"
import { RealWindow } from "../berth.ts"
import type { Play } from "../play.ts"
import { folderName } from "./conversation.ts"

const run = promisify(execFile)
export const ID = "3f0c9a52-7d1e-4b86-9a40-5c2e8d17b603"
export const idle = (s: string) => s.includes("\n❯\u00a0") && !s.includes("esc to interrupt")
const jsonLines = (file: string): any[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [])

/** `hooks`: these events go to a listener. `play` can be made once the folders are known. */
export async function setUp(t: TestContext, play: Play | ((o: { at: string; agent: FakeAgent }) => Play), o: { hooks?: string[]; settings?: Record<string, unknown> } = {}) {
  // What a test leaves is undone in the order it was said: the windows end while their folder is still there.
  const windows: RealWindow[] = []
  t.after(() => Promise.all(windows.map((w) => w.end("SIGKILL"))))
  const at = folder(t)
  const cwd = join(at, "parser")
  const home = join(at, "home")
  const config = join(home, ".claude")
  for (const d of [cwd, config]) mkdirSync(d, { recursive: true })
  const agent = installClaude(at)
  agent.play(typeof play === "function" ? play({ at, agent }) : play)
  const hooks = await HookListener.start()
  t.after(() => hooks.stop())
  writeFileSync(join(config, "settings.json"), JSON.stringify({ ...o.settings, ...hooks.settings(...(o.hooks ?? [])) }))
  const env = { HOME: home, TMPDIR: join(at, "tmp") }
  const window = (args: string[] = [], more: { env?: Record<string, string> } = {}) => {
    const w = new RealWindow(agent.path, ["--session-id", ID, ...args], { cwd, env: { ...env, ...more.env } })
    windows.push(w)
    return w
  }
  const cli = (args: string[], more: Record<string, string> = {}) => run(agent.path, args, { cwd, env: { ...process.env, ...env, ...more }, timeout: 90_000 })
  const main = join(config, "projects", folderName(cwd), `${ID}.jsonl`)
  const beside = main.slice(0, -".jsonl".length)
  const helpers = () => (existsSync(join(beside, "subagents")) ? readdirSync(join(beside, "subagents")).filter((f) => f.endsWith(".meta.json")) : []).map((f) => ({ meta: JSON.parse(readFileSync(join(beside, "subagents", f), "utf8")), lines: jsonLines(join(beside, "subagents", f.replace(".meta.json", ".jsonl"))) }))
  /** The notices of ended tasks, each once: what starts a turn, or goes into the running one. */
  const notices = (): string[] => jsonLines(main).filter((l) => l.uuid).map((l) => (l.origin?.kind === "task-notification" ? l.message.content : l.attachment?.commandMode === "task-notification" ? l.attachment.prompt : undefined)).filter((x) => x !== undefined)
  return { at, cwd, home, config, agent, hooks, window, cli, env, main, beside, lines: () => jsonLines(main), helpers, notices, jsonLines }
}
export const summaries = (notices: string[]) => notices.map((n) => /<summary>(.*)<\/summary>/.exec(n)?.[1])
/** What a call was answered with, by the tool's name. */
export const results = (lines: any[], tool: string): any[] => {
  const ids = lines.filter((l) => l.type === "assistant").flatMap((l) => l.message.content).filter((b: any) => b.type === "tool_use" && b.name === tool).map((b: any) => b.id)
  return ids.map((id) => lines.find((l) => l.type === "user" && l.message.content[0]?.tool_use_id === id))
}
