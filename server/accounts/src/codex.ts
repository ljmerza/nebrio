/**
 * Codex's account, limits and models, from its own server (recorded). Read only: `account/read`, `account/rateLimits/read`,
 * `model/list`. The e-mail Codex names beside them is never kept (AS-7).
 */
import type { Allowance, AllowanceWindow, ModelChoice, ModelRef } from "../../codec/src/index.ts"
import { planName } from "./claude/auth.ts"
import { DAY, MINUTE, SECOND } from "./limits.ts"
import { fieldsOf, numberIn, textIn } from "./util.ts"

/** What a model's label and its line hold in the contract. */
const LABEL = 80
const PURPOSE = 200

export interface WhoseCodex {
  kind: "api_key" | "chatgpt" | "none"
  plan?: string
}

/** `account/read`: no account at all is an answer; one of a kind this server doesn't know isn't. */
export function readCodexAccount(said: unknown): WhoseCodex | undefined {
  if (typeof said !== "object" || said === null) return undefined
  const { account } = said as { account?: unknown }
  if (account === null || account === undefined) return { kind: "none" }
  const { type, planType } = fieldsOf(account)
  if (type === "apiKey") return { kind: "api_key" }
  const plan = planName(planType)
  return type === "chatgpt" ? { kind: "chatgpt", ...(plan ? { plan } : {}) } : undefined
}

export interface CodexLimits {
  windows: AllowanceWindow[]
  /** The window at its limit, when Codex says one is. */
  reached?: AllowanceWindow
}

/** One of its windows. When its end has passed it is empty, whatever was last said of it. */
function oneWindow(said: unknown, now: number): AllowanceWindow | undefined {
  const w = fieldsOf(said)
  const [used, minutes, end] = [numberIn(w.usedPercent), numberIn(w.windowDurationMins), numberIn(w.resetsAt)]
  if (used === undefined || minutes === undefined || end === undefined || minutes < 1) return undefined
  const lengthMinutes = Math.round(minutes)
  const resetsAt = Math.round(end * SECOND)
  const usedPercent = resetsAt <= now ? 0 : Math.min(100, Math.max(0, Math.floor(used)))
  return { which: lengthMinutes <= DAY / MINUTE ? "short" : "week", lengthMinutes, usedPercent, resetsAt, atLimit: usedPercent === 100 }
}

/** `account/rateLimits/read`. */
export function readCodexLimits(said: unknown, now: number): CodexLimits | undefined {
  const limits = fieldsOf(said).rateLimits
  if (typeof limits !== "object" || limits === null) return undefined
  const { primary, secondary, rateLimitReachedType } = fieldsOf(limits)
  const windows = [oneWindow(primary, now), oneWindow(secondary, now)].filter((w) => w !== undefined)
  if (textIn(rateLimitReachedType)) {
    // It says that one is reached and not which: the fuller of those that still run.
    const running = windows.filter((w) => w.resetsAt > now)
    const fullest = running.find((w) => running.every((other) => other.usedPercent <= w.usedPercent))
    if (fullest) fullest.atLimit = true
  }
  const reached = windows.find((w) => w.atLimit)
  return { windows, ...(reached ? { reached } : {}) }
}

export function codexAllowance(account: WhoseCodex | undefined, limits: CodexLimits | undefined, readAt: number, trust: "fresh" | "old"): Allowance {
  if (!account || account.kind === "none") return { state: "not_measurable", why: "signed_out" }
  if (account.kind === "api_key") return { state: "not_measurable", why: "no_plan" }
  if (!limits || limits.windows.length === 0) return { state: "nothing_yet" }
  return { state: "read", windows: limits.windows, readAt, trust, perModel: { state: "missing" } }
}

/** The models of `model/list`, with their fields; undefined when it isn't a list. One without a name to ask for it by is passed over. */
function listed(said: unknown): { model: ModelRef; more: Record<string, unknown> }[] | undefined {
  const { data } = fieldsOf(said)
  if (!Array.isArray(data)) return undefined
  return data.map(fieldsOf).flatMap((more) => {
    const id = textIn(more.model) ?? textIn(more.id)
    return id ? [{ model: { id, label: (textIn(more.displayName) || id).slice(0, LABEL) }, more }] : []
  })
}

/** Codex's own models; hidden ones left out. */
export function readCodexModels(said: unknown): ModelChoice[] | undefined {
  return listed(said)?.filter(({ more }) => more.hidden !== true).map(({ model, more }) => {
    const purpose = textIn(more.description)?.slice(0, PURPOSE)
    const efforts = (Array.isArray(more.supportedReasoningEfforts) ? more.supportedReasoningEfforts : []).flatMap((e) => textIn(fieldsOf(e).reasoningEffort) ?? textIn(e) ?? [])
    return { model, ...(purpose ? { purpose } : {}), free: false, hasNewer: false, ...(efforts.length > 0 ? { efforts } : {}) }
  })
}

/** Codex's standard model, by its own mark (`isDefault`), also one its list hides. Undefined when it marks none: the first isn't it. */
export function readCodexDefault(said: unknown): ModelRef | undefined {
  return listed(said)?.find(({ more }) => more.isDefault === true)?.model
}
