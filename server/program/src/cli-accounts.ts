/**
 * `nebrio accounts …` (PROTOCOL §11.5 and §11.10, SAFETY TS-16): the server's half, then the command's. The accounts are folders of the agents' own
 * and belong to the accounts piece, which knows no asker: who may ask is decided here. A change from inside any agent's session is refused, by the
 * command already and once more by the server, which knows the sessions. `use` and `remove` say first how many sessions run and wait for a yes; with
 * nobody to ask they need `--yes`. Every change reaches every device as `accounts_changed`, from the piece itself.
 *
 * Signing in is the agent's own, unmodified, in the terminal the command was typed in, so it needs one and a person at it: no `--yes` stands for
 * that. The command is told what to run and says when it ended; how it stands is then asked of the agent. Nothing of a sign-in ever passes here.
 */
import type { Accounts } from "../../accounts/src/index.ts"
import type { AccountsReport } from "../../../contract/ts/cli.ts"
import { writeCli, type AccountsOfAgent, type AgentAccount, type IsolatedSignIn, type SharedPart } from "../../codec/src/index.ts"
import type { SignInTerminals } from "../../terminals/src/index.ts"
import { SIGN_IN_LIFE_MS } from "../../terminals/src/numbers.ts"
import type { SignInRequest, SignInTerminal } from "../../terminals/src/signin.ts"
import type { AdminSession } from "../../way-in/src/admin.ts"
import type { CliIo, Ctx } from "./cli-io.ts"
import { askerOf, type KnownProcesses } from "./from-agent.ts"
import { changeKeyEntry, isRunsOn, keyEntry, KEY_ROWS, runKeyCommand, runRunsOn, runsOnWords, type RunsOnPort } from "./cli-runs-on.ts"
import { ACCOUNTS_ANSWER_MS, EXIT, BETWEEN_LOOKS_MS, NO_END } from "./numbers.ts"
import { open, type Answer, type Reach } from "./owner-client.ts"
import type { RefusedCause } from "./refused.ts"
import { ours, safeLine as safe } from "./safe-line.ts"

// ---- the server's half ------------------------------------------------------------------------------------------------------------------

type Said = Record<string, unknown>
type Agent = "claude_code" | "codex"
type AgentAccounts = Accounts["agentAccounts"]
type One = AccountsOfAgent["accounts"][number]

export const FROM_AGENT = "Sign-ins can't be changed from inside an agent's session."
export const SHARED_PARTS: readonly SharedPart[] = ["instructions", "skills", "tool_servers", "settings"]

/** One sign-in as the person's own terminal runs it: the agent's program with its own words, and the one variable that names the folder. */
export interface SignInRun {
  program: string
  args: string[]
  env: Record<string, string>
}
/** The terminal at the other end of a command's connection. */
interface FarTerminal {
  ended: Promise<void>
  run(run: SignInRun): void
  end(): void
}

/**
 * The sign-ins' terminals, but for those begun by a command: their agent runs in the terminal the command was typed in, and nothing of it is seen
 * here, the page to open neither.
 */
export class HereSignIns {
  readonly #terminals: Pick<SignInTerminals, "start">
  readonly #expected = new Map<Agent, { terminal: FarTerminal; is: (req: SignInRequest) => boolean }>()
  readonly #now: () => number

  constructor(terminals: Pick<SignInTerminals, "start">, now: () => number) {
    this.#terminals = terminals
    this.#now = now
  }

  /** The next sign-in of this agent that `is` one of this command's runs there. Returns how to stop waiting for it. */
  expect(agent: Agent, terminal: FarTerminal, is: (req: SignInRequest) => boolean): () => void {
    const e = { terminal, is }
    this.#expected.set(agent, e)
    return () => void (this.#expected.get(agent) === e && this.#expected.delete(agent))
  }

  readonly start = async (req: SignInRequest): Promise<SignInTerminal> => {
    const agent = req.agent as Agent
    const e = this.#expected.get(agent)
    if (!e?.is(req)) return this.#terminals.start(req)
    this.#expected.delete(agent)
    const far = e.terminal
    const startedAt = this.#now()
    far.run({ program: req.program, args: req.args ?? [], env: req.env ?? {} })
    return {
      attemptId: req.attemptId, agent: req.agent, startedAt, endsAt: startedAt + SIGN_IN_LIFE_MS,
      page: () => undefined,
      onPage: () => () => {},
      ended: far.ended.then(() => ({ at: this.#now(), how: "exited" as const })),
      end: () => far.end(),
    }
  }
}

/** What this needs, so that it can be tried without a server. */
export interface AccountsPort {
  accounts: Pick<AgentAccounts, "add" | "list" | "look" | "remove" | "rename" | "setMain" | "signIn" | "stopSignIn" | "use"> & { signings: Pick<AgentAccounts["signings"], "at" | "running"> }
  here: Pick<HereSignIns, "expect">
  known: KnownProcesses
  /** The rest of what Claude Code runs on; undefined: a server without it. */
  runsOn?: RunsOnPort
  now(): number
}

const no = (cause: RefusedCause, says: string, exitCode: 1 | 64 | 77 = 1): Said => ({ ok: false, cause, says, exitCode })
const like = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The piece's refusal in the command's words (`cli.refused`). */
function refusal(r: { refused: string; says: string; field?: string }, doing: string): Said {
  const cause: RefusedCause = r.refused === "gone" ? "not_found" : r.refused === "busy" && doing === "remove" ? "in_use" : r.refused === "invalid" && r.field === "name" ? "usage" : "other"
  return no(cause, r.says, cause === "usage" ? 64 : 1)
}

const CHANGES = new Set(["add", "main", "remove", "rename", "sign_in", "use"])

/** Sign-ins whose agent runs in the terminal at the other end of this connection: called when it says that the agent ended. */
const over = new WeakMap<AdminSession, () => void>()
/** `accounts_signin_over`, on the connection the sign-in was begun on. */
export function signInOver(session: AdminSession | undefined): Said {
  const end = session && over.get(session)
  end?.()
  return { ok: end !== undefined, heard: true, ...(end ? {} : { says: "No sign-in runs on this connection." }) }
}

/** The answer, or null when it comes later by itself (a sign-in). */
export async function runAccountsCommand(p: AccountsPort, cmd: Said, session?: AdminSession): Promise<Said | null> {
  const doing = String(cmd.do ?? "list")
  const agent = cmd.agent === "claude_code" || cmd.agent === "codex" ? cmd.agent : undefined
  const list = (): AccountsOfAgent[] => p.accounts.list()
  const runsOn = (): Pick<AccountsReport, "runsOn"> => {
    const all = agent === "codex" ? undefined : p.runsOn?.list()
    return all ? { runsOn: all } : {}
  }
  const report = (more: Said = {}): Said => ({ ok: true, report: { at: p.now(), accounts: list().filter((a) => agent === undefined || a.agent === agent), ...runsOn() }, ...more })
  if (doing === "list") {
    // As when the page is opened: the agents are asked how they stand, at most every ten seconds.
    await p.accounts.look(agent).catch(() => {})
    return report()
  }
  if (!CHANGES.has(doing) && !(p.runsOn && isRunsOn(doing))) return no("usage", "An account can be added, signed in, used, renamed, made the main one or removed: nebrio accounts add|sign-in|use|rename|main|remove", 64)
  if (askerOf(p.known, cmd).kind !== "computer") return no("from_an_agent", FROM_AGENT, 77)

  if (p.runsOn && isRunsOn(doing)) return runRunsOn(p.runsOn, doing, cmd)
  const name = typeof cmd.name === "string" ? cmd.name.trim() : ""
  const all = list()
  const withKey = p.runsOn && name !== "" && agent !== "codex" && doing !== "add" ? keyEntry(p.runsOn, name) : undefined
  if (withKey && agent === undefined && all.some((a) => a.agent === "codex" && a.accounts.some((k) => like(k.name, name)))) return no("usage", `Codex has an account "${name}" too. Add --agent claude or --agent codex.`, 64)
  if (withKey) return changeKeyEntry(p.runsOn!, doing, withKey, cmd)
  if (doing === "add") {
    if (!name) return no("usage", "The new account needs a name.", 64)
    const shares = Array.isArray(cmd.share) ? cmd.share : []
    if (!shares.every((s): s is SharedPart => SHARED_PARTS.includes(s as SharedPart))) return no("usage", "It can share instructions, skills, tool-servers and settings.", 64)
    const of = agent ?? "claude_code"
    if (!all.some((a) => a.agent === of)) return no("other", "That agent isn't in use on this server.")
    return signInAtTerminal(p, of, session, name, async () => {
      const r = await p.accounts.add({ agent: of, name, shares })
      return "ok" in r ? { place: { kind: "account", accountId: r.ok.accountId }, answer: null } : { answer: refusal(r, doing) }
    }, "add", (req) => folderIn(req) !== undefined && !all.some((a) => a.accounts.some((k) => k.folder === folderIn(req))))
  }
  if (doing === "sign_in" && cmd.isolated === true) {
    const of = agent ?? "claude_code"
    return signInAtTerminal(p, of, session, "", () => signInAt(p, of, { kind: "isolated" }, cmd.yes, ""), "sign_in", (req) => folderIn(req) === undefined)
  }

  // Which one: by its name, among this agent's, or among all of them where only one agent has that name.
  let of: AccountsOfAgent | undefined
  let one: One | undefined
  if (name === "") {
    if (doing !== "use" && doing !== "sign_in") return no("usage", "No account was named. `nebrio accounts` lists them.", 64)
    of = all.find((a) => a.agent === (agent ?? "claude_code"))
    // `use` without a name goes back to the main one; `sign-in` without one is for the one in use.
    one = of?.accounts.find((k) => (doing === "use" ? k.main : k.inUse))
    if (!of || !one) return no("not_found", "That agent has no accounts on this server.")
  } else {
    const has = all.filter((a) => agent === undefined || a.agent === agent).flatMap((a) => {
      const k = a.accounts.find((x) => x.name === name) ?? a.accounts.find((x) => like(x.name, name))
      return k ? [{ a, k }] : []
    })
    if (has.length === 0) return no("not_found", `There is no account "${name}".`)
    if (has.length > 1) return no("usage", `Both agents have an account "${name}". Add --agent claude or --agent codex.`, 64)
    of = has[0]!.a
    one = has[0]!.k
  }
  const at = { agent: of.agent as Agent, accountId: one.accountId }
  // What the person was asked about is what is done: the list they saw, not one that changed meanwhile.
  const basedOn = typeof cmd.basedOn === "string" ? cmd.basedOn : of.revision
  switch (doing) {
    case "sign_in":
      return signInAtTerminal(p, at.agent, session, one.name, () => signInAt(p, at.agent, { kind: "account", accountId: at.accountId }, cmd.yes, one!.name), doing, (req) => folderIn(req) === undefined || folderIn(req) === one!.folder)
    case "rename": {
      const to = typeof cmd.to === "string" ? cmd.to.trim() : ""
      if (!to) return no("usage", "The new name is missing: it stands behind the old one.", 64)
      const r = await p.accounts.rename({ ...at, name: to })
      return "ok" in r ? report({ did: "rename", of: of.agent, name: to, already: r.ok.already }) : refusal(r, doing)
    }
    case "main": {
      const r = await p.accounts.setMain(at)
      return "ok" in r ? report({ did: "main", of: of.agent, name: one.name, already: r.ok.already }) : refusal(r, doing)
    }
    default: {
      const r = doing === "use" ? await p.accounts.use({ ...at, basedOn }, yesTo(cmd.yes)) : await p.accounts.remove(at, yesTo(cmd.yes))
      if ("refused" in r) return refusal(r, doing)
      if ("ask" in r) return { ok: true, ask: { says: r.ask.says, ...(r.ask.warning ? { warning: r.ask.warning } : {}) }, running: all.find((a) => a.agent === at.agent)!.accounts.reduce((n, a) => n + a.running, 0), basedOn, name: one.name }
      return report({ did: doing, of: of.agent, name: one.name, already: r.ok.already, ...(doing === "remove" ? { folder: one.folder } : {}), ...("running" in r.ok ? { running: r.ok.running } : {}) })
    }
  }
}

type Place = { kind: "account"; accountId: string } | { kind: "isolated" }
/** `place`: one has begun there. Else the answer to give now. */
type Begun = { place?: Place; answer: Said | null }
/** The account's folder a sign-in was given; undefined: the agent's usual one, or the isolated sessions'. */
const folderIn = (req: SignInRequest): string | undefined => req.env?.CLAUDE_CONFIG_DIR ?? req.env?.CODEX_HOME

type Question = { kind: string; says: string; warning?: string }
/** `yes`: true, or the kind of the one question that was answered. What isn't answered is handed back, to be asked. */
const yesTo = (yes: unknown) => (q: Question): Question | undefined => (yes === true || yes === q.kind ? undefined : q)

async function signInAt(p: AccountsPort, agent: Agent, where: Place, yes: unknown, name: string): Promise<Begun> {
  // Signing in is the person's alone: `--yes` stands for none of its questions.
  const r = await p.accounts.signIn({ agent, where }, yesTo(yes === true ? undefined : yes))
  if ("ok" in r) return { place: where, answer: null }
  if ("ask" in r) return { answer: { ok: true, ask: { kind: r.ask.kind, says: r.ask.says, ...(r.ask.warning ? { warning: r.ask.warning } : {}) }, name } }
  return { answer: refusal(r, "sign_in") }
}

/** Begins one whose agent runs at the other end of the connection. Told at once what to run, and once more how it stands at the end. */
async function signInAtTerminal(p: AccountsPort, agent: Agent, session: AdminSession | undefined, name: string, begin: () => Promise<Begun>, did: string, is: (req: SignInRequest) => boolean): Promise<Said | null> {
  if (!session) return no("other", "That needs a connection that stays.")
  const elsewhere = no("other", "It is being signed in to already, in the app or in another terminal. Finish that, or stop it.")
  if (p.accounts.signings.running(agent)) return elsewhere
  let ended!: () => void
  const terminal = {
    ended: new Promise<void>((r) => (ended = r)),
    run: (run: { program: string; args: string[]; env: Record<string, string> }) => session.send({ ok: true, run }),
    end: () => {
      ended()
      session.send({ ok: true, end: true })
    },
  }
  over.set(session, ended)
  session.onClose(ended)
  // One that ran already for this very place is given back instead of a new one: it isn't this terminal's.
  let here = false
  // Nor is one that was stopped before its terminal was there, whose start comes only now: it asks for the same place, and would take this one's.
  const runsNow = (req: SignInRequest): boolean => p.accounts.signings.running(agent)?.attemptId === req.attemptId
  const waits = p.here.expect(agent, terminal, (req) => is(req) && runsNow(req) && (here = true))
  const { place, answer } = await begin()
  type SignInStep = { kind: string; says?: string; why?: string }
  const stepOf = (at: Place): SignInStep | undefined => p.accounts.signings.at(agent, at)?.step as SignInStep | undefined
  // The agent's settings are looked at once more before it runs: until then it is only about to begin.
  while (place && !here && stepOf(place)?.kind === "starting") await new Promise((r) => setTimeout(r, BETWEEN_LOOKS_MS))
  waits()
  if (!place || (!here && stepOf(place)?.kind !== "failed")) {
    over.delete(session)
    return answer ?? elsewhere
  }
  const where = place
  void (async () => {
    let last: SignInStep | undefined
    for (;;) {
      const step = stepOf(where)
      if (step) last = step
      if (!step || step.kind === "done" || step.kind === "failed") break
      await new Promise((r) => setTimeout(r, BETWEEN_LOOKS_MS))
    }
    over.delete(session)
    if (last?.kind === "done") {
      const of = p.accounts.list().find((a) => a.agent === agent)
      const now = where.kind === "isolated" ? (of?.isolated as { whose?: string } | undefined) : of?.accounts.find((a) => a.accountId === where.accountId)
      session.send({ ok: true, over: true, did, of: agent, ...(where.kind === "isolated" ? { isolated: true } : { name }), ...(now?.whose ? { whose: now.whose } : {}) })
    } else {
      const why = last?.says ?? (last?.why === "timed_out" ? "Signing in took too long and was ended." : last?.why === "stopped" ? "Signing in was stopped." : "It ended before it was signed in.")
      session.send({ ...no("other", did === "add" ? `${why} "${name}" is on the list; \`nebrio accounts sign-in\` tries again.` : why), over: true })
    }
    session.end()
  })()
  return null
}

// ---- the command's half -----------------------------------------------------------------------------------------------------------------

/** Safe to print. An address the server shortened already ("p…n@orchard.example") stays readable: it says whose an account is, no more. */
const AT = "\u{f8f0}"
const safeLine = (text: string): string => safe(text.replaceAll(AT, "").replace(/(^|[\s(])(\S?…\S?)@(?=[\w.-]+)/g, (_all, before: string, short: string) => before + short + AT)).replaceAll(AT, "@")

const AGENTS: Record<string, string> = { claude: "claude_code", claude_code: "claude_code", codex: "codex" }
const AGENT_NAMES: Record<string, string> = { claude_code: "Claude Code", codex: "Codex" }
const agentName = (a: unknown): string => AGENT_NAMES[String(a)] ?? safeLine(String(a))
/** How many words each takes after its own. */
const WORDS: Record<string, [least: number, most: number, how: string]> = {
  add: [1, 1, "nebrio accounts add <name> [--share instructions,skills,tool-servers,settings|none]"],
  main: [1, 1, "nebrio accounts main <name>"],
  remove: [1, 1, "nebrio accounts remove <name>"],
  rename: [2, 2, "nebrio accounts rename <name> <new name>"],
  "sign-in": [0, 1, "nebrio accounts sign-in [<name>|--isolated]"],
  use: [0, 1, "nebrio accounts use [<name>]"],
}
/** What an added account can share with the usual one, as the command and as the contract call it, and the question for each. */
const PARTS: readonly [word: string, part: SharedPart, asks: string][] = [
  ["instructions", "instructions", "your instructions (it reads the same file)"],
  ["skills", "skills", "your skills, commands and sub-agents (links to the same ones)"],
  ["tool-servers", "tool_servers", "your MCP servers (copied once, without anything secret)"],
  ["settings", "settings", "your settings (copied once, without anything secret)"],
]

export async function runAccounts(c: Ctx): Promise<number> {
  const { io, said } = c
  const no = (cause: RefusedCause, says: string, exitCode: number): number => c.no(exitCode, says, cause)
  const [sub, ...words] = said.words.slice(1)
  const f = { agent: said.value("--agent"), share: said.value("--share"), isolated: said.has("--isolated") }
  const agent = f.agent === undefined ? undefined : AGENTS[f.agent.toLowerCase()]
  if (f.agent !== undefined && !agent) return no("usage", "--agent is followed by claude or codex.", EXIT.usage)
  const byKey = (sub === "add" && said.value("--as") !== undefined) || (sub !== undefined && Object.hasOwn(KEY_ROWS, sub))
  const rows = byKey && sub !== "add" ? KEY_ROWS : WORDS
  const row = sub === undefined ? undefined : Object.hasOwn(rows, sub) ? rows[sub] : null
  if (row === null) return no("usage", `'${safeLine(sub!)}' isn't one of these: add, change, sign-in, try, use, rename, main, move, remove, services. See \`nebrio help accounts\`.`, EXIT.usage)

  const from = await c.from()
  if (row && sub !== "services" && from.agent !== undefined) return no("from_an_agent", FROM_AGENT, EXIT.notYours)
  if (row && (words.length < row[0] || words.length > row[1] || words.some((w) => w.trim() === ""))) {
    return no("usage", `The line for this is: ${row[2]}${words.length > row[1] ? ". A name of several words goes in quotes" : ""}.`, EXIT.usage)
  }
  if (f.share !== undefined && sub !== "add") return no("usage", "--share is only for `nebrio accounts add`.", EXIT.usage)
  const ofKeys = ["--address", "--as", "--key", "--key-from-stdin", "--model", "--small-model"] as const
  const stray = ofKeys.find((o) => said.has(o) && !(byKey && (sub === "change" ? o !== "--as" : sub === "add" && o !== "--key")))
  if (stray) return no("usage", `${stray} isn't for this. \`nebrio help accounts\` says what is.`, EXIT.usage)
  if (byKey && (f.share !== undefined || agent === "codex")) return no("usage", f.share !== undefined ? "--share is for a subscription, which has a folder of its own." : "Only Claude Code runs on something else than a subscription.", EXIT.usage)
  if (f.isolated && (sub !== "sign-in" || words.length > 0)) return no("usage", "--isolated stands alone: nebrio accounts sign-in --isolated", EXIT.usage)

  const cmd = (more: Record<string, unknown>): Record<string, unknown> => ({
    cmd: "accounts", do: sub === "sign-in" ? "sign_in" : (sub ?? "list"), ...(agent ? { agent } : {}), ...(words[0] !== undefined ? { name: words[0] } : {}), ...(words[1] !== undefined ? { to: words[1] } : {}), ...from, ...more,
  })
  const tell = (more: Record<string, unknown>): Promise<Answer | number> => c.owner(cmd(more), { ms: ACCOUNTS_ANSWER_MS })
  if (byKey) return runKeyCommand(c, sub!, words, (more) => c.owner({ cmd: "accounts", ...from, ...more }, { ms: ACCOUNTS_ANSWER_MS }))
  // `--yes` stands for no question here but whether to go on: a sign-in is the person's alone.
  const somebody = io.tty && io.ask !== undefined && !c.json && !said.has("--no-input")

  if (sub === "add" || sub === "sign-in") {
    let share: string[] | undefined
    if (f.share !== undefined) {
      const said = f.share.split(",").map((s) => s.trim().toLowerCase()).filter((s) => s !== "")
      const parts = said.map((s) => PARTS.find(([w, p]) => w === s || p === s)?.[1])
      if (said.length === 0 || (said.includes("none") ? said.length > 1 : parts.some((x) => x === undefined))) return no("usage", "--share takes one or more of instructions, skills, tool-servers and settings, with commas between, or none.", EXIT.usage)
      share = said.includes("none") ? [] : (parts as string[])
    }
    if (!somebody || !io.runHere) return no("usage", `${sub === "add" ? "Adding an account" : "Signing in"} runs the agent's own sign-in here, so it needs a terminal and somebody at it. It can also be done in the app.`, EXIT.usage)
    if (sub === "add" && share === undefined) {
      share = []
      io.out("The new account has a folder of its own. What of yours should it have too?\n")
      for (const [, part, asks] of PARTS) if (await io.ask!(`  Share ${asks}? [y/N] `)) share.push(part)
    }
    let yes: string | undefined
    for (;;) {
      const got = await runSignIn(cmd({ ...(share ? { share } : {}), ...(f.isolated ? { isolated: true } : {}), ...(yes ? { yes } : {}) }), io.runHere, c.lies.commandSocket)
      if (got.kind !== "answer") return c.unreachable(got)
      const r = got.answer
      if (r.ok === false) return no(r.cause as RefusedCause, String(r.says ?? "The server said no."), typeof r.exitCode === "number" ? r.exitCode : EXIT.failed)
      const q = r.ask as { kind: string; says: string; warning?: string } | undefined
      if (!q) {
        io.out(ours(safeLine(r.isolated ? `${agentName(r.of)} is signed in for isolated sessions${r.whose ? `, as ${String(r.whose)}` : ""}.` : `${agentName(r.of)} is signed in to "${String(r.name)}"${r.whose ? ` as ${String(r.whose)}` : ""}.${sub === "add" ? ` New sessions start with it after: nebrio accounts use "${String(r.name)}"` : ""}`)))
        return EXIT.ok
      }
      // Each question once: another one after a yes is a server that doesn't take it.
      if (yes === q.kind) return no("other", "The server asked the same again; nothing was changed.", EXIT.failed)
      if (!(await io.ask!(`${safeLine(q.says)}${q.warning ? `\n${safeLine(q.warning)}` : ""}\nSign in now? [y/N] `))) return no("needs_yes", "Everything is as it was.", EXIT.usage)
      yes = q.kind
    }
  }

  let a = await tell({ yes: c.yes })
  if (typeof a === "number") return a
  if (a.ask) {
    const q = a.ask as { says: string; warning?: string }
    const n = Number(a.running ?? 0)
    const running = n === 0 ? "No session is running." : n === 1 ? "1 session is running." : `${n} sessions are running.`
    if (!somebody) return no("needs_yes", `${running} ${q.warning ? `${q.warning} ` : ""}Add --yes to ${sub === "use" ? "switch" : "remove it"}.`, EXIT.usage)
    if (!(await io.ask!(`${safeLine(`${q.says} ${running}`)}${q.warning ? `\n${safeLine(q.warning)}` : ""}\n${sub === "use" ? "Switch" : "Remove it"}? [y/N] `))) return no("needs_yes", "Everything is as it was.", EXIT.usage)
    a = await tell({ yes: true, basedOn: a.basedOn })
    if (typeof a === "number") return a
  }
  const report = a.report as AccountsReport | undefined
  if (c.json && report) {
    io.out(`${writeCli("cli.accounts", report).trimEnd()}\n`)
    return EXIT.ok
  }
  if (a.did !== undefined) io.out(ours(safeLine(didWords(a))))
  else if (report) io.out(accountsWords(report))
  return EXIT.ok
}

/** One go: what the server says before anything ran, or how it stands after the agent ended here. Or no server. */
async function runSignIn(cmd: Record<string, unknown>, runHere: NonNullable<CliIo["runHere"]>, commandSocket: string): Promise<Reach> {
  const answer = (a: Answer): Reach => ({ kind: "answer", answer: a })
  const conv = await open(commandSocket)
  if ("kind" in conv) return conv
  let running: ReturnType<typeof runHere> | undefined
  try {
    conv.send(cmd)
    for (;;) {
      const l = await conv.next(NO_END)
      if (!l) {
        running?.end()
        await running?.ended
        return answer({ ok: false, cause: "other", exitCode: EXIT.failed, says: running ? "The server went away meanwhile. `nebrio accounts` says how it stands once it runs again." : "The server didn't answer." })
      }
      if (l.run) {
        running = runHere(l.run as SignInRun)
        void running.ended.then(() => conv.send({ cmd: "accounts_signin_over" }))
      } else if (l.end) running?.end()
      else if (l.heard) continue
      else {
        // The terminal is the agent's until it has ended.
        await running?.ended
        return answer(l)
      }
    }
  } finally {
    conv.close()
  }
}

function didWords(a: Answer): string {
  const name = `"${String(a.name)}"`
  switch (a.did) {
    case "use": {
      if (a.already) return `${agentName(a.of)} starts new sessions with ${name} already.`
      const n = Number(a.running ?? 0)
      return `${agentName(a.of)} starts new sessions with ${name} from now on.${n > 0 ? ` ${n === 1 ? "1 session runs with another account and stays" : `${n} sessions run with other accounts and stay`} there until restarted.` : ""}`
    }
    case "rename":
      return `It is called ${name} now.`
    case "main":
      return a.already ? `${name} is the main one already.` : `${name} is the main one now.`
    default:
      if (a.keyGone && !a.already) return `${name} is removed from the list, and its key is deleted. Sessions on it stop until you choose something else for them.`
      return a.already ? `${name} was removed already.` : `${name} is removed from the list. Its folder stays, with its conversations${typeof a.folder === "string" ? `: ${a.folder}` : "."}`
  }
}

const STATE: Record<string, string> = { ended: "its sign-in ended", not_known: "not known", not_made: "nobody has signed in for them yet", signed_in: "signed in", signed_out: "signed out" }
const day = (at: number): string => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
const SHARE_WORDS: Record<string, string> = Object.fromEntries(PARTS.map(([w, p]) => [p, w]))

/** The accounts for people: the main one and the one in use marked, how each stands and where its folder is. */
export function accountsWords(r: AccountsReport): string {
  const out: string[] = []
  if (r.accounts.length === 0) out.push("No agent is in use on this server.")
  for (const a of r.accounts) {
    out.push(`${agentName(a.agent)}:`)
    const stands = (k: Pick<AgentAccount, "endsAt" | "plan" | "says" | "signingIn" | "whose"> & { state: AgentAccount["state"] | IsolatedSignIn["state"] }): string =>
      [STATE[k.state as string] ?? "not known", ...(k.endsAt !== undefined ? [`until ${day(k.endsAt)}`] : []), ...(k.signingIn && !["done", "failed"].includes((k.signingIn.step as { kind: string }).kind) ? ["being signed in to now"] : []), ...(k.whose ? [safeLine(k.whose)] : []), ...(k.plan ? [safeLine(k.plan)] : []), ...(k.says ? [safeLine(k.says)] : [])].join(", ")
    for (const k of a.accounts) {
      const marks = [...(k.main ? ["main"] : []), ...(k.inUse ? ["in use"] : [])]
      out.push(`  ${safeLine(k.name)}${marks.length > 0 ? ` (${marks.join(", ")})` : ""}  ${stands(k)}${k.running > 0 ? `; ${k.running === 1 ? "1 session runs" : `${k.running} sessions run`}` : ""}`)
      out.push(`    ${safeLine(k.folder)}${k.shares.length > 0 ? `  shares ${k.shares.map((s) => SHARE_WORDS[s.part as string] ?? safeLine(String(s.part))).join(", ")}` : ""}`)
      // Names alone: what carries a key stays out of the new folder, and the person is to know of it.
      const left = k.shares.flatMap((s) => s.leftOut ?? [])
      if (left.length > 0) out.push(`    left out: ${left.map(safeLine).join(", ")}`)
    }
    if (a.isolated) out.push(`  Isolated sessions sign in by themselves: ${stands(a.isolated)}${a.isolated.state === "signed_in" ? "" : ". Sign in with: nebrio accounts sign-in --isolated"}`)
    const can = a.canAdd as { possible: boolean; says?: string }
    if (!can.possible) out.push(`  No account can be added or chosen now. ${safeLine(can.says ?? "")}`.trimEnd())
  }
  if (r.runsOn) out.push(...runsOnWords(r.runsOn))
  return `${out.join("\n")}\n`
}
