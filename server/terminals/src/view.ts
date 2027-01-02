/**
 * Who sees a terminal on `/v1/terminal` (PROTOCOL §8; CS-26, VS-31): a session's own, or the one an agent's sign-in runs in. The connection has proved
 * whose it is before it asks here, so the only question left is whether there is such a terminal. A device that is removed loses its open views in that
 * moment.
 */
import type { RefusalOf } from "../../codec/src/index.ts"
import { openTerminalChannel, type ChannelHandle } from "./channel.ts"
import type { ChannelEnd, ChannelSocket, SessionsInTerminals, UntilRemoved } from "./ports.ts"

/** As the address names it. `earlier`: so many lines from before now, in the first screen. */
export type WhichTerminal = { session: string; earlier: number } | { signIn: string }

export type OpenView = (socket: ChannelSocket) => ChannelHandle

export interface TerminalViewsOptions {
  /** The berths' folder. */
  dir: string
  sessions: SessionsInTerminals
  signIns: { view(attemptId: string): OpenView | null }
  untilRemoved?: UntilRemoved
}

export interface TerminalViews {
  /** How to open its channel, or why it can't be. */
  find(which: WhichTerminal): { open(socket: ChannelSocket): ChannelEnd } | { refused: RefusalOf<"gone" | "moved" | "not_controllable" | "server_broke"> }
  /** Closes every view: the server stops. */
  stop(): void
}

export function createTerminalViews({ dir, sessions, signIns, untilRemoved = () => () => {} }: TerminalViewsOptions): TerminalViews {
  const views = new Set<ChannelHandle>()
  let stopped = false

  function ofSession(first: string, terminalId: string, earlier: number): OpenView {
    return (socket) => {
      let sessionId = first
      const mayType = (): boolean => {
        const now = sessions.terminalOf(sessionId)
        return "terminalId" in now && now.terminalId === terminalId
      }
      const view = openTerminalChannel(socket, { dir, terminalId, mayType, earlier })
      // Cleared or gone back: the view goes along with its terminal, and only then may be typed in again.
      const stop = sessions.onOtherSession(terminalId, (to) => {
        sessionId = to
        view.shows(to)
      })
      return { ...view, end: { ...view.end, closed: (code) => (stop(), view.end.closed(code)) } }
    }
  }

  /** Kept until it is closed, so that whoever is removed and a server that stops can end it. */
  const kept = (open: OpenView) => (socket: ChannelSocket): ChannelEnd => {
    const view = open(socket)
    views.add(view)
    const unwatch = untilRemoved(socket.deviceId, () => view.close("device_removed"))
    if (stopped) view.close("server_stopping")
    return {
      frame: (data) => view.end.frame(data),
      lastFrame: (code) => view.end.lastFrame(code),
      closed(code) {
        views.delete(view)
        unwatch()
        view.end.closed(code)
      },
    }
  }

  return {
    find(which) {
      if ("signIn" in which) {
        const open = signIns.view(which.signIn)
        return open ? { open: kept(open) } : { refused: { cause: "gone", says: "Begin another sign-in: this one is closed.", retry: "no" } }
      }
      const at = sessions.terminalOf(which.session)
      return "terminalId" in at ? { open: kept(ofSession(which.session, at.terminalId, which.earlier)) } : at
    },
    stop() {
      stopped = true
      for (const v of views) v.close("server_stopping")
    },
  }
}
