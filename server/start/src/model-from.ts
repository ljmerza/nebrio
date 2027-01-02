/**
 * Whether a session runs on its agent's standard model or on one chosen by hand (PROTOCOL §11.7), and whether it goes over to the newest when it is
 * started again: only one that is on the standard for certain, only with the switch on, and never to one that costs.
 */
import { modelFrom } from "../../conversations/src/index.ts"
import type { ModelRef } from "../../codec/src/index.ts"
import { within, type Core, type Here } from "./core.ts"
import type { Known } from "./ports.ts"

export type From = "by_hand" | "standard"
export interface ModelNow {
  /** Undefined: it can't be told. */
  from: From | undefined
  /** What it would go on with, where that is known. */
  model: string | undefined
  /** The name of the model the server last moved it to. The card has it only from the first answer on, and until then still that of the one before. */
  label: string | undefined
}

export class ModelChoice {
  readonly #c: Core
  readonly #told = new Map<string, From | null>()

  constructor(c: Core) {
    this.#c = c
  }

  now(id: string, known: Known | undefined): ModelNow {
    const said = this.#c.o.sessions.detail(id)?.said
    const start = this.#c.records.get(id)?.model
    const from = modelFrom(start, said)
    const set = said?.modelChosen
    const later = set && (start === undefined || (set.at ?? 0) >= start.at)
    const last = later ? set.model : start?.model
    return { from, label: later ? undefined : start?.label, model: last ?? said?.model ?? known?.summary.model?.id }
  }

  /** Chosen now, by a start or by the person: the latest word from here on. */
  chose(id: string, from: From, model?: string, label?: string): void {
    const r = this.#c.records.get(id)
    if (r) this.#c.records.keep(id, { ...r, model: { from, at: this.#c.o.clock.now(), ...(model ? { model } : {}), ...(label ? { label } : {}) } })
    this.#tell(id, from)
  }
  #tell(id: string, from: From | null): void {
    if ((this.#told.get(id) ?? null) === from) return
    this.#told.set(id, from)
    this.#c.o.sessions.part(id, "modelFrom", from)
  }
  /** A card changed: what the conversation's own record says may be another by now. */
  look(id: string, known: Known | null): void {
    if (known) this.#tell(id, this.now(id, known).from ?? null)
    else this.#told.delete(id)
  }

  #mayMove(w: Here): boolean {
    let on = false
    try {
      on = this.#c.o.models.newestOn()
    } catch {
      /* a switch that can't be read is off (TS-4) */
    }
    const subscription = (w.known?.summary.provider.id ?? "subscription") === "subscription"
    return on && subscription && this.now(w.id, w.known).from === "standard"
  }

  /** The model it goes over to as it starts again. Asked before anything is ended, since asking may take a while; too late, it keeps its own. */
  async movesTo(w: Here, ms = this.#c.t.standardMs): Promise<ModelRef | undefined> {
    if (!this.#mayMove(w)) return undefined
    const standard = await within(this.#c.o.models.standard(w.agent).catch(() => null), ms, null)
    if (!standard) {
      this.#c.report({ kind: "not_known", request: "session.restart", why: "standard_model" })
      return undefined
    }
    // By the name people see: the two ids may be of two kinds, a full one and a short one (PROTOCOL §11.17).
    const label = this.now(w.id, w.known).label ?? w.known?.summary.model?.label
    return label !== undefined && label !== standard.label && this.#mayMove(w) ? { id: standard.id, label: standard.label } : undefined
  }
}
