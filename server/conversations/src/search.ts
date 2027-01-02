/**
 * Searching inside conversations (PROTOCOL §6.2 `search.history`): only what the person and the agent said, never tool output or files.
 * The conversation written last comes first, one hit each (its newest match); it gives up at its time with what it has (`incomplete`).
 * Files are streamed line by line, and only one with a line whose raw text could hold the words is parsed at all. That one is parsed whole:
 * which words were gone back over shows in how the lines hang together, not in the lines that hold the words.
 */
import type { SearchHit } from "../../codec/src/index.ts"
import type { ConversationAt } from "./said.ts"
import { rowName } from "./accounts.ts"
import { clean, mask, shortText } from "./guard.ts"
import { fileFacts } from "./inside.ts"
import { SEARCH_BUDGET_MS, SEARCH_EXTRACT, SEARCH_FROM, SEARCH_HITS, SEARCH_MARKS, SHORT, WORDS_LINE_BYTES } from "./limits.ts"
import { eachLine } from "./tail.ts"
import type { WentBack } from "./went-back.ts"
import { eachWord, type Said1 } from "./words.ts"

export interface SearchCandidate {
  at: ConversationAt
  /** What the messages call it, when that isn't `at.sessionId` (`ListedConversation.id`). */
  id?: string
  /** Its account's name, for one of two with the same id: said behind the name. */
  account?: string
}

/** What a hit says beside the words; asked only for a conversation that has one. Guarded here. */
export interface HitRow {
  name: string
  project: string
}

/** Matches the words one after the other, whatever space or line's end stands between them. */
const matching = (query: string, flags: "giu" | "iu"): RegExp => new RegExp(query.split(/\s+/).map((word) => RegExp.escape(word)).join("\\s+"), flags)

/** Whether a line may hold the words, told from its JSON as it stands there: each of them must be in it, as JSON writes it. */
function worthReading(query: string): (raw: string) => boolean {
  const words = query.split(/\s+/).map((word) => JSON.stringify(word).slice(1, -1).toLowerCase())
  return (raw) => {
    const line = raw.toLowerCase()
    return words.every((word) => line.includes(word))
  }
}

/**
 * The extract around the newest match, masked and cleaned before it is cut, at most `SEARCH_EXTRACT` characters with the signs for "cut";
 * every match in it is marked. Null when the match was a secret.
 */
export function extractAround(text: string, query: string): { extract: string; marks: [number, number][] } | null {
  const shown = clean(mask(text).text).text.replace(/\s+/g, " ")
  const found = [...shown.matchAll(matching(query, "giu"))].map((m) => ({ from: m.index, to: m.index + m[0].length }))
  const last = found.at(-1)
  if (!last) return null
  let start = 0
  let end = shown.length
  if (shown.length > SEARCH_EXTRACT) {
    const room = SEARCH_EXTRACT - 2 // a sign on either side
    start = Math.max(0, last.from - Math.max(0, Math.floor((room - (last.to - last.from)) / 2)))
    end = Math.min(shown.length, start + room)
    start = Math.max(0, end - room)
    // Never half a character.
    if (/[\uDC00-\uDFFF]/.test(shown[start]!)) start++
    if (end < shown.length && /[\uD800-\uDBFF]/.test(shown[end - 1]!)) end--
  }
  const before = start > 0 ? "…" : ""
  const marks = found
    .map((f): [number, number] => [Math.max(f.from, start), Math.min(f.to, end)])
    .filter(([from, to]) => to > from)
    .slice(-SEARCH_MARKS)
    .map(([from, to]): [number, number] => [from - start + before.length, to - from])
  return { extract: before + shown.slice(start, end) + (end < shown.length ? "…" : ""), marks }
}

export interface SearchOptions {
  clock: { now(): number }
  giveUpMs?: number
  maxHits?: number
  /** Who went back through this server, where the file doesn't say so yet. */
  wentBack?: WentBack | undefined
}

export async function searchConversations(
  candidates: SearchCandidate[],
  query: string,
  rowOf: (c: SearchCandidate) => HitRow | Promise<HitRow>,
  o: SearchOptions,
): Promise<{ hits: SearchHit[]; incomplete: boolean }> {
  const q = query.trim()
  if ([...q].length < SEARCH_FROM) return { hits: [], incomplete: false }
  const deadline = o.clock.now() + (o.giveUpMs ?? SEARCH_BUDGET_MS)
  const maxHits = o.maxHits ?? SEARCH_HITS
  const late = () => o.clock.now() >= deadline
  // Newest first, by when each file was last written.
  const dated: { c: SearchCandidate; mtime: number }[] = []
  for (const c of candidates) {
    if (late()) break
    const facts = await fileFacts(c.at.path)
    if (facts) dated.push({ c, mtime: facts.mtimeMs }) // else gone: nothing to find
  }
  dated.sort((a, b) => b.mtime - a.mtime)
  const holds = matching(q, "iu")
  const hits: SearchHit[] = []
  let incomplete = dated.length < candidates.length && late()
  for (const { c, mtime } of dated) {
    if (hits.length >= maxHits) break
    if (late()) {
      incomplete = true
      break
    }
    const worth = worthReading(q)
    let any = false
    const looked = await eachLine(c.at.path, (l) => (l.tooLong || !worth(l.text) ? undefined : !(any = true)), { until: late, maxLineBytes: WORDS_LINE_BYTES })
    if (!any) {
      if (looked === "stopped") {
        incomplete = true
        break
      }
      continue
    }
    // Every place, not only the newest: when that one was gone back over, the one before it is the newest.
    let places: Said1[] = []
    const res = await eachWord(
      c.at,
      (e) => {
        if (e.k === "rewind") {
          places = places.filter((w) => w.line <= e.toLine)
          return
        }
        if (holds.test(e.w.text)) places.push(e.w)
      },
      {
        until: late,
        maxLineBytes: WORDS_LINE_BYTES,
      },
    )
    if (res === "stopped") incomplete = true
    const back = o.wentBack?.of(c.at.path)
    const found = places.findLast((w) => !back || w.line <= back.toLine || w.line >= back.lines)
    if (!found) continue
    const ex = extractAround(found.text, q)
    if (!ex) continue
    const row = await rowOf(c)
    hits.push({
      sessionId: c.id ?? c.at.sessionId,
      name: rowName(row.name, c.account),
      project: shortText(row.project, SHORT.name).text,
      at: Math.round(found.at ?? mtime),
      extract: ex.extract,
      marks: ex.marks,
      speaker: found.speaker,
    })
    if (res === "stopped") break
  }
  return { hits, incomplete }
}
