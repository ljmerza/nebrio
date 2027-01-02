/**
 * `session.tool_servers` and `session.tool_server.reconnect`: Claude Code's `/mcp`, read from its screen while the session runs in a held terminal. And
 * for whoever answers for one MCP server: what it offers, from its page there, and its switch for this session. Looking starts none.
 */
import type { AnyRequest } from "../../codec/src/index.ts"
import { readServerList, typeCommand, waitForAnswer } from "./claude.ts"
import { isRefusal, ok, refuse, type Core, type Here, type Refusal, type Reply } from "./core.ts"
import { KEY, type Reading } from "./drive.ts"
import { SAYS } from "./says.ts"
import { ROW_SHOWS, TOOLS_MOST, TOOL_SERVERS_MOST } from "./values.ts"

/** A name that is one word to Claude Code's command and can't be a second command. */
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,99}$/

type Listed = NonNullable<ReturnType<typeof readServerList>>
const STATES = ["connected", "failed", "needs_sign_in", "off", "pending"] as const
/** What one MCP server offers in this session, as the agent's own page shows it: names, and what each says of itself. */
export interface ToolServerShown {
  state: "connected" | "failed" | "needs_sign_in" | "off" | "pending"
  tools: { name: string; readOnly?: boolean; destructive?: boolean }[]
}
export type ToolServerSwitched = { done: true; already: boolean } | { gone: true } | { not: string; later: boolean; howAtTerminal?: string }
type Menu = NonNullable<Reading["menu"]>

export class ToolServers {
  readonly #c: Core

  constructor(c: Core) {
    this.#c = c
  }

  /** Ended, or Codex or a job: no terminal of its own shows the list. */
  #noTerminal(w: Here): Refusal {
    return refuse("not_controllable", w.kind === "finished" ? SAYS.notRunning : SAYS.serversNotHere)
  }
  async #notNow(w: Here, atWork: string): Promise<Refusal | null> {
    const { working, asks } = await this.#c.now(w)
    return asks ? refuse("busy", SAYS.answerFirst, "later") : working ? refuse("busy", atWork, "later") : null
  }

  async list(req: Extract<AnyRequest, { type: "session.tool_servers" }>): Promise<Reply> {
    const w = this.#c.where(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    if (w.kind === "outside") return refuse("not_controllable", SAYS.serversWatched, "no", { howAtTerminal: "Type /mcp in its terminal." })
    if (w.kind !== "terminal") return this.#noTerminal(w)
    const no = await this.#notNow(w, SAYS.serversRest)
    if (no) return no
    const { terminalId } = w
    return this.#c.onTerminal(terminalId, w.id, async () => {
      const servers = await this.#open(terminalId)
      if (servers && isRefusal(servers)) return servers
      await this.#leave(terminalId)
      return servers ? ok({ servers: servers.slice(0, TOOL_SERVERS_MOST) }) : refuse("server_broke", SAYS.serversUnread, "later")
    })
  }

  /** Opens the list and reads it; null: it didn't come. */
  async #open(terminalId: string): Promise<Listed | Refusal | null> {
    const { d, t } = this.#c
    const typed = await typeCommand(d, terminalId, "/mcp")
    if (!typed.ok) return this.#c.notTyped("session.tool_servers", typed.why)
    return d.waitFor(terminalId, t.commandMs, (r, rows) => {
      if (rows.some((l) => /No MCP servers (?:configured|loaded)/.test(l))) return []
      return r.says.kind === "menu" && r.menu?.which === "tool_servers" ? readServerList(rows) : null
    })
  }

  /** Out of the list, and of the pages behind it. */
  async #leave(terminalId: string): Promise<void> {
    const { d } = this.#c
    // The list, one server, its tools, one tool: four deep at most.
    for (let page = 0; page < 4; page++) {
      const shown = (await d.look(terminalId))?.menu
      if (shown?.which !== "tool_servers") return
      if ((await d.keyIf(terminalId, KEY.esc, (_tr, now) => now.menu?.which === "tool_servers")) !== "done") return
      await d.waitFor(terminalId, ROW_SHOWS, (r) => (r.menu?.identity !== shown.identity ? true : null))
    }
  }

  /** Waits for a page of the dialog whose title `is` says is meant, moves to the row and opens it. */
  async #choose(terminalId: string, is: (m: Menu, rows: string[]) => boolean, label: string): Promise<boolean> {
    const { d, t } = this.#c
    const page = (): Promise<Menu | null> => d.waitFor(terminalId, t.commandMs, (r, rows) => (r.menu?.which === "tool_servers" && r.menu.readable && is(r.menu, rows) ? r.menu : null))
    // A list longer than the window shows the rest as the cursor goes down; two rows of one name can't be told apart.
    const seen = new Set<string>()
    while (seen.size < TOOL_SERVERS_MOST) {
      const m = await page()
      if (!m) return false
      const at = m.options.findIndex((o) => o.label === label)
      if (m.options.filter((o) => o.label === label).length > 1) return false
      if (at >= 0 && m.cursor === at) return (await d.keyIf(terminalId, KEY.enter, (_tr, now) => now.menu?.identity === m.identity && now.menu.cursor === at)) === "done"
      // Seen before: it went round, or stands at its end.
      if (typeof m.cursor !== "number" || seen.has(m.full)) return false
      seen.add(m.full)
      if ((await d.keyIf(terminalId, at >= 0 && at < m.cursor ? KEY.up : KEY.down, (_tr, now) => now.menu?.full === m.full)) === "gone") return false
      await d.waitFor(terminalId, ROW_SHOWS, (r) => (r.menu?.full !== m.full ? true : null))
    }
    return false
  }

  /** What one offers, for `toolserver.details`; null: this session has none of that name, or it can't be asked now. */
  async read(sessionId: string, name: string): Promise<ToolServerShown | null> {
    const w = this.#c.where(sessionId)
    if (w.kind !== "terminal" || (await this.#notNow(w, SAYS.serversRest))) return null
    const { terminalId } = w
    return this.#c.onTerminal(terminalId, w.id, async () => {
      try {
        const servers = await this.#open(terminalId)
        if (!servers || isRefusal(servers)) return null
        const one = servers.filter((s) => s.name === name)
        const state = STATES.find((s) => s === one[0]?.state)
        if (one.length !== 1 || !state) return null
        if (state !== "connected" || one[0]!.tools === 0) return { state, tools: [] }
        // The page's title is the name, to 2.1.326 with its first letter raised and "MCP Server" behind it.
        const its = (rows: string[]): boolean => rows.some((l, i) => l.trim().toLowerCase() === `${name.toLowerCase()} mcp server` || (l.trim() === name && rows[i + 1]?.trim() === "MCP server"))
        if (!(await this.#choose(terminalId, (_m, rows) => rows.some((l) => /^\s*(?:Manage )?MCP servers\s*$/.test(l)), name))) return null
        if (!(await this.#choose(terminalId, (_m, rows) => its(rows), "View tools"))) return null
        const tools = await this.#tools(terminalId, name)
        return tools && { state, tools }
      } finally {
        await this.#leave(terminalId)
      }
    })
  }

  /** The page with the names, read to its end. */
  async #tools(terminalId: string, name: string): Promise<ToolServerShown["tools"] | null> {
    const { d, t } = this.#c
    const found = new Map<string, ToolServerShown["tools"][number]>()
    let count = 0
    const page = (): Promise<Menu | null> => d.waitFor(terminalId, t.commandMs, (r, rows) => {
      const title = rows.findIndex((l) => l.trim() === `Tools for ${name}`)
      if (title < 0 || r.menu?.which !== "tool_servers" || !r.menu.readable) return null
      count = Number(/^(\d+) tools?$/.exec(rows[title + 1]?.trim() ?? "")?.[1] ?? 0)
      return r.menu
    })
    for (let moves = 0; moves < TOOLS_MOST; moves++) {
      const m = await page()
      if (!m) return null
      for (const o of m.options) {
        const says = o.description ?? ""
        found.set(o.label, { name: o.label, ...(/\bread-only\b/.test(says) ? { readOnly: true } : {}), ...(/\bdestructive\b/.test(says) ? { destructive: true } : {}) })
      }
      if (found.size >= Math.min(count, TOOLS_MOST)) break
      if ((await d.keyIf(terminalId, KEY.down, (_tr, now) => now.menu?.full === m.full)) !== "done") return null
      if (!(await d.waitFor(terminalId, ROW_SHOWS, (r) => (r.menu?.full !== m.full ? true : null)))) break
    }
    // Part of a list would pass for all of it.
    return found.size >= Math.min(count, TOOLS_MOST) ? [...found.values()] : null
  }

  /** Its own switch, for this session: `/mcp enable` and `/mcp disable`. */
  async switch(sessionId: string, name: string, on: boolean): Promise<ToolServerSwitched> {
    const w = this.#c.where(sessionId)
    if (w.kind === "gone" || w.kind === "moved") return { gone: true }
    const command = `/mcp ${on ? "enable" : "disable"} ${name}`
    const howAtTerminal = `Type ${command} in its terminal.`
    const not = (no: Refusal): ToolServerSwitched => ({ not: no.refused.says, later: no.refused.retry !== "no", ...(no.refused.howAtTerminal !== undefined ? { howAtTerminal: no.refused.howAtTerminal } : {}) })
    if (!NAME.test(name)) return { gone: true }
    if (w.kind === "outside") return { not: SAYS.watched, later: false, howAtTerminal }
    if (w.kind !== "terminal") return not(this.#noTerminal(w))
    const no = await this.#notNow(w, SAYS.serversSwitchRest)
    if (no) return not(no)
    const { terminalId } = w
    return this.#c.onTerminal(terminalId, w.id, async () => {
      const { d, t } = this.#c
      const typed = await typeCommand(d, terminalId, command)
      if (!typed.ok) return not(this.#c.notTyped("session.tool_server.reconnect", typed.why))
      const it = `(?:MCP server )?"${name.replace(/[.]/g, "\\.")}"`
      const seen = await waitForAnswer(d, terminalId, command, [
        new RegExp(`^(?:Turned (?:on|off) ${it}|${it} (?:enabled|disabled))`), new RegExp(`^${it} is already`), new RegExp(`^${it} not found`), new RegExp(`^${it} is still available in this session`),
      ], t.commandMs)
      switch (seen?.i) {
        case 0: return { done: true, already: false }
        case 1: return { done: true, already: true }
        case 2: return { gone: true }
        case 3: return { not: SAYS.serverOffElsewhere(name), later: false, howAtTerminal: `Type /mcp in its terminal, open ${name}, and turn it off and on.` }
        default: return { not: SAYS.serverSwitchUnseen(name), later: true, howAtTerminal }
      }
    })
  }

  async reconnect(req: Extract<AnyRequest, { type: "session.tool_server.reconnect" }>): Promise<Reply> {
    const { name } = req
    if (!NAME.test(name)) return refuse("invalid", SAYS.notAServerName, "no", { field: "name" })
    const w = this.#c.where(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    if (w.kind === "outside") return this.#c.notHeld(w, `Type /mcp reconnect ${name} in its terminal.`)
    if (w.kind !== "terminal") return this.#noTerminal(w)
    const no = await this.#notNow(w, SAYS.serversAtWork)
    if (no) return no
    const { terminalId } = w
    return this.#c.onTerminal(terminalId, w.id, async () => {
      const { d, t } = this.#c
      const command = `/mcp reconnect ${name}`
      const typed = await typeCommand(d, terminalId, command)
      if (!typed.ok) return this.#c.notTyped("session.tool_server.reconnect", typed.why)
      const it = name.replace(/[.]/g, "\\.")
      const seen = await waitForAnswer(d, terminalId, command, [
        new RegExp(`^(?:Successfully reconnected|Reconnected) to ${it}(?![\\w:-])`), new RegExp(`^(?:Couldn't reconnect|Failed to reconnect) to ${it}(?![\\w:-])`), /not found$/, /needs sign-in|requires authentication|is disabled/,
      ], t.commandMs)
      switch (seen?.i) {
        case undefined: return refuse("busy", SAYS.reconnecting, "later")
        case 0: return ok({ done: true, already: false })
        case 1: return refuse("busy", SAYS.notReconnected(name), "later")
        case 2: return refuse("gone", SAYS.noSuchServer(name))
        default: return refuse("not_controllable", SAYS.serverNeedsYou(name), "no", { howAtTerminal: `Type /mcp in its terminal and open ${name}.` })
      }
    })
  }
}
