/**
 * What Codex asks of its clients, read as the asks a person gets (`Desk.agentAsked`), with what Codex wants to hear for each thing the person can say.
 * One reader for each of its methods (recorded). What a reader doesn't understand it leaves alone: it is never shown half, and never
 * allowed.
 */
import { FORM_FIELDS_MAX } from "../numbers.ts"
import type { AgentAsk, AgentQuestion, AgentReply } from "../ports.ts"
import { isObject, type ServerRequest } from "./rpc.ts"

type Obj = Record<string, unknown>
type Without<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never
/** An ask without what whoever hands it on fills in. */
export type AskBody = Without<AgentAsk, "agent" | "at" | "callId" | "helperId" | "sessionId">

export interface MappedAsk {
  turnId?: string
  /** Codex's own id for what is asked about. */
  callId: string
  /** The same for the same ask, when Codex sends it again after a new connection. */
  key: string
  /** When Codex says it began asking (ms), when it says so. */
  startedAtMs?: number
  body: AskBody
  /** What to send for the person's reply. One that doesn't fit this ask is a no. */
  answer(reply: AgentReply): unknown
  /** The person's words with their no, where Codex's answer has no room for them. */
  wordsAfterRefusal(reply: AgentReply): string | undefined
}

export interface ItemLookup {
  /** An item already seen in `item/started`: a file change's request doesn't name its files. */
  item(threadId: string, itemId: string): Obj | undefined
}

/** What Codex wants to hear. Without `yes` there is nothing to allow, without `given` no question to answer. */
interface Answers {
  yes?: unknown
  /** Codex itself is to stop asking for the same (VS-9); absent: a plain yes. */
  always?: unknown
  no: unknown
  /** The turn is to end as well; absent: a plain no. */
  stop?: unknown
  /** Of the answers to its questions; undefined: they don't fit. */
  given?: (answers: Record<string, string[]>) => unknown
  /** The older requests' no, which takes words along. */
  noWith?: (words: string) => unknown
}

interface Read {
  callId: string
  body: AskBody
  says: Answers
  /** What it is known by when it is sent again, where that isn't its `callId`. */
  about?: string
}

const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined)
const words = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined)
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : [])
const reasonOf = (p: Obj): { reason?: string } => {
  const reason = words(p.reason)
  return reason === undefined ? {} : { reason }
}

/** Codex's request as an ask. Undefined: not one this server understands. */
export function mapRequest(r: ServerRequest, items: ItemLookup): MappedAsk | undefined {
  const p = r.params
  // The older requests name the thread otherwise.
  const threadId = text(p.threadId) ?? text(p.conversationId)
  const read = threadId !== undefined && Object.hasOwn(READERS, r.method) ? READERS[r.method]!(p, (id) => items.item(threadId, id), r) : undefined
  if (!read) return undefined
  const { callId, body, says, about = callId } = read
  const turnId = text(p.turnId)
  return {
    callId, body, key: JSON.stringify([r.method, threadId, about]),
    ...(turnId !== undefined ? { turnId } : {}),
    ...(typeof p.startedAtMs === "number" && Number.isFinite(p.startedAtMs) ? { startedAtMs: p.startedAtMs } : {}),
    answer: (reply) => answerTo(says, reply),
    wordsAfterRefusal: (reply) => (reply.kind === "refuse" && !says.noWith ? words(reply.words) : undefined),
  }
}

function answerTo(says: Answers, reply: AgentReply): unknown {
  switch (reply.kind) {
    case "allow":
      return says.yes ?? says.no
    case "allow_always":
      return says.always ?? says.yes ?? says.no
    case "answers":
      return says.given?.(reply.answers) ?? says.no
    case "cancel":
      return says.stop ?? says.no
    case "refuse": {
      const why = words(reply.words)
      return why !== undefined && says.noWith ? says.noWith(why) : says.no
    }
    default:
      return says.no
  }
}

const READERS: Readonly<Record<string, (p: Obj, item: (id: string) => Obj | undefined, r: ServerRequest) => Read | undefined>> = {
  "applyPatchApproval": olderPatch,
  "execCommandApproval": olderCommand,
  "item/commandExecution/requestApproval": command,
  "item/fileChange/requestApproval": fileChange,
  "item/permissions/requestApproval": permissions,
  "item/tool/requestUserInput": userInput,
  "mcpServer/elicitation/request": elicitation,
}

/** Requests that are never a person's to answer: not shown, and left for whoever registered them. */
export const NOT_ASKS = new Set(["account/chatgptAuthTokens/refresh", "attestation/generate", "currentTime/read", "item/tool/call"])

// ---- a command, a change of files, more rights

function command(p: Obj, item: (id: string) => Obj | undefined): Read | undefined {
  const itemId = text(p.itemId)
  if (!itemId || !["command", "humanCommand", undefined, null].includes(p.kind as string)) return undefined
  const line = words(p.command) ?? words(item(itemId)?.command)
  if (line === undefined) return undefined
  const more: string[] = []
  if (isObject(p.networkApprovalContext)) {
    const { host, protocol } = p.networkApprovalContext
    more.push(`network access to ${text(host) ?? "a host"}${text(protocol) ? ` (${protocol})` : ""}`)
  }
  if (isObject(p.additionalPermissions)) {
    const what = rightsIn(p.additionalPermissions)
    if (what === undefined) return undefined
    more.push(what)
  }
  const folder = words(p.cwd)
  return {
    // One command can ask more than once, each time under an id of its own.
    callId: text(p.approvalId) ? `${itemId}/${p.approvalId}` : itemId,
    body: more.length ? { kind: "rights", what: `${more.join("; ")}, to run: ${line}`, ...reasonOf(p) } : { kind: "run", command: line, ...(folder !== undefined ? { folder } : {}), ...reasonOf(p) },
    says: { yes: { decision: "accept" }, always: { decision: lastingYes(p.availableDecisions, p.proposedExecpolicyAmendment) }, no: { decision: "decline" }, stop: { decision: "cancel" } },
  }
}

/** For as long as the session lasts, where Codex offers that or offers nothing at all; else by the rule it proposes itself; else only this once. */
function lastingYes(offered: unknown, proposed: unknown): unknown {
  if (!Array.isArray(offered) || offered.includes("acceptForSession")) return "acceptForSession"
  const rule = offered.find((d) => isObject(d) && "acceptWithExecpolicyAmendment" in d)
  if (rule !== undefined) return rule
  const start = texts(proposed)
  return Array.isArray(proposed) && start.length > 0 && start.length === proposed.length ? { acceptWithExecpolicyAmendment: { execpolicy_amendment: start } } : "accept"
}

function fileChange(p: Obj, item: (id: string) => Obj | undefined): Read | undefined {
  const itemId = text(p.itemId)
  if (!itemId) return undefined
  const seen = item(itemId)?.changes
  const changes = (Array.isArray(seen) ? seen : []).flatMap((c) => {
    if (!isObject(c) || typeof c.path !== "string") return []
    const kind = isObject(c.kind) ? c.kind : { type: c.kind }
    const diff = text(c.diff) || (kind.type === "delete" ? "(the file is removed)" : "")
    return [{ path: c.path, diff: whereMoved(kind.move_path) + diff }]
  })
  const root = words(p.grantRoot)
  const what =
    root !== undefined ? `writing under ${root}${changes.length ? `, starting with ${changes.map((c) => c.path).join(", ")}` : ""}`
    // Its item never came. The person is told so, and isn't shown an edit with nothing in it.
    : changes.length === 0 ? "changing files (which ones isn't known)"
    : undefined
  return {
    callId: itemId,
    body: what !== undefined ? { kind: "rights", what, ...reasonOf(p) } : { kind: "edit", changes, ...reasonOf(p) },
    says: { yes: { decision: "accept" }, always: { decision: "acceptForSession" }, no: { decision: "decline" }, stop: { decision: "cancel" } },
  }
}

const whereMoved = (place: unknown): string => (text(place) ? `(moved to ${place})\n` : "")

function permissions(p: Obj): Read | undefined {
  const itemId = text(p.itemId)
  const asked = isObject(p.permissions) ? p.permissions : undefined
  const what = asked && rightsIn(asked)
  if (!itemId || !asked || what === undefined) return undefined
  // Given back as they came, and only what the person was told of.
  const granted = Object.fromEntries(["fileSystem", "network"].filter((k) => isObject(asked[k])).map((k) => [k, asked[k]]))
  return {
    callId: itemId,
    body: { kind: "rights", what, ...reasonOf(p) },
    says: { yes: { permissions: granted, scope: "turn" }, always: { permissions: granted, scope: "session" }, no: { permissions: {}, scope: "turn" } },
  }
}

/** The rights Codex wants, in words. Undefined: none, or one that can't be told, and what can't be told isn't asked. */
function rightsIn(asked: Obj): string | undefined {
  const told: string[] = []
  if (isObject(asked.network) && asked.network.enabled === true) told.push("network access")
  const files = isObject(asked.fileSystem) ? asked.fileSystem : {}
  for (const [doing, paths] of [["reading", texts(files.read)], ["writing", texts(files.write)]] as const) if (paths.length) told.push(`${doing} ${paths.join(", ")}`)
  for (const e of Array.isArray(files.entries) ? files.entries : []) {
    if (!isObject(e)) return undefined
    const access = text(e.access)
    const place = isObject(e.path) ? (text(e.path.path) ?? text(e.path.value)) : text(e.path)
    if (!access || !place) return undefined
    told.push(`${access} ${place}`)
  }
  return told.length ? told.join("; ") : undefined
}

// ---- questions

function userInput(p: Obj): Read | undefined {
  const itemId = text(p.itemId)
  if (!itemId || !Array.isArray(p.questions) || p.questions.length === 0) return undefined
  const questions: AgentQuestion[] = []
  for (const q of p.questions) {
    if (!isObject(q) || typeof q.id !== "string" || typeof q.question !== "string") return undefined
    const header = words(q.header)
    const options = (Array.isArray(q.options) ? q.options : []).flatMap((o) => {
      if (!isObject(o) || typeof o.label !== "string") return []
      const description = words(o.description)
      return [{ label: o.label, ...(description !== undefined ? { description } : {}) }]
    })
    questions.push({
      id: q.id, question: q.question, multiple: false,
      // `isOther`: there is room for words of the person's own. Without anything to pick there is nothing else.
      freeWords: q.isOther === true || options.length === 0,
      ...(header !== undefined ? { header } : {}), ...(options.length ? { options } : {}), ...(q.isSecret === true ? { secret: true } : {}),
    })
  }
  return {
    callId: itemId,
    body: { kind: "question", questions },
    says: {
      // No answers at all is how Codex is told that there won't be any.
      no: { answers: {} },
      given: (answers) => ({ answers: Object.fromEntries(questions.filter((q) => Array.isArray(answers[q.id])).map((q) => [q.id, { answers: texts(answers[q.id]) }])) }),
    },
  }
}

/** An MCP server wants something of the person: a page opened, or a form filled in (Model Context Protocol, "Elicitation"). */
function elicitation(p: Obj, _item: unknown, r: ServerRequest): Read | undefined {
  const server = words(p.serverName)
  const message = words(p.message)
  if (server === undefined || message === undefined) return undefined
  const reply = (action: "accept" | "cancel" | "decline", content: Obj | null = null) => ({ action, content, _meta: null })
  // It has no id but its request's, which is new with each connection.
  const known = { callId: `elicitation-${r.id}`, about: JSON.stringify([server, message]) }
  const no = { no: reply("decline"), stop: reply("cancel") }
  switch (p.mode) {
    case "form":
    case "openai/form":
    case "openaiForm": {
      const fields = fieldsOf(p.requestedSchema)
      if (!fields) return undefined
      if (fields.length === 0) return { ...known, body: { kind: "tool_server", server, message }, says: { yes: reply("accept", {}), ...no } }
      const questions = fields.map((f, i): AgentQuestion => ({ id: f.key, header: server, question: i === 0 ? `${message}\n\n${f.label}` : f.label, ...f.asked }))
      const given = (answers: Record<string, string[]>) => {
        const content = filledIn(fields, answers)
        return content && reply("accept", content)
      }
      return { ...known, body: { kind: "question", questions }, says: { given, ...no } }
    }
    case "url": {
      const url = words(p.url)
      return url === undefined ? undefined : { ...known, body: { kind: "tool_server", server, message: `${message}\n${url}` }, says: { yes: reply("accept"), ...no } }
    }
    default:
      return undefined
  }
}

interface Field {
  key: string
  label: string
  /** The form can't go without it. */
  needed: boolean
  asked: Pick<AgentQuestion, "multiple" | "options" | "freeWords" | "secret">
  /** What the form wants for the person's answer; undefined: it doesn't fit. */
  value(answer: string[]): unknown
}

/** A form's fields, when a person can answer every one of them here. */
function fieldsOf(schema: unknown): Field[] | undefined {
  if (!isObject(schema) || !isObject(schema.properties)) return undefined
  const all = Object.entries(schema.properties)
  if (all.length > FORM_FIELDS_MAX) return undefined
  const needed = new Set(texts(schema.required))
  const fields: Field[] = []
  for (const [key, f] of all) {
    const how = isObject(f) ? asking(key, f) : undefined
    if (!isObject(f) || !how) return undefined
    fields.push({ key, label: words(f.title) ?? words(f.description) ?? key, needed: needed.has(key), ...how })
  }
  return fields
}

/** How a field of each type is asked and read. Undefined: a type that forms don't have. */
function asking(key: string, f: Obj): Pick<Field, "asked" | "value"> | undefined {
  switch (f.type) {
    case "array": {
      const from = isObject(f.items) ? choicesOf(f.items) : undefined
      return from && {
        asked: { options: from.options, multiple: true },
        value: (a) => {
          const picked = a.map(from.value)
          return picked.includes(undefined) ? undefined : picked
        },
      }
    }
    case "boolean":
      return { asked: { options: [{ label: "Yes" }, { label: "No" }] }, value: ([a]) => (a === "Yes" ? true : a === "No" ? false : undefined) }
    case "integer":
    case "number":
      return {
        asked: { freeWords: true },
        value: ([a]) => {
          const n = a?.trim() ? Number(a) : NaN
          return f.type === "integer" ? (Number.isInteger(n) ? n : undefined) : Number.isFinite(n) ? n : undefined
        },
      }
    case "string": {
      if (Array.isArray(f.enum) || Array.isArray(f.oneOf)) {
        const from = choicesOf(f)
        return from && { asked: { options: from.options }, value: ([a]) => from.value(a!) }
      }
      const secret = f.format === "password" || /password|secret|token/i.test(key)
      return { asked: { freeWords: true, ...(secret ? { secret } : {}) }, value: (a) => a.join("\n") }
    }
    default:
      return undefined
  }
}

/** What there is to pick from: plain values, with names beside them in an older form, or each value with its title. Undefined: nothing,
 *  or no telling what is picked. */
function choicesOf(of: Obj): { options: { label: string }[]; value(label: string): string | undefined } | undefined {
  const names: unknown[] = Array.isArray(of.enumNames) ? of.enumNames : []
  const titled = Array.isArray(of.oneOf) ? of.oneOf : Array.isArray(of.anyOf) ? of.anyOf : []
  const all = Array.isArray(of.enum) ? of.enum.map((v, i) => [names[i], v]) : titled.filter(isObject).map((c) => [c.title, c.const])
  const pairs = all.flatMap(([title, v]) => (typeof v === "string" && v ? [[text(title) ?? v, v] as const] : []))
  const values = new Map(pairs)
  // Two of one name couldn't be told apart, by the person or here.
  return values.size && values.size === pairs.length ? { options: [...values.keys()].map((label) => ({ label })), value: (label) => values.get(label) } : undefined
}

/** The form as the person filled it in: what they left empty isn't in it. Undefined: something needed is empty, or an answer doesn't fit its field. */
function filledIn(fields: Field[], answers: Record<string, string[]>): Obj | undefined {
  const content: [string, unknown][] = []
  for (const f of fields) {
    const a = texts(Object.hasOwn(answers, f.key) ? answers[f.key] : undefined)
    if (a.every((x) => x === "")) {
      if (f.needed) return undefined
      continue
    }
    const value = f.value(a)
    if (value === undefined) return undefined
    content.push([f.key, value])
  }
  return Object.fromEntries(content)
}

// ---- the older requests, by the interface Codex still ships

const OLDER: Answers = {
  yes: { decision: "approved" }, always: { decision: "approved_for_session" }, no: deniedWith("The person said no."), stop: { decision: "abort" }, noWith: deniedWith,
}

function deniedWith(rejection: string): unknown {
  return { decision: { denied: { rejection } } }
}

function olderCommand(p: Obj): Read | undefined {
  const callId = text(p.callId)
  const line = texts(p.command)
  if (!callId || !Array.isArray(p.command) || line.length !== p.command.length) return undefined
  const folder = words(p.cwd)
  return { callId, body: { kind: "run", command: line.map(shellWord).join(" "), ...(folder !== undefined ? { folder } : {}), ...reasonOf(p) }, says: OLDER }
}

/** One word of a command as it would be typed: quoted where the shell would take it for more than a word. */
const shellWord = (w: string): string => (/^[\w./:=@%+,-]+$/.test(w) ? w : `'${w.replaceAll("'", `'\\''`)}'`)

function olderPatch(p: Obj): Read | undefined {
  const callId = text(p.callId)
  if (!callId || !isObject(p.fileChanges)) return undefined
  const changes: { path: string; diff: string }[] = []
  for (const [path, c] of Object.entries(p.fileChanges)) {
    if (!isObject(c)) return undefined
    const each = (sign: "+" | "-"): string => (text(c.content) ?? "").split("\n").map((l) => sign + l).join("\n")
    if (c.type === "add") changes.push({ path, diff: each("+") })
    else if (c.type === "delete") changes.push({ path, diff: each("-") })
    else if (c.type === "update") changes.push({ path, diff: whereMoved(c.move_path) + (text(c.unified_diff) ?? "") })
    else return undefined
  }
  const root = words(p.grantRoot)
  return { callId, body: root !== undefined ? { kind: "rights", what: `writing under ${root}`, ...reasonOf(p) } : { kind: "edit", changes, ...reasonOf(p) }, says: OLDER }
}
