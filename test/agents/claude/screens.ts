/**
 * What Claude Code draws, as rows of text with colour codes where the colour says something.
 * Every screen here is the recorded one, letter for letter. Where nothing
 * was recorded, it says so here.
 */
import type { PermissionMode } from "./conversation.ts"

export const NBSP = "\u00a0"
export const FRAMES = ["·", "✢", "*", "✶", "✻", "✽"]

/** A row without its colours. */
export const plain = (row: string): string => row.replaceAll(/\u001b\[[0-9;]*m/g, "")
const dim = (s: string) => `\u001b[2m${s}\u001b[22m`
const inverse = (s: string) => `\u001b[7m${s}\u001b[27m`
const right = (words: string, w: number, free = 2) => " ".repeat(Math.max(0, w - free - words.length)) + words
const rule = (w: number, name?: string) => (name ? `${"─".repeat(Math.max(1, w - name.length - 3))} ${name} ─` : "─".repeat(w))
const heavy = (w: number) => "▔".repeat(w)

/** Words broken at spaces to a width; a word that is longer is cut into pieces. */
export function wrap(words: string, w: number): string[] {
  const rows: string[] = []
  let row = ""
  for (let word of words.split(" ")) {
    while (word.length > w) {
      if (row) rows.push(row)
      rows.push(word.slice(0, w))
      row = ""
      word = word.slice(w)
    }
    if (row && row.length + 1 + word.length > w) {
      rows.push(row)
      row = word
    } else row = row ? `${row} ${word}` : word
  }
  return [...rows, row]
}

// --- the window ------------------------------------------------------------------------------------------------------

export const banner = (o: { version: string; model: string; billing: string; folder: string }): string[] => ["", ` ▐▛███▛█   Claude Code v${o.version}`, `▝▜██████▀  ${o.model} · ${o.billing}`, ` ▝▝   ▝▝   ${o.folder}`]
export const sent = (words: string): string[] => words.split("\n").map((l, i) => `\u001b[48;2;55;55;55m${i ? "  " : "❯ "}${l}\u001b[49m`)
export const reply = (words: string, w: number): string[] => words.split("\n").flatMap((l) => wrap(l, w - 2)).map((l, i) => (i ? "  " : "● ") + l)
export const calling = (name: string, what: string): string[] => [`● ${name}(${what})`]
export const running = (command: string): string[] => [`● Running ${command}`, `  ⎿  $ ${command}`]
export const answered = (words: string): string[] => words.split("\n").map((l, i) => (i ? "     " : "  ⎿  ") + l)
export const ended = (verb: string, seconds: number, at: string): string[] => [`✻ ${verb} for ${seconds}s · done ${at}`]
export const queued = (words: string): string[] => [...sent(words), "  ctrl+x ctrl+s to send now"]
export const spinner = (frame: number, verb: string, more = ""): string[] => {
  // Up through the frames and back down.
  const round = [...FRAMES, ...FRAMES.slice(1, -1).reverse()]
  return [`${round[frame % round.length]} ${verb}…${more ? ` (${more})` : ""}`]
}

export interface Box {
  words?: string
  /** Dim words that aren't typed: what the empty box shows when something waits. */
  placeholder?: string
  /** A guess at the next message: the first letter under the cursor, the rest dim. */
  suggestion?: string
  shell?: boolean
  name?: string
}
export function box(b: Box, w: number): string[] {
  const mark = b.shell ? "!" : "❯"
  const words = b.words ?? ""
  let rows: string[]
  if (words) rows = words.split("\n").flatMap((l) => wrap(l, w - 3)).map((l, i, all) => (i ? "  " : mark + NBSP) + l + (i === all.length - 1 ? inverse(" ") : ""))
  else if (b.placeholder) rows = [mark + NBSP + dim(b.placeholder)]
  else if (b.suggestion) rows = [`${mark}${NBSP}${inverse(b.suggestion[0])}${dim(b.suggestion.slice(1))}`]
  else rows = [mark + NBSP + inverse(" ")]
  return [rule(w, b.name), ...rows, rule(w)]
}

const MODES: Partial<Record<PermissionMode, string>> = {
  acceptEdits: "⏵⏵ accept edits on (shift+tab to cycle)",
  auto: "⏵⏵ auto mode on (shift+tab to cycle)",
  bypassPermissions: "⏵⏵ bypass permissions on (shift+tab to cycle)",
  default: "⏸ manual mode on",
  plan: "⏸ plan mode on (shift+tab to cycle)",
}
/** The line below the box. None was recorded for `dontAsk`: it draws none. */
export const modeLine = (mode: PermissionMode, o: { working?: boolean; agents?: boolean } = {}): string[] => [`  ${MODES[mode] ?? ""}${o.working ? " · esc to interrupt" : ""}${o.agents === false ? "" : " · ← for agents"}`]
export const effortRow = (level: string, w: number): string[] => [right(`${level === "medium" ? "◐" : "●"} ${level} · /effort`, w, 2)]
export const helpersBelow = (rows: { type: string; description: string; seconds: number }[], w: number): string[] => [
  "",
  "  ● main",
  ...rows.map((r) => {
    const left = `  ◯ ${r.type}  ${r.description}`
    return left + right(`${r.seconds}s`, w - left.length, 2)
  }),
]
/** Five of the commands, moving on under the cursor; nothing says that there are more. */
export const commandList = (rows: { name: string; what: string }[], on = 0): string[] => {
  const SHOWN = 5
  const from = Math.max(0, on - SHOWN + 1)
  return rows.slice(from, from + SHOWN).map((r, i) => `  ${from + i === on ? "❯" : " "} /${r.name.padEnd(27)}${r.what}`)
}

// --- dialogs ---------------------------------------------------------------------------------------------------------

/** What a dialog offers, so that a program can move the cursor and know what was picked. */
export interface Choices { rows: string[]; on: number }
const choose = (c: Choices, indent: string, numbered = true): string[] => c.rows.map((r, i) => `${indent}${i === c.on ? "❯" : " "} ${numbered ? `${i + 1}. ` : ""}${r}`)

/** Whether a folder is trusted. The look changed in 2.1.353; of the newer one the words are recorded, its spacing isn't. */
export function trust(o: { folder: string; look: "accessing" | "trust_this"; on: number; repository?: string; home?: boolean }, w: number): string[] {
  const { folder, repository } = o
  if (o.look === "trust_this") {
    const what = repository ? "repository" : "folder"
    return ["", rule(w), ` Trust this ${what}?`, "", ` ${repository ?? folder}`, "", ...wrap("Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions", w - 2).map((l) => " " + l), "", ...choose({ rows: ["No, exit", `Yes, I trust this ${what}`], on: o.on }, " ", false), "", " enter to confirm · esc to cancel"]
  }
  return [
    "",
    rule(w),
    " Accessing workspace:",
    "",
    ` ${folder}`,
    "",
    ...wrap("Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not, take a moment to review what's in this folder first.", w - 2).map((l) => " " + l),
    "",
    " Claude Code'll be able to read, edit, and execute files here.",
    ...(o.home ? [" This is your home folder, so Yes", " lasts for this session only."] : []),
    "",
    " Security guide",
    "",
    ...(repository ? [" This folder is part of the repository at:", ` ${repository}`, " Saying yes trusts that whole repository, including anything added there later, and its settings", " can run commands.", ""] : []),
    ...choose({ rows: ["No, exit", repository ? "Yes, I trust this folder and its repository" : "Yes, I trust this folder"], on: o.on }, " ", false),
    "",
    " Enter to confirm · Esc to cancel",
  ]
}

/** New MCP servers of a project; `on` equal to their number is the row `Enable selected`. */
export function newServers(o: { servers: { name: string; ticked: boolean }[]; on: number }, w: number): string[] {
  const SHOWN = 5
  const n = o.servers.length
  const from = Math.max(0, Math.min(o.on, n - 1) - SHOWN + 1)
  const rows = o.servers.slice(from, from + SHOWN).map((s, i) => {
    const at = from + i
    const mark = at === o.on ? "❯" : i === 0 && from > 0 ? "↑" : i === SHOWN - 1 && from + SHOWN < n ? "↓" : " "
    return `  ${mark} [${s.ticked ? "✔" : " "}] ${s.name}`
  })
  return [
    "",
    rule(w),
    `  ${n} new MCP servers found in this project`,
    "  Select any you wish to enable.",
    "",
    ...wrap("MCP servers may execute code or access system resources. All tool calls require approval. Learn more in the MCP documentation.", w - 4).map((l) => "  " + l),
    "",
    ...rows,
    `  ${o.on === n ? "❯" : " "}    Enable selected`,
    " Space to select · Esc to reject all",
  ]
}

export interface Permission extends Choices { title: string; from?: string; count?: [number, number]; description?: string; command: string; reason?: string; hint?: string; name?: string }
export function permission(p: Permission, w: number): string[] {
  const head = ` ${p.title}${p.from ? ` · from the ${p.from} agent` : ""}`
  const count = p.count ? `${p.count[0]} of ${p.count[1]}` : ""
  return [
    "",
    rule(w),
    head + (count ? right(count, w - head.length, 1) : ""),
    ...(p.description ? [` ${p.description}`] : []),
    "╌".repeat(w),
    ...p.command.split("\n").flatMap((l) => wrap(l, w - 4)).map((l) => ` │ ${l}`),
    "╌".repeat(w),
    ...(p.reason ? p.reason.split("\n").flatMap((l) => wrap(l, w - 2)).map((l) => ` ${l}`) : []),
    ...(p.hint ? [` ${p.hint}`] : []),
    "",
    " Do you want to proceed?",
    ...choose(p, " "),
    "",
    " Esc to cancel · Tab to amend",
    ...(p.name ? [rule(w, p.name)] : []),
  ]
}

/** For a call that begins a helper it is drawn otherwise (recorded on 2.1.357). */
export function helperPermission(p: Choices & { description: string; reason?: string }, w: number): string[] {
  const barred = (text: string): string[] => text.split("\n").flatMap((l) => wrap(l, w - 4)).map((l) => ` │ ${l}`)
  return [
    "", rule(w), " Tool use", " │ Launch a new agent",
    "╌".repeat(w), ` Agent(${p.description})`, "╌".repeat(w),
    ...(p.reason ? [...barred(p.reason), " settings.json to update hooks"] : []),
    "", " Do you want to proceed?", ...choose(p, " "),
    "", " tab to amend · esc to cancel",
  ]
}

export interface Question { question: string; header: string; multiSelect: boolean; options: { label: string; description: string; preview?: string }[] }
/** One question's page. `on` counts the rows a cursor can stand on: choices, free text, then (several) Submit/Next, then (old look) the chat. */
export interface QuestionPage { questions: Question[]; at: number; answered: boolean[]; ticked: boolean[]; typed?: string; on: number; look: "from 2.1.339" | "to 2.1.337"; name?: string }

export function question(p: QuestionPage, w: number): string[] {
  const q = p.questions[p.at]
  const many = p.questions.length > 1
  if (p.look === "to 2.1.337") {
    const tabs = `←  ${p.questions.map((x, i) => `${p.answered[i] ? "☒" : "☐"} ${x.header}`).join("  ")}  ✔ Submit  →`
    const free = q.multiSelect ? `[${p.typed ? "✔" : " "}] ${p.typed || "Type something"}` : p.typed || "Type something."
    const rows = q.options.flatMap((o, i) => [`${p.on === i ? "❯" : " "} ${i + 1}. ${q.multiSelect ? `[${p.ticked[i] ? "✔" : " "}] ` : ""}${o.label}`, `${" ".repeat(q.multiSelect ? 9 : 5)}${o.description}`])
    const n = q.options.length
    rows.push(`${p.on === n ? "❯" : " "} ${n + 1}. ${free}`)
    if (q.multiSelect) rows.push(`${p.on === n + 1 ? "❯" : " "}    ${p.at < p.questions.length - 1 ? "Next" : "Submit"}`)
    const chat = n + (q.multiSelect ? 2 : 1)
    return ["", rule(w), tabs, "", ...wrap(q.question, w), "", ...rows, rule(w), `${p.on === chat ? "❯" : " "} ${n + 2}. Chat about this`, "", many ? "Enter to select · Tab/Arrow keys to navigate · Esc to cancel" : "Enter to select · ↑/↓ to navigate · Esc to cancel"]
  }
  const n = q.options.length
  const rows = q.options.flatMap((o, i) => [`  ${p.on === i ? "❯" : " "} ${i + 1}. ${q.multiSelect ? `[${p.ticked[i] ? "✔" : " "}] ` : ""}${o.label}`, `${" ".repeat(q.multiSelect ? 11 : 7)}${o.description}`])
  rows.push(`  ${p.on === n ? "❯" : " "} ${n + 1}. ${q.multiSelect ? `[${p.typed ? "✔" : " "}] ` : ""}${p.typed || "Type something else"}`)
  if (q.multiSelect) rows.push(`  ${p.on === n + 1 ? "❯" : " "}    Submit`)
  return [
    "",
    rule(w),
    many ? newTabs(p) : `  Ask · ${q.header}`,
    "",
    ...wrap(q.question, w - 4).map((l) => "  " + l),
    ...rows,
    "",
    many ? "  ↑/↓ to navigate · ←/→ to switch · Enter to select · Esc to cancel" : q.multiSelect ? "  ↑/↓ to navigate · Space to toggle · Esc to cancel" : "  ↑/↓ to navigate · Enter to select · Esc to cancel",
    ...(p.name ? [rule(w, p.name)] : []),
  ]
}
const newTabs = (p: Pick<QuestionPage, "answered" | "questions">) => `  Ask  ${p.questions.map((x, i) => `${x.header}${p.answered[i] ? " ✔" : ""}`).join("   ")}   Submit`

/** The page before several answers are sent. */
export function review(p: Pick<QuestionPage, "answered" | "look" | "on" | "questions"> & { answers: string[] }, w: number): string[] {
  if (p.look === "to 2.1.337") {
    const tabs = `←  ${p.questions.map((x, i) => `${p.answered[i] ? "☒" : "☐"} ${x.header}`).join("  ")}  ✔ Submit  →`
    return [
      "",
      rule(w),
      tabs,
      "",
      "Review your answers",
      "",
      ...(p.answered.includes(false) ? [" ⚠ You have not answered all questions", ""] : []),
      ...p.questions.flatMap((q, i) => (p.answered[i] ? [` ● ${q.question}`, `   → ${p.answers[i]}`] : [])),
      "",
      "Ready to submit your answers?",
      "",
      ...choose({ rows: ["Submit answers", "Cancel"], on: p.on }, ""),
    ]
  }
  const widest = Math.max(...p.questions.map((q) => q.header.length))
  return ["", rule(w), newTabs(p), "", ...p.questions.flatMap((q, i) => (p.answered[i] ? [`  ${(q.header + ":").padEnd(widest + 1)}  ${p.answers[i]}`] : [])), "", ...choose({ rows: ["Submit answers", "Cancel"], on: p.on }, "  "), "", "  ↑/↓ to navigate · ←/→ to switch · Enter to select · Esc to cancel"]
}

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"]
/** `/effort` alone (§5.7, recorded of 2.1.347 in words; the widths between them are ours). */
export function effortSlider(o: { on: number }, w: number): string[] {
  const words = EFFORTS.join("     ")
  const bar = "─".repeat(words.length).split("")
  bar[words.indexOf(EFFORTS[o.on]!) + Math.floor(EFFORTS[o.on]!.length / 2)] = "▲"
  return [heavy(w), "  Effort", "", "     Faster" + "Smarter".padStart(words.length - 6), "     " + bar.join("") + "      Ultracode  off", "     " + words + "      tab to toggle", "", "", dim("  ←/→ to adjust · s to use this session only · enter to save · esc to cancel")]
}
/** `/model` alone (§5.7), 2.1.326's look. */
export function modelsScreen(o: { models: { name: string; what: string }[]; current: number; on: number }, w: number): string[] {
  const label = Math.max(...o.models.map((m, i) => m.name.length + (i === o.current ? 2 : 0)))
  const indent = 8 + label + 2
  return [
    heavy(w),
    "   Select model",
    ...wrap("Switch between Claude models. Your pick becomes the default for new sessions. For other or older models, use --model.", w - 6).map((l) => "   " + l),
    "",
    ...o.models.flatMap((m, i) => wrap(m.what, w - indent - 3).map((l, k) => (k ? " ".repeat(indent) + l : `   ${i === o.on ? "❯" : " "} ${i + 1}. ${(m.name + (i === o.current ? " ✔" : "")).padEnd(label)}  ${l}`))),
    "",
    "   ◐ Medium effort (default) ←/→ to adjust",
    "",
    "   Enter to set as default · s to use this session only · Esc to cancel",
  ]
}
export const switchModel = (o: { to: string; on: number; footer?: boolean }, w: number): string[] => [
  heavy(w), "   Switch model?", "   Your next response will be slower and use more tokens", "",
  ...wrap(`This conversation is cached for the current model. Switching to ${o.to} means the full history gets re-read.`, w - 6).map((l) => "   " + l), "",
  ...choose({ rows: [`Yes, switch to ${o.to}`, "No, go back"], on: o.on }, "   "),
  ...(o.footer ? ["", "   enter to confirm · esc to cancel"] : []),
]

export interface McpServer { name: string; scope: "Local" | "Project" | "User"; where: string; state: "failed" | "off" | "ready" | "sign_in" | "starting"; tools?: number }
/** `/mcp`, 2.1.341's look. */
export function mcpList(o: { servers: McpServer[]; on: number }, w: number): string[] {
  const MARK = { ready: "✔", failed: "✘", sign_in: "⚠", off: "◯", starting: "…" }
  const said = (s: McpServer) => ({ ready: `${s.tools ?? 0} tools`, failed: "", sign_in: "needs sign-in", off: "off", starting: "starting" })[s.state]
  const widest = Math.max(0, ...o.servers.filter(said).map((s) => s.name.length)) // a server with nothing beside it doesn't count
  const rows: string[] = []
  let scope = ""
  o.servers.forEach((s, i) => {
    if (s.scope !== scope) rows.push(...(scope ? [""] : []), `    ${s.scope} MCPs (${s.where})`)
    scope = s.scope
    rows.push(`  ${i === o.on ? "❯" : " "} ${MARK[s.state]} ${s.name.padEnd(widest)}   ${said(s)}`.trimEnd())
  })
  return [heavy(w), "  MCP servers", `  ${o.servers.length} server${o.servers.length === 1 ? "" : "s"}`, "", ...rows, "", "  Learn more: https://code.claude.com/docs/en/mcp", "", "  ↑/↓ to navigate · enter to view · esc to close"]
}
export function mcpPage(o: { server: McpServer; rows: [string, string][]; options: string[]; on: number }, w: number): string[] {
  return [heavy(w), `  ${o.server.name}`, "  MCP server", "", ...o.rows.flatMap(([k, v]) => pieces(v, w - 20).map((l, i) => `  ${(i ? "" : k + ":").padEnd(18)}${l}`)), "", ...choose({ rows: o.options, on: o.on }, "  ", false), "", "  ↑/↓ to navigate · enter to select · esc to go back"]
}
/** Long paths are broken where the row ends, at a hyphen or a space if one is near. */
function pieces(v: string, w: number): string[] {
  const rows: string[] = []
  while (v.length > w) {
    const at = Math.max(v.lastIndexOf(" ", w), v.lastIndexOf("-", w))
    const cut = at > w - 20 ? at : w
    rows.push(v.slice(0, cut))
    v = v.slice(cut).replace(/^ /, "")
  }
  return [...rows, v]
}

export const limitOptions = (o: { until: string; on: number; set?: boolean }, w: number): string[] => [
  "", rule(w), " What do you want to do?", "",
  ...choose({ rows: ["Stop and wait for limit to reset", o.set ? "Don’t continue automatically" : `Wait here, then continue automatically at ${o.until}`, "Upgrade your plan"], on: o.on }, " "),
  "", " Enter to confirm · Esc to cancel",
]

/** `/rewind`: only the words over the list and `(current)` are recorded, the rest of the list isn't, nor either footer. The server's reader takes the chooser only when all of it is drawn, to `Esc to go back`. */
export const rewindList = (o: { messages: string[]; on: number }, w: number): string[] => [heavy(w), "   Rewind", "   Restore the code and/or conversation to the point before…", "", ...choose({ rows: [...o.messages, "(current)"], on: o.on }, "   ", false), "", "   Enter to continue · Esc to exit"]
export const rewindConfirm = (o: { message: string; on: number }, w: number): string[] => [heavy(w), "   Rewind", "   Restore to the point before you sent this message:", "", `   │ ${o.message}`, "", ...choose({ rows: ["Restore conversation", "Summarize from here", "Summarize up to here", "Never mind"], on: o.on }, "   "), "", "   Enter to continue · Esc to go back"]
export const sideQuestion = (o: { earlier: string[]; question: string; answer?: string }, w: number): string[] => [
  ...o.earlier.slice(-5).map((q) => dim(`  /btw ${q}`)), `  /btw ${o.question}`, "",
  ...(o.answer === undefined ? ["    ⠋ Answering…"] : o.answer.split("\n").flatMap((l) => wrap(l, w - 8)).map((l) => "    " + l)), "",
  o.earlier.length ? "  ↑/↓ to browse · c to copy · f to fork · x to clear history · Esc to close" : `  ↑/↓ to scroll${o.answer === undefined ? "" : " · c to copy"} · f to fork · Esc to close`,
]
export const settingsScreen = (w: number, rows: string[]): string[] => [heavy(w), "  Settings  Status   Config   Usage   Stats", "", ...rows, "", "  ←/→ to switch · Esc to close"]
/** `/usage`: how much of the plan is used. The lines are as the server's reader knows them (server/accounts/test/kit/standin-claude.ts). */
export const usageRows = (u: { session: { percent: number; resets: string }; week: { percent: number; resets: string } }): string[] =>
  [["Current session", u.session] as const, ["Current week (all models)", u.week] as const].flatMap(([head, x]) => [`  ${head}`, `  ${"█".repeat(Math.floor(x.percent / 5))}  ${x.percent}% used`, `  Resets ${x.resets}`, ""])
/** A settings file it can't take. That it opens and waits for a key is recorded; the screen itself isn't. */
export const settingsWarning = (file: string, what: string, w: number): string[] => ["", rule(w), " Settings Warning", "", ` ${file}`, ` └ ${what}`, "", " Press any key to continue"]
/** Where the agent shows its plan and waits. No recording of it exists: only that a dialog opens; its words here are made up and mean nothing. */
export const planDialog = (o: { plan: string } & Choices, w: number): string[] => ["", rule(w), " (the plan's dialog: its words were never recorded)", "", ...o.plan.split("\n").flatMap((l) => wrap(l, w - 2)).map((l) => " " + l), "", ...choose(o, " ")]
