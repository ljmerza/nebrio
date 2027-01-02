/**
 * The writers of the agents' settings, for `setup.change` and `setup.undo`: one way for every change of either agent. The level's files are read; one that
 * changed since the page was read is left as it is; what would stand there is worked out and judged whole, by the judge that is handed in; only then
 * is it written, as spans, so that nothing else in the file moves (AS-23). Nothing is logged here.
 */
import fs from "node:fs"
import path from "node:path"
import type { RequestOf, SetupChange, SetupFile } from "../../../codec/src/index.ts"
import { BUSY_FILE_TRIES } from "../numbers.ts"
import type { AgentName, ClaudeProgram, Edit, Judge, Judged, SetupHistory, SetupReading, TextEditors } from "../ports.ts"
import { ClaudeChanges } from "./claude.ts"
import { CodexChanges, type CodexChangesOptions } from "./codex.ts"
import type { ChangeKind } from "./cannot.ts"
import { coveredText, hasCover, restoredText, secretsStay, uncovered, uncoveredText } from "./covers.ts"
import { levelOf, levelOfFile, open, revisionOf, SERVERS, type FileOf, type Level, type SettingsPlaces } from "./levels.ts"
import { at, edited, equal, isTable } from "./paths.ts"
import type { Now, Plan } from "./plan.ts"
import { refusal, SAYS, stop, Stop, type Changed, type NeedsYes, type Refused, type SetupCause } from "./refuse.ts"
import { bare, mayWrite, sha256, withSpans, writeSettings, type Held } from "./text-file.ts"

export type ChangeOutcome = Changed | NeedsYes | Refused
export type ChangeAsked = Pick<RequestOf<"setup.change">, "agent" | "basedOn" | "change" | "folder" | "level">
export type UndoAsked = Pick<RequestOf<"setup.undo">, "agent" | "basedOn" | "folder">
export type UndoOutcome = Changed | NeedsYes | Refused<SetupCause | "gone">

export interface SetupWritersOptions {
  places: SettingsPlaces
  texts: TextEditors
  reading: SetupReading
  /** Asked for every change and every undo. There is no writing without it. */
  judge: Judge
  history: SetupHistory
  codex: CodexChangesOptions
  /** Absent: Claude Code's own commands can't be run from here, and what needs one is refused. */
  claude?: ClaudeProgram
  /** Begins signing in to an MCP server (`ToolSignIn.start`), which is what the change of that name is. */
  signIn?(r: { agent: AgentName; name: string; folder?: string }, by: { deviceId: string }): Promise<{ ok: unknown; refused?: never } | { ok?: never; refused: { cause: string; says: string } }>
  now?: () => number
}

/** `yes`: the person agreed to exactly the question this very change was answered with, on the same revision. */
export interface By {
  deviceId: string
  yes: boolean
}

/** One file as it is and as it is to be. */
interface Write {
  held: Held
  of: FileOf
  text: string
  means: Record<string, unknown>
}

export class SetupWriters {
  readonly #o: SetupWritersOptions
  readonly #codex: CodexChanges
  readonly #claude: ClaudeChanges
  /** One change after the other: two at once would each be based on what the other takes away. */
  #last: Promise<unknown> = Promise.resolve()

  constructor(o: SetupWritersOptions) {
    this.#o = o
    this.#codex = new CodexChanges(o.codex)
    this.#claude = new ClaudeChanges(o.claude)
  }

  /** For `SetupView.cannot`. */
  cannot(agent: "claude_code" | "codex"): { change: ChangeKind; says: string }[] {
    return agent === "codex" ? this.#codex.cannot() : []
  }
  tellCodexChanged(): void {
    this.#codex.codexReplaced()
  }

  /** For `SetupFile.revision`, `SetupText.revision` and so for `basedOn`. Undefined where there is no such level. */
  revision(agent: "claude_code" | "codex", level: SetupFile["level"], folder?: string): string | undefined {
    try {
      return revisionOf(levelOf(this.#o.places, agent, level, folder), this.#o.texts)
    } catch {
      return undefined
    }
  }

  /** One change. Never throws. Nothing was written unless it is `done`, or `server_broke` says that it isn't known. */
  change(r: ChangeAsked, by: By): Promise<ChangeOutcome> {
    return this.#alone(() => this.#change(r, by)) as Promise<ChangeOutcome>
  }

  /** Takes back the last change of the agent's settings, if the file is still as that change left it. */
  undo(r: UndoAsked, by: By): Promise<UndoOutcome> {
    return this.#alone(() => this.#undo(r, by))
  }

  /** Whether the last change can be undone now, and what that is, for `SetupView.undo`. */
  async undoable(agent: "claude_code" | "codex"): Promise<{ possible: true; says: string } | { possible: false }> {
    const last = await this.#o.history.last(agent)
    const level = last && levelOfFile(this.#o.places, agent, last.path)
    if (!last || !level) return { possible: false }
    try {
      return open(fileOf(level, last.path), this.#o.texts).sha === last.afterSha256 ? { possible: true, says: `Undo: ${last.summary}` } : { possible: false }
    } catch {
      return { possible: false }
    }
  }

  #alone<T>(f: () => Promise<T>): Promise<T | Refused<SetupCause | "gone">> {
    const run = this.#last.then(f).catch((e: unknown) => (e instanceof Stop ? e.refused : refusal("server_broke", SAYS.notTaken)))
    this.#last = run
    return run
  }

  async #change(r: ChangeAsked, by: By): Promise<ChangeOutcome> {
    const { agent, change } = r
    if (agent !== "claude_code" && agent !== "codex") return stop("feature_off", SAYS.otherAgent)
    const level = levelOf(this.#o.places, agent, r.level, r.folder)
    // Every command of the agent's writes its state file anew. What stands there of this level is looked at each time, so a change of it is still seen.
    for (let tries = 1; ; tries++) {
      try {
        return await this.#once(level, r, by, (l) => (agent === "codex" ? this.#codex : this.#claude).plan(change, l))
      } catch (e) {
        const again = e instanceof Stop && e.refused.refusal.cause === "stale" && tries < BUSY_FILE_TRIES && level.servers?.part && revisionOf(level, this.#o.texts) === r.basedOn && e === this.#between
        if (!again) throw e
      }
    }
  }
  /** The last refusal that came from a file changing between being read and being written. */
  #between: unknown

  async #once(level: Level, r: ChangeAsked, by: By, plan: (now: Now) => Plan): Promise<ChangeOutcome> {
    const { texts, judge, history } = this.#o
    const now = this.#now(level)
    // Said first: a file that can't be read or is a link has no change to be made in it, whatever was asked.
    if (level.level !== "local" || now.hasFolder()) now.settings()
    if (revisionOf(level, texts) !== r.basedOn) stop("stale", SAYS.stale)
    if (r.change.kind === "tool_server_sign_in") {
      const { name } = r.change
      const s = (await this.#o.signIn?.({ agent: level.agent, name, ...(level.folder !== undefined ? { folder: level.folder } : {}) }, by)) ?? stop("feature_off", SAYS.noSignIn)
      // This request has no such causes: what can't be done here is off, what isn't there any more means the page is old.
      if (s.refused) return refusal(s.refused.cause === "gone" ? "stale" : s.refused.cause === "server_broke" ? "server_broke" : "feature_off", s.refused.says) as Refused
      return { outcome: "done", revision: r.basedOn, counts: "new_sessions", undoPossible: (await this.undoable(level.agent)).possible }
    }
    const p = plan(now)
    const counts = p.counts ?? "new_sessions"
    if (p.how === "nothing") return { outcome: "done", revision: r.basedOn, counts, undoPossible: (await this.undoable(level.agent)).possible }
    const judged = { agent: level.agent, level: level.level, change: r.change, ...(level.folder !== undefined ? { folder: level.folder } : {}) }
    if (p.how === "agent") {
      const no = judging(judge(judged), by)
      if (no) return no
      // What came before can't be told from what the agent writes now.
      await history.clear(level.agent)
      await p.run()
      return { outcome: "done", revision: revisionOf(level, texts), counts, undoPossible: false }
    }
    const writes = p.how === "text" ? [this.#text(level, now, p.text)] : this.#edits(level, now, p)
    if (writes.length === 0) return { outcome: "done", revision: r.basedOn, counts, undoPossible: (await this.undoable(level.agent)).possible }
    for (const w of writes) mayWrite(w.held)
    for (const w of writes) {
      const no = judging(judge({ ...judged, file: { path: w.held.file, before: w.held.means, after: w.means } }), by)
      if (no) return no
    }
    // Two files changed can't be put back as one.
    const kept = writes.length === 1 ? this.#kept(level, writes[0]!) : undefined
    this.#write(writes)
    if (kept === undefined) await history.clear(level.agent)
    else await history.add(level.agent, { at: (this.#o.now ?? Date.now)(), deviceId: by.deviceId, path: writes[0]!.held.file, before: kept, afterSha256: sha256(writes[0]!.text), summary: summaryOf(r.change) })
    return { outcome: "done", revision: revisionOf(level, texts), counts, undoPossible: kept !== undefined }
  }

  async #undo(r: UndoAsked, by: By): Promise<UndoOutcome> {
    const { agent } = r
    const { texts, history, judge, places, reading } = this.#o
    if (agent !== "claude_code" && agent !== "codex") return stop("feature_off", SAYS.otherAgent)
    const last = await history.last(agent)
    const level = last && levelOfFile(places, agent, last.path)
    if (!last || !level) return stop("gone", SAYS.nothingToUndo)
    const of = fileOf(level, last.path)
    const held = open(of, texts)
    if (revisionOf(level, texts) !== r.basedOn || held.sha !== last.afterSha256) stop("stale", SAYS.stale)
    const editor = texts[of.kind]
    // A file there wasn't before stays, with nothing in it.
    const text = last.before === "" ? (of.kind === "json" ? "{}\n" : "") : restoredText(last.before, held.means, reading.covers(agent, level.level, of.file, held.text), editor)
    if (text === undefined) return stop("gone", SAYS.cantUndo)
    const means = editor.read(bare(text))
    mayWrite(held)
    const judged: Judged = { agent, level: level.level, ...(level.folder !== undefined ? { folder: level.folder } : {}), file: { path: held.file, before: held.means, after: means } }
    const no = judging(judge(judged), by)
    if (no) return no
    writeSettings(held, text)
    await history.dropLast(agent)
    return { outcome: "done", revision: revisionOf(level, texts), counts: "new_sessions", undoPossible: (await this.undoable(agent)).possible }
  }

  // ---- working out what to write

  #now(level: Level): Now {
    const { texts, reading } = this.#o
    const held = new Map<FileOf, Held>()
    const read = (f: FileOf): Held => {
      const h = held.get(f) ?? open(f, texts)
      held.set(f, h)
      return h
    }
    return {
      level,
      settings: () => read(level.settings),
      servers: () => read(level.servers ?? level.settings),
      covers: (h) => reading.covers(level.agent, level.level, h.file, h.text),
      place: (of) => reading.place(level.agent, level.level, of, read(level.settings).text),
      projects: () => projectServers(level.folder, texts),
      hasFolder: () => hasFolder(level),
    }
  }

  #edits(level: Level, now: Now, p: Extract<Plan, { how: "edits" }>): Write[] {
    const out: Write[] = []
    // The busier file first: if it changed again, nothing was written yet.
    for (const [edits, of] of [[p.servers, level.servers], [p.settings, level.settings]] as const) {
      if (!edits?.length || !of) continue
      const held = of === level.settings ? now.settings() : now.servers()
      const covers = now.covers(held)
      const whole: Edit[] = edits.map((e) => (e.value === undefined ? { path: e.path } : { path: e.path, value: uncovered(e.value, e.path, covers, p.field) }))
      const editor = this.#o.texts[of.kind]
      const text = withSpans(held.text, editor.spans(bare(held.text), whole))
      const means = edited(held.means, whole)
      // The new text has to mean exactly what was meant: this change and nothing beside it.
      if (!reads(() => equal(editor.read(bare(text)), means))) stop("server_broke", SAYS.notTaken)
      if (text !== held.text) out.push({ held, of, text, means })
    }
    return out
  }

  #text(level: Level, now: Now, text: string): Write {
    const held = now.settings()
    const editor = this.#o.texts[level.settings.kind]
    const unread = SAYS.broken(level.settings.kind)
    if (!reads(() => (editor.read(bare(text)), true))) stop("invalid", unread, { field: "text" })
    const whole = uncoveredText(text, now.covers(held), editor, "text")
    return { held, of: level.settings, text: whole, means: editor.read(bare(whole)) }
  }

  /** What is kept so that it can be undone: the file before, its secrets covered. Undefined: one of them changed or couldn't be covered, so it can't. */
  #kept(level: Level, w: Write): string | undefined {
    const covers = this.#o.reading.covers(level.agent, level.level, w.held.file, w.held.text)
    // The state file is written anew by the agent all the time: it never is as it was left.
    if (w.of.part || hasCover(w.held.text) || !secretsStay(w.held.means, w.means, covers)) return undefined
    return coveredText(w.held.text, covers, this.#o.texts[w.of.kind])
  }

  #write(writes: Write[]): void {
    for (const [i, w] of writes.entries()) {
      try {
        writeSettings(w.held, w.text)
      } catch (e) {
        if (i > 0) stop("server_broke", SAYS.half)
        if (e instanceof Stop) this.#between = e
        throw e
      }
    }
  }
}

function judging(v: ReturnType<Judge>, by: By): NeedsYes | Refused | undefined {
  if (v.kind === "forbidden") return refusal("forbidden", v.says, v.field !== undefined ? { field: v.field } : {}) as Refused
  return v.kind === "ask" && !by.yes ? { outcome: "needs_yes", says: v.says, confirmation: v.confirmation } : undefined
}

const fileOf = (l: Level, file: string): FileOf => (l.settings.file === file ? l.settings : l.servers!)

function reads(f: () => boolean): boolean {
  try {
    return f()
  } catch {
    return false
  }
}

/** The names of the MCP servers a project brings. Refused where its `.mcp.json` can't be read. */
export function projectServers(folder: string | undefined, texts: TextEditors): string[] {
  if (folder === undefined) return []
  const servers = at(open({ file: path.join(folder, ".mcp.json"), within: folder, kind: "json" }, texts).means, [SERVERS])
  return isTable(servers) ? Object.keys(servers) : []
}

export function hasFolder(l: Level): boolean {
  try {
    fs.lstatSync(path.dirname(l.settings.file))
    return true
  } catch {
    return false
  }
}

/** What was changed, for the button that undoes it. It names no value and nothing a person typed: the history isn't a place for either. */
function summaryOf(c: SetupChange): string {
  if (c.kind === "set_everyday") return Object.hasOwn(EVERYDAY, c.key) ? EVERYDAY[c.key]! : "a setting"
  return WHAT.find(([part]) => c.kind.startsWith(part) || c.kind.endsWith(part))?.[1] ?? "a setting"
}
const EVERYDAY: Readonly<Record<string, string>> = {
  default_caution: "the default caution", default_model: "the default model", effort: "the default effort", effort_for_model: "the effort for one model",
  folder_freedom: "the permission mode in a folder", update_channel: "the update channel", web_search: "the web search",
}
/** By the beginning or the end of a change's kind; the first that fits counts, so `tool_server_approve` stands before `tool_server`. */
const WHAT: readonly (readonly [string, string])[] = [
  ["tool_server_approve", "the approval of an MCP server"], ["approvals", "the approvals of MCP servers"], ["tool_server", "an MCP server"], ["_rule", "a rule"], ["_env", "a variable"],
  ["plugin", "a plugin"], ["skill", "a skill"], ["replace_text", "the whole file"],
]
