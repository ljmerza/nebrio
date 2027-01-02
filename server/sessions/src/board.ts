/**
 * `session.board`: every helper and isolated session of one session, and its starts that wait in the line, with what each did last, how
 * long and how much (PROTOCOL §11.4).
 *
 * It says no more than the sessions themselves do (TS-34): every name and last line is the one already on the card, in the activity or in
 * the history, masked, cleaned and cut there; nothing of a command or a file comes beside it. A helper that only carries an isolated
 * session's report has no row once that session, or its entry in the line, has one: what it used counts with the session (§11.3).
 */
import { eachOf } from "../../conversations/src/index.ts"
import type { Ask, Board, BoardRow, SealedWaiting, SessionSummary, ShortText, StartedBy, TerminalMenu } from "../../codec/src/index.ts"
import { lowerId } from "./accounts.ts"
import { BOARD_ROWS, LENGTHS, RECORDS_AT_ONCE, TIME_UP_SLACK } from "./limits.ts"
import { whole, type HelperRows, type PastSessions, type UseOf } from "./ports.ts"
import { lessOf } from "./reach.ts"
import { NAMELESS } from "./says.ts"
import type { Known } from "./sessions.ts"
import { guardShort } from "./summary.ts"
import type { UseKeeper, UseWanted } from "./uses.ts"
import type { UnderSession, Watcher } from "./watcher.ts"

type IsolatedRow = Extract<BoardRow, { kind: "isolated" }>
type End = Exclude<IsolatedRow["state"], "asks_you" | "under_way">
type With = NonNullable<UseOf["with"]>

/** At work, waiting, ended. */
const AT_WORK = 0
const WAITING = 1
const ENDED = 2
/** Of a helper whose files say no time: last in its group. */
const NO_TIME = -1
interface Row {
  row: BoardRow
  group: typeof AT_WORK | typeof WAITING | typeof ENDED
  /** Newest first within its group. */
  at: number
  use?: UseWanted
}

export interface BoardOptions {
  watcher: Watcher
  helpers: HelperRows
  past: PastSessions
  uses: UseKeeper
  line: readonly SealedWaiting[]
}

const idOk = (id: string, max: number) => id.length > 0 && id.length <= max

/** What an isolated session shows of itself in one line: what it waits for, what it does, or what it said last. */
function lastOf(k: Known): ShortText | undefined {
  const s = k.summary
  const state = s.state as { kind: string; by?: string; question?: ShortText; failure?: ShortText }
  if (state.kind === "asks_you") {
    if (state.by === "ask") return (s.asks[0] as Ask | undefined)?.short && guardShort((s.asks[0] as Ask).short, LENGTHS.lastWords)
    if (state.by === "question_in_words") return state.question
    const menu = s.menu as TerminalMenu | undefined
    if (menu?.kind === "choices") return menu.question
  }
  if (state.kind === "at_rest") return s.lastWords ?? state.failure
  return k.activity?.doing
}

/** What the piece that ended it said. The board has no word for `finished` and `gave_way`: it was done. Past its room or its memory it was stopped. */
function toldEnd(told: NonNullable<UnderSession["sealedEnd"]>): End {
  switch (told.how) {
    case "server_lost":
      return "ended_unknown"
    case "finished":
    case "gave_way":
      return "done"
    case "room_used_up":
    case "computer_full":
    case "memory_used_up":
      return "stopped"
  }
  return told.how
}

/** How it ended by its record. Finished says only that nothing more was asked: how its last turn went is said as ever. */
function recordedEnd(sealed: SessionSummary["sealed"], outcome: End): { state: End; at?: number } | undefined {
  switch (sealed?.overBecause) {
    case "finished":
    case "gave_way":
      return { state: outcome }
    case "time_up":
      return sealed.endsAt === undefined ? { state: "timed_out" } : { state: "timed_out", at: sealed.endsAt }
    case "stopped":
    case "nobody_waited":
    case "room_used_up":
    case "computer_full":
    case "memory_used_up":
      return { state: "stopped" }
    case "broke":
      return { state: "failed" }
  }
  return undefined
}

/** How one that isn't at work ended. Said by the piece that runs it, then by its record; else what can be told from here. */
function endOf(k: Known, u: UnderSession): { state: End; at?: number } {
  if (u.sealedEnd) return { state: toldEnd(u.sealedEnd), at: u.sealedEnd.at }
  const { outcome } = k.summary.state as { outcome?: string }
  const own = outcome === "done" || outcome === "failed" ? outcome : "stopped"
  const recorded = recordedEnd(k.summary.sealed, own)
  if (recorded) return recorded
  // Stopped in the middle, with nothing that carries it, when its time was up: that is what ended it.
  const endsAt = k.summary.sealed?.endsAt
  if (outcome === "stopped" && endsAt !== undefined && u.alive === false && u.lastAliveAt !== undefined && u.lastAliveAt >= endsAt - TIME_UP_SLACK) return { state: "timed_out", at: endsAt }
  return { state: own }
}

export function isolatedRow(k: Known, u: UnderSession, brought: With): Row {
  const s = k.summary
  const { kind } = s.state as { kind: string }
  const startedAt = whole(s.startedAt ?? u.beganAt)
  const row: IsolatedRow = { kind: "isolated", sessionId: k.id, name: s.name.text, state: kind === "asks_you" ? "asks_you" : "under_way", startedAt }
  let at = startedAt
  if (kind === "at_rest") {
    const end = endOf(k, u)
    row.state = end.state
    at = whole(end.at ?? u.turnEndedAt ?? s.stirredAt)
    if (at >= startedAt) row.endedAt = at
  }
  const last = lastOf(k)
  if (last) row.last = last
  if (s.sealed?.less) row.less = s.sealed.less
  return { row, group: kind === "at_rest" ? ENDED : AT_WORK, at, use: useOf(k.id, u, kind !== "at_rest", brought) }
}

/** What it used, all its helpers and whoever brought it counted. */
function useOf(id: string, u: UnderSession, live: boolean, brought: With): UseWanted | undefined {
  if (!u.at) return undefined
  const of: UseOf = { at: u.at, helpers: u.helpers.map((h) => h.helperId), paidElsewhere: u.notItsOwnProvider }
  if (brought.length > 0) of.with = brought
  return { key: id, live, mark: JSON.stringify([u.moved, u.helpers.map((h) => [h.helperId, h.state, h.tokens]), brought.map((h) => h.helperId)]), of }
}

/** One that has left the list, as the history has it. */
async function pastRow(id: string, o: BoardOptions, brought: With): Promise<Row | undefined> {
  const found = await o.past.lookup(id)
  if (found.kind !== "history") return undefined
  const { item } = found
  await o.watcher.readOnce(id)
  const u = o.watcher.under(id)
  if (!u) return undefined
  // How its turn ended isn't in the history of one that was taken off.
  const outcome: End = item.outcome === "taken_off" ? u.saidOutcome : item.outcome === "done" || item.outcome === "failed" ? item.outcome : "stopped"
  const recorded = recordedEnd(u.sealed, outcome)
  const endedAt = whole(u.sealedEnd?.at ?? recorded?.at ?? item.endedAt)
  const row: IsolatedRow = {
    kind: "isolated", sessionId: id, name: item.name, state: u.sealedEnd ? toldEnd(u.sealedEnd) : (recorded?.state ?? outcome), startedAt: Math.min(whole(u.beganAt), endedAt), endedAt,
  }
  if (item.lastWords) row.last = item.lastWords
  if (u.sealed?.less) row.less = u.sealed.less
  return { row, group: ENDED, at: endedAt, use: useOf(id, u, false, brought) }
}

/** Entries of the line this session put there. One whose session is on the board already is that session. */
export function waitingRows(line: readonly SealedWaiting[], mine: (by: StartedBy) => boolean, there: (sessionId: string) => boolean): Row[] {
  const out: Row[] = []
  const seen = new Set<string>()
  for (const e of line) {
    const state = e.state as { kind: string; sessionId?: string }
    if (e.place === undefined || state.kind === "could_not_start" || seen.has(e.waitId) || !idOk(e.waitId, LENGTHS.ownId) || !mine(e.startedBy as StartedBy)) continue
    if (state.sessionId !== undefined && there(lowerId(state.sessionId))) continue
    seen.add(e.waitId)
    const row: Extract<BoardRow, { kind: "waiting" }> = { kind: "waiting", waitId: e.waitId, name: guardShort(e.name, LENGTHS.name), place: e.place, joinedAt: whole(e.joinedAt) }
    const less = lessOf(e.less)
    if (less) row.less = less
    out.push({ row, group: WAITING, at: e.joinedAt })
  }
  return out
}

async function helperRows(me: UnderSession, o: BoardOptions): Promise<{ rows: Row[]; total: number }> {
  const ids = new Set<string>()
  const wanted = me.helpers.filter((h) => !me.behind.has(h.helperId) && idOk(h.helperId, LENGTHS.id) && !ids.has(h.helperId) && ids.add(h.helperId))
  if (!me.at || wanted.length === 0) return { rows: [], total: 0 }
  const named = wanted.map((h) => (h.purpose.trim() === "" ? { ...h, purpose: NAMELESS.helper } : h))
  const { rows, total } = await o.helpers.rows(me.at, named, { paidElsewhere: me.notItsOwnProvider })
  return {
    rows: rows.map((row) => {
      // The line the session itself shows of it, where the agents' news told one.
      const doing = me.doing.get(row.helperId)
      if (doing) row.last = doing
      const works = row.state === "running"
      return { row, group: works ? AT_WORK : ENDED, at: (works ? row.startedAt : (row.endedAt ?? row.startedAt)) ?? NO_TIME }
    }),
    total,
  }
}

export async function boardOf(sessionId: string, o: BoardOptions): Promise<Board> {
  const w = o.watcher
  const readAt = whole(w.now())
  await w.readOnce(sessionId)
  const me = w.under(sessionId)
  const helpers = me ? await helperRows(me, o) : { rows: [], total: 0 }
  const { rows } = helpers
  let { total } = helpers
  const broughtBy = (id: string): With => (me?.at ? [...me.behind].flatMap(([helperId, b]) => (b.sessionId !== undefined && w.nameNow(b.sessionId) === id ? [{ at: me.at!, helperId }] : [])) : [])
  const past: { id: string; at: number }[] = []
  const there = new Set<string>()
  for (const id of new Set([...w.startedOf(sessionId), ...[...(me?.behind.values() ?? [])].flatMap((b) => (b.sessionId === undefined ? [] : [w.nameNow(b.sessionId)]))])) {
    if (!idOk(id, LENGTHS.id)) continue
    const known = w.get(id)
    const u = w.under(id)
    if (known && u) {
      rows.push(isolatedRow(known, u, broughtBy(id)))
      total++
      there.add(id)
      continue
    }
    const at = w.writtenAt(id)
    if (at !== undefined) past.push({ id, at })
  }
  const waiting = waitingRows(o.line, (by) => by?.kind === "session" && "sessionId" in by && w.newest(lowerId(by.sessionId as string)) === w.newest(sessionId), (id) => there.has(id))
  rows.push(...waiting)
  total += waiting.length + past.length
  // Of those off the list only as many are read as can be shown: the newest.
  past.sort((a, b) => b.at - a.at)
  await eachOf(past.slice(0, BOARD_ROWS), RECORDS_AT_ONCE, async ({ id }) => {
    const r = await pastRow(id, o, broughtBy(id))
    if (r) rows.push(r)
    else total--
  })
  rows.sort((a, b) => a.group - b.group || b.at - a.at)
  const shown = rows.slice(0, BOARD_ROWS)
  const uses = await o.uses.of(shown.flatMap((r) => (r.use ? [r.use] : [])))
  for (const r of shown) {
    const use = r.use && uses.get(r.use.key)
    if (use && r.row.kind === "isolated") r.row.use = use
  }
  return { sessionId, readAt, rows: shown.map((r) => r.row), total }
}
