/**
 * `models.list` (PROTOCOL §6.8, §11.7): what can be chosen for a new session or a change. It costs nothing and starts nothing unapproved
 * (AS-20). Asked is who will run it: Claude Code's own picker in a hidden look-up, Codex's server, the provider. What stands in when that
 * can't be had is said in `gap`: the last list from there, else the models this server knows. What one gets without choosing comes first.
 */
import type { ModelChoice, ModelRef } from "../../codec/src/index.ts"
import { modelFacts } from "../../conversations/src/index.ts"
import type { AgentName, Clock, CodexPort, Report } from "./ports.ts"
import type { HiddenLookups } from "./claude/lookup.ts"
import { readPicker, type PickerRow } from "./claude/screens.ts"
import type { Standing } from "./standing.ts"
import { MODEL_ID, MODEL_LABEL } from "./providers/check.ts"
import type { Providers } from "./providers/index.ts"
import { readCodexDefault, readCodexModels } from "./codex.ts"
import { ANSWER_WAIT, MODELS_ANEW, MODELS_SHOWN } from "./limits.ts"
import { MODELS_GAP, notInstalledHere, PROVIDER_TAKEN_OUT } from "./says.ts"
import { readAgentText } from "./agent-accounts/paths.ts"

/** The levels of Claude Code's `/effort`, from faster to smarter (recorded). */
const EFFORTS = ["low", "medium", "high", "xhigh", "max"]
/** Where nobody chose one (measured: the new models start at it). */
const USUAL_EFFORT = "medium"

/**
 * The newest model of each family and the ones before, as recorded in Claude Code's own list. The first is Claude Code's
 * own when nothing is chosen. Their windows and prices are the conversations' (`modelFacts`), so that a list and a session's cost agree.
 */
export const MODELS_AS_SHIPPED: readonly { id: string; label: string; hasNewer?: true }[] = [
  { id: "claude-opus-5-6", label: "Opus 5.6" },
  { id: "claude-fable-5-2", label: "Fable 5.2" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5" },
  { id: "claude-sonnet-5-6", label: "Sonnet 5.6" },
  { id: "claude-opus-5-5", label: "Opus 5.5", hasNewer: true },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", hasNewer: true },
]
type Known = (typeof MODELS_AS_SHIPPED)[number]
/** What a family is good for, where the agent's own list doesn't say it (recorded, in fewer words). */
const GOOD_FOR: Readonly<Record<string, string>> = {
  fable: "For the hardest and longest work",
  haiku: "For quick answers",
  opus: "For most work, the hard parts too",
  sonnet: "For everyday work, at less cost",
}

const familyOf = (word: string): string | undefined => /fable|haiku|opus|sonnet/i.exec(word)?.[0].toLowerCase()
/** A date at the end and the mark for a longer window name no other model. */
const bare = (id: string): string => id.trim().toLowerCase().replace(/\[1m\]$/, "").replace(/-\d{8}$/, "")

/** A known model by its id, its label, or its family's word alone, which means the newest. */
function knownModel(word: string): Known | undefined {
  const w = bare(word)
  return MODELS_AS_SHIPPED.find((k) => k.id === w || k.label.toLowerCase() === w) ?? MODELS_AS_SHIPPED.find((k) => !k.hasNewer && familyOf(k.id) === w)
}

/** What a model is called and by which id it is chosen, from any word for it: `Opus 6.0`, `claude-opus-6-0`, `opus[1m]`. */
export function refOf(word: string): ModelRef {
  const k = knownModel(word)
  if (k) return { id: k.id, label: k.label }
  const w = bare(word)
  const named = /^(?:claude-)?([a-z]+)[\s-](\d+)(?:[.-](\d+))?$/.exec(w)
  if (named && familyOf(named[1]!)) {
    const [, family, major, minor] = named
    return {
      id: `claude-${family}-${major}${minor === undefined ? "" : `-${minor}`}`,
      label: `${family![0]!.toUpperCase()}${family!.slice(1)} ${major}${minor === undefined ? "" : `.${minor}`}`,
    }
  }
  return { id: w.replace(/\s+/g, "-").slice(0, MODEL_ID), label: word.trim().slice(0, MODEL_LABEL) }
}

/** What the contract holds of a line on what a model is for. */
const PURPOSE = 200

type Week = NonNullable<ModelChoice["week"]>

/** One model of the subscription. */
function choiceOf(word: string, o: { purpose?: string | undefined; week?: Week | undefined } = {}): ModelChoice {
  const model = refOf(word)
  const purpose = o.purpose || GOOD_FOR[familyOf(word) ?? ""]
  return {
    model,
    ...(purpose ? { purpose: purpose.slice(0, PURPOSE) } : {}),
    ...modelFacts(model.id),
    free: false,
    ...(o.week ? { week: o.week } : {}),
    hasNewer: knownModel(word)?.hasNewer ?? false,
  }
}

const isDefault = (r: PickerRow): boolean => /^Default\b/i.test(r.name)

/** Shown while the agent or the provider doesn't say which one it is. */
const unnamed = (whose: string): ModelRef => ({ id: "default", label: `${whose}'s default` })

export type ModelsAnswer = { usual: ModelRef; usualEffort?: string; models: ModelChoice[]; efforts: string[]; gap?: string; readAt: number }

export interface ModelsOptions {
  clock: Clock
  report: Report
  lookups: Pick<HiddenLookups, "look">
  standing: Pick<Standing, "allowance" | "installed">
  providers: Pick<Providers, "get" | "models" | "nameOf">
  codex?: CodexPort
  /** Claude Code's folder of the account in use. */
  claudeFolder(): string
  /** Codex's server runs with the account in use. What it lists is that account's. */
  codexServesInUse(): boolean
}

interface CodexRead {
  models: ModelChoice[]
  standard?: ModelRef
}

export class Models {
  readonly o: ModelsOptions
  #picker?: { at: number; folder: string; rows: PickerRow[] }
  #codex?: CodexRead & { at: number; folder: string | undefined }

  constructor(o: ModelsOptions) {
    this.o = o
  }

  /** What an agent can begin with, without asking it anew. */
  refs(agent: AgentName): ModelRef[] {
    if (agent === "codex") return (this.#codexKept()?.models ?? []).map((m) => m.model)
    const rows = this.#pickerKept()?.rows
    return rows ? this.#offered(rows).map((m) => m.model) : MODELS_AS_SHIPPED.filter((k) => !k.hasNewer).map((k) => ({ id: k.id, label: k.label }))
  }

  /** The agent's standard model at this moment (T-4.2). Null: not known, or Codex's server runs with another account than the one in use. */
  async standard(agent: AgentName): Promise<ModelRef | null> {
    if (agent === "claude_code") return (await this.#claudeStandard((await this.#pickerRows())?.rows)).model
    if (!this.o.codexServesInUse()) return null
    const read = await this.#codexRead()
    return read && read !== "gone" && this.o.codexServesInUse() ? read.standard ?? null : null
  }

  async list(agent: AgentName, providerId: string | undefined, query: string | undefined): Promise<ModelsAnswer | { gone: string }> {
    if (agent === "codex") return this.#codexList(query)
    if (providerId !== undefined && providerId !== "subscription") return this.#ofProvider(providerId, query)
    const fresh = await this.#pickerRows()
    const picker = fresh ?? this.#pickerKept()
    const weeks = this.#weeks()
    const models = picker ? this.#offered(picker.rows, weeks) : []
    for (const k of MODELS_AS_SHIPPED) {
      if (picker && !k.hasNewer) continue
      if (!models.some((m) => m.model.label === k.label)) models.push(choiceOf(k.id, { week: k.hasNewer ? undefined : weeks.get(familyOf(k.id)!) }))
    }
    const standard = await this.#claudeStandard(picker?.rows)
    return {
      usual: standard.model, usualEffort: standard.effort, models: found(inOrder(models, standard.model), query), efforts: EFFORTS,
      ...(fresh ? {} : { gap: picker ? MODELS_GAP.before : MODELS_GAP.known }), readAt: picker?.at ?? this.o.clock.now(),
    }
  }

  async #ofProvider(id: string, query: string | undefined): Promise<ModelsAnswer | { gone: string }> {
    const p = await this.o.providers.models(id)
    const e = this.o.providers.get(id)
    if (!p || !e) return { gone: PROVIDER_TAKEN_OUT }
    const main = (e.models as { main?: string }).main
    const usual = main ? p.models.find((m) => m.model.id === main)?.model ?? { id: main, label: main.slice(0, MODEL_LABEL) } : unnamed(e.name)
    return { usual, models: found(inOrder(p.models, usual), query).slice(0, MODELS_SHOWN), efforts: EFFORTS, ...(p.partial ? { gap: MODELS_GAP.provider(e.name) } : {}), readAt: this.o.clock.now() }
  }

  // ---- Claude Code

  /** What the picker lists. Where the words of a row have no version, its name is what it is called by, and stands for the family's latest. */
  #offered(rows: PickerRow[], weeks?: Map<string, Week>): ModelChoice[] {
    const out: ModelChoice[] = []
    for (const r of rows) {
      if (isDefault(r)) continue
      const word = r.label ?? r.name
      const m = choiceOf(word, { purpose: r.purpose, week: weeks?.get(familyOf(word) ?? "") })
      if (!out.some((x) => x.model.id === m.model.id)) out.push(m)
    }
    return out
  }

  #pickerKept() {
    return this.#picker && this.#picker.folder === this.o.claudeFolder() ? this.#picker : undefined
  }
  async #pickerRows(): Promise<{ at: number; rows: PickerRow[] } | undefined> {
    const now = this.o.clock.now()
    const kept = this.#pickerKept()
    if (kept && now - kept.at < MODELS_ANEW) return kept
    if (this.o.standing.installed("claude_code") === false) return undefined
    const folder = this.o.claudeFolder()
    const r = await this.o.lookups.look("/model", (screen) => readPicker(screen))
    if (r.kind !== "read") {
      this.o.report({ kind: "lookup_failed", what: "models", why: r.why })
      return undefined
    }
    const read = { at: now, folder, rows: r.value }
    if (this.o.claudeFolder() === folder) this.#picker = read
    return read
  }

  /** The weeks the plan has for one family. Two lists are matched by what a model is called, never by its id. */
  #weeks(): Map<string, Week> {
    const out = new Map<string, Week>()
    const a = this.o.standing.allowance("claude_code")
    if (a.state !== "read" || !("models" in a.perModel)) return out
    for (const w of a.perModel.models ?? []) {
      const family = familyOf(w.model.label)
      if (family) out.set(family, { usedPercent: w.usedPercent, atLimit: w.atLimit })
    }
    return out
  }

  /** What a new session begins with: the person's settings as they are now, else what the picker says, else Claude Code's own. */
  async #claudeStandard(rows: PickerRow[] | undefined): Promise<{ model: ModelRef; effort: string }> {
    let s: { model?: unknown; effortLevel?: unknown } = {}
    try {
      s = (JSON.parse((await readAgentText("claude_code", this.o.claudeFolder(), "settings.json")) ?? "{}") as typeof s | null) ?? {}
    } catch {
      /* not to be read: as if nothing were chosen */
    }
    const chosen = typeof s.model === "string" && s.model.trim() && !/^default$/i.test(s.model.trim()) ? s.model : undefined
    const word = chosen && familyOf(bare(chosen)) === bare(chosen) ? rows?.find((r) => !isDefault(r) && familyOf(r.name) === bare(chosen))?.label ?? chosen : chosen
    return {
      model: refOf(word ?? rows?.find(isDefault)?.label ?? MODELS_AS_SHIPPED[0]!.id),
      effort: typeof s.effortLevel === "string" && EFFORTS.includes(s.effortLevel) ? s.effortLevel : USUAL_EFFORT,
    }
  }

  // ---- Codex

  async #codexList(query: string | undefined): Promise<ModelsAnswer | { gone: string }> {
    const now = this.o.clock.now()
    const read = await this.#codexRead()
    if (read === "gone") return { gone: notInstalledHere("Codex") }
    if (!read) return { usual: unnamed("Codex"), models: [], efforts: [], gap: MODELS_GAP.codex, readAt: now }
    const { models } = read
    const standard = this.o.codexServesInUse() ? read.standard : undefined
    const efforts = [...new Set(models.flatMap((m) => m.efforts ?? []))]
    return {
      usual: standard ?? unnamed("Codex"), models: found(standard ? inOrder(models, standard) : models, query), efforts, readAt: now,
    }
  }

  /** The list, and only for the folder Codex's own server ran with when it was read. */
  async #codexRead(): Promise<CodexRead | "gone" | undefined> {
    const cx = this.o.codex
    if (!cx || this.o.standing.installed("codex") === false) return "gone"
    const now = this.o.clock.now()
    const kept = this.#codexKept()
    if (kept && now - kept.at < MODELS_ANEW) return kept
    const folder = cx.servesFolder?.()
    try {
      const raw = await cx.link.request("model/list", {}, { timeoutMs: ANSWER_WAIT })
      const models = readCodexModels(raw)
      if (!models) return undefined
      const standard = readCodexDefault(raw)
      const read = { at: now, folder, models, ...(standard ? { standard } : {}) }
      // Its server may run with another folder by now: the models can be shown this once, but whose standard one it is can't be told.
      if (cx.servesFolder?.() !== folder) return { models }
      this.#codex = read
      return read
    } catch {
      this.o.report({ kind: "codex_account", why: "models_read_failed" })
      return undefined
    }
  }
  #codexKept() {
    return this.#codex && this.#codex.folder === this.o.codex?.servesFolder?.() ? this.#codex : undefined
  }
}

/**
 * Whoever opens the list wants another model than the one they'd get, and wants to begin now. So it goes by what each would mean for that: the usual one
 * first, to compare with; those that would answer now; those whose share of the week is used up; and last those with a newer version, which are there for
 * whoever looks for just that one. Within each as they came: the agent's own order; with a provider the named ones, then its catalogue by name.
 */
const inOrder = (models: ModelChoice[], usual: ModelRef): ModelChoice[] => {
  const place = (m: ModelChoice): number => (m.model.id === usual.id ? 0 : m.hasNewer ? 3 : m.week?.atLimit ? 2 : 1)
  return [...models].sort((a, b) => place(a) - place(b))
}

function found(models: ModelChoice[], query: string | undefined): ModelChoice[] {
  const q = query?.trim().toLowerCase()
  return q ? models.filter((m) => m.model.id.toLowerCase().includes(q) || m.model.label.toLowerCase().includes(q)) : models
}
