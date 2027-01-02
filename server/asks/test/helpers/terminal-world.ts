/**
 * The given terminals with the made-up agent under a real berth, the given typist, and the sessions' stand-in told what the screen shows.
 */
import { mask } from "../../../conversations/src/index.ts"
import { createTerminals, createTypist, type TerminalsServer } from "../../../terminals/src/index.ts"
import type { Terminals } from "../../src/ports.ts"
import { startDrawn, type Drawn } from "./held.ts"
import { makeRig, type Rig, type RigOptions } from "./rig.ts"
import { removeDir, tempDir } from "./world.ts"

export const FAST_TYPING = { gapMs: 5, settleMs: 800, wordsShowMs: 3_000, conversationMs: 2_000, stopMs: 3_000, turnMs: 4_000 }

export interface TerminalRig {
  rig: Rig
  terminals: TerminalsServer
  drawn: Drawn
  terminalId: string
  pid: number
  close(): Promise<void>
}

/** One session shown in one held terminal running the made-up agent. `told`: what stands around the terminals for those who read menus. */
export async function terminalRig(sessionId: string, o: RigOptions & { told?: (t: TerminalsServer, rig: () => Rig) => Terminals } = {}): Promise<TerminalRig> {
  const dir = tempDir("term")
  const { drawn, terminalId, pid, end } = await startDrawn(dir)
  const terminals = createTerminals({ dir, mask })
  await terminals.ready()
  const { told: wrap, ...rest } = o
  let rig: Rig
  const told = wrap?.(terminals, () => rig) ?? terminals
  rig = await makeRig({
    terminals: { list: () => told.list(), onChange: (fn) => told.onChange(fn), tracker: (id) => terminals.tracker(id) },
    typist: (stillShows) => createTypist(terminals, { stillShows, conversation: { timesSaid: async (_id, words) => drawn.timesSaid(words) }, timing: FAST_TYPING }),
    ...rest,
  })
  rig.sessions.add(sessionId, { terminalId })
  // The screen decides menus and whether a turn runs.
  const mirror = (id: string) => {
    const k = rig.sessions.get(sessionId)
    const t = k?.terminalId === id ? told.list().find((x) => x.terminalId === id) : undefined
    if (!t) return
    const { screen } = t
    rig.sessions.set(sessionId, (_k, s) => {
      if (screen.kind === "menu") s.menu = screen.menu
      else delete s.menu
    })
    if (screen.kind === "box") rig.sessions.setState(sessionId, screen.working ? { kind: "under_way", because: "main" } : { kind: "at_rest", outcome: "done" })
  }
  const unsub = told.onChange((id) => mirror(id))
  mirror(terminalId)
  return {
    rig, terminals, drawn, terminalId, pid,
    async close() {
      unsub()
      await rig.close()
      terminals.stop()
      await end()
      removeDir(dir)
    },
  }
}
