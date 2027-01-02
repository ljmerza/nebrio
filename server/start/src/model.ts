/**
 * `session.set_model` and `session.set_caution`: which model, which effort, and how freely a session acts, for this session only and never for new
 * ones (PROTOCOL §6.5). Where Claude Code itself asks whether to read the whole conversation again, its question waits for the person, and is
 * answered no when nobody says yes.
 */
import type { AnyRequest, Question } from "../../codec/src/index.ts"
import { CLAUDE_MODE, cautionFits, modeAtTerminal } from "./caution.ts"
import { EFFORTS, USUAL_EFFORT, answerSwitch, pickEffort, chooseInModels, pickerLabel, type PickOutcome } from "./claude.ts"
import { isRefusal, nothingGoing, ok, ownTurn, refuse, stopsWith, type Core, type Ctx, type Here, type Refusal, type Reply } from "./core.ts"
import { askAll } from "./isolated.ts"
import type { ModelChoice } from "./model-from.ts"
import type { Caution, Known } from "./ports.ts"
import type { Restarts } from "./restart.ts"
import { SAYS } from "./says.ts"
import type { Starts } from "./start.ts"

type Set = Extract<AnyRequest, { type: "session.set_model" }>
type InTerminal = Extract<Here, { kind: "terminal" }>
type Command = "/effort" | "/model"

/** Claude Code's own question, waiting for the person's yes. */
interface SwitchWait {
  /** The device and what it asked for: a yes for one thing answers no other. */
  key: string
  terminalId: string
  showingId: string
  words: string
  command: Command
}

export class ModelAndMode {
  readonly #c: Core
  readonly #models: ModelChoice
  readonly #restarts: Restarts
  readonly #starts: Starts
  readonly #waits = new Map<string, SwitchWait>()

  constructor(c: Core, p: { models: ModelChoice; restarts: Restarts; starts: Starts }) {
    this.#c = c
    this.#models = p.models
    this.#restarts = p.restarts
    this.#starts = p.starts
  }

  // ---- session.set_model

  async setModel(req: Set, ctx: Ctx): Promise<Reply> {
    if (req.model === undefined && req.effort === undefined) return refuse("invalid", SAYS.sayWhich, "no", { field: "model" })
    const w = this.#c.where(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    if (w.kind === "finished") return this.#c.notHeld(w)
    const claude = w.agent === "claude_code"
    const label = typeof req.model === "string" || req.model === null ? pickerLabel(req.model) : undefined
    if (claude && label === null) return refuse("machine_cannot", SAYS.notOffered(this.#c.o.computerName()))
    const effort = req.effort === null && claude ? USUAL_EFFORT : req.effort
    if (claude && typeof effort === "string" && !EFFORTS.includes(effort)) return refuse("machine_cannot", SAYS.noSuchEffort)
    if (w.kind === "outside" || w.kind === "job") return this.#c.notHeld(w, claude ? howInTerminal(req, effort) : "Type /model in its terminal.")
    const questions = this.#paid(w, req.model)
    const key = JSON.stringify([ctx.deviceId, req.model, req.effort])
    const wait = this.#standing(w.id, key)
    if (wait) questions.push({ kind: "reread_conversation", says: wait.words })
    const no = askAll(ctx, questions, (kind) => (kind === "paid_model" ? SAYS.paidModelShort(w.known?.summary.provider.name ?? "") : SAYS.rereadShort))
    if (no) return no
    if (w.kind === "codex") return this.#codex(w, req)
    const { terminalId } = w
    const now = await this.#c.now(w)
    if (now.asks && !wait) return refuse("busy", SAYS.answerFirst)
    const done = ok({ turnUnderway: now.working ? "keeps_old" : "follows" })
    return this.#c.onTerminal(terminalId, w.id, async () => {
      if (label !== undefined && !(wait?.command === "/effort")) {
        const not = wait ? await this.#switch(w, wait) : await this.#picked(w, key, await chooseInModels(this.#c.d, terminalId, label!, req.model!, this.#c.t.commandMs), "/model", ctx, questions)
        if (not) return not
        this.#chose(w.id, req.model!)
      }
      if (effort === undefined || effort === null) return done
      const not = wait?.command === "/effort" ? await this.#switch(w, wait) : await this.#picked(w, key, await pickEffort(this.#c.d, terminalId, effort, this.#c.t.commandMs), "/effort", ctx, questions)
      return not ?? done
    })
  }
  /** Its agent's own standard one, or the one that was named. */
  #chose(id: string, model: string | null): void {
    this.#models.chose(id, model === null || pickerLabel(model) === "Default" ? "standard" : "by_hand", model ?? undefined)
  }
  #paid(w: Here, model: string | null | undefined): Question[] {
    const id = w.known?.summary.provider.id
    const provider = !model || id === undefined || id === "subscription" ? null : this.#c.o.providers.get(id)
    const price = provider?.price(model!)
    return price ? [{ kind: "paid_model", says: SAYS.paidModel(model!, price, provider!.name) }] : []
  }

  async #codex(w: Here, req: Set): Promise<Reply> {
    const r = await this.#c.codex()!.setModel(w.id, req.model ?? null, req.effort ?? null)
    if (r.outcome === "not_done") return refuse("machine_cannot", SAYS.codexNotTaken)
    if (r.outcome !== "done") return this.#c.notSeen("session.set_model", "codex")
    if (req.model !== undefined) this.#chose(w.id, req.model)
    return ok({ turnUnderway: r.turnUnderway ?? (ownTurn(w.known) ? "keeps_old" : "follows") })
  }

  /** What a pick came to. Null: it is set. */
  async #picked(w: InTerminal, key: string, r: PickOutcome, command: Command, ctx: Ctx, asked: readonly Question[]): Promise<Reply | null> {
    switch (r.kind) {
      case "set": return null
      case "no_such": return refuse("machine_cannot", command === "/model" ? SAYS.notOffered(this.#c.o.computerName()) : SAYS.noSuchEffort)
      case "reread": {
        this.#keep(w, { key, terminalId: w.terminalId, showingId: r.showingId, words: r.words, command: r.command })
        // One request asks for all its yeses at once: beside another one this question comes with the next press, which finds it waiting.
        if (asked.some((q) => q.kind !== "reread_conversation")) return refuse("busy", SAYS.rereadShort, "now")
        const no = askAll(ctx, [{ kind: "reread_conversation", says: r.words }], () => SAYS.rereadShort)
        return no ?? this.#switch(w, this.#standing(w.id, key)!)
      }
      case "failed": {
        // It says that it keeps the choice for new sessions, which was never meant: said in the log, and never taken for done.
        if (r.why === "saved_default" || r.why === "not_known") return this.#c.notSeen("session.set_model", `${command.slice(1)}_${r.why}`)
        return this.#c.notTyped("session.set_model", r.why as never)
      }
    }
  }

  // ---- Claude Code's own question

  #standing(id: string, key: string): SwitchWait | undefined {
    const w = this.#waits.get(id)
    return w?.key === key && this.#c.o.terminals.tracker(w.terminalId)?.showing?.id === w.showingId ? w : undefined
  }
  #keep(w: InTerminal, s: SwitchWait): void {
    // Without a yes it stays on the session's card, where it can be answered too: no time answers it (NEEDS-3 part 22).
    this.#waits.set(w.id, s)
  }
  /** Gives it the person's yes. Null: it is done. */
  async #switch(w: InTerminal, wait: SwitchWait): Promise<Refusal | null> {
    this.#waits.delete(w.id)
    switch (await answerSwitch(this.#c.d, w.terminalId, wait.showingId, true, wait.command, this.#c.t.commandMs)) {
      case "set": return null
      case "gone": return refuse("busy", SAYS.switchWent)
      default: return this.#c.notSeen("session.set_model", "switch")
    }
  }
  stop(): void {
    this.#waits.clear()
  }

  // ---- session.set_caution

  async setCaution(req: Extract<AnyRequest, { type: "session.set_caution" }>, ctx: Ctx): Promise<Reply> {
    const w = this.#c.where(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    if (!cautionFits(w.agent, req.caution)) return refuse("invalid", SAYS.cautionUnknown(w.agent), "no", { field: "caution" })
    const caution: Caution = req.caution
    if (this.#c.isolated.has(w.id)) return refuse("forbidden", SAYS.isolatedNeverAsks)
    const mode = CLAUDE_MODE[caution]
    if (w.kind === "finished") return this.#c.notHeld(w)
    if (w.kind === "outside" || w.kind === "job") return this.#c.notHeld(w, w.agent === "codex" ? "Type /permissions in its terminal." : modeAtTerminal(mode!, CLAUDE_MODE[this.#c.hadCaution(w.id, w.known) ?? ""]))
    const questions = await this.#starts.unasked(caution, { agent: w.agent, folder: this.#c.folderOf(w) ?? "", deviceId: ctx.deviceId })
    if (isRefusal(questions)) return questions
    // The round has no mode that refuses unasked, and the one that skips asking only where it was started with that: looked for in vain, it would be left
    // in some other mode.
    const inRound = caution !== "refuse_unasked" && (caution !== "skip_asking" || this.#c.hadCaution(w.id, w.known) === "skip_asking")
    const known = (): Known | undefined => this.#c.o.sessions.get(w.id) ?? w.known
    const restarts = this.#restarts.asksBesides(w, ctx, SAYS.restartSays, questions, (kind) => {
      if (kind !== "interrupt_work") return SAYS.wontAsk
      const stops = stopsWith(known())
      return stops.length === 0 && known()?.summary.awaited === undefined ? SAYS.restartStopsAnyShort : SAYS.restartShort(stops)
    }, () => this.#restarts.allThatStops(w))
    const no = w.kind === "codex" || inRound ? askAll(ctx, questions, () => SAYS.wontAsk) : restarts()
    if (no) return no
    if (w.kind === "codex") {
      const r = await this.#c.codex()!.setCaution(w.id, caution)
      if (r.outcome !== "done") return this.#c.notSeen("session.set_caution", "codex")
      this.#c.giveCaution(w.id, caution)
      return ok({ turnUnderway: ownTurn(w.known) ? "keeps_old" : "follows" })
    }
    if ((await this.#c.now(w)).asks) return refuse("busy", SAYS.answerFirst)
    const round = !inRound ? null : await this.#c.onTerminal(w.terminalId, w.id, () => this.#c.typist.mode(w.terminalId, mode as never, () => nothingGoing(known())))
    if (round?.outcome === "done") {
      this.#c.giveCaution(w.id, caution)
      return ok({ turnUnderway: "follows" })
    }
    if (round?.outcome === "not_known") return this.#c.notSeen("session.set_caution", "mode")
    if (!this.#c.alive(w.terminalId)) return refuse("gone", SAYS.terminalGone)
    // Started again in place with that mode, and only while its own turn is over. So it is too where the round would lead through a mode that asks less
    // than both, and something the session began could start a turn just then.
    if ((await this.#c.now(w)).working) return refuse("busy", SAYS.stopFirst)
    const unexpected = inRound ? restarts() : null
    if (unexpected) return unexpected
    const res = await this.#restarts.restartHere(w, { caution, deviceId: ctx.deviceId }, restarts)
    switch (res.kind) {
      case "started": return ok({ turnUnderway: "follows" })
      case "refused": return res.reply
      // It waits, and `session.restart` puts it to the person (PROTOCOL §6.5).
      case "trust": return refuse("busy", SAYS.trustAtRestart)
      case "slow": return this.#c.stillStarting()
      // Neither happens to one that isn't isolated.
      case "no_memory": case "waits": return refuse("busy", SAYS.noMemory, "later")
    }
  }
}

function howInTerminal(req: Set, effort: string | null | undefined): string {
  if (req.model === undefined) return `Type /effort in its terminal, choose ${effort} and press s.`
  return `Type /model in its terminal, choose ${pickerLabel(req.model)} and press s.`
}
