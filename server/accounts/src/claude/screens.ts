/**
 * Reading Claude Code's own pages as rows of text (recorded). Each reader is told the rows as the terminals show them, and
 * gives `undefined` when it can't be sure: a changed wording must lead to "couldn't tell", never to a wrong answer.
 */
import { CLAUDE_HOSTS } from "../agent-accounts/claude.ts"
import { isSignInPage } from "../../../codec/src/index.ts"
import { readMoment } from "../when.ts"

/** The rows of a screen, trailing spaces cut. */
export type Rows = string[]

// ---- /usage --------------------------------------------------------------------------------------------------------

export interface UsageRow {
  /** `session` (the short window), `week` (all models) or a model's own week. */
  which: "model" | "session" | "week"
  model?: string
  usedPercent: number
  resetsAt?: number
}

export interface UsageRead {
  rows: UsageRow[]
  /** The page has each model's own week; else it says that it couldn't get them. */
  perModel: "read" | "unavailable"
  /** Only a part has come, or what stands there is being read anew. */
  partial: boolean
}

/** What the page says while its figures are missing or old. */
const STILL_COMING = ["Partial usage data", "Refreshing…"]
/** A heading, its bar with the figure, and when it begins anew: the page puts them in at most this many rows. */
const ROWS_OF_ONE = 5

/** What a row is the heading of: the short window, everybody's week, or one model's own. */
function headed(row: string): Pick<UsageRow, "model" | "which"> | undefined {
  const [, session, week] = /^\s*Current (?:(session)\b|week \(([^)]+)\))/.exec(row) ?? []
  if (session) return { which: "session" }
  if (week === undefined) return undefined
  return week === "all models" ? { which: "week" } : { which: "model", model: week.trim() }
}

/** The `/usage` page, once it is there with the week that every plan has. `now` and `zone` place the times it says in words. */
export function readUsage(rows: Rows, now: number, zone?: string): UsageRead | undefined {
  const text = rows.join("\n")
  if (/Loading usage data/.test(text)) return undefined
  const heads = rows.flatMap((row, at) => {
    const of = headed(row)
    return of ? [{ at, of }] : []
  })
  const read = heads.flatMap(({ at, of }, n): UsageRow[] => {
    const its = rows.slice(at, Math.min(at + ROWS_OF_ONE, heads[n + 1]?.at ?? rows.length)).join("\n")
    const used = Number(/(\d{1,3})% used/.exec(its)?.[1])
    if (!(used <= 100)) return []
    const resetsAt = readMoment(/Resets +(.+)/.exec(its)?.[1] ?? "", now, zone)
    return [{ ...of, usedPercent: used, ...(resetsAt !== undefined ? { resetsAt } : {}) }]
  })
  if (!read.some((r) => r.which === "week")) return undefined
  return { rows: read, perModel: /Per-model breakdown unavailable/.test(text) ? "unavailable" : "read", partial: STILL_COMING.some((words) => text.includes(words)) }
}

// ---- /status (health) ----------------------------------------------------------------------------------------------

export interface StatusRead {
  version?: string
  signIn?: string
  model?: string
  /** Problems as listed; `more` from `… +N problems`. Absent: no problems section was there. */
  problems?: { file?: string; says: string }[]
  more: number
  toolServers: { name: string; state: "connected" | "failed" | "needs_sign_in" | "off" | "pending" }[]
}

function labelled(rows: Rows, label: RegExp): string | undefined {
  for (const r of rows) {
    const m = label.exec(r)
    if (m) return r.slice(m.index + m[0].length).trim() || undefined
  }
  return undefined
}

/**
 * The Status tab of `/status`. Its rows aren't recorded in facts; read leniently by their labels, and only the problems
 * section counts as "the problems" (absent → the caller can't say "no problems").
 */
export function readStatus(rows: Rows): StatusRead | undefined {
  const text = rows.join("\n")
  if (!/\bStatus\b/.test(text)) return undefined
  const version = labelled(rows, /^\s*Version:\s*/)
  const signIn = labelled(rows, /^\s*(Login method|Auth(entication)?|Account type):\s*/)
  const model = labelled(rows, /^\s*Model:\s*/)
  const toolServers: StatusRead["toolServers"] = []
  const mcp = labelled(rows, /^\s*MCP servers:\s*/)
  if (mcp) {
    for (const part of mcp.split(/,\s*/)) {
      const m = /^(.+?)\s*([✔✘△◯⚠]|connected|failed|needs auth|pending|disabled)?$/.exec(part.trim())
      if (!m) continue
      const mark = m[2] ?? ""
      const state = /✔|connected/.test(mark) ? "connected" : /✘|failed/.test(mark) ? "failed" : /△|needs auth/.test(mark) ? "needs_sign_in" : /disabled/.test(mark) ? "off" : "pending"
      toolServers.push({ name: m[1]!.trim(), state })
    }
  }
  let problems: StatusRead["problems"]
  let more = 0
  const at = rows.findIndex((r) => /^\s*(Problems|Diagnostics|System Diagnostics)\b/i.test(r))
  if (at >= 0) {
    problems = []
    for (let i = at + 1; i < rows.length; i++) {
      const r = rows[i]!.trim()
      if (!r) {
        if (problems.length > 0) break
        continue
      }
      const plus = /^…\s*\+(\d+)\s+problems?/.exec(r) ?? /^\.\.\.\s*\+(\d+)\s+problems?/.exec(r)
      if (plus) {
        more = Number(plus[1])
        break
      }
      if (/^(Esc|←|Enter)/.test(r)) break
      const body = r.replace(/^[⚠✘·•\-*]\s*/, "")
      if (/^No problems/i.test(body)) continue
      const fm = /^(\/[^\s:]+|~\/[^\s:]+):\s*(.+)$/.exec(body)
      problems.push(fm ? { file: fm[1]!, says: fm[2]! } : { says: body })
    }
  }
  return { ...(version ? { version: version.replace(/\s*\(Claude Code\)\s*$/, "") } : {}), ...(signIn ? { signIn } : {}), ...(model ? { model } : {}), ...(problems ? { problems } : {}), more, toolServers }
}

// ---- /model (the picker) -------------------------------------------------------------------------------------------

export interface PickerRow {
  /** What the row is called: `Default (recommended)`, `Opus`, … */
  name: string
  /** The model it means, e.g. `Opus 5.5`, when the description names one. */
  label?: string
  purpose?: string
  current: boolean
}

/** Claude Code's `/model` picker, both looks. Undefined when it isn't there. */
export function readPicker(rows: Rows): PickerRow[] | undefined {
  const top = rows.findIndex((r) => /^\s*Select model\s*$/.test(r))
  if (top < 0) return undefined
  const out: PickerRow[] = []
  for (let i = top + 1; i < rows.length; i++) {
    const r = rows[i]!
    if (/to adjust|Esc to cancel|esc to cancel|enter to save|Enter to set/i.test(r) && out.length > 0) break
    const m = /^\s*(?:❯\s*)?(\d+)\.\s+(.+)$/.exec(r)
    if (!m) {
      // A continuation of the previous row's description.
      const last = out[out.length - 1]
      const t = r.trim()
      if (last && t && !/^[◐◑◒◓○●]/.test(t)) last.purpose = `${last.purpose ?? ""} ${t}`.trim()
      continue
    }
    let rest = m[2]!
    const current = /✔/.test(rest)
    rest = rest.replace(/✔/g, " ")
    const parts = rest.split(/\s{2,}/).map((x) => x.trim()).filter(Boolean)
    const name = parts[0] ?? rest.trim()
    const desc = parts.slice(1).join(" ")
    out.push({ name, current, purpose: desc })
  }
  for (const row of out) {
    const d = row.purpose ?? ""
    const segs = d.split("·").map((x) => x.trim()).filter(Boolean)
    const cur = /currently ([A-Z][a-z]+ [\d.]+)/.exec(d)
    if (cur) row.label = cur[1]
    else if (segs[0] && /^[A-Z][a-z]+ [\d.]+$/.test(segs[0])) row.label = segs[0]
    const purpose = segs.find((s, k) => k > 0 && !/per Mtok/.test(s))
    if (purpose) row.purpose = purpose.replace(/\s*\(\$.*$/, "")
    else delete row.purpose
  }
  return out.length ? out : undefined
}

// ---- `claude auth login` -------------------------------------------------------------------------------------------

export type LoginScreen =
  | { kind: "starting" }
  | { kind: "page"; url: string; waiting: boolean }
  | { kind: "done" }
  | { kind: "failed"; says: string }
  /** A Mac's keychain is locked, so no sign-in can be kept. */
  | { kind: "keychain_locked" }

/** What it says of a locked keychain isn't recorded in facts: any line that names both. The keychain itself is never asked (DESIGN §10.5). */
const KEYCHAIN = /\bkeychain\b.*\b(?:un)?lock(?:ed)?\b|\b(?:un)?lock(?:ed)?\b.*\bkeychain\b/i

/**
 * The sign-in program's screen. The page's address may be wrapped over several rows: it runs from `https://` to the
 * first blank row or the prompt. Only a page at a host the maker names for it is taken.
 */
export function readLogin(rows: Rows, after = 0): LoginScreen {
  const tail = rows.slice(after)
  const text = tail.join("\n")
  if (/^\s*Login successful\.?/m.test(text)) return { kind: "done" }
  if (KEYCHAIN.test(text)) return { kind: "keychain_locked" }
  const failed = /^\s*(?:Login failed:\s*(\S.*)|(OAuth error:.*))$/m.exec(text)
  if (failed) return { kind: "failed", says: (failed[1] ?? failed[2])!.trim() }
  const start = rows.findIndex((r) => /https:\/\//.test(r))
  if (start < 0) return { kind: "starting" }
  let url = rows[start]!.slice(rows[start]!.indexOf("https://")).trim()
  for (let i = start + 1; i < rows.length; i++) {
    const r = rows[i]!.trim()
    if (!r || /Paste code here/.test(r) || /^>/.test(r)) break
    if (/\s/.test(r)) break
    url += r
  }
  url = url.replace(/\s+/g, "")
  if (!isSignInPage(url, CLAUDE_HOSTS)) return { kind: "starting" }
  return { kind: "page", url, waiting: /Paste code here if prompted/.test(text) }
}

/** The `state` a sign-in page carries, which its code's `#state` part must repeat. */
export function pageState(url: string): string | undefined {
  try {
    return new URL(url).searchParams.get("state") ?? undefined
  } catch {
    return undefined
  }
}
