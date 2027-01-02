/**
 * Where the owner's shell asks the server for a berth (DESIGN §9.2). One command, `hold`: the server gives an id and a key (`NEBRIO_SESSION_KEY`,
 * DESIGN §10.31) and says in which folder its berths are; the shell's client starts the berth itself, with both, so that the agent has the shell's own
 * arguments, environment, folder and limits, and none of them pass through the server. The answer is the server's yes; without one in time the agent starts plainly.
 *
 * The answer also has the folder of the account in use (DESIGN §10.27), when that isn't the agent's usual one. Which variable it goes in is the
 * client's to know: an answer can't name one.
 */
import crypto from "node:crypto"
import { isAccountFolder, newSessionKey, newTerminalId } from "../folder.ts"
import type { Agent } from "../berth/protocol.ts"
import { SHELL_DOOR_IDLE_MS } from "../numbers.ts"
import type { CommandAnswer, CommandSocket, OpenCommandSocket } from "../ports.ts"

export interface DoorOptions {
  /** The folder the server watches for its berths (`TerminalsServer.dir`). */
  dir: string
  /** Asked each time; false makes the agent start plainly: a server that is stopping, or has this turned off. */
  may?: (agent: Agent) => boolean
  /**
   * The folder of the account in use for this agent (DESIGN §10.5), asked each time; undefined is the usual folder. When it throws, or gives what
   * isn't a whole path, the agent starts plainly: never in an account nobody chose.
   */
  account?: (agent: Agent) => string | undefined | Promise<string | undefined>
  /** The server's state folder, where it isn't the usual one: what runs in the session finds the server by it. */
  state?: string | undefined
}

const NOT_NOW = { ok: false, says: "Not now." } as const

export function holdCommand(o: DoorOptions): CommandAnswer {
  return async (c) => {
    if (c.cmd !== "hold") return { ok: false, says: "No such command here." }
    if (c.agent !== "claude_code" && c.agent !== "codex") return { ok: false, says: "Name an agent." }
    if (o.may && !o.may(c.agent)) return NOT_NOW
    let account: string | undefined
    try {
      account = await o.account?.(c.agent)
    } catch {
      return NOT_NOW
    }
    if (account !== undefined && !isAccountFolder(account)) return NOT_NOW
    return { ...(account !== undefined ? { account } : {}), ...(o.state !== undefined ? { state: o.state } : {}), ok: true, id: newTerminalId((n) => crypto.randomBytes(n)), key: newSessionKey(), dir: o.dir }
  }
}

/** Opens the door at `socketPath` with the connection's own way of opening the owner's sockets. */
export function openShellDoor(open: OpenCommandSocket, socketPath: string, o: DoorOptions): Promise<CommandSocket> {
  return open(socketPath, holdCommand(o), SHELL_DOOR_IDLE_MS)
}
