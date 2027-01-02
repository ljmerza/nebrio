/** The person's own shell, with the line `nebrio shell on` puts there, and the stand-in agent typed in it. */
import fs from "node:fs"
import path from "node:path"
import * as pty from "node-pty"
import { putSourcedFile, sourcedFile } from "../../src/shell-line.ts"
import type { AccountsWorld } from "./accounts.ts"
import { until } from "./flow.ts"
import { WORK, type World } from "./scratch.ts"

/** The stand-in under a launcher that writes down each start of a session: the folder it was given, and its words. */
export const logging = (w: World) => {
  const p = path.join(w.dir, "bin", "fake-cc")
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, `#!/bin/sh\nprintf '%s|%s|%s\\n' "\${CLAUDE_CONFIG_DIR-none}" "$PWD" "$*" >> "${path.join(w.dir, "ran.log")}"\nexec "${process.execPath}" "${path.join(WORK, "test", "kit", "claude-code", "cli.ts")}" "$@"\n`, { mode: 0o755 })
  return { programs: { claude: { command: p }, codex: null } }
}

export interface Shell { type(t: string): void; seen(): string }
/** A person's own bash with the shell line's file in it; `typed` starts the agent there and gives what it was started with. */
export async function inShell(x: AccountsWorld, f: (o: { shell(env?: Record<string, string>): Promise<Shell>; typed(words: string, env?: Record<string, string>, folder?: string): Promise<{ folder: string; args: string; seen: string }> }) => Promise<void>): Promise<void> {
  putSourcedFile({ home: x.w.home, env: x.w.env, lies: { state: x.w.state, berthSocket: x.s.lies.berthSocket }, agents: { claude: path.join(x.w.dir, "bin", "fake-cc") }, node: process.execPath, now: Date.now })
  const project = path.join(x.w.home, "projects", "mine")
  fs.mkdirSync(project, { recursive: true })
  fs.writeFileSync(path.join(x.w.home, ".bashrc"), `PS1='ready> '\n. '${sourcedFile(x.w.state)}'\n`)
  const shells: pty.IPty[] = []
  const shell = async (env: Record<string, string> = {}, cwd = project): Promise<Shell> => {
    let seen = ""
    const p = pty.spawn("/bin/bash", ["--noprofile", "-i"], { cwd, env: { HOME: x.w.home, PATH: path.join(x.w.dir, "nowhere"), TERM: "xterm-256color", ...env }, cols: 200, rows: 30 })
    shells.push(p)
    p.onData((d) => void (seen += d))
    await until(() => seen.includes("ready> "), "the shell")
    return { type: (t) => p.write(t), seen: () => seen }
  }
  const starts = (cwd = project): string[] => (fs.existsSync(path.join(x.w.dir, "ran.log")) ? fs.readFileSync(path.join(x.w.dir, "ran.log"), "utf8").split("\n").filter((l) => l.split("|")[1] === cwd) : [])
  try {
    await f({
      shell,
      async typed(words, env, at = project) {
        const before = starts(at).length
        const sh = await shell(env, at)
        sh.type(`${words}\r`)
        const l = await until(() => starts(at)[before], `the agent to start: ${sh.seen()}`)
        const [folder, , ...args] = l.split("|")
        return { folder: folder!, args: args.join("|"), seen: sh.seen() }
      },
    })
  } finally {
    for (const p of shells) p.kill()
  }
}
