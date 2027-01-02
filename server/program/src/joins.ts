/**
 * The seams between pieces that were built each by itself: every function turns what one side says into what the other takes, and decides
 * nothing.
 */
import fs from "node:fs"
import path from "node:path"
import { insideOf } from "../../accounts/src/index.ts"
import type { SealedFile } from "../../../contract/ts/storage.ts"
import type { SessionToolServers } from "../../upkeep/src/index.ts"
import type { RunningSession } from "../../upkeep/src/ports.ts"
import type { ConversationFiles, LessReachRecord, TurnedCall, TurnedCalls, WorkCall, WorkNews } from "../../conversations/src/index.ts"
import type { Conversations as FilesReads, WorkCall as FilesCall, WorkNews as FilesNews } from "../../files/src/ports.ts"
import type { ServerStorage, TurnedCallsStore } from "../../storage/src/index.ts"
import type { Known, Parts as CardParts, Watcher } from "../../sessions/src/index.ts"
import type { TasksNews } from "../../sessions/src/sessions.ts"
import type { AgentNews as AskNews, ListedTask as AskTask, Parts as AskParts, ToolCallSet, Sessions as AskSessions } from "../../asks/src/index.ts"
import type { CodexServer } from "../../codex/src/index.ts"
import type { HelperNews, SessionsHear } from "../../codex/src/ports.ts"
import type { StartsPiece } from "../../start/src/index.ts"

/** The asks read the agent's words of a list into the contract's; the sessions read the agent's own. */
const AGENTS_WORD = { helper: "subagent", workflow: "workflow", command: "shell", watch: "monitor", tool_call: "MCP task", other: "other" } as const
function asListed({ kind, runs, name, description, agentType: _a, ...t }: AskTask): NonNullable<TasksNews["tasks"]>[number] {
  const said = description ?? name
  return { ...t, type: AGENTS_WORD[kind], status: runs ? "running" : "completed", ...(said !== undefined ? { description: said } : {}) }
}

/** The asks hand the list of a stop along with their news; the sessions take it by itself, before the word that the turn is over. */
export function hearsAsks(w: Watcher): AskSessions & Pick<ToolCallSet, "hearToolCall"> {
  return {
    hear(news: AskNews) {
      if (news.kind === "turn_ended" || news.kind === "helper_ended" || news.kind === "helper_goes_on") {
        const { kind: _k, tasks, ...from } = news
        const { agent, sessionId, at, pid, terminalId, path } = from
        const helperId = "helperId" in from ? from.helperId : undefined
        w.hearTasks({
          agent, sessionId, at, ...(pid !== undefined ? { pid } : {}), ...(terminalId !== undefined ? { terminalId } : {}), ...(path !== undefined ? { path } : {}),
          ...(helperId !== undefined ? { helperId } : {}), ...(tasks ? { tasks: tasks.map(asListed) } : {}),
        })
        // Sent back: it goes on, and nothing of it has ended.
        if (news.kind === "helper_goes_on") return
      }
      w.hear(news)
    },
    hearToolCall: (news) => w.hearToolCall(news),
    get: (id) => w.get(id),
    list: () => w.list(),
    onChange: (told) => w.onChange(told),
    part(id, part, value) {
      const its: Pick<CardParts, keyof AskParts>[typeof part] | null = value
      w.part(id, part, its)
    },
    movedTo: (id) => w.movedTo(id),
    clearedFrom: (id) => w.clearedFrom(id),
  }
}

/** Codex tells its helpers one by one; the sessions take them as the whole list of a moment. Until it was told whole, or when that is lost, nothing is said. */
export function hearsCodex(w: Watcher): SessionsHear {
  const now = new Map<string, Map<string, Extract<HelperNews, { kind: "runs" }>["helper"]>>()
  const tell = (n: HelperNews, tasks?: TasksNews["tasks"]): void => w.hearTasks({ agent: "codex", sessionId: n.sessionId, at: n.at, ...(tasks ? { tasks } : {}) })
  return {
    hear(news) {
      // A limit isn't a word of the sessions': the turn failed, and the accounts say what stands in the way.
      if (news.kind === "turn_ended") {
        const { watching: _w, ...ended } = news
        w.hear({ ...ended, how: news.how === "wall" ? "failed" : news.how })
      } else w.hear(news)
      if (news.kind === "left") now.delete(news.sessionId)
    },
    hearToolCall: (news) => w.hearToolCall(news),
    hearHelpers(n) {
      if (n.kind === "not_known") {
        now.delete(n.sessionId)
        return tell(n)
      }
      if (n.kind === "now") now.set(n.sessionId, new Map(n.helpers.map((h) => [h.helperId, h])))
      else if (!now.has(n.sessionId)) now.set(n.sessionId, new Map())
      const all = now.get(n.sessionId)!
      if (n.kind === "runs") all.set(n.helper.helperId, n.helper)
      if (n.kind === "ended") all.delete(n.helperId)
      tell(n, [...all.values()].map((h) => ({ taskId: h.helperId, type: AGENTS_WORD.helper, status: "running", ...(h.name !== undefined ? { description: h.name } : {}) })))
    },
  }
}

/** The storage's tickets as the chat shows them: which helper's call became which isolated session. */
export function turnedHelpers(store: TurnedCallsStore, onSession: (told: (sessionId: string) => void) => () => void): TurnedCalls {
  return {
    get(sessionId, callId) {
      const c = store.list().find((x) => x.askedIn === sessionId && x.toolUseId === callId)
      if (!c) return undefined
      const out: TurnedCall = {}
      if (c.sessionId !== undefined) out.sessionId = c.sessionId
      if (c.record) {
        out.outcome = c.record.outcome
        out.record = c.record.says
      }
      if (c.endedAt !== undefined) out.endedAt = c.endedAt
      return out
    },
    // A change of the isolated session is one of the chat that asked for it.
    onChange: (told) =>
      onSession((id) => {
        for (const c of store.list()) if (c.sessionId === id || c.askedIn === id) told(c.askedIn)
      }),
  }
}

/** Whoever can look into a running session of each agent: through its terminal, or through the agent's own server. */
export interface LooksInside {
  claude_code(): StartsPiece["toolServers"]
  codex(): Pick<CodexServer, "toolServer"> | null
}
/** The MCP servers of running sessions, asked of the sessions themselves. Nothing here starts one (NS-23). What it says of prompts and resources neither agent shows. */
export function toolServersOfSessions(w: Pick<Watcher, "get" | "list" | "movedTo">, inside: LooksInside): SessionToolServers {
  const running = (k: Known | undefined): RunningSession | undefined => {
    const agent = (["claude_code", "codex"] as const).find((a) => a === k?.summary.agent)
    if (!k || !agent) return undefined
    const accountId = k.summary.account?.accountId
    return { id: k.id, agent, folder: k.summary.project.folder, ...(accountId !== undefined ? { accountId } : {}) }
  }
  return {
    where(id) {
      const k = w.get(id)
      const s = running(k)
      if (!s) {
        const move = w.movedTo(id)
        return move ? { kind: "moved", move } : { kind: "gone" }
      }
      return k!.summary.control === "types" ? { kind: "here", ...s } : { kind: "watched", agent: s.agent, folder: s.folder, ...(s.accountId !== undefined ? { accountId: s.accountId } : {}) }
    },
    running: (agent) =>
      w.list().filter((k) => k.summary.agent === agent && k.summary.control === "types").sort((a, b) => b.summary.stirredAt - a.summary.stirredAt).flatMap((k) => running(k) ?? []),
    async read(id, name) {
      const got = running(w.get(id))?.agent === "codex" ? await inside.codex()?.toolServer(id, name) : await inside.claude_code().read(id, name)
      return got ? { ...got, prompts: [], resources: [] } : null
    },
    switch: async (id, name, on) =>
      running(w.get(id))?.agent === "codex" ? { not: "Codex can't turn an MCP server on or off for one session.", later: false } : inside.claude_code().switch(id, name, on),
  }
}

/**
 * A session's own work, as "Its changes" takes it. A call that was cut off, or whose end nobody tells, may have done something: its end is
 * said to be unknown, never that it did nothing.
 */
const CALL_STATE = { running: "running", done: "done", failed: "failed", stopped: "not_known", not_run: "not_run", not_said: "not_known" } as const
function callOf(c: WorkCall): FilesCall {
  const always = {
    callId: c.callId, state: CALL_STATE[c.state], ...(c.helperId !== undefined ? { helperId: c.helperId } : {}), ...(c.copied ? { copied: true } : {}),
    ...(c.startedAt !== undefined ? { startedAt: c.startedAt } : {}), ...(c.endedAt !== undefined ? { endedAt: c.endedAt } : {}),
  }
  if (c.kind === "command") return { ...always, kind: "command", command: c.command }
  return { ...always, kind: "file", tool: c.tool, certain: c.certain, files: c.files.map((f) => ({ path: f.path, how: f.how ?? "changed", ...(f.from !== undefined ? { from: f.from } : {}) })) }
}
const workOf = (n: WorkNews): FilesNews => ({ ...n, calls: n.calls.map(callOf) })
export function workForFiles(c: ConversationFiles): FilesReads {
  return {
    watchWork: (at, told) => c.watchWork(at, (n) => told(workOf(n))),
    lookWork: async (at) => {
      const n = await c.lookWork(at)
      return n && workOf(n)
    },
  }
}

/** What an isolated session's own record in the state folder says beside its card. Undefined: it has none. One that can't be read says nothing. */
function recordOnDisk(state: string, sessionId: string): Partial<SealedFile> | undefined {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(sessionId)) return undefined
  try {
    const r: unknown = JSON.parse(fs.readFileSync(path.join(state, "sealed", `${sessionId}.json`), "utf8"))
    return typeof r === "object" && r !== null ? r : {}
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? undefined : {}
  }
}

/** In whose folder an isolated session's conversation lies: after `/clear` in the one it began in, which only the record says. */
export function keptWithOf(state: string, sessionId: string): LessReachRecord | undefined {
  const r = recordOnDisk(state, sessionId)
  return r && (typeof r.keptWith === "string" ? { keptWith: r.keptWith } : {})
}

/**
 * The address and key an isolated session's provider is asked with, for one that goes on after a restart of the server. The isolated sessions are taken
 * up again before the accounts, which need them, are there; so it is read from what is kept: the session's own record names the provider.
 */
export function keyOfSession(storage: Pick<ServerStorage, "providers">, state: string, sessionId: string): Record<string, string> | null {
  const providerId = recordOnDisk(state, sessionId)?.providerId
  const p = providerId === undefined || storage.providers.lost ? undefined : storage.providers.get(providerId)
  return insideOf(p)
}
