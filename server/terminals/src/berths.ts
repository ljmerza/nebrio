/**
 * `berths.json` (STORAGE §2.8): the terminals the server's berths keep, with what no berth knows: the session each one shows. Written
 * through the storage piece (whole, 0600, damaged ones set aside). The berths themselves are always the truth: the file is never needed to find
 * one, and what it says of a terminal that isn't there is dropped once the server has looked.
 */
import type { BerthRecord } from "../../../contract/ts/server-model.ts"
import type { StartedBy } from "../../../contract/ts/sealed.ts"
import type { BerthsFile } from "../../../contract/ts/storage.ts"
import { FILES, JsonStore, type StateFolder } from "../../storage/src/index.ts"
import type { TerminalsServer } from "./terminals.ts"

export interface Berths {
  get(terminalId: string): BerthRecord | undefined
  list(): BerthRecord[]
  /** The session a terminal shows, as its watcher knows it; null when it isn't known any more. False when there is no such terminal. */
  setSession(terminalId: string, sessionId: string | null): boolean
  /** Everything told so far is on disk (or couldn't be written; the storage piece has told the owner then). */
  idle(): Promise<void>
  stop(): void
}

/** Who started the session a terminal shows, as far as its berth knows (`SessionSummary.startedBy`): the person at the computer, or not known here. */
export function startedByOf(r: BerthRecord | undefined): StartedBy | undefined {
  return r?.origin === "owner_shell" ? { kind: "computer" } : undefined
}

/** Opens the file and keeps it in step with `terminals`. Resolves once the berths have been looked for and the file says what is there. */
export async function keepBerths(terminals: TerminalsServer, folder: StateFolder): Promise<Berths> {
  const store = await JsonStore.open<BerthsFile>(folder, { ...FILES.berths, file: FILES.berths.path() })
  await terminals.ready()
  const sessions = new Map<string, string>()
  for (const h of store.get().berths) {
    const now = terminals.get(h.id)
    if (now && now.startedAt === h.startedAt && h.sessionId) sessions.set(h.id, h.sessionId)
  }
  let last = Promise.resolve()

  function rows(): BerthsFile["berths"] {
    return terminals.list().map((t) => {
      const sessionId = sessions.get(t.terminalId)
      return {
        id: t.terminalId, pid: terminals.tracker(t.terminalId)?.client.info.berthPid ?? 0, agent: t.agent, folder: t.folder, startedAt: t.startedAt,
        fromOwnerShell: terminals.record(t.terminalId)?.origin === "owner_shell", ...(sessionId ? { sessionId } : {}),
      }
    }).sort((a, b) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1))
  }

  /** What was last given to be written, so that a screen that merely changes writes nothing. */
  let given = ""
  function write(): void {
    const now = JSON.stringify(rows())
    if (now === given) return
    given = now
    last = store.update((f) => {
      // A row's fields this version doesn't know stay with it.
      const before = new Map(f.berths.map((h) => [h.id, h]))
      f.berths = (JSON.parse(now) as BerthsFile["berths"]).map((h) => {
        const old = before.get(h.id)
        if (!old || old.startedAt !== h.startedAt) return h
        const { sessionId: _gone, ...kept } = old
        return { ...kept, ...h }
      })
    }).then(() => {}, () => {
      // Not written: tried again at the next change.
      if (given === now) given = ""
    })
  }
  write()
  const off = terminals.onChange((id, now) => {
    if (!now) sessions.delete(id)
    write()
  })

  const get = (id: string): BerthRecord | undefined => {
    const r = terminals.record(id)
    const sessionId = sessions.get(id)
    return r && { ...r, ...(sessionId ? { sessionId } : {}) }
  }
  await last
  return {
    get,
    list: () => terminals.list().map((t) => get(t.terminalId)).filter((r): r is BerthRecord => r !== undefined),
    setSession(id, sessionId) {
      if (!terminals.get(id)) return false
      if (sessionId === null) sessions.delete(id)
      else sessions.set(id, sessionId)
      write()
      return true
    },
    idle: () => last,
    stop: () => void off(),
  }
}
