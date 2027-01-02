/**
 * What the shell line runs in place of the agent (DESIGN §9.2): asks the server for a berth, starts it with the shell's own arguments,
 * environment and folder, and is this terminal's thin client until the agent ends or the person leaves.
 *
 * It never starts the agent itself. Until the berth has started it, anything that goes wrong is answered with null: nothing runs, and the shell
 * starts the agent as it always did. Once `held` was called the agent runs, and this process's exit code is the one to hand back.
 */
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { attach, type AttachEnd, type AttachIo } from "../attach.ts"
import { ID_PATTERN, isAccountFolder, isSessionKey, socketPath } from "../folder.ts"
import { launchBerth } from "../berth/launch.ts"
import type { Agent } from "../berth/protocol.ts"
import { AGENTS_COMMAND, ATTACH_COMMAND, COMMAND_SAYS, STATE_VARIABLE } from "../names.ts"
import { SHELL_ANSWER_CHARS, SHELL_ANSWER_MS, SHELL_BERTH_MS, SHELL_LAST_WORD_MS, SIZE_START, UNWATCHED_DAYS } from "../numbers.ts"

const comesBack = (id: string): string => `${ATTACH_COMMAND} ${id}`

/** The one variable by which each agent takes another folder for its account, as its maker documents it (DESIGN §10.5). */
const ACCOUNT_VARIABLE: Record<Agent, string> = { claude_code: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" }

/** The server's yes. `key`: the berth's, for `nebrio work` (DESIGN §10.31). `account`: the folder of the account in use, when it isn't the usual one. */
export interface Given {
  id: string
  key: string
  dir: string
  account?: string
  state?: string
}

export interface HoldRequest {
  /** The server's socket for this (`shell/door.ts`). Fixed when the shell line was put there, never from the environment. */
  door: string
  agent: Agent
  /** The agent as it was found when the shell line was put there: an absolute path. */
  program: string
  args: string[]
  env: Record<string, string | undefined>
  answerMs?: number
  berthMs?: number
}

/** Asks the server. Null: no server, no answer in time, or no. */
export function askServer(door: string, agent: Agent, ms = SHELL_ANSWER_MS): Promise<Given | null> {
  return new Promise((resolve) => {
    let got = ""
    const sock = net.createConnection(door)
    const timer = setTimeout(() => done(null), ms)
    function done(v: Given | null): void {
      clearTimeout(timer)
      sock.destroy()
      resolve(v)
    }
    sock.on("error", () => done(null))
    sock.on("close", () => done(null))
    sock.on("connect", () => sock.write(JSON.stringify({ cmd: "hold", agent }) + "\n"))
    sock.on("data", (d) => {
      got += d.toString("utf8")
      const end = got.indexOf("\n")
      if (end < 0) return got.length > SHELL_ANSWER_CHARS ? done(null) : undefined
      try {
        const a = JSON.parse(got.slice(0, end)) as { ok?: unknown; id?: unknown; key?: unknown; dir?: unknown; account?: unknown; state?: unknown }
        // An account that can't be read isn't passed over: the agent would start in another than the one in use.
        const good = a.ok === true && typeof a.id === "string" && ID_PATTERN.test(a.id) && isSessionKey(a.key) && typeof a.dir === "string" && path.isAbsolute(a.dir) &&
          (a.account === undefined || isAccountFolder(a.account)) && (a.state === undefined || (typeof a.state === "string" && path.isAbsolute(a.state)))
        if (good) return done({ id: a.id as string, key: a.key as string, dir: a.dir as string, ...(a.account !== undefined ? { account: a.account as string } : {}), ...(a.state !== undefined ? { state: a.state as string } : {}) })
      } catch {
        /* not an answer of ours */
      }
      done(null)
    })
  })
}

/** Holds the agent and shows it here. The exit code to end with, or null when nothing was started. */
export async function holdHere(r: HoldRequest, held: () => void, io?: AttachIo): Promise<number | null> {
  if (!path.isAbsolute(r.program)) return null
  const given = await askServer(r.door, r.agent, r.answerMs)
  if (!given) return null
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(r.env)) if (typeof v === "string") env[k] = v
  // Unless the person has said themselves which one, if only with an empty word.
  if (given.account !== undefined) env[ACCOUNT_VARIABLE[r.agent]] ??= given.account
  // The server that holds it is the one its commands are for, whichever the shell has a name for.
  if (given.state !== undefined) env[STATE_VARIABLE] = given.state
  else delete env[STATE_VARIABLE]
  let berthPid = 0
  const berthMs = r.berthMs ?? SHELL_BERTH_MS
  let startBy = 0
  try {
    const folder = process.cwd()
    const hello = await launchBerth(given.dir, {
      agent: r.agent, program: r.program, args: r.args, folder, env, id: given.id, sessionKey: given.key, origin: "owner_shell", waitForShellMs: berthMs,
      cols: process.stdout.columns || SIZE_START.cols, rows: process.stdout.rows || SIZE_START.rows,
      ...(env.TERM ? { term: env.TERM } : {}), ...(sameFolder(env.PWD, folder) ? { cwd: env.PWD! } : {}),
    }, berthMs)
    berthPid = hello.berthPid
    startBy = hello.startedAt + berthMs
  } catch {
    return null
  }
  const comeBack = comesBack(given.id)
  const end = await attach(socketPath(given.dir, given.id), io, {
    fresh: true, signals: true, comeBack, connected: held, answerMs: Math.max(1, startBy - Date.now()) + SHELL_LAST_WORD_MS,
  })
  if (end.how === "not_reached") {
    // A berth that is late starts no agent by itself (`waitForShellMs`). It is ended all the same, in case only its word came too late.
    try {
      process.kill(berthPid, "SIGTERM")
    } catch {
      /* gone */
    }
    return null
  }
  return sayEnd(end, comeBack, io?.stderr ?? process.stderr)
}

/** Shows a held terminal again on this screen (`nebrio attach <id>`). 0 once it was shown, 1 when it can't be or was lost (PROTOCOL §10.7). */
export async function attachHeld(dir: string, id: string, o: { io?: AttachIo } = {}): Promise<number> {
  const err = o.io?.stderr ?? process.stderr
  if (!ID_PATTERN.test(id)) {
    err.write(`${COMMAND_SAYS}that isn't the id of a held session; \`${AGENTS_COMMAND}\` lists them.\n`)
    return 1
  }
  const comeBack = comesBack(id)
  const end = await attach(socketPath(dir, id), o.io, { signals: true, comeBack })
  sayEnd(end, comeBack, err)
  return end.how === "lost" || end.how === "not_reached" ? 1 : 0
}

/** Says how it ended where the person would wonder, and nothing where the agent simply ended, as without all this. The exit code. */
export function sayEnd(end: AttachEnd, comeBack: string, err: NodeJS.WritableStream): number {
  const say = (words: string): boolean => err.write(`${COMMAND_SAYS}${words}\n`)
  switch (end.how) {
    case "ended":
      if (end.ended.why === "ended_by_request") say("this session was ended from elsewhere.")
      if (end.ended.why === "closed_unwatched") say(`this session was closed: for ${UNWATCHED_DAYS === 1 ? "a day" : `${UNWATCHED_DAYS} days`} nobody watched it and nothing happened in it.`)
      if (end.ended.signal) return 128 + (os.constants.signals[end.ended.signal as NodeJS.Signals] ?? 1)
      return end.ended.exitCode ?? 0
    case "left":
      say(`the agent runs on unseen. To look: ${comeBack}`)
      return 0
    case "lost":
      say(`the way to the agent broke off here, which says nothing about the agent. ${comeBack} tries again.`)
      return 1
    case "hung_up":
      return 129
    case "not_reached":
      say(`no such session is held now; \`${AGENTS_COMMAND}\` lists them.`)
      return 1
  }
}

/** Whether the shell's own word for the folder (it may go through links) is this folder. */
function sameFolder(pwd: string | undefined, folder: string): boolean {
  if (!pwd || !path.isAbsolute(pwd)) return false
  try {
    const a = fs.statSync(pwd), b = fs.statSync(folder)
    return a.dev === b.dev && a.ino === b.ino
  } catch {
    return false
  }
}
