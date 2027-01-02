/**
 * Why a Claude Code session stopped, from its own conversation file (recorded).
 *
 * Only the end of the file is read. The newest failed request of the main conversation counts, unless the model has answered after it. Lines a
 * copy inherited (`forkedFrom`) never count: a copied conversation's old errors say nothing about today (AS-30). The fields count before
 * the words; the words are read only where no field says it, and a time read from words is to the minute.
 */
import fs from "node:fs/promises"
import type { AccountHindrance, ProviderHindrance } from "../../../codec/src/index.ts"
import { SECOND } from "../limits.ts"
import { momentIn } from "../when.ts"
import { fieldsOf, numberIn, textIn } from "../util.ts"

export interface SeenError {
  /** The error line's own id: the stop it belongs to. */
  lineId: string
  at: number
  text: string
  error?: string
  apiError?: string
  status?: number
  transient?: boolean
  rateLimit?: {
    type?: string
    resetsAt?: number
  }
  /** Claude Code's notices about going on that came after it, oldest first. */
  notices: { at: number; text: string }[]
}

/** The last error and all that was said about it since: a line that holds a large tool result has some 100 KB. */
const TAIL = 512 * 1024

/** The parts of a message; one that is only text is one part. */
function partsOf(message: unknown): Record<string, unknown>[] {
  const { content } = fieldsOf(message)
  return typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content.map(fieldsOf) : []
}
const wordsOf = (message: unknown): string => partsOf(message).map((part) => textIn(part.text) ?? "").join("")
/** Claude Code writes the moments of its limits in seconds. */
const momentOf = (v: unknown): number | undefined => {
  const at = numberIn(v)
  return at === undefined ? undefined : at * SECOND
}
/** What the service said of the limits with a reply or an error; empty when nothing. */
const limitsIn = (line: Record<string, unknown>): Record<string, unknown> => fieldsOf(fieldsOf(line.apiErrorParams).rate_limit_info ?? line.quotaLimits)

const NOTICE = /^(Automatic continue|Claude Code will continue|Usage limit)/i

/** What the end of a conversation says: the error still standing, paid extra usage, the person's last words. */
export interface Tail {
  error: SeenError | null
  /** Paid extra usage was covering replies (`isUsingOverage` on the newest quota facts), until when if said. */
  overage?: { until?: number }
  /** When the person last wrote (their own prompt, not a tool result or a note). */
  lastPersonAt?: number
  /** When the agent last replied for real. */
  lastReplyAt?: number
}

/** Reads the end of a conversation file. One that can't be opened says nothing. */
export async function readTail(file: string): Promise<Tail> {
  let fh: fs.FileHandle
  try {
    fh = await fs.open(file, "r")
  } catch {
    return { error: null }
  }
  let text: string
  try {
    const { size } = await fh.stat()
    const from = Math.max(0, size - TAIL)
    const buf = Buffer.alloc(size - from)
    await fh.read(buf, 0, buf.length, from)
    text = buf.toString("utf8")
    if (from > 0) text = text.slice(text.indexOf("\n") + 1)
  } finally {
    await fh.close()
  }
  return tailIn(text)
}

/** A failed request, as its line says it. */
function errorIn(line: Record<string, unknown>, at: number): SeenError {
  const limits = limitsIn(line)
  return {
    lineId: textIn(line.uuid) ?? `${at}`,
    at,
    text: wordsOf(line.message),
    error: textIn(line.error),
    apiError: textIn(line.apiError),
    status: numberIn(line.apiErrorStatus),
    transient: line.apiErrorIsTransient === true,
    rateLimit: { type: textIn(limits.rateLimitType), resetsAt: momentOf(limits.resetsAt) },
    notices: [],
  }
}

/** The model said or did something; not a line Claude Code wrote in its place. */
function isReply({ message }: Record<string, unknown>): boolean {
  return fieldsOf(message).model !== "<synthetic>" && (wordsOf(message).trim() !== "" || partsOf(message).some((part) => part.type === "tool_use"))
}

/** The person wrote it: no tool's result, no note, and nothing Claude Code or another program put in. */
function isPersons(line: Record<string, unknown>): boolean {
  if (line.isMeta === true || line.isCompactSummary === true || line.toolUseResult || line.promptSource === "system" || fieldsOf(line.origin).kind) return false
  return !partsOf(line.message).some((part) => part.type === "tool_result")
}

/** The same on lines already read. A copy's inherited lines, a helper's, and those that can't be read are passed over. */
export function tailIn(text: string): Tail {
  const tail: Tail = { error: null }
  for (const written of text.split("\n")) {
    let line: Record<string, unknown>
    try {
      line = fieldsOf(JSON.parse(written))
    } catch {
      continue
    }
    if (line.forkedFrom !== undefined || line.isSidechain === true) continue
    const at = Date.parse(textIn(line.timestamp) ?? "") || 0
    if (line.type === "assistant" && line.isApiErrorMessage === true) tail.error = errorIn(line, at)
    else if (line.type === "assistant" && isReply(line)) {
      // Whatever stood before is over.
      tail.error = null
      tail.lastReplyAt = at
      const limits = limitsIn(line)
      if (limits.isUsingOverage === false) delete tail.overage
      if (limits.isUsingOverage === true) {
        const until = momentOf(limits.overageResetsAt) ?? momentOf(limits.resetsAt)
        tail.overage = until === undefined ? {} : { until }
      }
    } else if (line.type === "user" && isPersons(line)) tail.lastPersonAt = at
    else if (line.type === "system" && tail.error) {
      const words = textIn(line.content)?.trim() ?? ""
      if (NOTICE.test(words)) tail.error.notices.push({ at, text: words })
    }
  }
  return tail
}

// ---------------------------------------------------------------------------------------------------------------------

export type Judged =
  /** The account as a whole. */
  | { kind: "account"; trouble: AccountHindrance }
  /** One model only. */
  | { kind: "model"; model: string; why: "needs_credits" | "not_in_plan" | "week_used"; endsAt?: number }
  /** The provider the session runs on, never the account. */
  | { kind: "provider"; trouble: ProviderHindrance["kind"]; until?: number }
  /** The agent is trying again by itself: no stop. */
  | { kind: "passing" }
  /** Something no word here fits: Claude Code's own sentence. */
  | { kind: "other" }

/** The windows Claude Code's documentation names. Which others there are isn't known (`facts/claude-code.md` §7.3): the sentence decides for those. */
function whichWall(type: string | undefined): "cap" | "short" | "week" | undefined {
  if (type === "five_hour") return "short"
  if (type === "seven_day") return "week"
  if (type === "spend_limit") return "cap"
  return undefined
}

/** The families of models, as the papers name them (`needs/accounts-and-usage.md`, Claude Code's aliases). */
const FAMILY = "(fable|haiku|opus|sonnet)"
const MODEL_WORD = new RegExp(`\\b${FAMILY}\\b`, "i")
const MODELS_LIMIT = new RegExp(`hit your ${FAMILY} limit`, "i")
/** What is paid for beyond the plan has come to its end too. */
const EXTRA_OVER = /\b(?:hit|no|out of|reached)\b.{0,24}\bextra usage\b/i

/**
 * What the words below look for beside the recorded ones is a guess at how the same would be said, and wide on purpose. Words
 * that are missed leave the person with the agent's own sentence and no way on beside it; words taken wrongly name a cause that isn't it, with the sentence
 * there to read. A field always goes first, and one that is known to be something else is never overruled by words.
 */
/**
 * The money is gone, in words, for where neither the number (402) nor the error's type (`billing_error`) says it. Only words somebody wrote down, by the alphabet:
 * a sentence worded otherwise is shown as it is.
 */
const MONEY_GONE = new RegExp([
  "insufficient credits", // Claude Code: `API Error: 402 Insufficient credits…`, there with the type `unknown` (`facts/claude-code.md` 7.3)
  "openrouter_credits", // OpenRouter's documentation: the `limit_source` of a request refused for an empty balance (`needs/accounts-and-usage.md` 13)
].join("|"), "i")

/** Whether an error says that the service, not the account, is out of order. */
function serviceDown(e: SeenError): boolean {
  return e.error === "overloaded" || e.error === "server_error" || (e.status !== undefined && e.status >= 500) || /overloaded/i.test(e.text)
}

/** A page of the maker's in the agent's own sentence, to be read by the person. */
function pageIn(text: string): string | undefined {
  return /https:\/\/[^\s)"'<>]+/.exec(text)?.[0].replace(/[.,;]$/, "")
}

/**
 * What an error means. `onProvider`: the session runs on another provider, whose trouble is never the account's (AS-30). `via`: how the
 * account pays, when known.
 */
export function judge(e: SeenError, now: number, o: { onProvider: boolean; via?: "api_billing" | "plan" }): Judged {
  if (e.transient) return { kind: "passing" }
  return o.onProvider ? ofProvider(e, now) : ofAccount(e, now, o.via)
}

function ofProvider(e: SeenError, now: number): Judged {
  const { text: t, status } = e
  const says = (trouble: ProviderHindrance["kind"]): Judged => ({ kind: "provider", trouble })
  if (status === 402 || e.error === "billing_error" || MONEY_GONE.test(t)) return says("empty")
  // Before the key: a cap is refused with 403 as a wrong key is.
  if (/key limit|spend(ing)? (cap|limit)|budget/i.test(t)) return says("cap_reached")
  if (status === 401 || status === 403 || e.error === "authentication_failed" || /invalid (api )?key|authenticat/i.test(t)) return says("key_refused")
  if (status === 429 || e.error === "rate_limit" || /rate limit/i.test(t)) {
    const until = e.rateLimit?.resetsAt ?? momentIn(t, now)
    return { kind: "provider", trouble: "paused", ...(until !== undefined ? { until } : {}) }
  }
  if (status === 404) return says("address_wrong")
  if (serviceDown(e)) return says("other")
  if (status === undefined && /ECONN|ENOTFOUND|EHOSTUNREACH|fetch failed|connection|timed? ?out/i.test(t)) return says("silent")
  return { kind: "other" }
}

function ofAccount(e: SeenError, now: number, via: "api_billing" | "plan" | undefined): Judged {
  const t = e.text
  const code = (e.apiError ?? e.error ?? "").toLowerCase()
  const account = (trouble: AccountHindrance): Judged => ({ kind: "account", trouble })
  const model = (name: string, why: "needs_credits" | "not_in_plan" | "week_used", endsAt?: number): Judged => ({ kind: "model", model: name.toLowerCase(), why, ...(endsAt !== undefined ? { endsAt } : {}) })
  // It gave up on an outage: the account is fine, and nobody knows when the service is back.
  if (serviceDown(e)) return account({ kind: "wait", window: "service" })

  const rl = e.rateLimit
  const w = whichWall(rl?.type)
  const until = (at: number | undefined): { endsAt?: number } => (at !== undefined ? { endsAt: at } : {})
  if (w === "short" || w === "week") return account({ kind: "wait", window: w, ...until(rl?.resetsAt ?? momentIn(t, now)) })
  if (w === "cap") return account({ kind: "pay", errand: "own_cap" })
  if (code === "model_requires_usage_credits" || code === "long_context_credits_required") return model(MODEL_WORD.exec(t)?.[1] ?? "this model", "needs_credits")
  const named = MODEL_WORD.exec(t)?.[1]
  if (named && /not (available|included) (in|on|with) (your|this) plan|plan (doesn't|does not) include/i.test(t)) return model(named, "not_in_plan")
  if (code === "credits_required") return account({ kind: "pay", errand: "prepaid" })
  if (EXTRA_OVER.test(t)) return account({ kind: "pay", errand: /spend(ing)? (cap|limit)/i.test(t) ? "own_cap" : "extra_use" })
  if (code === "usage_limit_reached" || e.error === "rate_limit" || /usage limit|hit your .*limit|(session|weekly) limit/i.test(t)) {
    const endsAt = rl?.resetsAt ?? momentIn(t, now)
    const own = MODELS_LIMIT.exec(t)?.[1]
    if (own) return model(own, "week_used", endsAt)
    return account({ kind: "wait", window: /week/i.test(t) ? "week" : "short", ...until(endsAt) })
  }
  const page = pageIn(t)
  if (code === "oauth_org_not_allowed" || /organi[sz]ation (has )?(disabled|does not allow|doesn't allow|turned off)/i.test(t)) return account({ kind: "held", by: "organisation", ...(page ? { page } : {}) })
  if (code === "account_on_hold" || /on hold|suspended/i.test(t)) return account({ kind: "held", by: "maker", ...(page ? { page } : {}) })
  if (/(plan|subscription|trial) (has )?(ended|expired|been cancell?ed)/i.test(t)) return account({ kind: "held", by: "plan_over", ...(page ? { page } : {}) })
  if (/spend(ing)? (cap|limit)/i.test(t)) return account({ kind: "pay", errand: "own_cap", ...(page ? { page } : {}) })
  if (e.error === "billing_error" || e.status === 402 || MONEY_GONE.test(t)) {
    return account({ kind: "pay", errand: via === "plan" ? "prepaid" : "balance", ...(page ? { page } : {}) })
  }
  if (e.error === "authentication_failed" || e.status === 401 || /\/login|not logged in|authenticat/i.test(t)) {
    // Run out, or gone: signing in is all there is to do. Turned down while it stood there: the plan may be what ended.
    if (/expired|not logged in/i.test(t)) return account({ kind: "sign_in", why: "ended" })
    return account({ kind: "sign_in", why: "refused", planMayBeOver: true })
  }
  return { kind: "other" }
}

/** What Claude Code's own notices (after the error) say about going on. Only the last one is true. */
export type ClaudeGoOn =
  /** It will go on by itself. Without `at` the time couldn't be read. */
  | { kind: "armed"; at?: number; says: string }
  /** The person called it off, or switched it off. */
  | { kind: "off" }
  | { kind: "going" }
  | { kind: "waits_for_person" }

export function claudeGoOn(notices: { at: number; text: string }[], now: number): ClaudeGoOn | undefined {
  const last = notices[notices.length - 1]
  if (!last) return undefined
  const t = last.text
  if (/^Usage limit reached( again)? · continuing automatically at|^Claude Code will continue automatically at/i.test(t)) {
    const at = momentIn(t, last.at || now, /continu\w* automatically at\s+/i)
    return { kind: "armed", says: t.split(" · esc to")[0]!, ...(at !== undefined ? { at } : {}) }
  }
  // It went with its program: nobody called anything off.
  if (/^Automatic continue cancelled · Claude Code exited/i.test(t)) return undefined
  if (/^Automatic continue (cancelled|was turned off|stopped)/i.test(t)) return { kind: "off" }
  if (/^Usage limit (reset · continuing|available again)/i.test(t)) return { kind: "going" }
  if (/^Usage limit has reset|^Automatic continue did not run/i.test(t)) return { kind: "waits_for_person" }
  return undefined
}
