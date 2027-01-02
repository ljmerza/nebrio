/**
 * Helpers while "always" is on (DESIGN §10.30): the gate's answers, who each running helper is, the limits of go-betweens and of helpers left alone
 * call by call, what one that wants to end is sent back with, and the server's record on its way to the agent that asked.
 *
 * What becomes of a call is decided by the isolated sessions (`Turned`), whose tickets and records these are. Here are only Claude Code's forms for it, and
 * one fact the hooks alone see: which helper a call became. Claude Code tells a helper's start with its id and its type, never with the call.
 * So a start is first taken for the oldest waiting call of that type; what is certain corrects it: the ticket in a helper's own command, its id in
 * the answer to the call, the first words of its own conversation. While calls of different kinds wait under one type and nothing is certain, the
 * helper is held back: what it asks for is refused once, with words that say so, and goes on under the agent's usual rules when it asks for the same
 * again. Its own file mostly says by then who it is, and a helper that nothing ever places could do nothing at all otherwise.
 */
import { open } from "node:fs/promises"
import { cut } from "../../../conversations/src/index.ts"
import { READING_TOOLS } from "../lists.ts"
import { DESCRIPTION_MAX, FIRST_WORDS_BYTES, GO_BETWEEN_TIMEOUT_MS, HOOK_TIMEOUT_S, ID_MAX, REMEMBERED_MAX, SENT_BACK_IN_A_ROW, SENT_BACK_IN_ALL } from "../numbers.ts"
import { terminalWords, type Outside } from "../outside.ts"
import type { Decided, HeldCall, Turned } from "../ports.ts"
import { canonical, errorName, sha256, type Clock, type Log } from "../util.ts"
import { allowAs, askAtTerminal, both, deny, NOTHING, obj, sendBack, tellAgent, type Json } from "./answers.ts"
import { isGateTool } from "./settings.ts"

// ---- sentences for agents

export const ONE_TASK = "This sub-agent has one task: it runs the nebrio command it was given and reports what that says."
export const READS_ONLY = "This sub-agent only reads here; report what you have."
export const NOT_PLACED = "Nebrio can't tell yet which sub-agent this is. Ask again for exactly the same and it goes through."
/** Something failed here, and who asks has limits: that call doesn't run, whatever is asked next. */
export const NOT_LOOKED_AT = "Nebrio couldn't look at this call just now, so it wasn't made."
/** A ticket that 14b doesn't bind to whoever comes with it. */
export const NOT_ITS_TICKET = "This ticket isn't this sub-agent's, or it is no longer good. Nothing was started."
/** The gate had no decision: nothing runs in its place. */
export const NOT_DECIDED = "Nebrio couldn't say where this may run, so nothing was started. Go on without it, and say so."

/** The text for the agent, word for word DESIGN §10.30. */
export const ALWAYS_NOTE =
  "Nebrio note: on this computer, work you give to a sub-agent runs in an isolated session, by itself; the owner wants it so. Call for " +
  "sub-agents as always. The session works on a copy of this folder, without the home network, Docker or sign-ins, and reads none of this " +
  "conversation: write the task so that it stands alone. What comes back is Nebrio's record; its changes stay on the copy until the " +
  "person brings them in. Sub-agents that only read run as they are. If work truly can't be done there, begin the task with " +
  "`NOT-ISOLATED(docker): why` (or `real-folder`, `home-network`, `sign-in`): the person is asked. Never use that to avoid isolation."
/** The same while agents may only start sessions without the internet (DESIGN §10.13). */
export const ALWAYS_NOTE_WITHOUT = ALWAYS_NOTE.replace("without the home network,", "without the internet, the home network,")

/** The tool with which a helper hands its report over in auto mode (LISTS 16: let through besides the list). */
const HAND_OVER = "SubagentHandback"

const runCommand = (ticket: string): string => `nebrio isolated run --ticket ${ticket}`
const FOLLOW = "Run this and follow it until it ends: "
/** 10 of the 32 signs a ticket is drawn from. */
const TICKET = "[a-km-np-z2-9]{10}"
const RUN = new RegExp(`^nebrio isolated run --ticket (${TICKET})$`)
const LATER = /^nebrio isolated (watch|report) ([A-Za-z0-9_-]{1,64})$/
const PROMPT = new RegExp(`^${FOLLOW}nebrio isolated run --ticket (${TICKET})$`)

type Role = { kind: "go_between"; ticket: string | undefined; bound: boolean; handedOver?: boolean } | { kind: "only_reads" } | { kind: "let_out" }

interface Call {
  callId: string
  askedBy: string | undefined
  /** The type Claude Code starts the helper as, and the first words it is given. */
  startsAs: string
  firstWords: string
  role: Role
}

interface OfSession {
  /** Calls whose helper hasn't been seen to start. */
  waiting: Map<string, Call>
  roles: Map<string, Role>
  /** Helpers for whom calls of different kinds waited. */
  unplaced: Map<string, string>
  /** What each of those was refused, by the call's digest, with the id of the call that heard so first. */
  refusedOnce: Map<string, Map<string, string | undefined>>
  /** What the gate said, by the call's id: a call asked about by two hooks gets one answer. */
  answers: Map<string, Promise<Json>>
  /** The asks to the person that stand open, by the digest of the call. */
  outside: Map<string, string>
  /** The last answer to a helper that wanted to end: two hooks tell one end twice, and it counts once. */
  ends: Map<string, { said: string; at: number; answer: Promise<Json> }>
  /** Heard from its start on, so no call of its helpers was missed. */
  whole: boolean
}

export interface HelpersOptions {
  turned: Turned
  /** The installed program, by its whole path. */
  program(): string
  /** The state folder of a server that isn't found by itself: its command is told. */
  state?: string | undefined
  /** The person is asked on the devices too. */
  ask(call: HeldCall, o: Outside, label: string): void
  /** A call that was asked about became a helper. */
  allowed(callId: string): void
  /** `agentsNoInternet`, from memory. */
  noInternet(): boolean
  clock: Clock
  log: Log
}

/** One call, told by its words. */
function callDigest(tool: string, input: Json, askedBy: string | undefined): string {
  return sha256(canonical({ tool, input, askedBy: askedBy ?? null }))
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined)
/** The ticket a call's command comes with, if it is that command. */
const ticketOf = (b: Json): string | undefined => (b.tool_name === "Bash" ? RUN.exec((text(obj(b.tool_input).command) ?? "").trim())?.[1] : undefined)
const helperOf = (b: Json): string | undefined => text(b.agent_id)

export class Helpers {
  readonly #o: HelpersOptions
  readonly #sessions = new Map<string, OfSession>()

  constructor(o: HelpersOptions) {
    this.#o = o
  }

  #of(sessionId: string): OfSession {
    let s = this.#sessions.get(sessionId)
    if (!s) {
      s = { waiting: new Map(), roles: new Map(), unplaced: new Map(), refusedOnce: new Map(), answers: new Map(), outside: new Map(), ends: new Map(), whole: false }
      this.#sessions.set(sessionId, s)
      if (this.#sessions.size > REMEMBERED_MAX) this.#sessions.delete(this.#sessions.keys().next().value!)
    }
    return s
  }

  holds(sessionId: string): boolean {
    return this.#o.turned.holds(sessionId)
  }

  // ---- the text for the agent

  sessionBegan(sessionId: string, how: "cleared" | "condensed" | "new" | "picked_up"): Json {
    this.#o.turned.begins(sessionId, how)
    if (how !== "condensed") this.#of(sessionId).whole = true
    return this.#note(sessionId, "SessionStart")
  }

  #note(sessionId: string, event: string): Json {
    return this.holds(sessionId) ? tellAgent(event, this.#o.noInternet() ? ALWAYS_NOTE_WITHOUT : ALWAYS_NOTE) : NOTHING
  }

  sessionLeft(sessionId: string): void {
    this.#sessions.delete(sessionId)
  }

  // ---- the gate

  /** What becomes of a call for a helper. Whatever goes wrong here ends in a no: nothing runs in its place. */
  gate(sessionId: string, b: Json): Promise<Json> {
    const s = this.#of(sessionId)
    const callId = text(b.tool_use_id)
    const before = callId === undefined ? undefined : s.answers.get(callId)
    if (before) return before
    const answer = this.#decide(sessionId, s, callId, b).catch((e) => {
      this.#o.log({ event: "gate_failed", why: errorName(e) })
      return deny(NOT_DECIDED)
    })
    if (callId !== undefined) {
      s.answers.set(callId, answer)
      if (s.answers.size > REMEMBERED_MAX) s.answers.delete(s.answers.keys().next().value!)
    }
    return answer
  }

  async #decide(sessionId: string, s: OfSession, callId: string | undefined, b: Json): Promise<Json> {
    if (!isGateTool(b.tool_name) || !this.holds(sessionId)) return NOTHING
    const askedBy = helperOf(b)
    if (askedBy !== undefined) {
      const no = await this.limit(sessionId, b)
      if (no) return no
    }
    if (callId === undefined) return deny(NOT_DECIDED)
    const input = obj(b.tool_input)
    const call: HeldCall = {
      sessionId, callId, tool: b.tool_name, input,
      ...(askedBy !== undefined ? { askedBy } : {}),
      ...(text(b.cwd) ? { folder: b.cwd as string } : {}),
      ...(text(b.transcript_path) ? { conversation: b.transcript_path as string } : {}),
      ...(b.tool_name === "SendMessage" ? { to: this.#placed(sessionId, s, text(input.to)) } : {}),
    }
    const d = await this.#o.turned.decide(call)
    this.#o.log({ event: "gate", kind: b.tool_name, outcome: d.kind })
    return this.#answer(s, call, d)
  }

  #placed(sessionId: string, s: OfSession, to: string | undefined): NonNullable<HeldCall["to"]> {
    if (to === undefined) return "not_known"
    return (s.roles.get(to) ?? this.#o.turned.known(sessionId, to))?.kind ?? "not_known"
  }

  #answer(s: OfSession, call: HeldCall, d: Decided): Json {
    const { input } = call
    const wait = (startsAs: string, firstWords: string, role: Role): void => {
      if (call.tool === "Agent") s.waiting.set(call.callId, { callId: call.callId, askedBy: call.askedBy, startsAs, firstWords, role })
    }
    const asked = { type: text(input.subagent_type) ?? "general-purpose", words: text(input.prompt) ?? "" }
    switch (d.kind) {
      case "goes_on":
        return NOTHING
      case "only_reads":
        wait(asked.type, asked.words, { kind: "only_reads" })
        return NOTHING
      case "denied":
        return deny(d.says)
      case "turned": {
        const prompt = FOLLOW + runCommand(d.ticket)
        wait(d.runner, prompt, { kind: "go_between", ticket: d.ticket, bound: false })
        return allowAs({
          description: cut(`isolated: ${text(input.description) ?? "work for a sub-agent"}`, DESCRIPTION_MAX).text,
          prompt,
          subagent_type: d.runner,
          ...(d.model ? { model: "haiku", effort: "low" } : {}),
          ...(input.run_in_background !== undefined ? { run_in_background: input.run_in_background } : {}),
        })
      }
      case "outside": {
        wait(asked.type, asked.words, { kind: "let_out" })
        s.outside.set(callDigest(call.tool, input, call.askedBy), call.callId)
        this.#o.ask(call, d, dialogLabel(call))
        return askAtTerminal(terminalWords(d), call.tool === "Workflow")
      }
    }
  }

  /** Whether Claude Code's dialog for this call is the gate's own question, which no permission hook of Nebrio's ever answers. */
  isOutside(sessionId: string, b: Json): boolean {
    if (!isGateTool(b.tool_name) || !this.holds(sessionId)) return false
    const s = this.#of(sessionId)
    const input = obj(b.tool_input)
    if (s.outside.has(callDigest(b.tool_name, input, helperOf(b)))) return true
    // After a restart the question isn't remembered; a call that wasn't seen being turned is then left to the terminal.
    return !PROMPT.test(text(input.prompt) ?? "")
  }

  // ---- who a helper is

  /** The call won't become a helper any more. */
  callEnded(sessionId: string, callId: string): void {
    const s = this.#sessions.get(sessionId)
    if (!s) return
    s.waiting.delete(callId)
    for (const [k, id] of s.outside) if (id === callId) s.outside.delete(k)
  }

  /** A helper started. Answers with the text for the agent when it may have helpers of its own. */
  async helperBegan(sessionId: string, b: Json): Promise<Json> {
    const helperId = helperOf(b)
    if (helperId === undefined || !this.holds(sessionId)) return NOTHING
    const s = this.#of(sessionId)
    const type = text(b.agent_type) ?? ""
    if (!s.roles.has(helperId)) await this.#place(sessionId, s, helperId, type)
    const role = s.roles.get(helperId)
    return (role && role.kind !== "let_out") || s.unplaced.has(helperId) ? NOTHING : this.#note(sessionId, "SubagentStart")
  }

  async #place(sessionId: string, s: OfSession, helperId: string, type: string): Promise<void> {
    const known = this.#o.turned.known(sessionId, helperId)
    if (known) return void this.#is(sessionId, s, helperId, known.kind === "go_between" ? { ...known, bound: true } : known)
    const calls = [...s.waiting.values()].filter((c) => c.startsAs === type)
    const first = calls[0]
    if (first) {
      if (calls.every((c) => c.role.kind === first.role.kind)) this.#became(sessionId, s, helperId, first)
      else s.unplaced.set(helperId, type)
      return
    }
    // Nothing waits for it: a workflow's, a skill's, or one from before the server's start.
    if (type.split(":").at(-1) === "nebrio-runner") s.roles.set(helperId, { kind: "go_between", ticket: undefined, bound: false })
    else if (!s.whole && (await this.#o.turned.onlyReads(sessionId, type))) s.roles.set(helperId, { kind: "only_reads" })
  }

  #became(sessionId: string, s: OfSession, helperId: string, call: Call): void {
    s.waiting.delete(call.callId)
    this.#is(sessionId, s, helperId, call.role)
    if (call.role.kind === "let_out") this.#o.allowed(call.callId)
  }

  #is(sessionId: string, s: OfSession, helperId: string, role: Role): void {
    const before = s.roles.get(helperId)
    s.roles.set(helperId, role)
    s.unplaced.delete(helperId)
    s.refusedOnce.delete(helperId)
    if (s.roles.size > REMEMBERED_MAX) s.roles.delete(s.roles.keys().next().value!)
    if (role.kind === "let_out" && before?.kind !== "let_out") {
      this.#o.turned.letOut(sessionId, helperId).catch((e) => this.#o.log({ event: "let_out_not_kept", why: errorName(e) }))
    }
  }

  /** The answer to a call names the helper it became: certain, whatever was taken for it before. */
  callBecame(sessionId: string, callId: string, helperId: string): void {
    const s = this.#sessions.get(sessionId)
    const call = s?.waiting.get(callId)
    if (s && call) this.#became(sessionId, s, helperId, call)
  }

  /** The ticket in a helper's own command: certain once 14b has bound it. */
  async #comesWith(sessionId: string, s: OfSession, helperId: string, ticket: string): Promise<boolean> {
    if (!(await this.#o.turned.bind(ticket, { sessionId, helperId }))) return false
    // Whoever was taken for it has started in the other's place: the two change over.
    const taken = s.roles.get(helperId)
    const others = taken?.kind === "go_between" && taken.ticket !== ticket ? taken.ticket : undefined
    for (const [id, r] of s.roles) if (id !== helperId && r.kind === "go_between" && r.ticket === ticket) s.roles.set(id, { kind: "go_between", ticket: others, bound: false })
    for (const c of [...s.waiting.values()]) if (c.role.kind === "go_between" && c.role.ticket === ticket) s.waiting.delete(c.callId)
    this.#is(sessionId, s, helperId, { kind: "go_between", ticket, bound: true })
    return true
  }

  /** The first words of a helper's own conversation say which call it is. The file lags behind; null while it says nothing. */
  async #byFirstWords(sessionId: string, s: OfSession, helperId: string, b: Json): Promise<void> {
    const file = text(b.agent_transcript_path) ?? text(b.transcript_path)?.replace(/\.jsonl$/, `/subagents/agent-${helperId}.jsonl`)
    const words = file && /^[A-Za-z0-9_-]+$/.test(helperId) && helperId.length <= ID_MAX ? await firstWords(file) : null
    const call = words === null ? undefined : [...s.waiting.values()].find((c) => c.firstWords === words)
    if (call) this.#became(sessionId, s, helperId, call)
  }

  // ---- the limits, call by call

  /**
   * What a helper's call is answered with because of who it is, or null: nothing to say. One known to be held stays so when something fails here;
   * for every other the agent's usual rules go on, but not for a command with a ticket.
   */
  async limit(sessionId: string, b: Json): Promise<Json | null> {
    try {
      return await this.#limit(sessionId, b)
    } catch (e) {
      this.#o.log({ event: "limit_failed", why: errorName(e) })
      const s = this.#sessions.get(sessionId)
      const id = helperOf(b) ?? ""
      const kind = s?.roles.get(id)?.kind
      if ((kind !== undefined && kind !== "let_out") || (id !== "" && ticketOf(b) !== undefined)) return deny(NOT_LOOKED_AT)
      return s?.unplaced.has(id) ? this.#heldBack(s, id, b) : null
    }
  }

  /**
   * One that can't be placed yet: refused the first time, and null for the very same asked again, whatever it asked for in between. A call told by two
   * hooks is one call, and its second hook isn't a second ask.
   */
  #heldBack(s: OfSession, helperId: string, b: Json): Json | null {
    const refused = s.refusedOnce.get(helperId) ?? new Map<string, string | undefined>()
    s.refusedOnce.set(helperId, refused)
    if (s.refusedOnce.size > REMEMBERED_MAX) s.refusedOnce.delete(s.refusedOnce.keys().next().value!)
    const callId = text(b.tool_use_id)
    const what = callDigest(text(b.tool_name) ?? "", obj(b.tool_input), helperId)
    if (refused.has(what) && callId !== undefined && refused.get(what) !== callId) return null
    if (!refused.has(what)) refused.set(what, callId)
    if (refused.size > REMEMBERED_MAX) refused.delete(refused.keys().next().value!)
    this.#o.log({ event: "helper_not_placed" })
    return deny(NOT_PLACED)
  }

  async #limit(sessionId: string, b: Json): Promise<Json | null> {
    const helperId = helperOf(b)
    if (helperId === undefined || !this.holds(sessionId)) return null
    const s = this.#of(sessionId)
    const type = text(b.agent_type) ?? ""
    const tool = text(b.tool_name) ?? ""
    const input = obj(b.tool_input)
    if (!s.roles.has(helperId) && !s.unplaced.has(helperId)) await this.#place(sessionId, s, helperId, type)
    const ticket = ticketOf(b)
    let role = s.roles.get(helperId)
    // Bound before its command goes on, whoever it was taken for; one let out has no ticket of its own.
    if (ticket !== undefined && (!role || role.kind === "let_out" || (role.kind === "go_between" && !role.bound))) {
      if (role?.kind === "let_out" || !(await this.#comesWith(sessionId, s, helperId, ticket))) return deny(NOT_ITS_TICKET)
      role = s.roles.get(helperId)
    }
    if (s.unplaced.has(helperId)) {
      await this.#byFirstWords(sessionId, s, helperId, b)
      if (s.unplaced.has(helperId)) return this.#heldBack(s, helperId, b)
      role = s.roles.get(helperId)
    }
    if (!role || role.kind === "let_out") return null
    // Handing its report over is no work on the computer: without it a helper in auto mode could never end.
    if (role.kind === "only_reads") return READING_TOOLS.has(tool) || tool === HAND_OVER ? null : deny(READS_ONLY)
    return this.#goBetween(role, tool, input)
  }

  async #goBetween(role: Extract<Role, { kind: "go_between" }>, tool: string, input: Json): Promise<Json> {
    const { ticket } = role
    const standing = ticket === undefined ? undefined : this.#o.turned.standing(ticket)
    if (ticket === undefined || !standing) return deny(ONE_TASK)
    if (tool === HAND_OVER) {
      const more = await this.#notYet(ticket, undefined)
      if (more !== null) return deny(more)
      role.handedOver = true
      await this.#o.turned.given(ticket, "in_place")
      return allowAs({ ...input, message: standing.record })
    }
    const command = tool === "Bash" ? (text(input.command) ?? "").trim() : ""
    const later = LATER.exec(command)
    if (!role.bound || !(command === runCommand(ticket) || (later && later[2] === standing.isolatedId))) return deny(ONE_TASK)
    // It follows a session that still runs: what it was sent back for is done.
    if (!standing.over && standing.sentBack.inARow > 0) await this.#o.turned.countSentBack(ticket, { ...standing.sentBack, inARow: 0 })
    const { state } = this.#o
    // Said to it whole: the shell it runs in may name no server, or another.
    const own = `${quoted(this.#o.program())}${command.slice("nebrio".length)}${state === undefined ? "" : ` --state ${quoted(state)}`}`
    return allowAs({ command: own, description: "Follow the isolated session", timeout: GO_BETWEEN_TIMEOUT_MS })
  }

  // ---- a go-between that wants to end

  /** What it is sent back with, counted, or null when it may end. `said`: its last words; undefined where the hook puts the record in their place. */
  async #notYet(ticket: string, said: string | undefined): Promise<string | null> {
    const st = this.#o.turned.standing(ticket)
    if (!st || (st.over && (said === undefined || said.trim() === st.record.trim()))) return null
    const { inARow, inAll } = st.sentBack
    if (inARow >= SENT_BACK_IN_A_ROW || inAll >= SENT_BACK_IN_ALL) return null
    await this.#o.turned.countSentBack(ticket, { inARow: inARow + 1, inAll: inAll + 1 })
    this.#o.log({ event: "go_between_sent_back", count: inAll + 1 })
    if (st.over) return `Answer with exactly this and nothing else:\n${st.record}`
    return st.isolatedId === undefined ? `Nothing was started yet. Run: ${runCommand(ticket)}` : `The session still runs. Run: nebrio isolated watch ${st.isolatedId}`
  }

  async helperEnds(sessionId: string, b: Json): Promise<Json> {
    const helperId = helperOf(b)
    if (helperId === undefined || !this.holds(sessionId)) return NOTHING
    const s = this.#of(sessionId)
    const said = text(b.last_assistant_message) ?? ""
    const at = this.#o.clock.now()
    const last = s.ends.get(helperId)
    if (last && last.said === said && at - last.at < HOOK_TIMEOUT_S * 1000) return last.answer
    const answer = this.#ends(sessionId, s, helperId, said, b)
    s.ends.set(helperId, { said, at, answer })
    if (s.ends.size > REMEMBERED_MAX) s.ends.delete(s.ends.keys().next().value!)
    return answer
  }

  async #ends(sessionId: string, s: OfSession, helperId: string, said: string, b: Json): Promise<Json> {
    if (s.unplaced.has(helperId)) await this.#byFirstWords(sessionId, s, helperId, b)
    const known = this.#o.turned.known(sessionId, helperId)
    const role = s.roles.get(helperId) ?? (known?.kind === "go_between" ? { ...known, bound: true } : undefined)
    // One that handed over by its own tool is done: the record stands where its words would be.
    if (role?.kind !== "go_between" || role.ticket === undefined || role.handedOver) return NOTHING
    const more = await this.#notYet(role.ticket, said)
    if (more !== null) return sendBack(more)
    const st = this.#o.turned.standing(role.ticket)
    if (st?.over && said.trim() === st.record.trim()) await this.#o.turned.given(role.ticket, "in_place")
    else await this.#o.turned.goBetweenEnded(role.ticket)
    return NOTHING
  }

  // ---- the record on its way to the agent that asked

  /**
   * What a step of the asking agent is answered with. `told` is called once the answer has gone out.
   */
  records(sessionId: string, event: string, b: Json): { answer: Json; told(): Promise<void> } {
    if (!this.holds(sessionId)) return { answer: NOTHING, told: async () => {} }
    const given: { ticket: string; how: "beside" | "in_place" }[] = []
    let answer: Json = NOTHING
    if (event === "PostToolUse" && b.tool_name === "Agent") {
      const response = obj(b.tool_response)
      const ticket = PROMPT.exec(text(obj(b.tool_input).prompt) ?? "")?.[1]
      const st = ticket !== undefined && response.status === "completed" ? this.#o.turned.standing(ticket) : undefined
      if (st) {
        answer = { hookSpecificOutput: { hookEventName: event, updatedToolOutput: { ...response, content: [{ type: "text", text: st.record }] } } }
        given.push({ ticket: ticket!, how: "in_place" })
      }
    }
    const late: string[] = []
    for (const ticket of this.#o.turned.toHandOver(sessionId, helperOf(b))) {
      const st = given.some((g) => g.ticket === ticket) ? undefined : this.#o.turned.standing(ticket)
      if (!st) continue
      late.push(st.record)
      given.push({ ticket, how: "beside" })
    }
    if (late.length > 0) {
      const records = late.join("\n\n")
      answer = both(answer, { systemMessage: records, ...tellAgent(event, records) })
    }
    return {
      answer,
      told: async () => {
        for (const g of given) await this.#o.turned.given(g.ticket, g.how)
      },
    }
  }
}

/** How Claude Code's dialog names the call: the tool and its few words. */
function dialogLabel(call: HeldCall): string {
  const i = call.input
  const words = call.tool === "Agent" ? text(i.description) : call.tool === "Workflow" ? text(i.name) : text(i.to)
  return `${call.tool}(${words ?? ""})`
}

function quoted(program: string): string {
  return /^[A-Za-z0-9_./+-]+$/.test(program) ? program : `'${program.replace(/'/g, "'\\''")}'`
}

/** The first message of a conversation file, if it is there whole. */
async function firstWords(file: string): Promise<string | null> {
  try {
    const fh = await open(file, "r")
    try {
      const { buffer, bytesRead } = await fh.read(Buffer.alloc(FIRST_WORDS_BYTES), 0, FIRST_WORDS_BYTES, 0)
      const lines = buffer.subarray(0, bytesRead).toString("utf8").split("\n").slice(0, -1)
      for (const line of lines) {
        const x = JSON.parse(line) as { type?: string; message?: { content?: unknown } }
        if (x.type === "user") return typeof x.message?.content === "string" ? x.message.content : null
      }
    } finally {
      await fh.close()
    }
  } catch {
    // Not there yet, or not to be read: nothing is certain.
  }
  return null
}
