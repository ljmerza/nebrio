/**
 * Asks as the contract shows them (`Ask`, PROTOCOL §6.4, DESIGN §6.3–6.4), built from what an agent asked: Claude Code's
 * `PermissionRequest` hook (recorded) and the asks Codex's server hands in (`AgentAsk`). Pure: no clock, no I/O.
 *
 * Also the other way: a person's reply turned into the hook's answer or the agent's reply.
 */
import path from "node:path"
import type { Ask, AskReply, AnswerKind, RuleOffer, ToolAction, ShortText } from "../../codec/src/index.ts"
import { clean } from "../../conversations/src/index.ts"
import {
  HEADER_MAX, NOTIFICATION_OPTIONS, OPTIONS_MAX, QUESTIONS_MAX, RULE_MAX, RULE_OFFERS_MAX, SHORT_ACTION, SHORT_QUESTION, WHOLE_MAX,
} from "./numbers.ts"
import type { AgentAsk, AgentReply } from "./ports.ts"
import { canonical, sha256, short } from "./util.ts"

/** One question of an ask. (The codec's own name `Question` is that of another thing.) */
export type AskQuestion = Extract<Ask, { kind: "question" }>["questions"][number]

export type Json = Record<string, unknown>

const str = (o: Json, k: string): string | undefined => (typeof o[k] === "string" ? (o[k] as string) : undefined)

/** Exactly what a Claude Code tool would do, from its `tool_input` (recorded). */
export function claudeAction(tool: string, input: Json, cwd?: string): ToolAction {
  const path = str(input, "file_path") ?? str(input, "notebook_path") ?? str(input, "path")
  switch (tool) {
    case "Bash": {
      const command = str(input, "command")
      if (command !== undefined) return { kind: "run", command, ...(cwd ? { folder: cwd } : {}) }
      break
    }
    case "Edit": {
      if (path !== undefined) return { kind: "edit", path, diff: diffOf(path, [{ old: str(input, "old_string") ?? "", new: str(input, "new_string") ?? "" }]) }
      break
    }
    case "MultiEdit": {
      const edits = Array.isArray(input.edits) ? (input.edits as Json[]) : []
      if (path !== undefined) return { kind: "edit", path, diff: diffOf(path, edits.map((e) => ({ old: str(e, "old_string") ?? "", new: str(e, "new_string") ?? "" }))) }
      break
    }
    case "NotebookEdit": {
      if (path !== undefined) return { kind: "edit", path, diff: diffOf(path, [{ old: "", new: str(input, "new_source") ?? "" }]) }
      break
    }
    case "Write": {
      const content = str(input, "content")
      if (path !== undefined && content !== undefined) return { kind: "write", path, content, size: Buffer.byteLength(content) }
      break
    }
    case "WebFetch": {
      const url = str(input, "url")
      if (url !== undefined) return { kind: "fetch", url }
      break
    }
    case "Read": {
      if (path !== undefined) return { kind: "read", path }
      break
    }
  }
  const summary = str(input, "pattern") ?? str(input, "query") ?? str(input, "description") ?? path ?? tool
  return { kind: "other", summary, input }
}

/** A plain unified-looking diff: each old line with `-`, each new one with `+`. */
function diffOf(path: string, edits: { old: string; new: string }[]): string {
  const out = [`--- ${path}`, `+++ ${path}`]
  for (const e of edits) {
    out.push("@@")
    if (e.old !== "") for (const l of e.old.split("\n")) out.push(`-${l}`)
    if (e.new !== "") for (const l of e.new.split("\n")) out.push(`+${l}`)
  }
  return out.join("\n")
}

/** All the words of an action, to judge `cleaned` and `whole`. */
function actionText(a: ToolAction): string {
  switch (a.kind) {
    case "run":
      return a.command
    case "edit":
      return a.diff
    case "write":
      return a.content
    case "fetch":
      return a.url
    case "read":
      return a.path
    case "other":
      return `${a.summary}\n${JSON.stringify(a.input) ?? ""}`
  }
}

/** The action cut to what is carried: past `max` characters only the beginning goes, with `mark` behind it, and `whole` is false. */
export function carried(a: ToolAction, max = WHOLE_MAX, mark = ""): { action: ToolAction; whole: boolean } {
  const upToMost = (s: string) => (s.length > max ? s.slice(0, max) + mark : s)
  if (actionText(a).length <= max) return { action: a, whole: true }
  switch (a.kind) {
    case "run":
      return { action: { ...a, command: upToMost(a.command) }, whole: false }
    case "edit":
      return { action: { ...a, diff: upToMost(a.diff) }, whole: false }
    case "write":
      return { action: { ...a, content: upToMost(a.content) }, whole: false }
    case "fetch":
      return { action: { ...a, url: upToMost(a.url) }, whole: false }
    case "read":
      return { action: { ...a, path: upToMost(a.path) }, whole: false }
    case "other":
      return { action: { kind: "other", summary: upToMost(a.summary), input: null }, whole: false }
  }
}

/** The one line for cards, notifications and the widget (VS-2, VS-17): masked, cleaned, cut. */
function shortOfAction(tool: string, a: ToolAction): ShortText {
  switch (a.kind) {
    case "run":
      return short(a.command, SHORT_ACTION)
    case "edit":
      return short(`Edit ${a.path}`, SHORT_ACTION)
    case "write":
      return short(`Write ${a.path}`, SHORT_ACTION)
    case "fetch":
      // The usual way there goes without saying; every other one is said.
      return short(`Fetch ${a.url.replace(/^https:\/\//i, "")}`, SHORT_ACTION)
    case "read":
      return short(`Read ${a.path}`, SHORT_ACTION)
    case "other":
      return short(a.summary === tool ? tool : `${tool}: ${a.summary}`, SHORT_ACTION)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Standing rules (VS-9: written by the agent itself; the server only passes the person's choice on).

/** `Bash(npm test *)` from a tool and the part inside the brackets, escaping `\`, `(` and `)` (recorded). */
export function ruleText(toolName: string, ruleContent?: string): string {
  if (ruleContent === undefined) return toolName
  return `${toolName}(${ruleContent.replace(/[\\()]/g, (c) => `\\${c}`)})`
}

/** The other way: `Bash(npm test *)` → tool and content. Null for text that isn't a rule. */
export function parseRule(rule: string): { toolName: string; ruleContent?: string } | null {
  const m = /^([A-Za-z0-9_.:-]+)(?:\((.*)\))?$/s.exec(rule)
  if (!m) return null
  if (m[2] === undefined) return { toolName: m[1]! }
  return { toolName: m[1]!, ruleContent: m[2].replace(/\\([\\()])/g, "$1") }
}

/** What Claude Code's own "don't ask again" would offer (its `permission_suggestions`), as rules the person may agree to. */
export function claudeRuleOffers(tool: string, input: Json, suggestions: unknown): RuleOffer[] {
  if (!Array.isArray(suggestions)) return []
  const offers: RuleOffer[] = []
  for (const s of suggestions as Json[]) {
    if (!s || s.type !== "addRules" || s.behavior !== "allow" || !Array.isArray(s.rules)) continue
    for (const r of s.rules as Json[]) {
      const toolName = str(r, "toolName")
      if (!toolName) continue
      const content = str(r, "ruleContent")
      const rule = ruleText(toolName, content)
      // Too long to be shown whole: not offered.
      if (rule.length > RULE_MAX) continue
      const wider = content !== undefined ? [ruleText(toolName)] : []
      const narrower: string[] = []
      const command = tool === "Bash" ? str(input, "command") : undefined
      if (toolName === "Bash" && command !== undefined && ruleText("Bash", command) !== rule && ruleText("Bash", command).length <= RULE_MAX) narrower.push(ruleText("Bash", command))
      if (!offers.some((o) => o.rule === rule)) offers.push({ rule, wider, narrower, scopes: ["session", "project", "everywhere"] })
      if (offers.length >= RULE_OFFERS_MAX) return offers
    }
  }
  return offers
}

type Scope = Extract<AskReply, { kind: "allow_always" }>["scope"]

/**
 * Where Claude Code itself writes a rule of this reach. For a project that is its settings file of this person alone, not the one the project
 * shares: a yes of one person's is nobody else's.
 */
export function writtenBy(scope: Scope): "localSettings" | "session" | "userSettings" {
  if (scope === "everywhere") return "userSettings"
  return scope === "project" ? "localSettings" : "session"
}

/** Whether `rule` and `scope` are among those offered (the rule, a wider or a narrower form). */
export function offered(offers: RuleOffer[], rule: string, scope: string): boolean {
  return offers.some((o) => (o.rule === rule || o.wider.includes(rule) || o.narrower.includes(rule)) && (o.scopes as string[]).includes(scope))
}

/** Whether `dir` is `folder` itself or lies inside it (both taken as absolute, `.` and `..` resolved; no links followed). */
export function within(dir: string, folder: string): boolean {
  const f = path.posix.resolve(folder)
  const d = path.posix.resolve(f, dir)
  return d === f || d.startsWith(f.endsWith("/") ? f : f + "/")
}

/**
 * Why it had to ask, only when that is known: a directory Claude Code suggests adding lies outside the session's working
 * folder (the hook's `cwd`) and outside every folder already added to the session. `addDirectories` alone means nothing: Claude Code
 * 2.1.346 named the working folder itself for a call inside it. The working folder not known: no reason.
 */
export function claudeWhy(suggestions: unknown, cwd: string | undefined, added: readonly string[] = []): Extract<Ask, { kind: "tool" }>["why"] | undefined {
  if (!Array.isArray(suggestions) || !cwd || !cwd.startsWith("/")) return undefined
  const mayUse = [cwd, ...added.filter((a) => typeof a === "string" && a.startsWith("/"))]
  for (const s of suggestions as Json[]) {
    if (!s || s.type !== "addDirectories" || !Array.isArray(s.directories)) continue
    for (const d of s.directories as unknown[]) {
      if (typeof d !== "string" || !d) continue
      if (mayUse.some((f) => within(d, f))) continue
      return { text: `It reaches outside the folders it may use (${path.posix.resolve(cwd, d)}).`, source: "inferred" }
    }
  }
  return undefined
}

/** What a look-up looks at, each place with a folder's whole content if it searches, or null when its words don't say (a pattern that climbs out of its folder). */
export function lookedAt(tool: string, input: Json, cwd?: string): string[] | null {
  const at = str(input, "file_path") ?? str(input, "notebook_path") ?? str(input, "path") ?? cwd
  if (at === undefined) return null
  const paths = [at]
  // Where a pattern of names begins, before its first wildcard.
  const pattern = tool === "Glob" ? str(input, "pattern") : tool === "Grep" ? str(input, "glob") : undefined
  if (pattern !== undefined) {
    const parts = pattern.split("/")
    if (parts.includes("..")) return null
    const wild = parts.findIndex((p) => /[*?[{!]/.test(p))
    const fixed = (wild < 0 ? parts : parts.slice(0, wild)).join("/")
    if (fixed !== "" || pattern.startsWith("/")) paths.push(path.posix.resolve(cwd ?? "/", at, fixed === "" ? "/" : fixed))
  }
  return paths
}

// ---------------------------------------------------------------------------------------------------------------------
// The asks.

export interface AskFrame {
  id: string
  sessionId: string
  helper?: { id: string; purpose: ShortText }
  openedAt: number
  /** `soundsAt`, once there is somebody to ask who sits at the session's terminal. */
  announceAt: number
  silence: Ask["silence"]
}

/** The digest of the exact thing being decided (DESIGN §6.4). */
export function digestOf(thing: unknown): string {
  return sha256(canonical(thing))
}

export function aboutTool(f: AskFrame, tool: string, full: ToolAction, o: { ruleOffers: RuleOffer[]; why?: Extract<Ask, { kind: "tool" }>["why"]; digestOf: unknown; looksIn?: string; whole?: boolean }): Extract<Ask, { kind: "tool" }> {
  const { action, whole: complete } = carried(full)
  const whole = complete && o.whole !== false
  const looksIn = whole ? o.looksIn : undefined
  // A rule with half a character in it reaches no device as it is (codec/src/halves.ts), and what came back would be another one.
  const ruleOffers = o.ruleOffers.filter((r) => [r.rule, ...r.wider, ...r.narrower].every((x) => x.isWellFormed()))
  // By the alphabet, as the contract lists the kinds. Which stands first on a screen is the screen's to say.
  const answers: AnswerKind[] = []
  if (whole && ruleOffers.length > 0) answers.push("allow_always")
  if (looksIn !== undefined) answers.push("allow_lookups")
  if (whole) answers.push("allow_once")
  answers.push("refuse")
  const ask: Extract<Ask, { kind: "tool" }> = {
    kind: "tool",
    ...frame(f),
    short: shortOfAction(tool, action),
    answers,
    // What a yes to looking would cover is part of what is shown.
    digest: digestOf(looksIn === undefined ? o.digestOf : { call: o.digestOf, looksIn }),
    tool,
    action,
    whole,
    cleaned: clean(actionText(full)).cleaned,
    ...(looksIn !== undefined ? { looksIn } : {}),
    ruleOffers: whole ? ruleOffers.slice(0, RULE_OFFERS_MAX) : [],
  }
  if (o.why) ask.why = o.why
  return ask
}

export function aboutQuestions(f: AskFrame, questions: AskQuestion[], digestFrom: unknown): Extract<Ask, { kind: "question" }> {
  return {
    kind: "question",
    ...frame(f),
    short: short(questions[0]?.text ?? "A question", SHORT_QUESTION),
    answers: ["answer", "decline"],
    digest: digestOf(digestFrom),
    questions,
  }
}

/** A plan by its title. One that is only called a plan is told by what it begins with, which says more than how long it is. The card shows that there is more to it. */
function shortOfPlan(markdown: string): ShortText {
  const lines = markdown.split("\n").map((l) => l.trim()).filter((l) => l !== "")
  const bare = (line: string | undefined): string => (line ?? "").replace(/^(#+|[-*+]|\d+[.)])\s+/, "")
  const [title, first] = [bare(lines[0]), bare(lines[1])]
  const said = title !== "" && !/^(the )?plan:?$/i.test(title) ? `Plan: ${title}` : first !== "" ? `First in the plan: ${first}` : "What the agent means to do"
  return { ...short(said, SHORT_QUESTION), cut: true }
}

export function aboutPlan(f: AskFrame, markdown: string | undefined): Extract<Ask, { kind: "plan" }> {
  return {
    kind: "plan",
    ...frame(f),
    short: shortOfPlan(markdown ?? ""),
    // A plan the server couldn't read can't be approved from a device: the person never saw it.
    answers: markdown ? ["approve_plan", "keep_planning"] : ["keep_planning"],
    digest: digestOf({ kind: "plan", markdown: markdown ?? null }),
    markdown: markdown ?? "",
  }
}

function frame(f: AskFrame) {
  return {
    id: f.id,
    sessionId: f.sessionId,
    ...(f.helper ? { helper: f.helper } : {}),
    openedAt: f.openedAt,
    announceAt: f.announceAt,
    silence: f.silence,
    leftStack: false,
  }
}

/** Claude Code's `AskUserQuestion` input → the contract's questions (recorded). */
export function claudeQuestions(input: Json): AskQuestion[] | null {
  if (!Array.isArray(input.questions)) return null
  const out: AskQuestion[] = []
  for (const [i, q] of (input.questions as Json[]).entries()) {
    if (!q || typeof q.question !== "string") return null
    const options = Array.isArray(q.options) ? (q.options as Json[]) : []
    const question: AskQuestion = {
      id: `q${i}`,
      text: q.question,
      multiple: q.multiSelect === true,
      options: options.slice(0, OPTIONS_MAX).map((o) => ({ label: String(o?.label ?? ""), ...(typeof o?.description === "string" ? { description: o.description } : {}) })),
      freeWords: true,
    }
    if (typeof q.header === "string") question.header = q.header.slice(0, HEADER_MAX)
    out.push(question)
  }
  return out.slice(0, QUESTIONS_MAX)
}

/** Checks an `answer` reply against the questions: every index in range, one choice where only one may be. */
export function answersFit(questions: AskQuestion[], reply: Extract<AskReply, { kind: "answer" }>): boolean {
  const seen = new Set<string>()
  for (const a of reply.answers) {
    const q = questions.find((x) => x.id === a.questionId)
    if (!q || seen.has(a.questionId)) return false
    seen.add(a.questionId)
    if (a.chosen.some((i) => i < 0 || i >= q.options.length)) return false
    if (!q.multiple && a.chosen.length > 1) return false
    if (a.freeWords !== undefined && !q.freeWords) return false
    if (a.chosen.length === 0 && (a.freeWords === undefined || a.freeWords.trim() === "")) return false
  }
  return true
}

/**
 * Whether a reply may be given from a notification or the widget (PROTOCOL §10.5, NS-11), or why not. The codec
 * refuses what the request alone shows; only here is the question known: how many there are, how many options, one choice or several.
 * That a question would also take own words doesn't matter (every one of Claude Code's does): none may be in the answer.
 */
export function notFromNotification(ask: Ask, reply: AskReply): string | null {
  if (ask.kind === "outside" && reply.kind !== "refuse") return "Letting a sub-agent run on your computer takes the opened app: read there what it would do."
  switch (reply.kind) {
    case "allow_once":
    case "approve_plan":
      return null
    case "answer": {
      const q = ask.kind === "question" && ask.questions.length === 1 ? ask.questions[0]! : undefined
      const a = reply.answers.length === 1 ? reply.answers[0]! : undefined
      if (q && !q.multiple && q.options.length <= NOTIFICATION_OPTIONS && a && a.chosen.length === 1 && a.freeWords === undefined) return null
      return "This question takes more than one choice or your own words; open it in the app."
    }
    case "keep_planning":
    case "refuse":
      return reply.note === undefined ? null : "A note can't be sent from a notification; open it in the app."
    default:
      return "Only an answer for this once can be given from a notification or the widget."
  }
}

/** Labels chosen (and own words) for each question, as words. */
function chosenWords(q: AskQuestion, a: { chosen: number[]; freeWords?: string }): string[] {
  const words = a.chosen.map((i) => q.options[i]!.label)
  if (a.freeWords !== undefined && a.freeWords.trim() !== "") words.push(a.freeWords)
  return words
}

// ---------------------------------------------------------------------------------------------------------------------
// Replies → the hook's answer (recorded).

export type HookAnswer = Record<string, unknown>

/** What the agent reads where a yes would have stood. Its reader is a program that has to know what it may do next, so each says that. */
const TURNED_DOWN = "Denied by the person: this call doesn't run."
const UNANSWERED = "The person read these questions and leaves them open. Decide by your own judgement, or say what you can't do without an answer."
const NOT_YET = "The person doesn't want this plan carried out yet. Stay with planning and change nothing."
const withNote = (says: string, note: string | undefined): string => (note?.trim() ? `${says} In their words: ${note.trim()}` : says)

const permissionAnswer = (decision: Json): HookAnswer => ({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } })

/** The answer to Claude Code's `PermissionRequest` for a reply the person gave. */
export function hookAnswerFor(ask: Ask, input: Json, reply: AskReply): HookAnswer {
  switch (reply.kind) {
    case "allow_always": {
      const r = parseRule(reply.rule)!
      const rule: Json = { toolName: r.toolName }
      if (r.ruleContent !== undefined) rule.ruleContent = r.ruleContent
      return permissionAnswer({ behavior: "allow", updatedPermissions: [{ type: "addRules", rules: [rule], behavior: "allow", destination: writtenBy(reply.scope) }] })
    }
    case "allow_lookups":
    case "allow_once":
      return permissionAnswer({ behavior: "allow" })
    case "answer": {
      if (ask.kind !== "question") return permissionAnswer({ behavior: "deny", message: TURNED_DOWN })
      const answers: Record<string, string> = {}
      for (const a of reply.answers) {
        const q = ask.questions.find((x) => x.id === a.questionId)!
        answers[q.text] = chosenWords(q, a).join(", ")
      }
      // The questions go back untouched, with the answers beside them (recorded).
      return permissionAnswer({ behavior: "allow", updatedInput: { ...input, answers } })
    }
    case "approve_plan":
      // A bare allow leaves the plan's dialog up: the input is repeated (recorded).
      return permissionAnswer({ behavior: "allow", updatedInput: { ...input } })
    case "decline":
      return permissionAnswer({ behavior: "deny", message: UNANSWERED })
    case "keep_planning":
      return permissionAnswer({ behavior: "deny", message: withNote(NOT_YET, reply.note) })
    case "refuse":
      return permissionAnswer({ behavior: "deny", message: withNote(TURNED_DOWN, reply.note) })
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Codex's asks and replies.

export function codexAsk(f: AskFrame, a: AgentAsk): Ask {
  switch (a.kind) {
    case "run": {
      const action: ToolAction = { kind: "run", command: a.command, ...(a.folder ? { folder: a.folder } : {}) }
      return aboutTool(f, "shell", action, {
        ruleOffers: a.command.length <= RULE_MAX ? [{ rule: a.command, wider: [], narrower: [], scopes: ["session"] }] : [],
        ...(a.reason ? { why: { text: a.reason, source: "agent" as const } } : {}),
        digestOf: { kind: "codex_run", command: a.command, folder: a.folder ?? null },
      })
    }
    case "edit": {
      const one = a.changes.length === 1 ? a.changes[0]! : null
      const action: ToolAction = one
        ? { kind: "edit", path: one.path, diff: one.diff }
        : { kind: "other", summary: `Change ${a.changes.length} files`, input: { changes: a.changes } }
      return aboutTool(f, "apply_patch", action, {
        ruleOffers: [],
        ...(a.reason ? { why: { text: a.reason, source: "agent" as const } } : {}),
        digestOf: { kind: "codex_edit", changes: a.changes },
      })
    }
    case "rights":
      return aboutTool(f, "rights", { kind: "other", summary: a.what, input: { what: a.what } }, {
        ruleOffers: [],
        ...(a.reason ? { why: { text: a.reason, source: "agent" as const } } : {}),
        digestOf: { kind: "codex_rights", what: a.what },
      })
    case "tool_server":
      return aboutTool(f, `tool_server:${a.server}`, { kind: "other", summary: a.message, input: { server: a.server, message: a.message } }, {
        ruleOffers: [],
        digestOf: { kind: "codex_tool_server", server: a.server, message: a.message },
      })
    case "question": {
      const questions: AskQuestion[] = a.questions.slice(0, QUESTIONS_MAX).map((q) => {
        const out: AskQuestion = {
          id: q.id,
          text: q.question,
          multiple: q.multiple === true,
          options: (q.options ?? []).slice(0, OPTIONS_MAX).map((o) => ({ label: o.label, ...(o.description ? { description: o.description } : {}) })),
          freeWords: q.freeWords === true || (q.options ?? []).length === 0,
        }
        if (q.header) out.header = q.header.slice(0, HEADER_MAX)
        if (q.secret === true) out.secret = true
        return out
      })
      return aboutQuestions(f, questions, { kind: "codex_question", questions: a.questions })
    }
  }
}

/** A person's reply → what Codex's server is told. */
export function agentReplyFor(ask: Ask, reply: AskReply): AgentReply {
  switch (reply.kind) {
    case "allow_always":
      return { kind: "allow_always" }
    case "allow_lookups":
    case "allow_once":
    case "approve_plan":
      return { kind: "allow" }
    case "answer": {
      const answers: Record<string, string[]> = {}
      if (ask.kind === "question") {
        for (const a of reply.answers) {
          const q = ask.questions.find((x) => x.id === a.questionId)!
          answers[q.id] = chosenWords(q, a)
        }
      }
      return { kind: "answers", answers }
    }
    case "decline":
      return { kind: "refuse" }
    case "keep_planning":
    case "refuse":
      return reply.note ? { kind: "refuse", words: reply.note } : { kind: "refuse" }
  }
}

/** What a settled reply is called in `AskSettlement.outcome`. */
export function outcomeOf(reply: AskReply): "allowed_always" | "allowed_lookups" | "allowed_once" | "answered" | "declined" | "kept_planning" | "plan_approved" | "refused" {
  switch (reply.kind) {
    case "allow_always":
      return "allowed_always"
    case "allow_lookups":
      return "allowed_lookups"
    case "allow_once":
      return "allowed_once"
    case "answer":
      return "answered"
    case "approve_plan":
      return "plan_approved"
    case "decline":
      return "declined"
    case "keep_planning":
      return "kept_planning"
    case "refuse":
      return "refused"
  }
}
