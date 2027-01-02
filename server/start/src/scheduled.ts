/**
 * What a schedule does to sessions: whether it could go with nobody there, judged when it is put and again at its moment (TS-114), a message handed
 * to a session's queue, and a new session started. No yes is asked for here and nothing is answered (NS-17).
 */
import path from "node:path"
import type { Question, ScheduleWhat } from "../../codec/src/index.ts"
import { asksOpen, isRefusal, refuse, type Core, type Ctx, type Refusal } from "./core.ts"
import type { Isolated } from "./isolated.ts"
import type { Launcher } from "./launch.ts"
import type { Agent, IsolatedFacts, StartedBy } from "./ports.ts"
import { comesBack, type Restarts } from "./restart.ts"
import { SAYS } from "./says.ts"
import type { Words } from "./send.ts"
import type { On, RunsOnChoice } from "./runs-on.ts"
import type { Starts, UnattendedEnd } from "./start.ts"
import type { Starting } from "./starting.ts"

export type MessageWhat = Extract<ScheduleWhat, { kind: "message" }>
export type StartWhat = Extract<ScheduleWhat, { kind: "start" }>
export type WaitingFor = "agent_not_ready" | "ask_open" | "limit" | "memory" | "session_busy" | "words_in_terminal"
/** For whom it is judged. `every` and `then`: how often and when, for the words of its yes. */
export interface Setter {
  deviceId: string
  scheduleId: string
  every: string
  then: string
}
export interface Judged {
  folder: string
  agent: Agent
  /** What its yeses are for; absent: not isolated, and nothing to say yes to. */
  facts?: IsolatedFacts
  questions: Question[]
}
export type Handed = { how: "queued"; sessionId: string } | { how: "withdrawn" } | { how: "not_now"; says: string } | { how: "failed"; says: string; gone?: "folder_gone" | "session_gone" }

/** Only words and numbers, so that a sentence of another part's is passed on and nothing beside it. */
const wouldAsk = (says: string, what: "confirmation" | "own_questions" | "trust"): Refusal => refuse("would_ask", says, "no", { wouldAsk: what })

export class Scheduled {
  readonly #c: Core
  readonly #p: { starts: Starts; restarts: Restarts; isolated: Isolated; launcher: Launcher; words: Words; starting: Starting; on: RunsOnChoice }

  constructor(c: Core, p: { starts: Starts; restarts: Restarts; isolated: Isolated; launcher: Launcher; words: Words; starting: Starting; on: RunsOnChoice }) {
    this.#c = c
    this.#p = p
  }

  // ---- a new session

  /** Whether it could start with nobody there. Its fields are named as they stand in `schedule.put`. */
  async judge(what: StartWhat, by: Setter): Promise<Judged | Refusal> {
    const { starts } = this.#p
    const at = (field: string) => ({ field: `what.${field}` })
    // Kept by a newer server.
    if (what.agent !== "claude_code" && what.agent !== "codex") return refuse("invalid", SAYS.scheduleNewer, "no", at("agent"))
    const agent = what.agent as Agent
    if (!what.sealed) {
      const fits = starts.fits(agent, what.caution)
      if (isRefusal(fits)) return named(fits)
      if (fits.caution === "skip_asking") return refuse("forbidden", SAYS.scheduleAsks, "no", at("caution"))
    }
    const folder = await starts.folder(what.folder)
    if (isRefusal(folder)) return folder.refused.cause === "folder_gone" ? refuse("folder_gone", SAYS.scheduleNoFolder, "no", at("folder")) : named(folder)
    if (what.sealed) return this.#judgeIsolated(what, agent, folder.folder, by)
    const on = this.#on(agent, what)
    if (isRefusal(on)) return on
    if (agent === "codex") {
      const asks = this.#c.codex()!.wouldAsk(folder.folder)
      if (asks) return asks.cause === "folder_gone" ? refuse("folder_gone", SAYS.scheduleNoFolder, "no", at("folder")) : wouldAsk(SAYS.scheduleTrust(agent), "trust")
    } else if ((await this.#c.o.accounts.wouldAskTrust(this.#folderOf(on), folder.folder).catch(() => undefined)) === true) return wouldAsk(SAYS.scheduleTrust(agent), "trust")
    return { folder: folder.folder, agent, questions: this.#pays(on, by) }
  }
  /** The account in whose folder it runs. One with a key for Anthropic has a folder of its own, by whose name nobody but the accounts goes. */
  #folderOf(on: On): string {
    const { accounts } = this.#c.o
    return on.asked.runsOn ?? accounts.folders("claude_code").find((f) => f.runsOn !== undefined && f.runsOn === on.provider?.id)?.accountId ?? accounts.inUseId("claude_code")
  }
  async #judgeIsolated(what: StartWhat, agent: Agent, folder: string, by: Setter): Promise<Judged | Refusal> {
    const { isolated } = this.#p
    const at = (field: string) => ({ field: `what.${field}` })
    if (agent === "codex" && !this.#c.codex()) return refuse("feature_off", SAYS.codexNotUsedHere)
    const within = this.#p.on.forIsolated(agent, what)
    if (isRefusal(within)) return named(within)
    const ask = isolated.read({ agent, folder: what.folder, providerId: within.providerId, sealed: what.sealed as never, attachments: what.firstMessage.attachments as { kind: string }[] }, folder, { kind: "schedule", deviceId: by.deviceId, scheduleId: by.scheduleId })
    if (isRefusal(ask)) return named(ask, agent)
    const on = this.#on(agent, { providerId: ask.providerId ?? "subscription", model: what.model })
    if (isRefusal(on)) return on
    const facts = await isolated.weigh(ask)
    if (isRefusal(facts) && facts.refused.cause === "internet_off") return refuse("internet_off", SAYS.scheduleNoInternet(this.#c.o.computerName()), "no", at("sealed.network"))
    if (isRefusal(facts)) return named(facts, agent)
    const asked = await isolated.stillAsked(facts.folder)
    if (isRefusal(asked)) return asked
    if (asked) return asked.kind === "trust" ? wouldAsk(SAYS.scheduleTrust(agent), "trust") : wouldAsk(SAYS.scheduleQuestion(asked.title, by.then), "own_questions")
    return { folder, agent, facts, questions: [...isolated.questions(facts, SAYS.scheduleStart(by.every, path.basename(folder), facts), SAYS.scheduleWarning(facts)), ...this.#pays(on, by)] }
  }
  /** What it runs on. Without a word it is the subscription in use, whatever new sessions start on by then: never something that costs. */
  #on(agent: Agent, what: { model?: string | undefined; providerId?: string | undefined; runsOn?: string | undefined }): On | Refusal {
    const on = this.#p.on.forStart(agent, what, what.model, "subscription")
    if (!isRefusal(on)) return on
    // Not `machine_cannot`: that one says this computer can't isolate, and the app would offer no isolated start any more.
    return named(on.refused.cause === "machine_cannot" ? refuse("feature_off", SAYS.providerNotThere(this.#c.o.computerName(), this.#c.o.providers.nameOf(what.providerId!) ?? what.providerId!), "no", { field: "providerId" }) : on)
  }
  /** What it runs on, by its name. */
  nameOf(what: StartWhat): string {
    return this.#p.on.nameOf(what.runsOn ?? what.providerId)
  }
  /** Something that costs asks once, when it is set, for every time it runs: the yes is bound to what was set, and a changed one asks again (SAFETY TS-169). */
  #pays(on: On, by: Setter): Question[] {
    return on.questions.map((q) => (q.kind === "paid_provider" ? { ...q, says: SAYS.schedulePays(on.provider!.name, by.every) } : q))
  }

  /** What a start waits for now. A set time never changes which account is in use: at that one's limit it waits (TS-20). */
  async waitsFor(what: StartWhat): Promise<{ for: "agent_not_ready" | "limit" | "memory"; says: string } | null> {
    if (what.sealed) {
      const runner = this.#p.isolated.runner()
      return isRefusal(runner) || runner.hasMemory() ? null : { for: "memory", says: SAYS.noMemory }
    }
    const agent = what.agent as Agent
    const named = what.runsOn ?? (what.providerId === "subscription" ? undefined : what.providerId)
    if (named !== undefined && this.#c.o.providers.get(named)) return null
    if (this.limit(agent, named)) return { for: "limit", says: SAYS.scheduleLimit }
    const ready = await this.#p.launcher.ready(agent, named)
    return ready.ready ? null : { for: "agent_not_ready", says: ready.says }
  }
  /** Why this one can't run now, as it needs the internet and isolated sessions have none; null: nothing of that. */
  noInternet(what: StartWhat): string | null {
    const { isolated } = this.#p
    const runner = isolated.runner()
    const reach = what.sealed && ((what.sealed.less as { network?: string } | undefined)?.network ?? what.sealed.network)
    if (!what.sealed || reach === "maker_only" || isRefusal(runner)) return null
    return runner.reachesNow(reach as "places") === null ? null : SAYS.againNoInternet(this.#c.o.computerName())
  }
  /** Whether an account, or the one in use, stands at its limit; undefined: not known. */
  limit(agent: Agent, accountId = this.#c.o.accounts.inUseId(agent)): boolean | undefined {
    return this.#c.o.accounts.atLimit(agent, accountId)
  }

  /** `facts`: what the yes was for. `may`: asked again before each step. */
  async start(what: StartWhat, j: Judged, by: { deviceId: string; scheduleId: string; messageId: string }, may: () => boolean): Promise<UnattendedEnd> {
    const got = await this.#p.starts.unattended({
      agent: j.agent, folder: j.folder, caution: what.sealed ? "skip_asking" : what.caution as never, model: what.model, effort: what.effort,
      providerId: j.facts ? j.facts.providerId : what.providerId, runsOn: j.facts ? undefined : what.runsOn, ...(j.facts ? { isolated: j.facts } : {}), deviceId: by.deviceId, by: { kind: "schedule", scheduleId: by.scheduleId } as StartedBy,
      first: { messageId: by.messageId, text: what.firstMessage.text, attachments: what.firstMessage.attachments, scheduleId: by.scheduleId }, may,
    })
    // An isolated one was weighed a moment before: what failed since isn't tried again at this time, only at the next.
    return !got.ok && !got.withdrawn && !got.waits && j.facts ? { ok: false, reply: { refused: { ...got.reply.refused, retry: "no" } } } : got
  }
  /** One this schedule started since then: after a stop in between, how it is known that it did. */
  startedSince(scheduleId: string, since: number): string | undefined {
    return this.#c.o.sessions.list().find(({ summary }) => {
      const by = summary.startedBy as { kind?: string; scheduleId?: string } | undefined
      return by?.kind === "schedule" && by.scheduleId === scheduleId && (summary.startedAt ?? summary.stirredAt ?? 0) >= since
    })?.id
  }

  // ---- a message

  /**
   * Where its session is now. Looked for anew before it is said to be gone; undefined: that couldn't be told. `setAt`: a schedule was set for that
   * conversation then, so it goes along when that is cleared later, however long ago the clear is by now.
   */
  async place(sessionId: string, setAt?: number): Promise<{ sessionId: string } | "gone" | undefined> {
    const at = (): string | undefined => {
      const { sessions } = this.#c.o
      const move = sessions.movedTo(sessions.nameNow(sessionId.toLowerCase()))
      if (setAt !== undefined && move?.how === "cleared" && move.at > setAt) return move.to
      const w = this.#c.where(sessionId)
      return w.kind === "gone" ? undefined : w.kind === "moved" ? w.move.to : w.id
    }
    const now = at()
    if (now !== undefined) return { sessionId: now }
    try {
      await this.#c.o.sessions.refresh()
    } catch {
      return undefined
    }
    const then = at()
    return then === undefined ? "gone" : { sessionId: then }
  }

  /** Puts it into the session's queue, once for its id; one that has ended is picked up first. */
  async hand(sessionId: string, m: { deviceId: string; messageId: string; text: string; attachments: unknown[]; scheduleId: string; at: number }, may: () => boolean): Promise<Handed> {
    const { starting, restarts, words } = this.#p
    const w = await this.#c.whereSettled(sessionId)
    if (w.kind === "gone") return { how: "failed", says: SAYS.ranGone, gone: "session_gone" }
    if (w.kind === "moved") return { how: "not_now", says: this.#c.notThere(w).refused.says }
    if (w.kind === "outside") return { how: "failed", says: SAYS.watched }
    let to = w.id
    if (w.kind === "finished") {
      // A question about its folder waits for the person: nobody answers it for them, and no words go in behind it.
      if (starting.waitsOf(w.id).length > 0) return { how: "failed", says: SAYS.ranTrustOpen }
      if (!may()) return { how: "withdrawn" }
      const nobody: Ctx = { deviceId: m.deviceId, requestId: m.messageId, ask: ((q: Question) => refuse("would_ask", q.says)) as never }
      let r = await restarts.pickUp({ sessionId: w.id }, nobody)
      const going = starting.going(comesBack(w.id))
      if (isRefusal(r) && going) {
        await going
        r = await restarts.pickUp({ sessionId: w.id }, nobody)
      }
      if (isRefusal(r)) {
        const { cause, says, retry } = r.refused
        if (cause === "needs_trust") {
          await starting.dropHold(starting.waitsOf(w.id))
          return { how: "failed", says: SAYS.ranTrust }
        }
        if (cause === "folder_gone") return { how: "failed", says: SAYS.ranFolderGone, gone: "folder_gone" }
        return retry === "no" ? { how: "failed", says } : { how: "not_now", says }
      }
      to = (r.ok as { sessionId: string }).sessionId
    }
    if (!may()) return { how: "withdrawn" }
    await words.keep(to, m.deviceId, m)
    this.#c.o.desk.flush(to)
    return { how: "queued", sessionId: to }
  }

  /** Whether it still waits in a queue, and for what. */
  queued(messageId: string): { sessionId: string; waitingFor: WaitingFor } | undefined {
    const m = this.#c.o.storage.kept.list().find((x) => x.queued.messageId === messageId)
    if (!m) return undefined
    const k = this.#c.o.sessions.get(m.sessionId)
    // As its card says it: the store's own word can be older.
    const why = k?.summary.queue.find((q) => q.messageId === messageId)?.heldBecause ?? m.queued.heldBecause
    const trouble = (k?.summary.stop?.wall as { trouble?: { kind?: string } } | undefined)?.trouble?.kind
    const waitingFor: WaitingFor = why === "words_in_terminal" ? "words_in_terminal" : why === "ask_open" || why === "menu_open" || why === "trust_question" || asksOpen(k) ? "ask_open" : trouble === "wait" ? "limit" : "session_busy"
    return { sessionId: m.sessionId, waitingFor }
  }
  went(messageId: string): boolean {
    return this.#c.o.storage.kept.laterSent().some((s) => s.messageId === messageId)
  }

  /** The names of files that go with it and aren't there any more. */
  async missing(what: ScheduleWhat): Promise<string[]> {
    const files = (what.kind === "start" ? what.firstMessage.attachments : what.attachments) as { kind: string; name?: string; uploadId?: string; path?: string }[]
    const there = await Promise.all(files.map((f) => this.#c.o.schedules.fileThere(f).catch(() => false)))
    return files.filter((_f, i) => !there[i]).map((f) => f.name ?? path.basename(f.path ?? "a file"))
  }
}

/** The same refusal with its field as `schedule.put` has it; what can't be held to less is `feature_off` there (PROTOCOL §11.17). */
function named({ refused }: Refusal, agent?: Agent): Refusal {
  const { field, cause, says } = refused
  if (cause === "not_shut") return refuse("feature_off", agent === "codex" ? SAYS.codexNotLess : says, "no", { field: "what.sealed.less" })
  return field === undefined ? { refused } : { refused: { ...refused, field: field === "firstMessage" ? "what.firstMessage.attachments" : `what.${field}` } }
}
