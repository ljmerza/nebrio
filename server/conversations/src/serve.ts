/**
 * The requests this part answers: following and paging a chat, where a session is, the history, the search, a session's use and its
 * background commands. Handed to the codec's table (`defineHandlers`); the live connection comes with each request (`Caller`).
 */
import { ok, refuse, type Handler, type SessionUse } from "../../codec/src/index.ts"
import type { ConversationRef, SessionMove } from "../../codec/src/index.ts"
import { backgroundCommands } from "./background.ts"
import type { Follower } from "./chat.ts"
import type { Chats, ConversationFiles } from "./conversations.ts"
import type { Finder, Located } from "./finding.ts"
import { USE_FRESH_MS } from "./limits.ts"
import type { Caller, Clock, KnownSessions } from "./ports.ts"
import { readUse } from "./use.ts"

type Served = "chat.follow" | "chat.page" | "chat.unfollow" | "history.page" | "search.history" | "session.background_commands" | "session.lookup" | "session.use"

export function channelKey(ref: ConversationRef): string {
  return `chat:${ref.sessionId}/${ref.helperId ?? ""}`
}

const FILE_GONE = "This conversation's file was deleted."

/** Where it went on, in the sentences of PROTOCOL §3.5. `toCodex`: undefined where the agent it went to isn't known. */
export function movedSays(how: SessionMove["how"], toCodex?: boolean): string {
  switch (how) {
    case "cleared":
      return "This was cleared. Continue in the conversation started after it."
    case "moved_agent":
      return `${toCodex === undefined ? "The other agent" : toCodex ? "Codex" : "Claude Code"} has taken this over. Continue in its session.`
    case "went_back":
      return "This was rewound. Continue in the conversation started from there."
    case "copied":
      return "This was removed from the list. Continue in its copy."
    case "moved_provider":
      return "This moved to another provider. Continue in the session under its name."
    case "moved_account":
      return "This moved to another account. Continue in the session under its name."
  }
  return "A newer session has replaced this. Continue in the one started last."
}

export interface ServeOptions {
  chats: Chats
  files: ConversationFiles
  finder: Finder
  sessions: KnownSessions
  clock: Clock
}

export function conversationHandlers(o: ServeOptions): { [K in Served]: Handler<K, Caller> } {
  const { chats, files, finder, sessions, clock } = o
  const refused = async (why: Exclude<Located, { at: unknown }>) => {
    if (why.refused !== "moved") return refuse("gone", FILE_GONE)
    const to = why.moved.how === "moved_agent" ? await finder.whichAgent(why.moved.to) : undefined
    return refuse("moved", movedSays(why.moved.how, to === undefined ? undefined : to === "codex"), "no", { moved: why.moved })
  }
  /** What each session used, by the last reading or the one now running. Whoever asks within half a minute of it gets the same. */
  const uses = new Map<string, { at: number; use: Promise<SessionUse | null> }>()
  return {
    "chat.follow": async (req, caller) => {
      const channel = caller.follow(channelKey(req.conversation))
      const follower: Follower = { send: (u) => channel.send(u) }
      const r = await chats.follow(req.conversation, req.cursor, follower)
      if ("refused" in r) return refused(r.refused)
      channel.onEnd(() => chats.unfollow(req.conversation, follower))
      if (!channel.open) chats.unfollow(req.conversation, follower)
      return ok(r.ok)
    },
    "chat.unfollow": (req, caller) => ok({ done: true, already: !caller.unfollow(channelKey(req.conversation)) }),
    "chat.page": async (req) => {
      const r = await chats.page(req.conversation, req.before, req.limit)
      return "refused" in r ? refused(r.refused) : ok(r.ok)
    },
    "session.lookup": async (req) => ok(await finder.lookup(req.sessionId)),
    "history.page": async (req) => ok(await finder.history(req.days, req.beforeDay)),
    "search.history": async (req) => ok(await finder.search(req.query)),
    "session.use": async (req) => {
      const { sessionId } = req
      const where = await finder.locate(sessionId)
      if ("refused" in where) {
        if (where.refused !== "not_yet") return refused(where)
        return ok({ memory: { kind: "unknown", why: "not_known" }, usesPlanWindows: sessions.usesPlanWindows(sessionId), readAt: clock.now() })
      }
      const now = clock.now()
      for (const [id, u] of uses) if (now - u.at >= USE_FRESH_MS) uses.delete(id)
      let u = uses.get(sessionId)
      if (!u) {
        u = { at: now, use: readUse(where.at, { usesPlanWindows: sessions.usesPlanWindows(sessionId), readAt: now, paidElsewhere: sessions.paidElsewhere(sessionId) }) }
        uses.set(sessionId, u)
      }
      const use = await u.use
      return use ? ok(use) : refused({ refused: "gone" })
    },
    "session.background_commands": async (req) => {
      const where = await finder.locate(req.sessionId)
      if ("refused" in where) return where.refused === "not_yet" ? ok({ commands: [] }) : refused(where)
      const said = await files.look(where.at)
      return said ? ok({ commands: backgroundCommands(said, sessions.runsSince(req.sessionId)) }) : refused({ refused: "gone" })
    },
  }
}
