/**
 * node contract/check.ts, from anywhere.
 *
 * Is the contract whole, and does it hold together? No packages; exit code 1 on any failure.
 *
 *  1. Every sample is read by the reader of its message; one named "~unknown…" really holds something unknown, no other does.
 *  2. PROTOCOL.md, ts/frames.ts and fixtures/ name the same messages; a request has a request and an answer.
 *  3. Every kind of thing (every variant of every union) stands in at least one sample.
 *  4. Every row of COVERAGE.md and SAFETY.md stands there once.
 *  5. Every file is there.
 *  6. The messages of §6.11, §10 and §11: feature, "Refusals:", a sample of each refusal, one with unknowns, their Kotlin.
 *     Every sample that tests nothing unknown passes the strict modes, loses nothing in reading and is written again the same.
 *  7. COVERAGE.md names samples that are there. SAFETY.md has rows for every way in, each with where it is kept and its test.
 *  8. A start with less reach, and one held to places, is said in one way only.
 *  9. Sign-ins, limits, what the agents' makers ask. 10. Calls to MCP servers and the agent's own questions.
 * 11. Nothing is left blank: no mark of a choice still to be made, no sample still to be written, no pointer to what isn't there.
 * 12. Every reader says its shape, and a constant is the same number wherever it stands.
 * 13. ts/ and kotlin/ say the same (check-kotlin.ts).
 * 15. Helpers that become isolated sessions: what may be answered, what the record may say, what the setting must admit.
 * 16. The samples agree with what is said of them: digests, orders, what goes with a feature, what an ended session has.
 * 17. What a session set going and waits for: state and numbers agree in every sample, the list's order, what a script can say.
 * 18. The internet only when allowed, disk and memory: every state and way there is, in samples and SAFETY.md.
 *
 * The contract's documents (PROTOCOL.md and the others) may be missing altogether, as beside a copy made for a try: what rests on
 * them is passed over then, and the last lines say so. Some there and others not is a failure.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs"
import { createHash } from "node:crypto"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { registry } from "./ts/frames.ts"
import { newContext, unionNotes } from "./ts/read.ts"
import { FEATURES } from "./ts/connection.ts"
import { shapeOf } from "./ts/read.ts"
import { readMessage, writeMessage } from "./ts/write.ts"
import { compareKotlin } from "./check-kotlin.ts"
import { turnedOutcomes, outsideNeeds } from "./ts/turned.ts"
import { readPlaceName } from "./ts/reach.ts"
import { awaitedKinds, awaitedStates, notCounteds } from "./ts/awaited.ts"
// Every file of ts/, by name: a tree that looks at its imports can read them (13 sees that none is left out).
import * as inAccounts from "./ts/accounts.ts"
import * as inAgentAccounts from "./ts/agent-accounts.ts"
import * as inAwaited from "./ts/awaited.ts"
import * as inBoard from "./ts/board.ts"
import * as inChanges from "./ts/changes.ts"
import * as inChat from "./ts/chat.ts"
import * as inCli from "./ts/cli.ts"
import * as inCommon from "./ts/common.ts"
import * as inConnection from "./ts/connection.ts"
import * as inFiles from "./ts/files.ts"
import * as inFrames from "./ts/frames.ts"
import * as inIsolatedAnswers from "./ts/isolated-answers.ts"
import * as inIsolated from "./ts/isolated.ts"
import * as inReach from "./ts/reach.ts"
import * as inRead from "./ts/read.ts"
import * as inRoom from "./ts/room.ts"
import * as inRunsOn from "./ts/runs-on.ts"
import * as inSchedules from "./ts/schedules.ts"
import * as inSealedWork from "./ts/sealed-work.ts"
import * as inSealed from "./ts/sealed.ts"
import * as inServerModel from "./ts/server-model.ts"
import * as inSessions from "./ts/sessions.ts"
import * as inSetup from "./ts/setup.ts"
import * as inSpeech from "./ts/speech.ts"
import * as inStorage from "./ts/storage.ts"
import * as inToolCalls from "./ts/tool-calls.ts"
import * as inTurned from "./ts/turned.ts"
import * as inWrite from "./ts/write.ts"

export const here = dirname(fileURLToPath(import.meta.url))
const failures: string[] = []
export const fail = (m: string) => failures.push(m)
/** What couldn't be looked at because this folder hasn't got it. */
const passedOver: string[] = []
const documentNames = ["COVERAGE.md", "DECISIONS.md", "DESIGN.md", "LISTS.md", "PROTOCOL.md", "SAFETY.md", "STORAGE.md"]
const haveDocuments = documentNames.some((f) => existsSync(join(here, f)))
/** A document; "" when it isn't there, which 5 reports unless none is. */
export const doc = (f: string): string => (existsSync(join(here, f)) ? readFileSync(join(here, f), "utf8") : "")
/** A failure of what rests on the documents. */
const failDoc = (m: string) => void (haveDocuments && fail(m))
if (!haveDocuments) passedOver.push("PROTOCOL.md and the other documents aren't here: that they name the same messages, refusals and rows (2, 4, 6, 7, 9 to 12, 14) wasn't looked at")

// ---------------------------------------------------------------------------------------------------------------------
// 1. Fixtures.

const fixturesDir = join(here, "fixtures")
export const files = readdirSync(fixturesDir).filter((f) => f.endsWith(".json")).sort()
const covered = new Map<string, Set<string>>() // message name -> roles seen ("one", "request", "answer")
let tolerated = 0
/** `~unknown-words`, `~stopped-unknown-trouble`: a sample of what this version doesn't know. `~device-unknown` is an ordinary refusal. */
function holdsUnknown(file: string): boolean {
  return /~(?:[a-z0-9-]+-)?unknown-|~unknown\.json$/.test(file)
}

for (const file of files) {
  const base = file.slice(0, -".json".length)
  const [stem, variant] = base.split("~") as [string, string | undefined]
  let name = stem
  let role: "one" | "request" | "answer" = "one"
  if (stem.endsWith(".request") && registry[stem.slice(0, -".request".length)]?.kind === "request") {
    name = stem.slice(0, -".request".length)
    role = "request"
  } else if (stem.endsWith(".answer") && registry[stem.slice(0, -".answer".length)]?.kind === "request") {
    name = stem.slice(0, -".answer".length)
    role = "answer"
  }
  const entry = registry[name]
  if (!entry) {
    fail(`fixtures/${file}: no message named "${name}" in ts/frames.ts`)
    continue
  }
  if (entry.kind === "request" && role === "one") {
    fail(`fixtures/${file}: "${name}" is a request; name the file ${name}.request.json or ${name}.answer.json`)
    continue
  }
  let value: unknown
  try {
    value = JSON.parse(readFileSync(join(fixturesDir, file), "utf8"))
  } catch (e) {
    fail(`fixtures/${file}: not JSON: ${(e as Error).message}`)
    continue
  }
  const reader = role === "one" ? entry.read : role === "request" ? entry.request : entry.answer
  const ctx = newContext()
  try {
    reader!(value, "$", ctx)
  } catch (e) {
    fail(`fixtures/${file}: ${(e as Error).message}`)
    continue
  }
  const unknowns = ctx.extras.length + ctx.unknownWords.length + ctx.unknownKinds.length
  if (holdsUnknown(file)) {
    if (unknowns === 0) fail(`fixtures/${file}: named as testing unknowns but nothing unknown was met`)
    else tolerated++
  } else if (unknowns > 0) {
    fail(`fixtures/${file}: unexpected unknowns (name the variant "~unknown-…" if meant): ${[...ctx.extras, ...ctx.unknownWords, ...ctx.unknownKinds].join(", ")}`)
  }
  if (!covered.has(name)) covered.set(name, new Set())
  covered.get(name)!.add(role)
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. PROTOCOL.md ⇄ fixtures ⇄ registry.

export const protocol = doc("PROTOCOL.md")
const named = new Set<string>()
for (const m of protocol.matchAll(/^#{3,4} `([a-z0-9_.]+)`/gm)) named.add(m[1])
for (const n of named) {
  if (!registry[n]) failDoc(`PROTOCOL.md names \`${n}\`, which ts/frames.ts doesn't have`)
  const roles = covered.get(n)
  const want = registry[n]?.kind === "request" ? ["request", "answer"] : ["one"]
  for (const r of want) if (!roles?.has(r)) failDoc(`PROTOCOL.md names \`${n}\` but there is no ${r === "one" ? "" : r + " "}fixture for it`)
}
for (const n of Object.keys(registry)) if (!named.has(n)) failDoc(`ts/frames.ts has "${n}", which PROTOCOL.md doesn't describe under a heading`)
for (const n of covered.keys()) if (!named.has(n)) failDoc(`fixtures for "${n}", which PROTOCOL.md doesn't name`)

// ---------------------------------------------------------------------------------------------------------------------
// 3. Every kind of thing.

for (const u of unionNotes) {
  const missing = u.variants.filter((v) => !u.seen.has(v))
  if (missing.length) fail(`no fixture shows ${u.tag}=${missing.join("|")} (union of ${u.variants.join(", ")})`)
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. The rows.

const rowIds = (file: string): Set<string> => {
  const p = join(here, file)
  if (!existsSync(p)) {
    failDoc(`${file} is missing`)
    return new Set()
  }
  const ids = new Set<string>()
  for (const m of readFileSync(p, "utf8").matchAll(/^\|\s*([A-Z]{1,2}-\d+(?:\.\d+)?)\s*\|/gm)) {
    if (ids.has(m[1])) failDoc(`${file} has the row ${m[1]} twice`)
    ids.add(m[1])
  }
  return ids
}
export const coverageRows = rowIds("COVERAGE.md")
export const safetyRows = rowIds("SAFETY.md")

// ---------------------------------------------------------------------------------------------------------------------
// 5. Everything is there.

for (const f of [...(haveDocuments ? documentNames : []), "package.json", "check-kotlin.ts", "ts/write.ts", "kotlin/nebrio/model/common/Limits.kt", "kotlin/nebrio/model", "ts", "fixtures"]) {
  if (!existsSync(join(here, f))) fail(`missing ${f}`)
}

// ---------------------------------------------------------------------------------------------------------------------
// 6. The messages of §6.11, §10 and §11.

const roleOf = (reg: typeof registry, stem: string): { name: string; role: "one" | "request" | "answer" } => {
  for (const r of ["request", "answer"] as const)
    if (stem.endsWith("." + r) && reg[stem.slice(0, -r.length - 1)]?.kind === "request") return { name: stem.slice(0, -r.length - 1), role: r }
  return { name: stem, role: "one" }
}
const plain = (v: unknown): string => JSON.stringify(v, (_k, x) => (x === undefined ? undefined : x))
function walk(dir: string, ext: string): string[] {
  const all: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) all.push(...walk(p, ext))
    else if (e.name.endsWith(ext)) all.push(p)
  }
  return all
}
const kotlinText = walk(join(here, "kotlin"), ".kt").map((p) => readFileSync(p, "utf8")).join("\n")
const headings = [...protocol.matchAll(/^(#{3,4}) `([a-z0-9_.]+)`(.*)$/gm)]
const sectionOf = (name: string): string => {
  const i = headings.findIndex((h) => h[2] === name)
  if (i < 0) return ""
  const from = headings[i].index!
  const after = protocol.slice(from + headings[i][0].length)
  const end = after.search(/^#{1,4} /m)
  return headings[i][0] + (end < 0 ? after : after.slice(0, end))
}
const fixtureValues = new Map<string, { file: string; value: any }[]>()
for (const file of files) {
  const stem = file.slice(0, -".json".length).split("~")[0]
  if (!fixtureValues.has(stem)) fixtureValues.set(stem, [])
  fixtureValues.get(stem)!.push({ file, value: JSON.parse(readFileSync(join(fixturesDir, file), "utf8")) })
}
const headingAt = (name: string): number => headings.find((h) => h[2] === name)?.index ?? -1
export const partOfProtocol = (from: RegExp, to: RegExp) => protocol.slice(protocol.search(from)).split(to)[0]
const added = new Set([...(partOfProtocol(/^### 6\.11 /m, /^## 7\./m) + protocol.slice(protocol.search(/^## 10\./m))).matchAll(/^#{3,4} `([a-z0-9_.]+)`/gm)].map((m) => m[1]))
export const newNames = Object.keys(registry).filter((n) => added.has(n))
for (const name of newNames) {
  const text = sectionOf(name)
  if (!text) continue // reported in 2
  if (!files.some((f) => f.includes("~unknown") && roleOf(registry, f.split("~")[0]).name === name)) fail(`no "~unknown…" fixture for the new message "${name}"`)
  if (registry[name].kind === "cli") continue // the server's own commands: not on the wire, not in the apps
  const gate = text.match(/Feature: `([a-z_]+)`/)
  if (gate && !(FEATURES as readonly string[]).includes(gate[1])) failDoc(`PROTOCOL.md: \`${name}\` is gated by \`${gate[1]}\`, which isn't a feature`)
  if (!kotlinText.includes(`"${name}"`)) fail(`kotlin: nothing reads or writes "${name}"`)
  if (registry[name].kind === "request") {
    const line = text.match(/^Refusals:(.*)$/m)
    if (!line) {
      failDoc(`PROTOCOL.md: \`${name}\` has no "Refusals:" line (write "Refusals: none of its own." if so)`)
      continue
    }
    const causes = [...line[1].matchAll(/(?:^\s*|,\s*)`([a-z_]+)`/g)].map((m) => m[1])
    const answers = fixtureValues.get(`${name}.answer`) ?? []
    for (const c of causes)
      if (!answers.some((a) => a.value?.refused?.cause === c)) fail(`\`${name}\` may refuse with \`${c}\` but no answer fixture shows it`)
    for (const a of answers)
      if (a.value?.refused && !causes.includes(a.value.refused.cause)) fail(`fixtures/${a.file}: refuses with \`${a.value.refused.cause}\`, not in \`${name}\`'s "Refusals:"`)
  }
}
// Strict modes for every fixture that isn't about the unknown: what an app sends must pass the server's reading, what
// a server sends must pass its own check before sending.
let strict = 0
for (const file of files) {
  if (holdsUnknown(file)) continue
  const stem = file.slice(0, -".json".length).split("~")[0]
  const { name, role } = roleOf(registry, stem)
  const entry = registry[name]
  if (!entry || entry.kind === "cli") continue
  const reader = role === "one" ? entry.read : role === "request" ? entry.request : entry.answer
  const mode = role === "request" ? "request" : "write"
  try {
    reader!(JSON.parse(readFileSync(join(fixturesDir, file), "utf8")), "$", newContext(mode))
    strict++
  } catch (e) {
        fail(`fixtures/${file} in ${mode} mode: ${(e as Error).message}`)
  }
}

// No fixture that is about nothing unknown loses anything in reading: what it holds is all described.
for (const file of files) {
  if (holdsUnknown(file)) continue
  const { name, role } = roleOf(registry, file.slice(0, -5).split("~")[0])
  const e = registry[name]
  const value = JSON.parse(readFileSync(join(fixturesDir, file), "utf8"))
  let read: unknown
  try {
    read = (role === "one" ? e.read : role === "request" ? e.request : e.answer)!(value, "$", newContext())
  } catch {
    continue // reported in 1
  }
  const sorted = (v: any): any => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, sorted(v[k])])) : v)
  if (JSON.stringify(sorted(value)) !== JSON.stringify(sorted(read))) fail(`fixtures/${file}: reading it loses or changes something`)
  // Written by ts/write.ts and read again it is the same.
  try {
    const side = role === "one" ? undefined : role
    if (JSON.stringify(sorted(readMessage(name, writeMessage(name, read, side), side))) !== JSON.stringify(sorted(value))) fail(`fixtures/${file}: written and read again it is another`)
  } catch (err) {
    fail(`fixtures/${file}: ts/write.ts doesn't write it: ${(err as Error).message}`)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// 7. COVERAGE, SAFETY, STORAGE.

const coverageText = doc("COVERAGE.md")
const safetyText = doc("SAFETY.md")
const nsRows = [...safetyText.matchAll(/^\|\s*(NS-\d+)\s*\|(.*)$/gm)]
for (const r of nsRows) {
  const cells = r[2].split("|").map((c) => c.trim())
  if (cells.length < 4 || cells.slice(0, 4).some((c) => !c)) failDoc(`SAFETY.md ${r[1]}: needs the rule, the way in, where it is kept and its test`)
}
const waysIn = ["agent_folder", "owner_program", "stolen_phone", "changing_question", "removed_setter", "lookalike_text", "agent_updater", "other_user"]
for (const w of waysIn.slice(0, 6)) if (!nsRows.some((r) => r[2].includes(`\`${w}\``))) failDoc(`SAFETY.md: no NS row for the way in \`${w}\``)
if (!/^\| CS-33 \|.*notification may also answer/m.test(safetyText)) failDoc(`SAFETY.md: CS-33 doesn't say what a notification may answer`)
export const design = doc("DESIGN.md")
const storage = doc("STORAGE.md")
const section11 = protocol.slice(protocol.search(/^## 11\./m))
if (protocol.search(/^## 11\./m) < 0) failDoc("PROTOCOL.md has no §11")
if (!/^## 10\./m.test(design)) failDoc("DESIGN.md has no §10")
if (!/^### 2\.9 /m.test(storage)) failDoc("STORAGE.md has no §2.9")
// The list in the type, the exported list and the reader's list are one.
const connection = readFileSync(join(here, "ts", "connection.ts"), "utf8")
for (const f of FEATURES as readonly string[]) if (connection.split(`"${f}"`).length - 1 < 3) fail(`ts/connection.ts: "${f}" isn't in the type, the list and the reader alike`)

for (const row of coverageText.matchAll(/^\|\s*([A-Z]-\d+(?:\.\d+)?)\s*\|(.*)$/gm))
  for (const m of row[2].matchAll(/`([a-z_.]+~[a-z0-9-]+)`/g)) if (!files.includes(m[1] + ".json")) failDoc(`COVERAGE.md ${row[1]} names the sample ${m[1]}, which isn't there`)
export const tsRows = [...safetyText.matchAll(/^\|\s*(TS-\d+)\s*\|(.*)$/gm)]
tsRows.forEach((r, i) => {
  if (i && Number(r[1].slice(3)) <= Number(tsRows[i - 1][1].slice(3))) failDoc(`SAFETY.md: ${r[1]} is out of order`)
  const cells = r[2].split("|").map((c) => c.trim())
  if (cells.length < 5 || cells.slice(0, 4).some((c) => !c)) failDoc(`SAFETY.md ${r[1]}: needs the rule, the way in, where it is kept and its test`)
  if (!waysIn.some((w) => cells[1]?.includes(`\`${w}\``))) failDoc(`SAFETY.md ${r[1]}: names none of the ways in`)
})
for (const w of waysIn) if (!tsRows.some((r) => r[2].includes(`\`${w}\``))) failDoc(`SAFETY.md: no TS row for the way in \`${w}\``)
for (const f of ["settings.json", "turned-calls.json", "sealed-line.json", "sealed/<sessionId>.patch", "copies/<sessionId>/", "agent-folders/index.json", "speech/own.json", "older-program.json", "less-reach/<sessionId>/agent/", "less-reach/<sessionId>/door/", "isolated-choices.json", "outgoing/<sessionId>/", "pushing.json", "packages/index.json", "packages/views/<sessionId>/", "isolated-answers.json", "session-providers.json", "setup-notes.json"]) if (!storage.includes(f)) failDoc(`STORAGE.md doesn't name ${f}`)
// ---------------------------------------------------------------------------------------------------------------------
// 8. Less reach, and places.

const readerIn = (reg: typeof registry, file: string) => {
  const { name, role } = roleOf(reg, file.slice(0, -5).split("~")[0])
  const e = reg[name] as (typeof registry)[string] | undefined
  return { role, kind: e?.kind, read: role === "one" ? e?.read : role === "request" ? e?.request : e?.answer }
}
const attempt = (read: () => unknown): string => {
  try {
    return plain(read())
  } catch (e) {
    return `refused: ${(e as Error).message}`
  }
}
// It is said in one way only: everything else is refused, in the start and in a schedule.
let oneWay = 0
for (const file of ["session.start.request~no-internet.json", "schedule.put.request~start-no-internet.json"]) {
  const wrong: [string, (s: any) => void][] = [
    ["\"less\" alone", (s) => delete s.less],
    ["`less` beside an ordinary network", (s) => (s.network = "internet_only")],
    ["nothing taken away", (s) => (s.less = { network: "internet_only", clean: "no" })],
    ["a choice not known", (s) => (s.less.clock = "stopped")],
    ["a word not known", (s) => (s.less.clean = "spotless")],
    ["half a choice", (s) => delete s.less.clean],
  ]
  for (const [what, spoil] of existsSync(join(fixturesDir, file)) ? wrong : []) {
    const value = JSON.parse(readFileSync(join(fixturesDir, file), "utf8"))
    spoil(value.sealed ?? value.what.sealed)
    try {
      readerIn(registry, file).read!(value, "$", newContext("request"))
      fail(`${file} with ${what} is read as a start`)
    } catch {
      oneWay++
    }
  }
}
for (const w of ["name lookups", "maker", "proxy", "connected tool", "own settings", "agent can't start one", "restart", "while it runs"]) if (!tsRows.some((r) => Number(r[1].slice(3)) > 35 && r[2].split("|")[0].toLowerCase().includes(w))) failDoc(`SAFETY.md: no row about less reach, on "${w}"`)

// A word for the image that isn't known is refused with its field, never passed over (PROTOCOL §11.16, SAFETY TS-113).
for (const file of ["session.start.request~no-internet.json", "schedule.put.request~start-no-internet.json"]) {
  const value = JSON.parse(readFileSync(join(fixturesDir, file), "utf8"))
  const at = value.sealed ? "$.sealed.image" : "$.what.sealed.image"
  ;(value.sealed ?? value.what.sealed).image = "mine"
  const said = attempt(() => readerIn(registry, file).read!(value, "$", newContext("request")))
  if (!said.startsWith("refused: ") || !said.includes(at)) fail(`${file} with an unknown image isn't refused at ${at}`)
}
for (const file of files.filter((f) => f.startsWith("isolated_choices.change.request"))) {
  const value = JSON.parse(readFileSync(join(fixturesDir, file), "utf8"))
  if (!value.change?.what?.network) continue
  value.change.what.image = "mine"
  if (!attempt(() => readerIn(registry, file).read!(value, "$", newContext("request"))).includes("change.what.image")) fail(`${file} keeps a preset with an unknown image`)
}

let placesOneWay = 0
for (const file of ["session.start.request~places.json", "schedule.put.request~start-places.json"]) {
  const wrong: [string, (s: any) => void][] = [
    ["\"places\" without any", (s) => delete s.less.places],
    ["\"places\" naming none", (s) => (s.less.places = { lists: [], names: [] })],
    ["places beside the whole internet", (s) => (s.less.network = "internet_only")],
    ["places beside no internet", (s) => (s.less.network = "maker_only")],
    ["a name for many, by itself", (s) => (s.less.places.names = ["*.example.org"])],
    ["an address", (s) => (s.less.places.names = ["192.168.1.20"])],
    ["a name of the home network", (s) => (s.less.places.names = ["printer.local"])],
    ["a choice in places not known", (s) => (s.less.places.until = "noon")],
    ["more minutes than there are", (s) => (s.minutes = 241)],
    ["an end not known", (s) => (s.finish = { kind: "at_dawn" })],
    ["an end after more than an hour", (s) => (s.finish = { kind: "after", minutes: 61 })],
  ]
  for (const [what, spoil] of existsSync(join(fixturesDir, file)) ? wrong : []) {
    const value = JSON.parse(readFileSync(join(fixturesDir, file), "utf8"))
    spoil(value.sealed ?? value.what.sealed)
    if (attempt(() => readerIn(registry, file).read!(value, "$", newContext("request"))).startsWith("refused: ")) placesOneWay++
    else fail(`${file} with ${what} is read as a start`)
  }
}
const nameRead = (name: string, many: boolean) => !attempt(() => readPlaceName(many)(name, "$", newContext("request"))).startsWith("refused: ")
for (const name of ["registry.npmjs.org", "example.org:8443", "xn--bcher-kva.example"]) if (!nameRead(name, false)) fail(`the place ${name} is refused`)
if (!nameRead("*.example.org", true)) fail("*.example.org is refused on a list")
for (const name of ["*", "*.org", "*.*.org", "10.0.0.1", "[::1]", "2130706433", "0x7f.1", "localhost", "nas.home.arpa", "router.lan", "x.internal:22", "Example.org", "example.org.", "example.org/x", "https://example.org", "user@example.org", "a..org", "example.org:0", "example.org:70000", "exаmple.org", "example.org\n"])
  if (nameRead(name, true)) fail(`${JSON.stringify(name)} is read as a place`)

// Which choice is whose: every one a person keeps has a row, and what an agent can't choose is refused by the server.
const widerTable = section11.slice(section11.search(/^\| What makes it wider/m)).split("\n\n")[0]
for (const w of ["sealed_places", "isolated_wider", "home_network", "agentsMay", "agentsMostMinutes", "oldCopiesAfterDays", "agentsNoInternet", "isolatedInternet", "sealed.more_time", "browser", "sealed.work.push", "sealed.kept.discard"]) if (!widerTable.includes(w)) failDoc(`PROTOCOL.md §11.13: the table of who may make it wider has no row with ${w}`)
if (!files.includes("cli.refused~not-yours.json")) fail("no fixture shows an agent's wish refused as not its own to choose")
const rows2 = tsRows.filter((r) => Number(r[1].slice(3)) > 52).map((r) => r[2].split("|")[0].toLowerCase())
for (const w of ["opening", "somewhere private", "one address", "anybody can put", "by number", "wider", "preset", "hook", "remote", "branch name", "text", "packages", "no session can tell", "more time", "finish", "browser", "old copies", "picture", "sign-in", "what it reached", "lock file", "pull request"]) if (!rows2.some((r) => r.includes(w))) failDoc(`SAFETY.md: no row about places and isolated sessions, on "${w}"`)

// ---------------------------------------------------------------------------------------------------------------------
// 9. Sign-ins, limits, what the agents' makers ask.

// No place for a sign-in (DESIGN §10.20, rule 1): no field for one in the types of accounts and of the server's files and memory for them,
// and nothing shaped like one in any fixture of accounts and sign-ins.
const accountsCode = readFileSync(join(here, "ts", "agent-accounts.ts"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
const bodyIn = (file: string, name: string) => {
  const text = readFileSync(join(here, "ts", file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
  const from = text.search(new RegExp(`^export (?:interface|type) ${name}\\b`, "m"))
  const after = from < 0 ? "" : text.slice(from)
  const end = after.slice(1).search(/^export /m)
  return end < 0 ? after : after.slice(0, end + 1)
}
for (const [where, text] of [["agent-accounts.ts", accountsCode], ["AgentFoldersFile", bodyIn("storage.ts", "AgentFoldersFile")], ["SigningInRun", bodyIn("server-model.ts", "SigningInRun")]] as const) {
  if (!text) fail(`${where} isn't there`)
  for (const m of text.matchAll(/\b([a-z][A-Za-z]*)\??:/g)) if (/token|secret|credential|cookie|password|bearer|oauth|refresh|contents?$|hash|mark$/i.test(m[1])) fail(`${where} has a field \`${m[1]}\`: a sign-in could stand there`)
}
for (const f of files.filter((f) => /^(accounts|signin|cli\.accounts)/.test(f))) if (/sk-ant-|Bearer |"eyJ|refresh_token|access_token/.test(readFileSync(join(fixturesDir, f), "utf8"))) fail(`fixtures/${f}: holds something shaped like a sign-in`)
for (const f of files) for (const m of readFileSync(join(fixturesDir, f), "utf8").matchAll(/"whose": "([^"]*)"/g)) if (!m[1].split("@")[0].includes("…")) fail(`fixtures/${f}: \`whose\` isn't half covered`)

// No way round a limit (DESIGN §10.20, rule 6): what is refused at one is shown, and no offer, wall or message about a limit names an account.
const limitParts = ([["Wall", "sessions.ts"], ["WhatNext", "sessions.ts"], ["SessionStop", "sessions.ts"], ["Allowance", "accounts.ts"]] as const).map(([n, f]) => bodyIn(f, n))
if (limitParts.some((p) => !p)) fail("a type of what is said of a limit isn't found")
const limitTypes = limitParts.join("\n")
for (const w of ["accountId", "use_account", "AccountOfSession", "accounts.use"]) if (limitTypes.includes(w)) fail(`what is said of a limit names \`${w}\``)
const atLimit = files.includes("session.restart.answer~at-a-limit.json") ? JSON.parse(readFileSync(join(fixturesDir, "session.restart.answer~at-a-limit.json"), "utf8")) : undefined
if (atLimit && atLimit.refused?.cause !== "forbidden") fail("going on with another account at a limit isn't refused")

// The person is told that what runs inside can use the sign-in, before the first start and at each.
for (const f of ["accounts.signin.answer~isolated-needs-confirmation", "session.start.answer~sign-in-inside", ...["signin.start.answer~isolated-needs-confirmation"].filter((f) => files.includes(f + ".json"))]) {
  if (!files.includes(f + ".json")) continue
  const c = JSON.parse(readFileSync(join(fixturesDir, f + ".json"), "utf8")).refused?.confirmation
  if (!/can use/.test(c?.warning ?? "")) fail(`fixtures/${f}: doesn't say that what runs inside can use the sign-in`)
}
// The Kotlin sends each request under its own name, and knows each feature as one.
const kotlinFrames = walk(join(here, "kotlin"), ".kt").filter((p) => /Frames\d?\.kt$/.test(p)).map((p) => readFileSync(p, "utf8")).join("\n")
const kotlinFeatures = readFileSync(join(here, "kotlin", "nebrio", "model", "connection", "ServerFacts.kt"), "utf8")
for (const [n, e] of Object.entries(registry)) if (e.kind === "request" && !kotlinFrames.includes(`type = "${n}"`)) fail(`kotlin: no request is sent as "${n}"`)
for (const f of FEATURES as readonly string[]) if (!kotlinFeatures.includes(`("${f}")`)) fail(`kotlin: no feature "${f}"`)
// Every rule of DESIGN §10.20 names rows of SAFETY that are there, and is named by one of them.
const termsTable = design.slice(design.search(/^### 10\.20 /m), design.search(/^### 10\.21 /m))
const termsRules = [...termsTable.matchAll(/^\| (\d+)\. .*$/gm)]
if (termsRules.length !== 8) failDoc("DESIGN.md §10.20: its eight rules weren't found")
for (const [row, n] of termsRules) {
  const kept = [...row.matchAll(/TS-\d+/g)].map((m) => m[0])
  if (!kept.length) failDoc(`DESIGN.md §10.20: rule ${n} has no row of SAFETY.md`)
  for (const k of kept) if (!tsRows.some((r) => r[1] === k)) failDoc(`DESIGN.md §10.20 names ${k}, which isn't there`)
  if (!tsRows.some((r) => new RegExp(`DESIGN §10\\.20, rules? [\\d and]*\\b${n}\\b`).test(r[2]))) failDoc(`SAFETY.md: no row names rule ${n} of DESIGN §10.20`)
}
if (!/isn't made by, or connected with, Anthropic or OpenAI/.test(design)) failDoc("DESIGN.md: the sentence that we don't belong to the makers isn't there")
const rows3 = tsRows.filter((r) => Number(r[1].slice(3)) > 85).map((r) => r[2].split("|")[0].toLowerCase())
for (const w of ["folder of its own", "one at a time", "what runs inside can use", "no other through the box", "renews", "to the byte", "read in two ways", "own api key", "limit", "ship them", "makers' own", "terminal"]) if (!rows3.some((r) => r.includes(w))) failDoc(`SAFETY.md: no row about sign-ins and terms, on "${w}"`)
// ---------------------------------------------------------------------------------------------------------------------
// 10. Calls to MCP servers, the agent's own questions.

// Of a call to an MCP server only names: no field anywhere for what it was given or gave back (T-15, TS rows).
const callsCode = readFileSync(join(here, "ts", "tool-calls.ts"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
for (const [where, text] of [["tool-calls.ts", callsCode], ["ToolCallRun", bodyIn("server-model.ts", "ToolCallRun")], ["ToolCallsOfSession", bodyIn("server-model.ts", "ToolCallsOfSession")]] as const) {
  if (!text) fail(`${where} isn't there`)
  for (const m of text.matchAll(/\b([a-z][A-Za-z]*)\??:/g)) if (/arg|input|param|result|output|summary|content|text|url|command|path/i.test(m[1])) fail(`${where} has a field \`${m[1]}\`: what a call was given or gave back could stand there`)
}
const readsCalls = (v: unknown) => attempt(() => registry["session_changed"].read!(v, "$", newContext("write")))
if (files.includes("session_changed~tool-calls.json")) {
  const e = JSON.parse(readFileSync(join(fixturesDir, "session_changed~tool-calls.json"), "utf8"))
  e.session.callsOut = { running: 1, background: 2 }
  if (!readsCalls(e).startsWith("refused: ")) fail("more calls in the background than run are written")
}
// Each call says what can be done with it: one the turn waits for is never offered to be stopped alone.
for (const f of files.filter((f) => f.startsWith("session.tool_calls.answer"))) for (const c of JSON.parse(readFileSync(join(fixturesDir, f), "utf8")).ok?.calls ?? [])
  if (c.where === "turn" && c.canStop) fail(`fixtures/${f}: offers to stop a call the turn waits for`)

// The agent's own questions: each digest is of exactly the words shown, an answer names one that was shown, and neither a preset nor a command carries one.
const shownDigests = new Set<string>()
for (const f of files.filter((f) => /^(isolated_answers_changed|snapshot~change-four)/.test(f))) {
  const e = JSON.parse(readFileSync(join(fixturesDir, f), "utf8"))
  for (const a of e.answers ?? e.isolatedAnswers) for (const q of a.questions) {
    const said = createHash("sha256").update([q.question, q.words, ...(q.choices ?? []).map((c: { id: string; label: string }) => `${c.id}\t${c.label}`)].join("\n")).digest("hex")
    if (said !== q.digest && !f.includes("unknown-words")) fail(`fixtures/${f}: the digest of ${q.question} isn't of its words`)
    shownDigests.add(q.digest)
    if (q.answered?.choice && !q.choices?.some((c: { id: string }) => c.id === q.answered.choice)) fail(`fixtures/${f}: ${q.question} was answered with a choice that isn't there`)
  }
}
for (const f of files.filter((f) => f.startsWith("isolated_answers.give.request"))) if (!shownDigests.has(JSON.parse(readFileSync(join(fixturesDir, f), "utf8")).digest)) fail(`fixtures/${f}: answers words nobody was shown`)
for (const [n, f] of [["PresetWhat", "isolated.ts"], ["SealedStartMore", "reach.ts"], ["SealedLess", "reach.ts"]] as const) if (/answer|trust|welcome/i.test(bodyIn(f, n).replace(/\/\*[\s\S]*?\*\//g, ""))) fail(`${n} carries an answer to the agent's own questions`)
for (const f of files.filter((f) => /answer-in-app|folder-not-trusted/.test(f) && f.startsWith("cli."))) if (JSON.parse(readFileSync(join(fixturesDir, f), "utf8")).exitCode !== 69) fail(`fixtures/${f}: another exit code than PROTOCOL.md §11.10 has`)

// DESIGN §10.20, the last row: no document has the program write what a maker or an organisation decides.
for (const [f, text] of [["PROTOCOL.md", protocol], ["DESIGN.md", design], ["STORAGE.md", storage], ["SAFETY.md", safetyText]] as const)
  for (const line of text.split("\n")) if (/managed-settings|\/etc\/claude-code|administrator's settings|settings only an administrator/i.test(line) && !/\b(never|not|no longer)\b/i.test(line)) fail(`${f}: "${line.slice(0, 100)}…" has the program write what only a maker or an organisation decides`)
if (!/never writes a file in which the agent keeps what its maker or an organisation decided/.test(design)) failDoc("DESIGN.md §10.20: what its last row speaks of isn't there")
// One box for all is gone from the documents, but where they say that it is.
for (const [f, text] of [["DESIGN.md", design], ["STORAGE.md", storage], ["PROTOCOL.md", protocol], ["SAFETY.md", safetyText]] as const) if (/one closed box/i.test(text)) fail(`${f}: still has one box for all isolated sessions`)

const rows4 = tsRows.filter((r) => Number(r[1].slice(3)) > 98).map((r) => r[2].split("|")[0].toLowerCase())
for (const w of ["never breaks a session at work", "stolen phone can bring in nothing", "own updating", "brings something else", "copilot", "holding send", "installer", "home that moved", "diagram", "was given", "always true again soon", "exactly that call", "lookalike", "own questions", "other words", "trust", "schedule", "maker or an organisation", "folder of its own", "its turn", "doesn't know", "commit", "server's start", "repository", "image"]) if (!rows4.some((r) => r.includes(w))) failDoc(`SAFETY.md: no row about tool calls and own questions, on "${w}"`)
// ---------------------------------------------------------------------------------------------------------------------
// 11. Nothing is left blank.

export const documents = (haveDocuments ? documentNames : []).map((f) => [f, doc(f)] as const)
export const codeFiles = [...walk(join(here, "ts"), ".ts"), ...walk(join(here, "kotlin"), ".kt")].map((p) => [p.slice(here.length + 1), readFileSync(p, "utf8")] as const)
const blankMarks: [RegExp, string][] = [
  [/⟨(?!U\+)[^⟩\n]{0,80}/g, "a blank"],
  [/\bCHOOSE\w*|(?<![.\w])Choose\b(?=[<({.;,\]]|\s*=)/g, "a choice still to be made"],
  [/\bB-[a-z]+(?:-[a-z]+)*\b/g, "the name of a blank"],
  [/sample[s]? (?:still )?to be written/gi, "a sample still to be written"],
  [/\b(?:TODO|TBD|FIXME)\b/g, "something left to do"],
  [/`?papers\/|\bNEEDS-\w+|\b(?:BUILD-PLAN|CHOSEN|FACTS|PIECES|SINCE|TERMS|TO-MEASURE)\b|\b[MQ]-\d+\b/g, "a working paper, which isn't here"],
]
for (const [f, text] of [...documents, ...codeFiles, ...files.map((f) => [`fixtures/${f}`, readFileSync(join(fixturesDir, f), "utf8")] as const)])
  for (const [mark, what] of blankMarks) for (const m of text.matchAll(mark)) fail(`${f}: ${what}: "${m[0].slice(0, 60)}"`)
// What a document points to is there: samples, sections, rows.
const sectionsOf = (text: string) => new Set([...text.matchAll(/^#{2,4} (\d+(?:\.\d+)*)\.? /gm)].map((m) => m[1]))
const sections: Record<string, Set<string>> = { PROTOCOL: sectionsOf(protocol), DESIGN: sectionsOf(design), STORAGE: sectionsOf(storage), LISTS: sectionsOf(doc("LISTS.md")) }
let pointers = 0
for (const [f, text] of [...documents, ...codeFiles]) {
  for (const m of text.matchAll(/`([a-z_]+(?:\.[a-z_]+)*~[a-z0-9-]+)`/g)) if (!files.includes(m[1] + ".json")) fail(`${f} names the sample ${m[1]}, which isn't there`)
  for (const m of text.matchAll(/\b(PROTOCOL|DESIGN|STORAGE|LISTS)(?:\.md)?`? §(\d+(?:\.\d+)*)/g)) {
    if (!haveDocuments) continue
    pointers++
    if (!sections[m[1]].has(m[2])) fail(`${f} points to ${m[1]} §${m[2]}, which isn't there`)
  }
  for (const m of text.matchAll(/\b((?:CS|VS|AS|NS|TS)-\d+)\b/g)) if (!new RegExp(`^\\| ${m[1]} \\|`, "m").test(safetyText)) failDoc(`${f} names ${m[1]}, which SAFETY.md doesn't have`)
}
// Own sections, "(§11.5)" in the document itself.
for (const [f, name] of [["PROTOCOL.md", "PROTOCOL"], ["DESIGN.md", "DESIGN"], ["STORAGE.md", "STORAGE"]] as const) {
  const text = doc(f)
  for (const m of text.matchAll(/(?<=[(\s,–])§(\d+(?:\.\d+)*)/g)) {
    const before = text.slice(Math.max(0, m.index - 60), m.index)
    if (/(?:\.md|PROTOCOL|DESIGN|STORAGE|LISTS)(?:`|\s|§[\d.]+|,|and|to|–)*$/.test(before)) continue
    pointers++
    if (!sections[name].has(m[1])) fail(`${f} points to its own §${m[1]}, which isn't there`)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// 12. Shapes and constants.

// Every reader says its shape.
export const limitsMet = new Map<string, string>()
const seenReaders = new Set<unknown>()
const walkReader = (r: any, at: string): void => {
  if (!r || seenReaders.has(r)) return
  seenReaders.add(r)
  const s = shapeOf(r)
  if (!s) return fail(`ts/: the reader at ${at} says no shape`)
  const note = (kind: string, n: number | undefined) => void (n !== undefined && n > 1 && !limitsMet.has(`${kind} ${n}`) && limitsMet.set(`${kind} ${n}`, at))
  if (s.is === "text") note("text", s.max), note("text at least", s.min)
  if (s.is === "whole") note("number", s.max), note("number at least", s.min)
  if (s.is === "list") note("list", s.max)
  if (s.is === "list" || s.is === "map") walkReader(s.item, at + "[]")
  if (s.is === "or_null") walkReader(s.inner, at)
  if (s.is === "object") for (const [k, v] of [...Object.entries(s.req), ...Object.entries(s.opt)]) walkReader(v, `${at}.${k}`)
  if (s.is === "union") for (const [k, v] of Object.entries(s.variants)) walkReader(v, `${at}.${k}`)
  if (s.is === "flag") walkReader(s.yes, at), walkReader(s.no, at)
}
for (const [n, e] of Object.entries(registry)) for (const r of [e.read, e.request, e.answer]) if (r) walkReader(r, n)
// A constant is the same number wherever it stands.
const reckon = (s: string): number => s.replace(/[_L]/g, "").split("*").reduce((a, b) => a * Number(b.trim()), 1)
export const constants = new Map<string, number>()
for (const [f, text] of codeFiles)
  for (const m of text.matchAll(/^\s*(?:export const|(?:private |internal )?const val) ([A-Z][A-Z_]+)(?:: \w+)? = ([\d_L* ]+?)\s*(?:\/\/.*)?$/gm)) {
    if (constants.has(m[1]) && constants.get(m[1]) !== reckon(m[2])) fail(`${f}: ${m[1]} is another number elsewhere`)
    constants.set(m[1], reckon(m[2]))
  }

// ---------------------------------------------------------------------------------------------------------------------
// 13. ts/ and kotlin/ say the same, and list words in one order.

const modules: Record<string, unknown> = {}
const inTs: Record<string, object> = { "accounts.ts": inAccounts, "agent-accounts.ts": inAgentAccounts, "awaited.ts": inAwaited, "board.ts": inBoard, "changes.ts": inChanges, "chat.ts": inChat, "cli.ts": inCli, "common.ts": inCommon, "connection.ts": inConnection, "files.ts": inFiles, "frames.ts": inFrames, "isolated-answers.ts": inIsolatedAnswers, "isolated.ts": inIsolated, "reach.ts": inReach, "read.ts": inRead, "room.ts": inRoom, "runs-on.ts": inRunsOn, "schedules.ts": inSchedules, "sealed-work.ts": inSealedWork, "sealed.ts": inSealed, "server-model.ts": inServerModel, "sessions.ts": inSessions, "setup.ts": inSetup, "speech.ts": inSpeech, "storage.ts": inStorage, "tool-calls.ts": inToolCalls, "turned.ts": inTurned, "write.ts": inWrite }
for (const f of readdirSync(join(here, "ts"))) if (!inTs[f]) fail(`ts/${f} isn't among the imports of check.ts`)
for (const m of Object.values(inTs)) Object.assign(modules, m)
const kotlinSide = compareKotlin(join(here, "kotlin", "nebrio", "model"), registry, modules)
for (const d of kotlinSide.differences) fail(`ts/ and kotlin/ differ: ${d}`)
// Every list of words by the alphabet, "other" last, unless PROTOCOL.md §1.8 gives it another order.
if (!haveDocuments) passedOver.push("PROTOCOL.md isn't here: the orders of words of its §1.8 weren't known, so of the lists that don't go by the alphabet (13) none was held to one")
const ownOrders = [...partOfProtocol(/^### 1\.8 /m, /^---$/m).matchAll(/^\| (`.+?`) \|/gm)].map((m) => [...m[1].matchAll(/`([a-z_]+)`/g)].map((w) => w[1]))
if (ownOrders.length < 5) failDoc("PROTOCOL.md §1.8: the table of lists with an order of their own wasn't found")
let wordLists = 0
for (const [f, text] of codeFiles)
  for (const m of text.matchAll(/(?:\[((?:\s*"[a-z0-9_.]+"\s*,?)+)\s*\]\s*as const)|(?:Known\(((?:\s*"[a-z0-9_.]+"\s*,?)+)\s*\))/g)) {
    const words = [...(m[1] ?? m[2]).matchAll(/"([^"]+)"/g)].map((w) => w[1])
    wordLists++
    const plain = [...words].sort((a, b) => Number(a === "other") - Number(b === "other") || (a < b ? -1 : 1))
    const own = ownOrders.some((o) => words.every((w, i) => o.includes(w) && (i === 0 || o.indexOf(words[i - 1]) < o.indexOf(w))))
    if (plain.join() !== words.join() && !own) failDoc(`${f}: the list "${words.join(", ").slice(0, 90)}" goes neither by the alphabet nor by a line of PROTOCOL.md §1.8`)
  }

// ---------------------------------------------------------------------------------------------------------------------
// 15. Helpers that become isolated sessions (DESIGN §10.30).

const fixture = (f: string) => JSON.parse(readFileSync(join(fixturesDir, f), "utf8"))
let outsideAsks = 0
const visitAll = (v: unknown, visit: (o: Record<string, unknown>) => void): void => {
  if (Array.isArray(v)) return v.forEach((x) => visitAll(x, visit))
  if (!v || typeof v !== "object") return
  visit(v as Record<string, unknown>)
  for (const x of Object.values(v)) visitAll(x, visit)
}
for (const f of files) {
  visitAll(fixture(f), (o) => {
    // Work outside an isolated session: once or not at all, and no yes to what isn't shown whole.
    if (o.kind === "outside" && Array.isArray(o.answers)) {
      outsideAsks++
      if (o.answers.some((a) => a !== "allow_once" && a !== "refuse")) fail(`${f}: an ask to work outside offers ${o.answers.join(", ")}`)
      if (o.whole === false && o.answers.includes("allow_once")) fail(`${f}: a yes is offered to a task that isn't shown whole`)
    }
    // Its go-between isn't there beside it.
    if (Array.isArray(o.helpers) && o.helpers.some((h) => /^isolated: /.test(h?.purpose?.text ?? ""))) fail(`${f}: a go-between is listed as a helper`)
  })
  if (!f.startsWith("cli.isolated.record")) continue
  const r = fixture(f) as { outcome: string; over: boolean; says: string; next?: string }
  if (r.over === (r.next !== undefined)) fail(`${f}: "next" is there exactly when it isn't over`)
  if (r.over === (r.outcome === "still_runs")) fail(`${f}: only "still_runs" isn't over`)
  if (r.next && !/^nebrio isolated (run --ticket [a-km-np-z2-9]{10}|watch \w+)$/.test(r.next)) fail(`${f}: "next" is no command a go-between may run`)
  if (r.next && !r.says.endsWith(r.next)) fail(`${f}: the last line isn't the command to run`)
  if (!r.over && (r.says.split("\n").length > 3 || r.says.split("\n").some((l) => l.length > 200))) fail(`${f}: more than 3 lines of 200 characters while it runs`)
  if (!r.says.startsWith("NEBRIO")) fail(`${f}: doesn't begin with Nebrio's own line`)
  if (r.outcome !== "finished" && /\bFINISHED\b/.test(r.says)) fail(`${f}: says FINISHED of one that is "${r.outcome}"`)
  if (["failed", "out_of_time", "stopped", "nobody_waited"].includes(r.outcome) && !r.says.includes("isn't done")) fail(`${f}: doesn't say that the work isn't done`)
}
if (!outsideAsks) fail("no sample asks to work outside an isolated session")
for (const [f, code] of [["cli.refused~not-your-ticket.json", 77], ["cli.refused~ticket-lapsed.json", 75]] as const) if (!files.includes(f) || fixture(f).exitCode !== code) fail(`${f}: must be there with exit code ${code}`)
const always = protocol.slice(protocol.indexOf("### 11.3 "), protocol.indexOf("### 11.4 "))
const inDesign = design.slice(design.indexOf("### 10.30 "), design.indexOf("## 11. "))
for (const o of turnedOutcomes) if (!always.includes(`| \`${o}\` |`)) failDoc(`PROTOCOL.md §11.3 doesn't explain the outcome "${o}"`)
for (const n of outsideNeeds) if (!always.includes(`\`${n}\``) || !inDesign.includes(n.replace("_", "-"))) failDoc(`the need "${n}" isn't in PROTOCOL §11.3 and DESIGN §10.30`)
// What it can't catch is admitted wherever the setting is explained, and in the words the person says yes to.
const yes = fixture("isolated_note.set.answer~needs-confirmation.json").refused.confirmation
for (const [where, text] of [["PROTOCOL.md §11.3", always], ["DESIGN.md §10.30", inDesign], ["isolated_note.set.answer~needs-confirmation", `${yes.says} ${yes.warning}`]] as const) {
  for (const w of [/does the\s+work itself/, /agents of a\s+workflow/, /skills? that starts?\s+agents/, /switches/]) if (!w.test(text)) (/\.md/.test(where) ? failDoc : fail)(`${where} doesn't admit what "always" can't catch: ${w.source}`)
}
const told = (/^> Nebrio note: on this computer, work[\s\S]*?(?=^[^>])/m.exec(inDesign)?.[0] ?? "").replace(/^> /gm, "").trim().split(/\s+/)
if (told.length < 20 || told.length > 120) failDoc(`DESIGN.md §10.30: the text for the agent has ${told.length} words, at most 120`)
for (const [f, text] of documents) if (f !== "SAFETY.md" && /helpers are let through|lets the helper through/.test(text)) fail(`${f} still lets plain helpers through`)
for (const w of ["\"docker\"", "go-between says", "ticket", "anybody to run for", "doesn't answer", "only reads"]) if (!tsRows.some((r) => Number(r[1].slice(3)) > 125 && r[2].split("|")[0].includes(w))) failDoc(`SAFETY.md: no row about turned helpers, on ${w}`)

// ---------------------------------------------------------------------------------------------------------------------
// 16. The samples agree with what is said of them.

type Sample = Record<string, any>
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex")
// A feature is announced with its part of the snapshot and its setting, and neither comes without it (PROTOCOL §11.17).
const partsOfFeature: Record<string, string[]> = { self_update: ["serverUpdate"], server_log: ["serverLog"], providers: ["providers"], scheduled_messages: ["schedules"], sealed: ["sealedStatus", "sealedLine"], isolated_choices: ["isolatedChoices"], copilot: ["companions"] }
const settingOfFeature: Record<string, string> = { continue_after_signin: "continueAfterSignIn", codex: "withCodex", sealed: "sealed", sealed_less: "agentsNoInternet", isolated_by_itself: "isolatedWorkflows", isolated_internet: "isolatedInternet", isolated_room: "isolatedRoom" }
const standsOn: Record<string, string> = { sealed_less: "sealed", isolated_choices: "sealed_less", isolated_push: "sealed", isolated_kept: "sealed", isolated_browser: "isolated_choices", isolated_by_itself: "sealed", isolated_internet: "sealed_less", isolated_room: "sealed" }
for (const f of files.filter((f) => f.startsWith("snapshot"))) {
  const s: Sample = fixture(f)
  const has = new Set<string>(s.server.features)
  for (const [w, parts] of Object.entries(partsOfFeature)) for (const p of parts) if (has.has(w) !== p in s) fail(`fixtures/${f}: ${has.has(w) ? `announces "${w}" without \`${p}\`` : `has \`${p}\` without announcing "${w}"`}`)
  for (const [w, k] of Object.entries(settingOfFeature)) if (has.has(w) !== k in s.settings && !(w === "isolated_by_itself" && s.settings.isolatedNote !== "always")) fail(`fixtures/${f}: the feature "${w}" and the setting \`${k}\` don't go together`)
  for (const [w, k] of Object.entries(standsOn)) if (has.has(w) && !has.has(k)) fail(`fixtures/${f}: announces "${w}" without "${k}"`)
  if ("isolatedAnswers" in s && !has.has("sealed")) fail(`fixtures/${f}: has \`isolatedAnswers\` without announcing "sealed"`)
}
// The words a yes to trust, or a press in a blocked call's menu, is for are those that were shown.
const trustShown = new Set<string>()
const blockedShown = new Set<string>()
for (const f of files) {
  const o: Sample = fixture(f)
  const t = o.refused?.trust
  if (t) {
    if (o.refused.cause !== "needs_trust") fail(`fixtures/${f}: \`trust\` beside \`${o.refused.cause}\``)
    if (t.digest !== sha256(t.folder + "\n" + t.words)) fail(`fixtures/${f}: the digest isn't of the folder and the words`)
    if (t.words.split("\n").some((l: string) => !l.trim() || /^(\W*\d?\W*)(No, exit|Yes, )|\b(enter|esc) to\b/i.test(l))) fail(`fixtures/${f}: an empty line, a choice or the row of keys stands in the words of trust`)
    trustShown.add(t.digest)
  }
  const m = o.session?.menu
  if (m?.kind === "allow_blocked") {
    if (m.digest !== sha256(m.what + "\n" + m.blockedBy)) fail(`fixtures/${f}: the digest isn't of \`what\` and \`blockedBy\``)
    blockedShown.add(m.digest)
  }
}
for (const f of files) {
  const o: Sample = fixture(f)
  if (typeof o.trust === "object" && o.trust?.questionId && !trustShown.has(o.trust.digest)) fail(`fixtures/${f}: says yes to words of trust nobody was shown`)
  if (o.type === "menu.choose" && o.press?.kind === "allow" && !blockedShown.has(o.press.digest)) fail(`fixtures/${f}: presses under a digest nobody was shown`)
}
const boardPart = (r: Sample) => (r.kind === "waiting" ? 1 : ["running", "under_way", "asks_you"].includes(r.state) ? 0 : 2)
const inOrder = <T>(list: T[], before: (a: T, b: T) => boolean) => list.every((x, i) => i === 0 || before(list[i - 1], x))
for (const f of files) {
  const text = readFileSync(join(fixturesDir, f), "utf8")
  // One sign for a character made visible (DESIGN §6.3).
  if (/[^⟨]U\+[0-9A-F]{4,6}|⟨U\+[0-9A-F]{4,6}(?!⟩|[0-9A-F])/.test(text)) fail(`fixtures/${f}: a hidden character is shown by another sign than ⟨U+202E⟩`)
  const o: Sample = JSON.parse(text)
  if (f.startsWith("terminal.screen") && o.modes?.otherScreen && o.before?.length) fail(`fixtures/${f}: earlier lines beside the other screen, which has none`)
  if (/^sealed\.work\.proposal\.answer/.test(f) && o.ok && o.ok.place.kind !== "can" && o.ok.author) fail(`fixtures/${f}: an author without a place, though it is asked for only then`)
  if (o.refused?.cause === "needs_confirmation" && o.refused.retry !== "no") fail(`fixtures/${f}: asks for a yes and says \`retry\` \`${o.refused.retry}\`: only the yes helps`)
  if (o.refused?.confirmation?.kind === "isolated_signin" && o.to !== "accounts.signin") fail(`fixtures/${f}: \`${o.to}\` can't sign in for isolated sessions`)
  if (/^session\.board\.answer/.test(f) && o.ok && !inOrder<Sample>(o.ok.rows, (a, b) => boardPart(a) < boardPart(b) || (boardPart(a) === boardPart(b) && (a.startedAt ?? a.joinedAt ?? 0) >= (b.startedAt ?? b.joinedAt ?? 0)))) fail(`fixtures/${f}: not at work, waiting, ended, the newest first in each`)
  visitAll(o, (x: Sample) => {
    if (Array.isArray(x.places) && "complete" in x && !inOrder<Sample>(x.places, (a, b) => (a.unusual.length > 0) > (b.unusual.length > 0) || (a.unusual.length > 0 === b.unusual.length > 0 && a.sentBytes >= b.sentBytes))) fail(`fixtures/${f}: what was reached isn't in order: the unusual first, then by how much was sent`)
    if (x.sealed?.overBecause && x.stop) fail(`fixtures/${f}: \`stop\` on an isolated session that has ended (PROTOCOL §11.1)`)
    if (x.overBecause && "moreMinutes" in x) fail(`fixtures/${f}: more time for an isolated session that has ended`)
    if (Array.isArray(x.answers) && Array.isArray(x.ruleOffers) && x.answers.includes("allow_always") && !x.ruleOffers.length) fail(`fixtures/${f}: \`allow_always\` without a rule to offer`)
    if (x.silence?.at && x.openedAt && !f.includes("~another-server-")) fail(`fixtures/${f}: the ask ${x.id} is given up at some time (PROTOCOL §6.4: it waits)`)
    if (x.leftStack === true && !f.includes("~another-server-")) fail(`fixtures/${f}: the ask ${x.id} lost its place (PROTOCOL §6.4)`)
    if (x.waitsSince && x.shortId && x.state?.kind !== "asks_you") fail(`fixtures/${f}: \`waitsSince\` where nothing is asked`)
    if (x.minutesLeft !== undefined && x.endsAt) fail(`fixtures/${f}: its time stands still and runs at once`)
    if (x.place && x.control && x.shortId) {
      if ((x.place === "background_job" || x.place === "outside_terminal") && x.control !== "watches") fail(`fixtures/${f}: \`${x.place}\` can only be watched`)
      if (x.control === "watches" && x.canStop) fail(`fixtures/${f}: a session that is only watched can't be stopped`)
      if (x.place === "own_terminal" && x.control === "types" && !x.canStop) fail(`fixtures/${f}: a session in a terminal of the server's can be stopped`)
      if (x.menu && x.state?.kind !== "asks_you") fail(`fixtures/${f}: a menu is open, and the session doesn't ask`)
      if (x.menu?.kind === "unreadable" && x.menu.showingId !== `unreadable-${x.shortId}`) fail(`fixtures/${f}: a menu that can't be read has another \`showingId\``)
      if (x.stop?.whatNext?.first === "answer" && x.state?.kind !== "asks_you") fail(`fixtures/${f}: to answer first, and nothing is asked`)
    }
  })
}
// Every way a conversation moves has its sentence.
for (const how of ["went_back", "cleared", "moved_agent", "copied", "moved_provider", "moved_account"]) {
  if (!protocol.includes(`| \`${how}\` | `)) failDoc(`PROTOCOL.md §3.5: no sentence for \`${how}\``)
  if (!files.some((f) => fixture(f).refused?.moved?.how === how)) fail(`no refusal \`moved\` shows \`${how}\``)
}

// ---------------------------------------------------------------------------------------------------------------------
// 17. What a session set going and waits for (DESIGN §10.31).
const kindsInOrder: readonly string[] = awaitedKinds
const onlyFor: Record<string, readonly string[]> = { helpers: ["helper", "workflow"], isolated: ["isolated"], watching: ["watch"] }
const notEnded = ["running", "asks_you", "in_line"]
const becauseShown = new Set<string>()
for (const f of files) {
  const o: Sample = fixture(f)
  const unknown = f.includes("~") && f.includes("unknown")
  visitAll(o, (x: Sample) => {
    if (!x.awaited || !x.state || unknown) return
    const kinds: string[] = x.awaited.counted.map((c: Sample) => c.kind)
    if (!inOrder(kinds, (a, b) => kindsInOrder.indexOf(a) < kindsInOrder.indexOf(b))) fail(`fixtures/${f}: \`awaited.counted\` has a kind twice, or not in the order they are named in`)
    if (x.state.kind === "at_rest" && kinds.length) fail(`fixtures/${f}: at rest, and it still waits for something (T-19.1)`)
    const also: string[] = x.awaited.alsoRuns.map((c: Sample) => c.kind)
    if (!inOrder(also, (a, b) => kindsInOrder.indexOf(a) < kindsInOrder.indexOf(b))) fail(`fixtures/${f}: \`awaited.alsoRuns\` has a kind twice, or not in the order they are named in`)
    if (x.awaited.endedBadly > x.awaited.ended) fail(`fixtures/${f}: more ended badly than ended`)
    if (x.state.kind !== "under_way" || x.state.because === "main") return
    if (x.turn) fail(`fixtures/${f}: \`turn\`, though the session's own turn is over (\`because\` is \`${x.state.because}\`)`)
    becauseShown.add(x.state.because)
    if (!kinds.length) return fail(`fixtures/${f}: at work for something it set going, and nothing is counted`)
    const should = Object.keys(onlyFor).find((b) => kinds.every((k) => onlyFor[b].includes(k))) ?? "set_going"
    if (x.state.because !== should) fail(`fixtures/${f}: \`because\` is \`${x.state.because}\` and should be \`${should}\``)
  })
  if (/^cli\.refused/.test(f) && o.cause === "too_many" && o.exitCode !== 75) fail(`fixtures/${f}: \`too_many\` ends with 75`)
  if (/^cli\.refused/.test(f) && o.cause === "no_session" && o.exitCode !== 77) fail(`fixtures/${f}: \`no_session\` ends with 77`)
  if (o.to !== "session.awaited" || !o.ok || unknown) continue
  const things: Sample[] = o.ok.things
  const open = (t: Sample) => notEnded.includes(t.state)
  if (o.ok.total < things.length) fail(`fixtures/${f}: \`total\` is less than what is listed`)
  if (new Set(things.map((t) => t.thingId)).size !== things.length) fail(`fixtures/${f}: one thing stands there twice`)
  if (!inOrder(things, (a, b) => (open(a) !== open(b) ? open(a) : open(a) ? (a.startedAt ?? 0) <= (b.startedAt ?? 0) : (a.endedAt ?? 0) >= (b.endedAt ?? 0)))) fail(`fixtures/${f}: not in the order of PROTOCOL §11.18`)
  for (const t of things) {
    if (open(t) !== (t.counts || t.whyNot !== undefined) || (t.counts && t.whyNot)) fail(`fixtures/${f}: ${t.thingId}: \`whyNot\` stands there exactly for what hasn't ended and doesn't count`)
    if (open(t) === (t.endedAt !== undefined)) fail(`fixtures/${f}: ${t.thingId}: \`endedAt\` stands there exactly for what has ended`)
    if (["helper", "workflow", "isolated"].includes(t.kind) && t.canSay) fail(`fixtures/${f}: ${t.thingId}: nobody says of a ${t.kind} that it doesn't count`)
    if (t.alike && !t.canSay && open(t)) fail(`fixtures/${f}: ${t.thingId}: \`alike\` where nothing can be said`)
    if (t.kind === "agent_program" && t.alike) fail(`fixtures/${f}: ${t.thingId}: an agent program is like no other (DESIGN §10.31)`)
    if ((t.kind === "agent_program") !== (t.program !== undefined)) fail(`fixtures/${f}: ${t.thingId}: \`program\` belongs to agent programs`)
    if (t.under && !things.some((u) => u.thingId === t.under) && o.ok.total === things.length) fail(`fixtures/${f}: ${t.thingId} stands under something that isn't there`)
    if (t.progress && t.progress.done > t.progress.of) fail(`fixtures/${f}: ${t.thingId}: more done than there is`)
  }
}
if (!becauseShown.has("set_going")) fail("no sample shows a session that waits for what its commands started (T-19.1)")
for (const [states, name] of [[awaitedStates, "state"], [notCounteds, "whyNot"], [awaitedKinds, "kind"]] as const)
  for (const w of states) if (!files.some((f) => fixture(f).to === "session.awaited" && fixture(f).ok?.things.some((t: Sample) => t[name] === w))) fail(`no sample of \`session.awaited\` has \`${name}\` \`${w}\``)
for (const word of ["begin", "say", "end"]) if (!protocol.includes(`| \`nebrio work ${word} `)) failDoc(`PROTOCOL.md §11.18: no row for \`nebrio work ${word}\``)

// ---------------------------------------------------------------------------------------------------------------------
// 18. The internet only when allowed; disk and memory (DESIGN §10.32 to §10.34).
const shown: Record<string, Set<string>> = { "container.state": new Set(), overBecause: new Set(), "waiting for": new Set(), waitingFor: new Set(), "stopped why": new Set() }
const see = (what: string, word: unknown) => { if (typeof word === "string") shown[what].add(word) }
for (const f of files) {
  const o: Sample = fixture(f)
  // Who announces `sealed` says whether this computer can, or an app tells the person to update a server that needs no update.
  for (const s of [o.server, o.ok?.server]) if (Array.isArray(s?.features) && s.features.includes("sealed") && !s.can?.sealed) fail(`fixtures/${f}: announces "sealed" without \`can.sealed\``)
  visitAll(o, (x: Sample) => {
    if (x.container?.state) {
      see("container.state", x.container.state)
      if ((x.container.state === "not_answering") !== ("since" in x.container)) fail(`fixtures/${f}: \`since\` belongs to a container program that doesn't answer`)
      if (x.container.state !== "ready" && x.canStart && !f.includes("unknown")) fail(`fixtures/${f}: one can start though the container program isn't ready`)
    }
    see("overBecause", x.sealed?.overBecause)
    if (x.sealed?.overBecause === "gave_way" && x.state?.kind !== "at_rest") fail(`fixtures/${f}: one that gave way stands among those at rest`)
    if (x.waitId && x.state?.kind === "waiting") {
      see("waiting for", x.state.for ?? "place")
      if ((x.state.for === "internet") === "place" in x) fail(`fixtures/${f}: ${x.waitId}: what waits for the internet has no place, and all else has one`)
    }
    if (x.state?.kind === "due") see("waitingFor", x.state.waitingFor)
    if (x.state?.kind === "stopped") see("stopped why", x.state.why)
    if (Array.isArray(x.most) && "near" in x) {
      if (!inOrder<Sample>(x.most, (a, b) => a.bytes >= b.bytes)) fail(`fixtures/${f}: the largest folder isn't first`)
      if (("usedBytes" in x) !== ("countedAt" in x)) fail(`fixtures/${f}: what was counted has its time, and nothing else has`)
      const full = x.disk.kind === "up_to" && x.usedBytes !== undefined ? x.usedBytes / (x.disk.gb * 1024 ** 3) : 0
      if (full >= 0.75 !== x.near) fail(`fixtures/${f}: \`near\` is said from 75 % on (PROTOCOL §11.20)`)
    }
    if (x.memory?.sizes && x.disk?.keptFreeBytes !== undefined && x.disk.freeBytes < x.disk.keptFreeBytes && x.roomForOne) fail(`fixtures/${f}: room for one more below what the computer keeps`)
  })
  // With the switch off nothing that waits in the snapshot is said to begin with more.
  if (o.type === "snapshot" && o.settings.isolatedInternet === false)
    for (const w of o.sealedLine.waiting) if (w.state.for !== "internet" && w.less && w.less.network !== "maker_only") fail(`fixtures/${f}: ${w.waitId} would begin with the internet, and there is none`)
}
for (const [what, words] of Object.entries({
  "container.state": ["ready", "missing", "not_answering"], overBecause: ["finished", "time_up", "nobody_waited", "broke", "room_used_up", "computer_full", "memory_used_up", "gave_way"],
  "waiting for": ["place", "memory", "room", "internet"], waitingFor: ["memory"], "stopped why": ["internet_off"],
})) for (const w of words) if (!shown[what].has(w)) fail(`no sample shows ${what} \`${w}\``)
// The rule that matters most names every way there is to start one, for both agents.
const everyWay = doc("SAFETY.md").match(/^\| TS-153 \|.*$/m)?.[0] ?? ""
for (const w of ["a device", "older app", "command", "an agent", "schedule", "the line", "in place of a sub-agent", "resumed", "restarted", "sent on", "Claude Code", "Codex"]) if (!everyWay.includes(w)) failDoc(`SAFETY.md TS-153 doesn't try: ${w}`)
for (const w of ["internet [on", "room [disk", "more-room", "left [<id>]"]) if (!protocol.includes(`nebrio sealed ${w}`)) failDoc(`PROTOCOL.md §11.10: no row for \`nebrio sealed ${w}\``)
// The app draws its diagrams itself: `mermaid` is what a fence is marked with, and nobody's library is named (DESIGN §10.28).
for (const [f, text] of documents) if (/\bMermaid\b|diagrams?' library/.test(text)) failDoc(`${f} names a library for diagrams; the app draws them itself`)

// ---------------------------------------------------------------------------------------------------------------------

const requests = Object.values(registry).filter((e) => e.kind === "request").length
console.log(`${files.length} samples for ${Object.keys(registry).length} messages (${requests} requests with answers); ${tolerated} hold something unknown; ${strict} pass the strict modes and are written again the same`)
console.log(`${unionNotes.length} unions, every variant shown: ${unionNotes.every((u) => u.variants.every((v) => u.seen.has(v)))}`)
console.log(`${coverageRows.size} rows of COVERAGE.md and ${safetyRows.size} of SAFETY.md; ${limitsMet.size} limits and ${constants.size} constants; ${pointers} pointers to sections followed; ${oneWay + placesOneWay} wrong ways of saying a start refused`)
console.log(`${kotlinSide.compared} readers and messages compared between ts/ and kotlin/ (read as text: nothing here compiles Kotlin); ${wordLists} lists of words in their order`)
for (const p of passedOver) console.log(`passed over: ${p}`)
if (failures.length) {
  console.log(`\n${failures.length} problem(s):`)
  for (const f of failures) console.log(`  - ${f}`)
  process.exitCode = 1
} else console.log("check passed")
