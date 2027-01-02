/**
 * Made-up installations of the three programs, below a test's own folder: laid out as their makers do, with a small shell script in the program's place that
 * writes down each time it is run. The search path the tests hand in holds that one folder, so nothing of this computer is ever found.
 */
import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { LiveCore } from "../../live/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import type { UpkeepNotice } from "../src/notices.ts"
import { QUIET_LOOK_MS } from "../src/numbers.ts"
import type { Program, Timer } from "../src/ports.ts"
import { AgentUpdates, type AgentUpdatesOptions } from "../src/updates/agent-updates.ts"
import { WORDS } from "../src/updates/installed.ts"
import { FakeApp, FakeTime, liveCore, SCRATCH, storageAt, tempDir, until } from "./kit.ts"

export const says: Record<Program, (version: string) => string> = {
  claude_code: (v) => `${v} (Claude Code)`,
  codex: (v) => `codex-cli ${v}`,
  copilot: (v) => `GitHub Copilot CLI ${v}.\nRun 'copilot update' to check for updates.`,
}
const PACKAGE: Record<Program, [string, string]> = {
  claude_code: ["@anthropic-ai/claude-code", "cli.js"],
  codex: ["@openai/codex", "bin/codex.js"],
  copilot: ["@github/copilot", "npm-loader.js"],
}
/** An updater that does what it is for. */
export const UPDATES = `cp "$D/next" "$D/version"; echo "Successfully updated"`

export interface Fake {
  program: Program
  /** As the search path has it. */
  path: string
  /** The script itself. */
  file: string
  /** Where it keeps what it says and what was asked of it. */
  dir: string
  /** The words of every run, in order. */
  ran(): string[]
  next(version: string): void
}
export interface FakeOptions {
  version: string
  /** What `update` runs, in shell; `$D` is its own folder, `$P` its place on the search path. */
  updater?: string
  /** Where the script lies below the root (default: as npm puts it). */
  at?: string
  /** What stands in the file before anything else (default: a script's first line). */
  head?: string
  doctor?: string
  /** What `auth status --json` prints. */
  auth?: string
}

export function script(o: { dir: string; path: string; head?: string; updater?: string }): string {
  return `${o.head ?? "#!/bin/sh"}
PATH=/usr/bin:/bin
D='${o.dir}'
P='${o.path}'
echo "$*" >> "$D/ran"
case "$1" in
  --version) cat "$D/version";;
  auth) cat "$D/auth";;
  doctor) cat "$D/doctor";;
  update) ${o.updater ?? UPDATES};;
esac
`
}

/** Puts one there, first on the search path (`<root>/bin`). */
export function install(root: string, program: Program, o: FakeOptions): Fake {
  assert.ok(root.startsWith(SCRATCH))
  const [name, main] = PACKAGE[program]
  const file = join(root, o.at ?? join("npm/lib/node_modules", name, main))
  const path = join(root, "bin", WORDS[program])
  const dir = join(root, `says-${program}`)
  for (const d of [dirname(file), dirname(path), dir]) mkdirSync(d, { recursive: true })
  if (o.at === undefined) writeFileSync(join(root, "npm/lib/node_modules", name, "package.json"), JSON.stringify({ name }))
  writeFileSync(join(dir, "version"), says[program](o.version))
  if (o.doctor !== undefined) writeFileSync(join(dir, "doctor"), o.doctor)
  if (o.auth !== undefined) writeFileSync(join(dir, "auth"), o.auth)
  writeFileSync(file, script({ dir, path, ...o }))
  chmodSync(file, 0o755)
  rmSync(path, { force: true })
  symlinkSync(file, path)
  return {
    program, path, file, dir,
    ran: () => (existsSync(join(dir, "ran")) ? readFileSync(join(dir, "ran"), "utf8").trim().split("\n") : []),
    next: (v) => writeFileSync(join(dir, "next"), says[program](v)),
  }
}

export interface Updating {
  u: AgentUpdates
  root: string
  time: FakeTime
  storage: ServerStorage
  core: LiveCore
  app: FakeApp
  notices: UpkeepNotice[]
  changed: Program[]
  /** What the makers publish; null: they can't be asked. */
  newest: Partial<Record<Program, string | null>>
  asked: { program: Program; installed: string; stable: boolean }[]
  sessions: { running: number; quiet: boolean }
  shell: Record<string, string> | null
  /** Lets an updater under way come to its end. */
  finish(program: Program): Promise<void>
  /** Time goes by, and whether it is quiet has been looked at since. */
  pass(ms: number): Promise<void>
  /** The next server on the same folder. */
  again(): Promise<Updating>
}

export async function updating(t: { after(fn: () => void): void }, root = tempDir(t, "agents"), extra: Partial<AgentUpdatesOptions> = {}, time = new FakeTime()): Promise<Updating> {
  const home = join(root, "home")
  mkdirSync(join(home, ".claude"), { recursive: true })
  const storage = await storageAt(join(root, "state"), time)
  const w = { root, time, storage, notices: [], changed: [], newest: {}, asked: [], sessions: { running: 0, quiet: true }, shell: { PATH: join(root, "bin"), HOME: home } } as unknown as Updating
  let ticks = 0
  const timer: Timer = { after: (ms, fn) => (ms === QUIET_LOOK_MS && ticks++, time.after(ms, fn)) }
  w.u = new AgentUpdates({
    storage, clock: time, timer,
    serverName: () => "attic-box",
    shell: async () => w.shell,
    newest: async (program, o) => (w.asked.push({ program, ...o }), w.newest[program] ?? null),
    packages: { owner: async () => null },
    sessions: { running: () => w.sessions.running, quiet: () => w.sessions.quiet },
    places: { claudeConfigDir: join(home, ".claude"), claudeManaged: [join(root, "etc/managed-settings.json")], home },
    changed: (p) => {
      w.changed.push(p)
      if (p === "copilot") w.core.picture.setCompanions(w.u.companions())
    },
    notify: (n) => w.notices.push(n),
    ...extra,
  })
  w.core = liveCore(storage, time)
  w.core.serve(w.u.handlers)
  w.core.picture.setCompanions([])
  w.core.offer("agent_update", "agent_upkeep", "copilot")
  t.after(() => (w.u.stop(), w.core.stop()))
  w.app = new FakeApp(w.core)
  w.u.start()
  await w.u.begun()
  w.finish = async (program) => {
    const end = Date.now() + 10_000
    while (storage.upkeep.of(program)?.running) {
      if (Date.now() > end) throw new Error("the updater never ended")
      await new Promise((r) => setTimeout(r, 10))
      await time.advance(1_000)
    }
    await w.u.ended(program)
  }
  w.pass = async (ms) => {
    for (const by of [ms, QUIET_LOOK_MS]) {
      const before = ticks
      await time.advance(by)
      await until(() => ticks > before, 5000, "the next look for a quiet moment")
    }
  }
  w.again = async () => {
    w.u.stop()
    await storage.idle()
    return updating(t, root, extra, time)
  }
  return w
}

