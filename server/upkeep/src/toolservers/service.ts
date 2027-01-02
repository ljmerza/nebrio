/**
 * The MCP servers' requests (PROTOCOL §10.4): `toolserver.details`, `toolserver.signin.start`, `.finish`, `.cancel`, and `session.tool_server.switch`.
 *
 * Nothing here starts an MCP server or a session to find something out (SAFETY NS-23). Whether one may run is read from the files first; one not
 * approved, or off, is answered from that alone and no session is even asked. What a tool says of itself (`readOnly`, `destructive`) is passed on as
 * its claim and decides nothing. Every word of an MCP server's is masked, cleaned and cut before it leaves here (NS-5).
 */
import { ok, refuse, type Refusal, type RequestOf, type ToolServerDetails } from "../../../codec/src/index.ts"
import type { Handlers, RequestContext } from "../../../live/src/index.ts"
import { ANSWER_WITHIN_MS, LATE_KEPT_MS } from "../numbers.ts"
import type { AgentKind, Clock, Log, RunningSession, SessionToolServers, Timer, ToolServerReading } from "../ports.ts"
import type { AgentSetup } from "../setup/setup.ts"
import { guard, guardPlain, LENGTHS, shownName } from "../text/shown.ts"
import type { Seen } from "./seen.ts"

/** An MCP server's instructions to the agent are a page of text; the wire's other lengths are its own (`ToolServerDetails`). */
const INSTRUCTIONS = 4_000
const WIRE = { tools: 500, prompts: 200, resources: 500, name: 200, takes: 500, uri: 2_000 } as const
/** How many sessions are asked for one look: they answer one after the other. */
const ASKED = 4

export interface ToolServersOptions {
  setup: AgentSetup
  /** Absent: no session can be asked here; then nothing is known of an MCP server but what the files say. */
  sessions?: SessionToolServers
  seen: Seen
  /** The account new sessions begin with, where it isn't the usual one. */
  accountInUse: (agent: AgentKind) => string | undefined
  /** Whether that is the usual account's id: a session may name it or say nothing. */
  isUsual?: (agent: AgentKind, accountId: string) => boolean
  clock: Clock
  timer: Timer
  log?: Log
}

type Answer<T> = { ok: T } | { refused: Refusal }

const SAYS = {
  gone: (name: string) => `There's no MCP server called ${shownName(name)} here any more.`,
  moved: "Another session has this conversation now. Its MCP servers are shown there.",
  notInSession: (name: string) => `This session has no MCP server called ${shownName(name)}.`,
  sessionGone: "That session isn't here any more.",
  slow: (name: string) => `Reading ${shownName(name)} takes longer than an answer can wait. It goes on; open it again to see what came.`,
} as const

type Unknown = "failed" | "no_running_session" | "not_approved" | "off"
interface Reading {
  answer: Promise<Answer<ToolServerDetails>>
  done?: Answer<ToolServerDetails>
  late: boolean
}

export class ToolServers {
  readonly #o: ToolServersOptions
  /** Readings under way, or come too late for who asked, by what was asked. */
  readonly #reading = new Map<string, Reading>()

  constructor(o: ToolServersOptions) {
    this.#o = o
  }

  /** The core checks each answer against what its request may be answered with. */
  readonly handlers: Handlers = {
    "toolserver.details": (r) => this.details(r) as never,
    "toolserver.signin.start": (r, ctx) => this.#o.setup.writing.signIn.start(r, { deviceId: ctx.deviceId }),
    "toolserver.signin.finish": async (r) => this.#o.setup.writing.signIn.finish(r),
    "toolserver.signin.cancel": async (r) => this.#o.setup.writing.signIn.cancel(r),
    "session.tool_server.switch": (r, ctx) => this.switch(r, ctx) as never,
  }

  async details(r: Pick<RequestOf<"toolserver.details">, "agent" | "folder" | "name" | "sessionId">): Promise<Answer<ToolServerDetails>> {
    const agent = r.agent as AgentKind
    const { name } = r
    let from: RunningSession[] | null = null
    let { folder } = r
    if (r.sessionId !== undefined) {
      const w = this.#o.sessions?.where(r.sessionId) ?? { kind: "gone" }
      if (w.kind === "moved") return refuse("moved", SAYS.moved, "no", { moved: w.move })
      if (w.kind === "gone") return refuse("gone", SAYS.sessionGone)
      if (w.agent !== agent) return refuse("gone", SAYS.gone(name))
      from = w.kind === "here" ? [w] : []
      folder ??= w.folder
    }
    const s = await this.#o.setup.toolServer(agent, name, folder)
    if ("refused" in s) return s
    const unknown = (why: Unknown): Answer<ToolServerDetails> => ok({ known: false, name, why })
    // A session of another account has that one's own MCP servers: the files looked at here say nothing of them.
    const other = from?.some((x) => this.#accountOf(x) !== this.#o.accountInUse(agent)) ?? false
    const found = other ? undefined : s.found
    // One the files don't name may still be a plugin's: only a session that was asked for by its id can say so.
    if (!found && !from?.length) return refuse("gone", SAYS.gone(name))
    if (found?.approval === "waiting") return unknown("not_approved")
    if (found?.off) return unknown("off")
    if (!from) {
      from = []
      for (const x of this.#o.sessions?.running(agent) ?? []) if (await this.#sameServer(x, name, s.folder, found!.definedAt)) from.push(x)
    }
    const sessions = from.slice(0, ASKED)
    if (sessions.length === 0) return unknown("no_running_session")
    const key = JSON.stringify([agent, name, sessions.map((x) => x.id)])
    let reading = this.#reading.get(key)
    if (reading?.late && reading.done) {
      // It came too late for who asked first, and is taken once: whoever looks after that reads anew.
      this.#reading.delete(key)
      return reading.done
    }
    if (!reading) {
      const mine: Reading = { late: false, answer: this.#ask(name, sessions, found !== undefined) }
      reading = mine
      this.#reading.set(key, mine)
      const forget = (): void => void (this.#reading.get(key) === mine && this.#reading.delete(key))
      mine.answer.then((a) => {
        mine.done = a
        if (mine.late) this.#o.timer.after(LATE_KEPT_MS, forget)
        else forget()
      }, forget)
    }
    let cancel = (): void => {}
    const late = new Promise<null>((resolve) => (cancel = this.#o.timer.after(ANSWER_WITHIN_MS, () => resolve(null))))
    const answer = await Promise.race([reading.answer, late])
    cancel()
    if (answer) return answer
    reading.late = true
    return refuse("server_broke", SAYS.slow(name), "now")
  }

  /** Asks the sessions, one after the other, until one knows. */
  async #ask(name: string, sessions: RunningSession[], known: boolean): Promise<Answer<ToolServerDetails>> {
    const unknown = (why: Unknown): Answer<ToolServerDetails> => ok({ known: false, name, why })
    for (const session of sessions) {
      const r = await this.#o.sessions!.read(session.id, name)
      if (!r) continue
      const tools = r.tools.slice(0, WIRE.tools).map(toolOf)
      this.#o.seen.told(session.agent, name, session.folder, { state: r.state, tools: tools.map((t) => ({ name: t.name, ...(t.takes !== undefined ? { takes: t.takes } : {}) })), ...(r.signedIn !== undefined ? { signedIn: r.signedIn } : {}) }, this.#accountOf(session))
      if (r.state === "failed" || r.state === "off" || r.state === "not_approved") return unknown(r.state)
      return ok({
        known: true,
        name,
        state: r.state,
        learntIn: session.id,
        readAt: this.#o.clock.now(),
        tools,
        prompts: r.prompts.slice(0, WIRE.prompts).map((p) => ({ name: guardPlain(p.name, WIRE.name), ...(p.description ? { description: guard(p.description, LENGTHS.description) } : {}) })),
        resources: r.resources.slice(0, WIRE.resources).map((x) => ({ name: guardPlain(x.name, WIRE.name), ...uriOf(x.uri), ...(x.description ? { description: guard(x.description, LENGTHS.description) } : {}) })),
        ...(r.instructions ? { instructions: guard(r.instructions, INSTRUCTIONS) } : {}),
      })
    }
    return known ? unknown("no_running_session") : refuse("gone", SAYS.gone(name))
  }

  /** Undefined: the usual one. */
  #accountOf(r: RunningSession): string | undefined {
    return r.accountId !== undefined && this.#o.isUsual?.(r.agent, r.accountId) ? undefined : r.accountId
  }

  /** Whether that session's MCP server of this name is the one asked about: the same account and folder, or defined in the same place there. */
  async #sameServer(r: RunningSession, name: string, folder: string | undefined, definedAt: string): Promise<boolean> {
    if (this.#accountOf(r) !== this.#o.accountInUse(r.agent)) return false
    if (folder !== undefined) return r.folder === folder
    const there = await this.#o.setup.toolServer(r.agent, name, r.folder)
    return !("refused" in there) && there.found?.definedAt === definedAt && !there.found.off
  }

  async switch(r: RequestOf<"session.tool_server.switch">, ctx: Pick<RequestContext, "ask" | "deviceId">): Promise<Answer<{ done: true; already: boolean }>> {
    const { name, on, keepForNewSessions: keep } = r
    const { servers } = this.#o.setup.writing
    const w = this.#o.sessions?.where(r.sessionId) ?? { kind: "gone" }
    if (w.kind === "moved") return refuse("moved", SAYS.moved, "no", { moved: w.move })
    if (w.kind === "gone") return refuse("gone", SAYS.sessionGone)
    // Codex has no level for one project (PROTOCOL §10.4): said before anybody is asked or the session is touched.
    if (keep && w.agent === "codex") return refuse("invalid", "Codex keeps an MCP server's switch for the person only, so it can't be kept for new sessions in one project.", "no", { field: "keepForNewSessions" })
    // Typed by the person themselves, so never with a name that is more than one word.
    const typed = TYPED.test(name) ? `Type /mcp ${on ? "enable" : "disable"} ${name} in its terminal.` : "Type /mcp in its terminal."
    const cannot = (says: string, how?: string): Answer<never> => refuse("not_controllable", says, "no", how ? { howAtTerminal: how } : {})
    if (w.kind === "watched") return w.says !== undefined ? cannot(w.says) : cannot("This session is only watched.", typed)
    if (!TYPED.test(name)) return refuse("gone", SAYS.notInSession(name))
    const asked = { agent: w.agent, folder: w.folder, name, on, keepForNewSessions: keep }
    const needs = servers.switchNeeds(asked)
    if (needs) {
      const no = ctx.ask({ kind: "setup_risky", ...needs.confirmation })
      if (no) return { refused: { ...no.refused, says: needs.says } }
    }
    const kept = async (): Promise<Refusal | null> => {
      const k = await servers.keep(asked, { deviceId: ctx.deviceId, yes: true })
      return k.outcome === "refused" ? k.refusal : null
    }
    // On: approved before the session is told, or the agent wouldn't start it. Off: the session first.
    if (on && keep) {
      const no = await kept()
      if (no) return cannot(`${name} couldn't be kept on for new sessions, so nothing was changed. ${no.says}`, typed)
    }
    const done = await this.#o.sessions!.switch(w.id, name, on)
    this.#o.log?.("tool_server_switched", { on, kept: keep, done: "done" in done })
    if ("gone" in done) return refuse("gone", SAYS.notInSession(name))
    if ("not" in done) {
      const says = on && keep ? `${name} is on for new sessions, but not in this one: ${done.not}` : done.not
      return done.later ? refuse("server_broke", says, "later") : cannot(says, done.howAtTerminal ?? typed)
    }
    if (!on && keep) {
      const no = await kept()
      if (no) return cannot(`${name} is off in this session, but new ones will still have it. ${no.says}`)
    }
    this.#o.seen.told(w.agent, name, w.folder, { state: on ? "pending" : "off", tools: [] }, this.#accountOf(w))
    return ok({ done: true, already: done.already })
  }
}

/** An MCP server's name that is one plain word on a line that is typed. */
const TYPED = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/

function toolOf(t: ToolServerReading["tools"][number]) {
  return {
    name: guardPlain(t.name, WIRE.name),
    ...(t.description ? { description: guard(t.description, LENGTHS.description) } : {}),
    ...(t.takes ? { takes: guardPlain(t.takes, WIRE.takes) } : {}),
    ...(t.readOnly !== undefined ? { readOnly: t.readOnly } : {}),
    ...(t.destructive !== undefined ? { destructive: t.destructive } : {}),
  }
}

/** A resource's address, only whole and as it is: one with a secret in it, or too long, is left out. */
function uriOf(uri: string | undefined): { uri?: string } {
  return uri !== undefined && uri.length <= WIRE.uri && guardPlain(uri, WIRE.uri) === uri ? { uri } : {}
}
