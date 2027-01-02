/**
 * What Claude Code runs on beside its subscriptions, as `nebrio accounts …` has it (PROTOCOL §11.10, §11.21): adding, trying and changing one with a key,
 * the services this server knows, and moving a session. The server's half, then the command's. Whoever may ask is decided in `cli-accounts.ts`, which
 * passes on what is about one of these.
 *
 * A key is typed here without being shown, or read from standard input. It is never an argument, which every user of the computer could read, and goes to
 * the server over the owner's own socket alone.
 */
import type { Accounts } from "../../accounts/src/index.ts"
import { SERVICES } from "../../accounts/src/providers/services.ts"
import { paidAt, seenAt } from "../../accounts/src/says.ts"
import type { KeyCheck, Question, RunsOn, RunsOnEntry, Service } from "../../codec/src/index.ts"
import { ISOLATED_SIGN_IN } from "../../codec/src/index.ts"
import type { Ctx } from "./cli-io.ts"
import { EXIT, KEY_CHARS } from "./numbers.ts"
import type { Answer } from "./owner-client.ts"
import type { RefusedCause } from "./refused.ts"
import { ours, safeLine } from "./safe-line.ts"

/** `--as address`: none of the services, but where the person says. */
const ADDRESS_ITSELF = "address"

type Said = Record<string, unknown>
const no = (cause: RefusedCause, says: string, exitCode: 1 | 64 | 70 | 77 = 1): Said => ({ ok: false, cause, says, exitCode })
const like = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Who hears it, who pays, and what else is known, before the key is asked for. */
const seenAndPaid = (s: Service | undefined, address: string | undefined): string[] => (s ? [s.sees, s.paid, ...s.notes] : [seenAt(address), paidAt(address), "It may not do everything Claude Code does with Anthropic's own models."])

/** What trying it came to, in a sentence that leads on. */
export function findingWords(name: string, c: KeyCheck): string {
  const n = `"${safeLine(name)}"`
  const says = "says" in c && c.says ? ` It says: ${safeLine(c.says)}` : ""
  switch (c.result) {
    case "works":
      return c.noList ? `${n} answers. It doesn't say which models it has, so whether it takes the key shows with the first message.` : `${n} takes the key.`
    case "key_refused":
      return `${n} turned the key down.${says} Copy the key there once more.`
    case "address_wrong":
      return `Nothing for Claude Code answers at the address of ${n}.${says} Look at the address again.`
    case "empty":
      return `${n} takes the key, but its credit is used up.${says}`
    case "cap_reached":
      return `${n} takes the key, but the key's own limit is reached.${says}`
    default:
      return `${n} couldn't be tried: ${c.why === "paused" ? "it asked for a pause" : c.why === "service_fault" ? "it has a fault of its own now" : "it didn't answer"}.${says} Try it later with: nebrio accounts try ${n}`
  }
}
const STANDS: Record<string, string> = { not_known: "not known", ready: "ready", signed_out: "signed out", trouble: "in trouble" }

// ---- the server's half ------------------------------------------------------------------------------------------------------------------

type Moved = { ok: unknown } | { refused: { cause: string; says?: string; retry?: string } & Record<string, unknown> }
export interface RunsOnPort {
  list(): RunsOn | undefined
  providers: Pick<Accounts["providers"], "check" | "get" | "remove" | "save" | "whoUses">
  use: Accounts["runsOn"]["use"]
  /** One was removed: whoever waited for it hears so. */
  removed(): void
  sessions(): { id: string; name?: string }[]
  /** `session.move_to`, as a device's; `ask` is handed its questions and gives back what isn't answered yet. */
  move(req: { sessionId: string; runsOn: string }, ask: (...q: Question[]) => { refused: Record<string, unknown> } | undefined): Promise<Moved>
}
const RUNS = new Set(["runs_add", "runs_change", "runs_move", "runs_try"])
export const isRunsOn = (doing: string): boolean => RUNS.has(doing)

const oneOf = (list: RunsOn | undefined, name: string): RunsOnEntry | undefined => list?.entries.find((e) => e.name === name) ?? list?.entries.find((e) => like(e.name, name)) ?? list?.entries.find((e) => e.entryId === name)
/** An entry with a key, by the name typed; undefined: a subscription, or none. */
export function keyEntry(p: RunsOnPort, name: string): RunsOnEntry | undefined {
  const e = oneOf(p.list(), name)
  return e && p.providers.get(e.entryId) ? e : undefined
}
const word = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined)

/** `use`, `rename` and `remove` for one with a key. `undefined`: done. */
export async function changeKeyEntry(p: RunsOnPort, doing: string, e: RunsOnEntry, cmd: Said): Promise<Said> {
  const it = p.providers.get(e.entryId)!
  if (doing === "use") {
    const asks: Question[] = []
    const r = await p.use({ entryId: e.entryId, basedOn: p.list()!.revision }, (q) => {
      if (cmd.yes === true) return undefined
      asks.push(q)
      return q
    })
    if ("ask" in r) return { ok: true, ask: asks[0], name: e.name, running: p.list()!.entries.reduce((n, x) => n + x.running, 0) }
    return "refused" in r ? no("other", r.says) : { ok: true, did: "use", of: "claude_code", name: e.name, already: r.ok.already, running: r.ok.running }
  }
  if (doing === "rename") {
    const to = word(cmd.to)
    if (!to) return no("usage", "The new name is missing: it stands behind the old one.", 64)
    return save(p, { providerId: e.entryId, basedOn: it.revision, name: to, kind: it.kind, ...(it.kind === "anthropic_key" ? {} : { address: it.address }), key: { kind: it.key === undefined ? "none" : "keep" }, models: it.models, ...(it.serviceId ? { serviceId: it.serviceId } : {}) }, "rename")
  }
  if (doing !== "remove") return no("usage", `"${e.name}" isn't a subscription, so nobody signs in to it. \`nebrio help accounts\` has what can be done with it.`, 64)
  if (cmd.yes !== true) return { ok: true, ask: { kind: "remove_provider", says: `"${e.name}" goes from the list, and its key is deleted.` }, name: e.name, running: e.running }
  const r = await p.providers.remove(e.entryId)
  if ("refused" in r) return no(r.cause === "busy" ? "in_use" : "other", r.says)
  p.removed()
  return { ok: true, did: "remove", keyGone: true, of: "claude_code", name: e.name, already: r.ok.already }
}

async function save(p: RunsOnPort, fields: Said, did: string): Promise<Said> {
  const r = await p.providers.save(fields as never)
  if ("refused" in r) return no(r.field !== undefined ? "usage" : "other", r.says, r.field !== undefined ? 64 : 1)
  const { provider, check } = r.ok
  return { ok: true, did, of: "claude_code", name: provider.name, saved: provider.id !== "unsaved", check: { ...check, models: undefined } }
}

/** Those whose kind isn't said by a service of its own. */
const kindOf = (as: string): string => (as === "anthropic" ? "anthropic_key" : as === "openrouter" ? "openrouter" : "anthropic_compatible")
const models = (cmd: Said, had: Said = {}): Said => ({ ...had, ...(word(cmd.model) ? { main: word(cmd.model) } : {}), ...(word(cmd.smallModel) ? { small: word(cmd.smallModel) } : {}) })

export async function runRunsOn(p: RunsOnPort, doing: string, cmd: Said): Promise<Said> {
  const list = p.list()
  if (!list) return no("other", "Claude Code isn't installed on this server.")
  const name = word(cmd.name) ?? ""
  if (doing === "runs_move") return move(p, list, cmd)

  let fields: Said
  const typed = word(cmd.key)
  let tries = true
  if (doing === "runs_add") {
    const as = String(cmd.as)
    const service = SERVICES.find((s) => s.serviceId === as)
    const address = word(cmd.address) ?? service?.addresses[0]?.address
    if (!service && as !== ADDRESS_ITSELF) return no("usage", `This server doesn't know "${as}". \`nebrio accounts services\` lists what it knows; --as address takes any other.`, 64)
    if (oneOf(list, name)) return no("usage", `"${name}" is in the list already. Choose another name.`, 64)
    if (as === ADDRESS_ITSELF && !address) return no("usage", "A provider of your own needs its address: --address https://…", 64)
    fields = { name, kind: kindOf(as), ...(as === "anthropic" ? (word(cmd.address) ? { address } : {}) : { address }), key: typed ? { kind: "set", key: typed } : { kind: "none" }, models: models(cmd), ...(service && kindOf(as) === "anthropic_compatible" ? { serviceId: as } : {}) }
  } else {
    const e = keyEntry(p, name)
    if (!e) return oneOf(list, name) ? no("usage", `"${name}" is a subscription: \`nebrio accounts sign-in\` is what it needs.`, 64) : no("not_found", `There is nothing called "${name}" in the list.`)
    const it = p.providers.get(e.entryId)!
    const address = word(cmd.address)
    tries = doing === "runs_try" || address !== undefined || typed !== undefined
    fields = {
      providerId: e.entryId, basedOn: it.revision, name: e.name, kind: it.kind, ...(address ?? (it.kind === "anthropic_key" ? undefined : it.address) ? { address: address ?? it.address } : {}),
      key: typed ? { kind: "set", key: typed } : { kind: it.key === undefined ? "none" : "keep" }, models: models(cmd, it.models as Said), ...(it.serviceId ? { serviceId: it.serviceId } : {}),
    }
  }
  if (tries) {
    // Without any effect: a key kept for one address isn't sent to another, nor thrown away, before the person has given the new one.
    const { basedOn: _on, models: _named, name: _name, serviceId: _service, ...what } = fields
    const r = await p.providers.check(what as never)
    if ("refused" in r) return no(r.field !== undefined ? "usage" : "other", r.says, r.field !== undefined ? 64 : 1)
    const found = r.ok as KeyCheck
    const offers = found.result === "works" ? (found.models ?? []).map((m) => m.id) : []
    const said = { check: { ...found, models: undefined }, offers: offers.slice(0, 12), offersMore: Math.max(0, offers.length - 12), named: word((fields.models as Said).main) !== undefined }
    if (doing === "runs_try") return { ok: true, did: "try", name, ...said }
    if (found.result === "key_refused") return { ...no("other", findingWords(name, found)), check: said.check }
    if (found.result === "address_wrong" && cmd.yes !== true) return { ok: true, ask: { kind: "keep_it", says: findingWords(name, found) }, name }
    const kept = await save(p, fields, doing === "runs_add" ? "add_key" : "change")
    return kept.ok === true ? { ...kept, ...said } : kept
  }
  return save(p, fields, "change")
}

async function move(p: RunsOnPort, list: RunsOn, cmd: Said): Promise<Said> {
  const which = word(cmd.moves) ?? ""
  const has = p.sessions().filter((s) => s.id === which.toLowerCase() || (s.name !== undefined && like(s.name, which)))
  if (has.length === 0) return no("not_found", `There is no session "${which}".`)
  if (has.length > 1) return no("usage", `Several sessions are called "${which}". Say its id: ${has.map((s) => s.id).join(", ")}.`, 64)
  const to = word(cmd.name) ?? ""
  const entry = oneOf(list, to)
  if (!entry && to !== ISOLATED_SIGN_IN) return no("not_found", `There is nothing called "${to}" in the list.`)
  let asked: Question[] = []
  const r = await p.move({ sessionId: has[0]!.id, runsOn: entry?.entryId ?? ISOLATED_SIGN_IN }, (...q) => {
    if (cmd.yes === true) return undefined
    asked = q
    return { refused: { cause: "needs_confirmation" } }
  })
  if ("ok" in r) return { ok: true, did: "move", name: entry?.name ?? "the isolated sessions' own sign-in", session: which, sessionId: (r.ok as { sessionId?: string }).sessionId }
  if (asked.length > 0) return { ok: true, ask: { kind: "move", says: asked.map((q) => q.says).join(" "), warning: asked.map((q) => q.warning).filter((w) => w !== undefined).join(" ") }, name: which }
  if (r.refused.cause === "needs_confirmation" || r.refused.cause === "needs_trust") return no("answer_in_app", "Claude Code asks first whether it may work in this folder there. Answer that in the app, and move the session from there.")
  return no("other", r.refused.says ?? "That session can't be moved now.")
}

// ---- the command's half -----------------------------------------------------------------------------------------------------------------

export const KEY_ROWS: Record<string, [least: number, most: number, how: string]> = {
  change: [1, 1, "nebrio accounts change <name> [--address <address>] [--model <name>] [--small-model <name>] [--key|--key-from-stdin]"],
  move: [2, 2, "nebrio accounts move <session> <name>"],
  services: [0, 0, "nebrio accounts services"],
  try: [1, 1, "nebrio accounts try <name>"],
}

/** `nebrio accounts services`: asks nobody. */
export function servicesWords(): string {
  const out: string[] = []
  for (const s of SERVICES) {
    out.push(`${s.serviceId.padEnd(12)}${s.name}`)
    for (const a of s.addresses) out.push(`${" ".repeat(12)}${a.address}${a.where ? `  ${a.where}` : ""}`)
    for (const l of [s.sees, s.paid, ...s.notes]) out.push(`${" ".repeat(12)}${l}`)
  }
  out.push(`${ADDRESS_ITSELF.padEnd(12)}Any other that speaks Anthropic's Messages API, with --address`)
  return `${out.join("\n")}\n`
}

/** The key as it is typed; null: nobody gave one. */
async function keyFrom(c: Ctx, name: string): Promise<{ key: string } | { exit: number }> {
  if (c.said.has("--key-from-stdin")) {
    const key = (await c.io.readAll(KEY_CHARS))?.trim()
    return key ? { key } : { exit: c.usage(key === undefined ? "What stands on standard input is too long for a key." : "There is nothing on standard input.") }
  }
  if (!c.io.askHidden || !c.io.tty || c.json || c.said.has("--no-input")) return { exit: c.usage("Give its key on standard input, with --key-from-stdin, or run this in a terminal and type it there. It isn't taken as an argument: other users of this computer could read it.") }
  const key = (await c.io.askHidden(`Key for "${safeLine(name)}" (it isn't shown): `))?.trim()
  return key ? { key } : { exit: c.no(EXIT.usage, "No key was entered. Everything is as it was.", "needs_yes") }
}

/** `add --as`, `try`, `change`, `move` and `services`. `send`: to the server, with whose shell it is. */
export async function runKeyCommand(c: Ctx, sub: string, words: string[], send: (cmd: Said) => Promise<Answer | number>): Promise<number> {
  const { io, said } = c
  if (sub === "services") {
    if (c.json) c.value({ services: SERVICES })
    else io.out(servicesWords())
    return EXIT.ok
  }
  const as = said.value("--as")?.toLowerCase()
  const given = { address: said.value("--address"), model: said.value("--model"), smallModel: said.value("--small-model") }
  const what: Said = { ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)), name: words[sub === "move" ? 1 : 0] }
  if (sub === "add") {
    const service = SERVICES.find((s) => s.serviceId === as)
    if (!service && as !== ADDRESS_ITSELF) return c.usage(`This version doesn't know "${safeLine(as ?? "")}". \`nebrio accounts services\` lists what it knows; --as address takes any other.`)
    if (as === ADDRESS_ITSELF && given.address === undefined) return c.usage("A provider of your own needs its address: --address https://…")
    if (as === "anthropic" && given.address !== undefined) return c.usage("A key for Anthropic goes to Anthropic alone, so there is no address to say.")
    // What to know stands before the key is asked for, not after.
    if (!c.json) for (const l of seenAndPaid(service, given.address)) io.out(ours(l))
    Object.assign(what, { as })
    if (service?.key === "any_word" && !said.has("--key-from-stdin")) what.key = service.serviceId
  }
  if (sub === "change" && !said.has("--key") && !said.has("--key-from-stdin") && Object.values(given).every((v) => v === undefined)) return c.usage("Nothing to change was given. It can be --address, --model, --small-model, or --key for another key.")
  if ((sub === "add" && what.key === undefined) || (sub === "change" && (said.has("--key") || said.has("--key-from-stdin")))) {
    const k = await keyFrom(c, String(what.name))
    if ("exit" in k) return k.exit
    what.key = k.key
  }
  // Not `session`: that says whose shell this is (`from-agent.ts`).
  if (sub === "move") what.moves = words[0]
  const cmd: Said = { ...what, do: `runs_${sub}` }
  let a = await send({ ...cmd, yes: c.yes })
  if (typeof a === "number") return a
  if (a.ask) {
    const q = a.ask as { kind: string; says: string; warning?: string }
    const keeps = q.kind === "keep_it"
    if (!c.ask) return c.no(EXIT.usage, `${q.says}${q.warning ? ` ${q.warning}` : ""} Add --yes to ${keeps ? "keep it all the same" : "move it"}.`, "needs_yes")
    if (!(await c.ask(`${safeLine(q.says)}${q.warning ? `\n${safeLine(q.warning)}` : ""}\n${keeps ? "Keep it all the same" : "Move it"}? [y/N] `))) return c.no(EXIT.usage, "Everything is as it was.", "needs_yes")
    a = await send({ ...cmd, yes: true })
    if (typeof a === "number") return a
  }
  if (a.saved === false) return c.no(EXIT.failed, findingWords(String(a.name), a.check as KeyCheck))
  return c.done({ name: a.name, ...(a.check ? { check: a.check } : {}), ...(a.sessionId ? { sessionId: a.sessionId } : {}) }, didKey(a))
}

export function didKey(a: Answer): string {
  const name = `"${safeLine(String(a.name))}"`
  if (a.did === "move") return `"${safeLine(String(a.session))}" runs on ${name} now.`
  const out: string[] = []
  if (a.did === "add_key") out.push(`${name} is in the list. Its key is kept on this server and shown nowhere again.`)
  if (a.did === "change") out.push(`${name} is changed. What runs on it hears of that once it is restarted.`)
  const check = a.check as KeyCheck | undefined
  if (check) out.push(findingWords(String(a.name), check))
  const offers = (a.offers as string[] | undefined) ?? []
  if (offers.length > 0 && a.named !== true) out.push(`It offers ${offers.map(safeLine).join(", ")}${Number(a.offersMore) > 0 ? ` and ${String(a.offersMore)} more` : ""}. Name one: nebrio accounts change ${name} --model <name>`)
  if (a.did === "add_key") out.push(`New sessions start on it after: nebrio accounts use ${name}`)
  return out.join("\n")
}

/** The lines `nebrio accounts` adds for what isn't a subscription. */
export function runsOnWords(r: RunsOn): string[] {
  const rest = r.entries.filter((e) => e.kind !== "subscription" && e.kind !== "own_setup")
  const forNew = r.entries.find((e) => e.forNew)
  const lines = rest.map((e) => `  ${safeLine(e.name)}${e.forNew ? " (for new sessions)" : ""}  ${STANDS[e.state] ?? "not known"}${e.says ? `: ${safeLine(e.says)}` : ""}${e.running > 0 ? `; ${e.running === 1 ? "1 session runs" : `${e.running} sessions run`}` : ""}\n    ${safeLine(e.paid)}`)
  return [...(lines.length > 0 ? ["Claude Code also runs on:", ...lines] : []), ...(lines.length > 0 && forNew ? [`New sessions of Claude Code start on "${safeLine(forNew.name)}".`] : [])]
}
