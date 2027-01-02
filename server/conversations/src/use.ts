/**
 * What a session used (`session.use`): tokens (helpers included, each reply counted once), how full its memory is,
 * and its cost when the agent said it. Read straight from the files; only lines that can carry counts are parsed.
 *
 * - Claude Code repeats a reply's counts on each of its lines: the largest per reply id counts once. Helpers' replies
 *   are in their own files under the session's folder, and are added.
 * - What was spent before this conversation began isn't its own: lines with `forkedFrom` repeat another's replies, and a helper that is a fork
 *   begins with its parent's. A copy keeps the reply's id (`facts/claude-code.md` 4.5, 8.5), so a reply counts where it is met first, the main file first.
 * - Codex's `token_count` lines carry running totals for the whole thread; they win over adding replies up.
 * - Memory: the last main reply's prompt size against the window. Codex says its window (certain); for Claude Code
 *   the window is taken from the model's name (`models.ts`; 1M when it says so, else 200k) and marked not certain. Just
 *   after condensing, before the next reply, it can't be told.
 * - Cost: the agent's own total where it wrote one; otherwise each reply at its model's list price. Replies on a
 *   model without a known price are left out and said (`partlyUnpriced`); when there are only those, it isn't known.
 */
import * as path from "node:path"
import type { SessionUse } from "../../codec/src/index.ts"
import type { ConversationAt } from "./said.ts"
import { isObj } from "./happen.ts"
import { claudeHelperFiles } from "./locate.ts"
import { costOf, modelFacts, type ReplyCounts } from "./models.ts"
import { WINDOW_OF_UNKNOWN, WORDS_LINE_BYTES } from "./limits.ts"
import { lineReaderFor, parseLine } from "./reader.ts"
import { eachLine } from "./tail.ts"

/** What stands in every line that can carry counts, by the alphabet. */
const COUNT_WORDS = ["compact", "ContextCompaction", "cost-state", "model_context_window", "token_count", "token_usage_record", '"usage"']

interface Counts {
  /** Claude Code's replies by the file they count for; of a copied one no file of this conversation. */
  spentIn: Map<string, string | undefined>
  perReply: Map<string, ReplyCounts & { model?: string }>
  totals?: { input: number; cacheRead: number; output: number }
  window?: number
  used?: number
  condensed: boolean
  cost?: number
  model?: string
}

const nothingCounted = (): Counts => ({ spentIn: new Map(), perReply: new Map(), condensed: false })

/** `main`: the thread asked about; false for its helpers', whose counts are added. `helper`: its file is a helper's own. */
async function count(at: ConversationAt, c: Counts, main: boolean, helper = !main): Promise<boolean> {
  const lr = lineReaderFor(at.agent, helper)
  const res = await eachLine(
    at.path,
    (l) => {
      if (l.tooLong || !COUNT_WORDS.some((w) => l.text.includes(w))) return
      const o = parseLine(l.text)
      if (!o || typeof o !== "object") return
      let read
      try {
        read = lr.read(o, l.no)
      } catch {
        return
      }
      const copied = isObj((o as Record<string, unknown>).forkedFrom)
      let model: string | undefined
      for (const h of read.happenings) {
        switch (h.k) {
          case "usage": {
            // What was copied fills the memory all the same.
            if (main && h.main) {
              c.used = h.input + h.cacheRead + h.cacheWrite
              c.condensed = false
            }
            if (at.agent === "claude_code") {
              if (!c.spentIn.has(h.msgKey)) c.spentIn.set(h.msgKey, copied ? undefined : at.path)
              if (c.spentIn.get(h.msgKey) !== at.path) break
            }
            const key = `${main ? "" : at.path}#${h.msgKey}`
            const u = c.perReply.get(key)
            c.perReply.set(key, {
              input: Math.max(u?.input ?? 0, h.input),
              cacheRead: Math.max(u?.cacheRead ?? 0, h.cacheRead),
              cacheWrite: Math.max(u?.cacheWrite ?? 0, h.cacheWrite),
              cacheWriteHour: Math.max(u?.cacheWriteHour ?? 0, h.cacheWriteHour ?? 0),
              output: Math.max(u?.output ?? 0, h.output),
              model: model ?? u?.model,
            })
            break
          }
          case "totals":
            if (main) c.totals = { input: h.input, cacheRead: h.cacheRead, output: h.output }
            break
          case "context":
            if (!main) break
            if (h.window !== undefined) c.window = h.window
            if (h.used !== undefined) {
              c.used = h.used
              c.condensed = false
            }
            break
          case "condensed":
            if (main) {
              c.condensed = true
              c.used = undefined
            }
            break
          case "cost":
            if (main && !copied) c.cost = h.totalUsd
            break
          case "meta":
            // A reply's line names its model before its counts.
            model = h.model ?? model
            if (main && h.model) c.model = h.model
            break
        }
      }
    },
    { maxLineBytes: WORDS_LINE_BYTES },
  )
  return res !== "missing"
}

export function claudeWindow(model: string | undefined): number {
  return model && /\[1m\]|-1m\b/i.test(model) ? 1_000_000 : (modelFacts(model).contextTokens ?? WINDOW_OF_UNKNOWN)
}

/** Undefined: nobody counted. */
function tokensOf(c: Counts): SessionUse["tokens"] {
  if (!c.perReply.size && !c.totals) return undefined
  const all = { fresh: 0, written: 0, reread: 0, output: 0 }
  // Codex's running totals stand for the thread's own replies, but not for what they wrote to the cache; its helpers' threads come on top.
  const { totals } = c
  if (totals) Object.assign(all, { fresh: totals.input, reread: totals.cacheRead, output: totals.output })
  for (const [key, u] of c.perReply) {
    all.written += u.cacheWrite
    if (totals && key.startsWith("#")) continue
    all.fresh += u.input
    all.reread += u.cacheRead
    all.output += u.output
  }
  return all
}

/** At list prices, in millionths of a dollar; `unpriced`: replies of a model without a known price, which are left out of it. */
function listPrice(c: Counts): { microUsd: number; priced: number; unpriced: number } {
  const sum = { microUsd: 0, priced: 0, unpriced: 0 }
  for (const u of c.perReply.values()) {
    const cost = costOf(u.model, u)
    if (cost === undefined) sum.unpriced++
    else {
      sum.priced++
      sum.microUsd += cost
    }
  }
  return { ...sum, microUsd: Math.round(sum.microUsd) }
}

/**
 * What one helper's own thread used. `given`: the conversations a fork may have begun with, whose replies aren't its own. Its price only where every reply has one: a
 * row has no place to say that a part is missing.
 */
export async function threadUse(at: ConversationAt, given: readonly ConversationAt[] = []): Promise<{ tokens: number; microUsd?: number } | undefined> {
  const before = nothingCounted()
  for (const g of given) await count(g, before, false)
  const c: Counts = { ...nothingCounted(), spentIn: before.spentIn }
  await count(at, c, true, true)
  const t = tokensOf(c)
  if (!t) return undefined
  const price = listPrice(c)
  return { tokens: t.fresh + t.written + t.reread + t.output, ...(at.agent === "claude_code" && price.priced && !price.unpriced ? { microUsd: price.microUsd } : {}) }
}

/**
 * Reads a session's use. `usesPlanWindows` and `readAt` are the caller's to say (it knows the account and the clock);
 * `paidElsewhere` is set when the session runs on a provider that isn't the agent's own (no cost is known then).
 */
export async function readUse(
  at: ConversationAt,
  o: { usesPlanWindows: boolean; readAt: number; paidElsewhere?: boolean; helpers?: ConversationAt[] },
): Promise<SessionUse | null> {
  const c = nothingCounted()
  if (!(await count(at, c, true))) return null
  const helperFiles = o.helpers ?? (at.agent === "claude_code" ? (await claudeHelperFiles(at)).map((p) => ({ agent: at.agent, sessionId: path.basename(p, ".jsonl"), path: p })) : [])
  for (const h of helperFiles) await count(h, c, false)

  const tokens = tokensOf(c)
  let memory: SessionUse["memory"]
  if (c.condensed) memory = { kind: "unknown", why: "just_condensed" }
  else if (c.used === undefined) memory = { kind: "unknown", why: "not_known" }
  else {
    const certain = at.agent === "codex" && c.window !== undefined
    const window = c.window ?? claudeWindow(c.model)
    memory = { kind: "share", percent: Math.max(0, Math.min(100, Math.round((c.used / window) * 100))), certain }
  }

  const use: SessionUse = { memory, usesPlanWindows: o.usesPlanWindows, readAt: o.readAt }
  if (tokens) use.tokens = tokens
  if (o.paidElsewhere) use.costUnsaid = "other_provider"
  else if (at.agent === "codex") use.costUnsaid = "codex"
  else if (c.cost !== undefined) use.cost = { amount: { microUsd: Math.round(c.cost * 1_000_000) }, saidByAgent: true, partlyUnpriced: false }
  else {
    const { microUsd, priced, unpriced } = listPrice(c)
    if (priced) use.cost = { amount: { microUsd }, saidByAgent: false, partlyUnpriced: unpriced > 0 }
    else use.costUnsaid = "no_price"
  }
  return use
}
