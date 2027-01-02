/**
 * Both agents' setup: what other parts use.
 */
import os from "node:os"
import type { CodexServer } from "../codex/codex.ts"
import type { WhatWentWrong } from "../codex/link.ts"
import { realRunner, type Runner } from "../codex/run.ts"
import type { ClaudeProgram, Judge, SetupHistory, SetupReading, TextEditors, Timer } from "../ports.ts"
import { realTimer } from "../small.ts"
import { ToolServersHere } from "./approvals.ts"
import { codexHomeOf } from "./files.ts"
import { hiddenTerminals, type HiddenTerminals } from "./hidden.ts"
import type { SettingsPlaces } from "./levels.ts"
import { ToolSignIn, type SignInOptions } from "./sign-in.ts"
import { SetupWriters } from "./writers.ts"

export { FoldersSettings as CodexFiles, codexHomeOf, type FolderTrust } from "./files.ts"
export { codexForShell } from "./shell.ts"
export { CHANGE_KINDS, codexCannot, type ChangeKind } from "./cannot.ts"
export { CODEX_WEB_SEARCH } from "./codex.ts"
export { SetupWriters, type By, type ChangeOutcome, type SetupWritersOptions, type UndoOutcome } from "./writers.ts"
export type { Changed, NeedsYes, Refused, SetupCause } from "./refuse.ts"
export type { SettingsPlaces } from "./levels.ts"
export { ToolServersHere, type Standing, type SwitchAsked } from "./approvals.ts"
export { hiddenTerminals, type HiddenHeard, type HiddenRequest, type HiddenTerminal, type HiddenTerminals } from "./hidden.ts"
export { ToolSignIn, type SignInNow, type SignInOptions, type ToolServerFound } from "./sign-in.ts"

/** The Codex this server drives (`CodexServer`), as far as the setup needs it. */
export interface CodexForSetup {
  readonly link: Asked & Pick<CodexServer["link"], "program">
  /** Every one that runs, of each account. */
  readonly links: readonly Asked[]
  readonly files: Pick<CodexServer["files"], "toolServer">
  onUp(told: () => void): unknown
  servesFolder(): string | undefined
}
interface Asked {
  request(method: string, params: Record<string, unknown>): Promise<unknown>
}

export interface SetupOptions {
  codex: CodexForSetup
  /** Claude Code's folder and state file now. Codex's folder is the one of the account in use. */
  claudePlaces: SettingsPlaces["claude"]
  claude?: ClaudeProgram
  texts: TextEditors
  reading: SetupReading
  judge: Judge
  history: SetupHistory
  /** For `toolserver_signin_changed`, to every device. */
  changed: SignInOptions["changed"]
  /** A folder for the terminal nobody sees, in the state folder and apart from the sessions' berths; or the terminals themselves. Absent: a tool
   *  server can't be signed in from here, and that is said. */
  hidden?: string | HiddenTerminals
  runner?: Runner
  report?: (p: WhatWentWrong | { kind: "claude_tool_sign_in_failed" }) => void
  home?: string
  timer?: Timer
  now?: () => number
}

/** Everything of the agents' setup, joined to the Codex this server drives. */
export function createSetup(o: SetupOptions): { writers: SetupWriters; signIn: ToolSignIn; servers: ToolServersHere } {
  // Asked for each time: with another account in use it is another, and so are its files.
  const link = () => o.codex.link
  const program = async () => (await link().program()).p
  const hidden = typeof o.hidden === "string" ? hiddenTerminals(o.hidden) : o.hidden
  const now = o.now ?? Date.now
  const places: SettingsPlaces = { claude: o.claudePlaces, codex: () => ({ folder: o.codex.servesFolder() ?? codexHomeOf(o.home !== undefined ? { home: o.home } : {}) }) }
  const writers = new SetupWriters({
    places, texts: o.texts, reading: o.reading, judge: o.judge, history: o.history, now, ...(o.claude ? { claude: o.claude } : {}),
    codex: { request: (method, params) => link().request(method, params), program, runner: o.runner ?? realRunner, signIn: hidden !== undefined },
    signIn: (r, by) => signIn.start(r, by),
  })
  o.codex.onUp(() => writers.tellCodexChanged())
  const servers = new ToolServersHere({ places, texts: o.texts, writers })
  const signIn: ToolSignIn = new ToolSignIn({
    program: async (agent) => {
      if (agent === "claude_code") return o.claude?.program()
      const p = await program()
      return { command: p.command, ...(p.args ? { argsBefore: p.args } : {}), ...(p.env ? { env: p.env } : {}) }
    },
    find: (agent, name, folder) => (agent === "codex" ? o.codex.files.toolServer(name, folder) : servers.find(name, folder)),
    ...(hidden ? { hidden } : {}), home: o.home ?? os.homedir(), changed: o.changed,
    // A running session takes the new sign-in only once it connects the MCP server again. Codex's servers can be told to; one that can't does so in new ones.
    signedIn: (agent) => {
      if (agent === "codex") for (const l of new Set<Asked>([link(), ...o.codex.links])) void l.request("config/mcpServer/reload", {}).catch(() => undefined)
    },
    failed: (agent) => o.report?.({ kind: agent === "codex" ? "codex_tool_sign_in_failed" : "claude_tool_sign_in_failed" }),
    timer: o.timer ?? realTimer, now,
  })
  return { writers, signIn, servers }
}
