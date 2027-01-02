/**
 * This program's owner socket (`owner.sock`, beside the way in's `admin.sock`): the owner's commands that aren't the way in's. Opened with the way
 * in's own `openAdminSocket`: a folder 0700, a socket 0600, a live socket never taken over (SAFETY CS-23: nothing administrative from the network).
 * One JSON object per line each way; every answer is `{ok:true,…}` or `{ok:false, says}`.
 */
import { openAdminSocket, type AdminOpen, type AdminSession } from "../../way-in/src/admin.ts"
import { runAccountsCommand, signInOver } from "./cli-accounts.ts"
import type { RunsOnPort } from "./cli-runs-on.ts"
import { askerOf, knownProcesses } from "./from-agent.ts"
import { forget, remember } from "./installed.ts"
import { EXIT } from "./numbers.ts"
import { HOOKS_ARE_THE_OTHERS } from "./own-settings.ts"
import { runIsolatedCommand, runSealedCommand } from "./owner-sealed.ts"
import type { RunningServer } from "./server.ts"
import type { Caller, WorkHow, WorkSays } from "./work.ts"
import { CLOSE } from "../../way-in/src/index.ts"

type Said = Record<string, unknown>

/** The hooks as a person reads them before their yes: which events, where they go, and never the key. */
export function hookWords(hooks: Record<string, unknown> | null, file: string, port: number | null): string {
  const events = Object.keys((hooks?.hooks as object | undefined) ?? {})
  return [
    `Adds Nebrio's hooks to ${file}, for ${events.join(", ")}.`,
    `They tell the Nebrio server on this computer, and nobody else (http://127.0.0.1:${port ?? "?"}), what a session of Claude Code asks and does, so that you can answer from your phone.`,
    ...(events.includes("SessionStart") ? ["At a session's start they run a small script of Nebrio's."] : []),
    "Everything else in that file stays as it is; `nebrio hooks off` takes them out again.",
  ].join("\n")
}

/** The command at a session's start, as `installed.json` keeps it. */
function startCommand(settings: Said | null): { hookCommand?: string } {
  const groups = (settings?.hooks as Record<string, { hooks?: { command?: unknown }[] }[]> | undefined)?.SessionStart
  const c = groups?.[0]?.hooks?.[0]?.command
  return typeof c === "string" ? { hookCommand: c } : {}
}

async function hooksCommand(server: RunningServer, cmd: Said): Promise<Said> {
  const settings = server.hookSettings()
  const file = server.claudeSettingsFile
  const now = await server.ownHooks.stands()
  switch (cmd.do) {
    case "status":
      return { ok: true, in: (now?.hooks ?? 0) > 0, gate: now?.gate ?? false, listening: server.status().hooksPort !== null }
    case "show":
    case "on": {
      if (server.lies.beside) return { ok: false, says: HOOKS_ARE_THE_OTHERS }
      if (!settings) return { ok: false, says: "The hooks' port isn't open, so there are no hooks to put in." }
      if (!now) return { ok: false, says: `${file} can't be read as settings, so nothing is put in.` }
      if (cmd.do === "show" && now.hooks > 0) return { ok: true, written: true }
      if (cmd.do === "show" || cmd.yes !== true) return { ok: true, written: false, says: hookWords(settings, file, server.status().hooksPort) }
      if (!(await server.ownHooks.on())) return { ok: false, says: `${file} couldn't be changed: it is a link, read-only, or was changed meanwhile.` }
      remember(server.lies.state, { kind: "hook", path: file, ...startCommand(settings) }, Date.now())
      return { ok: true, written: true }
    }
    case "off": {
      const removed = await server.ownHooks.off()
      if (removed === null) return { ok: false, says: `${file} couldn't be changed: it is a link, read-only, or can't be read.` }
      forget(server.lies.state, "hook", file)
      return { ok: true, removed }
    }
    default:
      return { ok: false, says: "Hooks can be shown, asked for their status, or switched on or off." }
  }
}

/** The number each refusal of `nebrio work` ends with (PROTOCOL §11.18). */
const WORK_EXIT = { usage: EXIT.usage, no_session: EXIT.notYours, too_many: EXIT.busy, not_found: EXIT.notYours, other: EXIT.noServer } as const
async function workCommand(server: RunningServer, cmd: Said): Promise<Said> {
  const who: Caller = { pid: Number(cmd.pid), ...(typeof cmd.key === "string" ? { key: cmd.key } : {}) }
  const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined)
  const id = text(cmd.id) ?? ""
  const p = cmd.progress as { done?: unknown; of?: unknown } | undefined
  const r: WorkSays = cmd.do === "begin" ? await server.work.begin(who, text(cmd.name) ?? "", typeof cmd.of === "number" ? cmd.of : undefined)
    : cmd.do === "say" ? await server.work.say(who, id, text(cmd.words), typeof p?.done === "number" && typeof p.of === "number" ? { done: p.done, of: p.of } : undefined)
      : await server.work.end(who, id, cmd.how as WorkHow, text(cmd.words))
  return r.ok ? r : { ...r, exitCode: WORK_EXIT[r.cause] }
}

/** What Claude Code runs on, for the command: as a device has it, but for the yes, which is given at the terminal. */
function runsOnPort(server: RunningServer): RunsOnPort {
  const { accounts, starts, watcher } = server
  return {
    list: () => accounts.runsOn.list(),
    providers: accounts.providers,
    use: (req, yes) => accounts.runsOn.use(req, yes),
    removed: () => void accounts.stops.lookAll(),
    sessions: () => watcher.list().map((k) => ({ id: k.id, ...(k.summary.name ? { name: k.summary.name.text.text } : {}) })),
    // The answer is a session's id, or a refusal: nothing of this connection is used beside the yes.
    move: async (req, ask) => (await starts.handlers["session.move_to"]!({ type: "session.move_to", requestId: "owner", ...req }, { deviceId: "", connectionId: "", requestId: "owner", ask } as never)) as Awaited<ReturnType<RunsOnPort["move"]>>,
  }
}

export async function runOwnerCommand(server: RunningServer, cmd: Said, session?: AdminSession): Promise<Said | null> {
  const up = server.upkeep
  switch (cmd.cmd) {
    case "status":
      return { ok: true, status: server.status(), notices: server.notices.list().length, selfUpdate: up.selfUpdate.view(), debugLog: await up.logs.state() }
    case "self_update": {
      if (typeof cmd.on !== "boolean") return { ok: false, says: "Updating by itself is either on or off." }
      const r = await up.selfUpdate.setSwitch(cmd.on)
      if ("cannot" in r) return { ok: false, says: r.cannot }
      return { ok: true, already: r.already, selfUpdate: up.selfUpdate.view() }
    }
    case "folders": {
      if (cmd.takeBack === undefined) return { ok: true, folders: server.storage.settings.allowedFolders() }
      if (typeof cmd.takeBack !== "string") return { ok: false, says: "No folder was named." }
      const { already } = await server.storage.settings.takeFolderBack(cmd.takeBack)
      if (!already) server.settingsChanged()
      return { ok: true, already }
    }
    case "hooks":
      return hooksCommand(server, cmd)
    case "debug":
      return typeof cmd.on === "boolean" ? { ok: true, debugLog: await up.logs.switch(cmd.on) } : { ok: false, says: "The debug log is either on or off." }
    case "debug_state":
      return { ok: true, debugLog: await up.logs.state() }
    case "notices": {
      const list = server.notices.list()
      return { ok: true, notices: list, cleared: cmd.clear === true ? server.notices.clear() : 0 }
    }
    case "accounts":
      return runAccountsCommand({ accounts: server.accounts.agentAccounts, here: server.hereSignIns, known: knownProcesses(server), runsOn: runsOnPort(server), now: Date.now }, cmd, session)
    case "accounts_signin_over":
      return signInOver(session)
    case "work":
      return workCommand(server, cmd)
    // For `nebrio uninstall`: the isolated sessions' own sign-in, which only the agent can end.
    case "take_box_away": {
      if (askerOf(knownProcesses(server), cmd).kind !== "computer") return { ok: false, cause: "from_an_agent", exitCode: EXIT.notYours, says: "That can only be done in the owner's own shell." }
      return { ...(await server.sealed.isolatedBox.takeAway("claude_code")) }
    }
    case "for_doctor":
      return {
        ok: true, always: server.sealed.always.on(), claudeVersion: server.claudeVersion() ?? null, isolated: server.storage.settings.isOn("sealed"), outside: server.outside, speech: (up.speech.status().state as { kind: string }).kind,
        // What isolated sessions sent their maker that this version's list doesn't know (TS-109). Names, never a value.
        unlisted: server.sealed.unlisted(),
        // What our own parts take beside the isolated sessions that run (DESIGN §10.34).
        ownMemory: await server.sealed.ownMemory((sid) => {
          const tid = server.watcher.get(sid)?.terminalId
          return tid === undefined ? 0 : (server.terminals.tracker(tid)?.client.info.berthPid ?? 0)
        }).catch(() => null),
      }
    case "held_names": {
      // What the sessions in held terminals are called, for `nb <name>` and `nebrio agents`.
      const names = server.watcher.list().flatMap((k) => (k.terminalId ? [{ id: k.terminalId, sessionId: k.id, ...(k.summary.name ? { name: k.summary.name.text.text } : {}) }] : []))
      return { ok: true, names }
    }
    case "stop":
      // The answer is written first: this socket closes with the server.
      setTimeout(() => void server.stop(CLOSE.restarting), 20).unref()
      return { ok: true, says: "The server is stopping; sessions keep running." }
    default:
      return { ok: false, says: "That isn't a command this server knows." }
  }
}

export function openOwnerSocket(at: string, server: RunningServer): Promise<AdminOpen> {
  return openAdminSocket(at, async (cmd, session) => {
    try {
      const isolated = await runIsolatedCommand(server, cmd, session)
      if (isolated !== undefined) return isolated
      const sealed = await runSealedCommand(server, cmd, session)
      return sealed !== undefined ? sealed : await runOwnerCommand(server, cmd, session)
    } catch {
      return { ok: false, says: "The server couldn't do that; `nebrio logs` may say more." }
    }
  })
}
