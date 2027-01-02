/**
 * What an isolated session started by a command does, for the isolated sessions' `Talk`: its steps, what it waits for, its questions, and its
 * words at the end of a turn, put together from the watcher (state, asks, stops) and the conversation's reader (steps and words). Writing to it and
 * answering it go through the asks' own handlers, as from a device.
 *
 * Steps and the end of a turn come from one place, the conversation's own file, in its order: a step told after "it is done" would make the
 * session look at work again.
 */
import { randomUUID } from "node:crypto"
import type { Ask, ChatEntry, Refusal } from "../../codec/src/index.ts"
import type { Chats, ChatUpdate } from "../../conversations/src/index.ts"
import type { Handlers, RequestContext } from "../../live/src/index.ts"
import type { CommandNews, Did, Talk } from "../../isolated/src/index.ts"
import type { Known, Watcher } from "../../sessions/src/index.ts"

export interface TalkOptions {
  /** The watcher: a session as it is now, and told of its changes. */
  sessions: Pick<Watcher, "get" | "onChange">
  /** The conversations as devices follow them. */
  chats: () => Pick<Chats, "follow" | "unfollow" | "view">
  /** The asks' handlers, asked as the owner. */
  handlers: () => Pick<Handlers, "ask.answer" | "message.send">
}

const DOWN = "The session gives no answer. It may be just starting, or just ending."

/** The owner at this computer asks: there is no device to be asked back. */
const OWNER = { deviceId: "this computer", requestId: "" } as RequestContext

export function talk(o: TalkOptions): Talk {
  /** Undefined: it broke. Asked as this computer's owner, who is there himself: nothing here is asked back. */
  const did = async (asked: () => unknown): Promise<Did> => {
    try {
      const r = (await asked()) as { refused?: Refusal } | null
      return r?.refused ? { ok: false, says: r.refused.says } : { ok: true }
    } catch {
      return { ok: false, says: DOWN }
    }
  }
  return {
    watch(sessionId, on) {
      let over = false
      const tell = (n: CommandNews): void => {
        if (!over) on(n)
      }

      // ---- the watcher: asks, and what it waits for
      const open = new Set<string>()
      let wall = ""
      /** A turn is open in the conversation's file: only that says it is at work (the watcher may say so a moment late). */
      let atWork = false
      /**
       * Its last words, read before its card says that it rests: told once it does, or after a second. Before that the runner
       * takes it for at work, and couldn't say with them when it finishes.
       */
      let words: { say: () => void; late: NodeJS.Timeout } | null = null
      const speak = (): void => {
        const w = words
        words = null
        if (!w) return
        clearTimeout(w.late)
        w.say()
      }
      const look = (k: Known | null | undefined): void => {
        if (!k || over) return
        const asks = k.summary.asks.filter((a): a is Ask => ["plan", "question", "tool"].includes((a as Ask).kind))
        const had = open.size
        for (const id of [...open]) {
          if (asks.some((a) => a.id === id)) continue
          open.delete(id)
          tell({ kind: "settled", askId: id })
        }
        for (const ask of asks) {
          if (open.has(ask.id)) continue
          open.add(ask.id)
          tell({ kind: "question", ask })
        }
        if (had > 0 && open.size === 0 && atWork) tell({ kind: "waiting", for: "agent" })
        const now = k.summary.stop ? wallOf(k) : ""
        if (now !== wall) {
          wall = now
          if (now === "failed") tell({ kind: "failed" })
          else if (now === "limit") tell({ kind: "waiting", for: "limit" })
        }
        if (rests(k)) speak()
        if (k.at) void follow()
      }

      // ---- the conversation: steps, and the end of each turn
      const steps = new Set<string>()
      let turnBefore = ""
      let following: "asked" | "no" | "yes" = "no"
      const follower = {
        send: (u: ChatUpdate) => {
          read(u.upserts)
          // The file was read again: a follow like any device's.
          if (u.epoch !== epoch && !over) {
            following = "no"
            void follow()
          }
        },
      }
      let epoch = ""
      const follow = async (): Promise<void> => {
        if (following !== "no" || over) return
        following = "asked"
        const r = await o.chats().follow({ sessionId }, undefined, follower).catch(() => null)
        if (!r || "refused" in r) {
          following = "no" // looked at again at the session's next change
          return
        }
        following = "yes"
        epoch = r.ok.epoch
        if (over) return void o.chats().unfollow({ sessionId }, follower)
        read(r.ok.entries)
      }
      function read(entries: readonly ChatEntry[]): void {
        if (entries.some((e) => !steps.has(e.id) && stepOf(e) !== null)) speak()
        for (const e of entries) {
          const text = stepOf(e)
          if (text === null || steps.has(e.id)) continue
          steps.add(e.id)
          tell({ kind: "step", text })
        }
        const said = o.chats().view({ sessionId })?.reader.said()
        if (!said) return
        if (said.turn.kind === "open") speak()
        if (said.turn.kind === "open" && !atWork) {
          atWork = true
          if (open.size === 0) tell({ kind: "waiting", for: "agent" })
        }
        if (said.turn.kind !== "closed") return
        atWork = false
        const turn = `${said.turn.startedAt ?? ""}-${said.turn.endedAt ?? ""}`
        if (turn === turnBefore) return
        turnBefore = turn
        speak()
        if (said.turn.how === "failed") return tell({ kind: "failed" })
        if (said.turn.how === "stopped") return tell({ kind: "stopped" })
        if (said.turn.how === "wall") return // the watcher says which wall, once accounts has judged it
        // A carriage return would be dropped on the way; made visible, the line shows what was tried.
        const text = (said.lastWords?.text ?? "").replace(/\r(?!\n)/g, "␍")
        // Something of its own still runs, and it goes on when that ends: not done yet.
        const more = said.helpers.some((h) => h.state === "running") || said.backgroundCommands.some((b) => !b.ended)
        const say = (): void => {
          tell({ kind: "said", text })
          if (more) tell({ kind: "waiting", for: "agent" })
        }
        const card = o.sessions.get(sessionId)
        if (!card || rests(card)) return say()
        // That it rests is in the card a moment later. A second waited in vain is felt by nobody; words said as "more to come" when they were the last would be wrong.
        words = { say, late: setTimeout(speak, 1_000) }
      }

      const off = o.sessions.onChange((id, now) => {
        if (id === sessionId) look(now)
      })
      look(o.sessions.get(sessionId))
      return () => {
        over = true
        if (words) clearTimeout(words.late)
        off()
        if (following === "yes") o.chats().unfollow({ sessionId }, follower)
      }
    },

    async tell(sessionId, words) {
      return did(() => o.handlers()["message.send"]!({ type: "message.send", requestId: randomUUID(), sessionId, messageId: `cmd-${randomUUID()}`, text: words, attachments: [], via: "desktop" }, OWNER))
    },

    async answer(sessionId, askId, reply) {
      const ask = o.sessions.get(sessionId)?.summary.asks.find((a): a is Ask => (a as Ask).id === askId)
      if (!ask || ask.kind !== "question") return { ok: false, says: "That question isn't open any more." }
      return did(() => o.handlers()["ask.answer"]!({ type: "ask.answer", requestId: randomUUID(), sessionId, askId, digest: ask.digest, reply, via: "desktop" }, OWNER))
    },
  }
}

const rests = (k: Known): boolean => (k.summary.state as { kind?: unknown }).kind === "at_rest"

/** What a conversation's entry says it did, or null when it is no step (words, thoughts, asks, the person's own). */
function stepOf(e: ChatEntry): string | null {
  switch (e.kind) {
    case "tool": {
      const what = e.summary.text
      return what === "" ? String(e.tool) : `${String(e.tool)}: ${what}`
    }
    case "helper":
      return `Sub-agent: ${e.purpose.text}`
    case "workflow":
      return `Workflow: ${String(e.name)}`
    default:
      return null
  }
}

/** A stop that ends by itself is waited for; any other needs a person, and nobody is there: it failed. */
function wallOf(k: Known): "" | "failed" | "limit" {
  const wall = k.summary.stop!.wall as { kind: string; why?: string; trouble?: { kind?: string } }
  if (wall.kind === "account") return wall.trouble?.kind === "window_used" ? "limit" : "failed"
  if (wall.kind === "model") return wall.why === "week_used" ? "limit" : "failed"
  if (wall.kind === "provider" && (k.summary.stop!.whatNext as { kind: string }).kind === "will") return "limit"
  return "failed"
}
