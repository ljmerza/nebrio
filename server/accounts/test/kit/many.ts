/** Several accounts in the made-up computer: a sign-in for each folder with a marked word in it, and stand-ins for Codex's own commands and the isolated sessions' box. */
import fs from "node:fs"
import path from "node:path"
import type { AccountAgent, Answer, FolderEnv, IsolatedBox } from "../../src/ports.ts"
import { covered } from "../../src/agent-accounts/claude.ts"
import { boxVolume } from "../../../storage/src/index.ts"
import { COMPUTER, type FakeApp, STANDIN, makeWorld, until, type Frame, type World, type WorldOptions } from "./world.ts"

export const PEOPLE = { homecode0001: { email: "priya@orchard.example", plan: "max" }, workcode0001: { email: "pascha@choir.example", plan: "team" } }

/** What `/usage` shows, for a look-up that is to read something. */
export const USAGE = { session: { pct: 3, resets: "3pm (UTC)" }, week: { pct: 12, resets: "3pm (UTC)" } }

export function manyWorld(standin: Record<string, unknown> = {}, more: Partial<WorldOptions> = {}, home = true): Promise<World> {
  return makeWorld({ settings: { sealed: true, withCodex: true }, ...more, standin: { perFolder: true, people: PEOPLE, ...standin }, before: (configDir) => home && putSignIn(configDir, PEOPLE.homecode0001, "MARKED-home-0123456789abcdef") })
}

/** Somebody at the computer signs in in a folder. */
export function putSignIn(dir: string, who: { email: string; plan: string }, word = `MARKED-${Math.random().toString(36).slice(2)}-by-hand`): void {
  fs.writeFileSync(path.join(dir, ".credentials.json"), JSON.stringify({ word, ...who }), { mode: 0o600 })
}
export const signOutThere = (dir: string): void => fs.rmSync(path.join(dir, ".credentials.json"), { force: true })

export const claude = (w: World, app = w.app): Frame => (app.picture.accounts ?? []).find((a: Frame) => a.agent === "claude_code")
export const named = (w: World, name: string, app = w.app): Frame => claude(w, app)?.accounts.find((a: Frame) => a.name === name)

/** The page's code goes from the person's hands to the terminal, as every key does. */
export async function finish(w: World, attemptId: string, code = "workcode0001"): Promise<void> {
  const step = (): Frame | undefined => [...(claude(w)?.accounts ?? []), claude(w)?.isolated].find((a: Frame) => a?.signingIn?.attemptId === attemptId)?.signingIn.step
  await until(() => step()?.page !== undefined, 15_000, () => `the page (${JSON.stringify(step())})`)
  await w.typeAt(attemptId, `${code}#${new URL(step()!.page).searchParams.get("state")}\r`)
  await until(() => ["done", "failed"].includes(step()?.kind ?? ""), 15_000, () => `its end (${JSON.stringify(step())})`)
}

/** Adds an account and signs in to it. Gives its folder. */
export async function add(w: World, name = "Work", code = "workcode0001"): Promise<{ accountId: string; folder: string }> {
  const a = await w.app.ask("accounts.add", { agent: "claude_code", name, shares: [] })
  if (!a.ok) throw new Error(JSON.stringify(a))
  await finish(w, a.ok.attemptId, code)
  await until(() => named(w, name)?.state === "signed_in", 30_000, "signed in")
  return { accountId: a.ok.accountId, folder: named(w, name).folder }
}

export const use = (w: World, name: string) => w.app.askConfirmed("accounts.use", { agent: "claude_code", accountId: named(w, name).accountId, basedOn: claude(w).revision })

export const otherPhone = (w: World): Promise<FakeApp> => w.device(1)

/** The isolated sessions' box: here a folder beside the state folder, which the stand-in signs in to as if it stood in a container. */
export class StandinBox implements IsolatedBox {
  dir = ""
  standinDir = ""
  up = true
  asked = 0
  async can() {
    return this.up ? { ok: true as const } : { ok: false as const, says: `Docker isn't running on ${COMPUTER}, and isolated sessions need it.` }
  }
  async signIn() {
    fs.mkdirSync(this.dir, { recursive: true })
    return { volume: boxVolume("claude_code", "srv-7c1e"), program: { command: process.execPath, argsBefore: [STANDIN] }, args: ["auth", "login"], env: { STANDIN_DIR: this.standinDir, CLAUDE_CONFIG_DIR: this.dir } }
  }
  async ask(): Promise<Answer | { kind: "not_made" }> {
    this.asked++
    if (!fs.existsSync(this.dir)) return { kind: "not_made" }
    try {
      const p = JSON.parse(fs.readFileSync(path.join(this.dir, ".credentials.json"), "utf8"))
      return { kind: "signed_in", whose: covered(p.email)!, plan: "Max" }
    } catch {
      return { kind: "signed_out" }
    }
  }
}
export async function boxWorld(standin: Record<string, unknown> = {}, more: Partial<WorldOptions> = {}, home = true): Promise<{ w: World; box: StandinBox }> {
  const box = new StandinBox()
  const w = await manyWorld(standin, { ...more, joined: { isolatedBox: box, ...more.joined } }, home)
  box.dir = path.join(w.dir, "the-box")
  box.standinDir = w.standinDir
  return { w, box }
}

/** An agent that answers from a file in the folder, without a program: Codex's stand-in, and the steps' of adding and removing. */
export class FileAgent implements AccountAgent {
  readonly agent
  readonly word
  readonly variable
  readonly usualFolder: string
  readonly file: string
  why: Awaited<ReturnType<AccountAgent["cannot"]>>
  refuses = false
  silent = new Set<string>()
  signedOut: string[] = []
  before?: (what: "ask" | "sign_out", dir: string) => void | Promise<void>
  constructor(agent: "claude_code" | "codex", usualFolder: string) {
    this.agent = agent
    this.word = agent === "codex" ? "Codex" : "Claude Code"
    this.variable = agent === "codex" ? ("CODEX_HOME" as const) : ("CLAUDE_CONFIG_DIR" as const)
    this.file = agent === "codex" ? "auth.json" : ".credentials.json"
    this.usualFolder = usualFolder
    fs.mkdirSync(usualFolder, { recursive: true })
  }
  dir(env: FolderEnv): string {
    return env[this.variable] ?? this.usualFolder
  }
  put(dir: string, email: string): void {
    fs.writeFileSync(path.join(dir, this.file), JSON.stringify({ email, word: "MARKED-in-a-file" }), { mode: 0o600 })
  }
  async cannot() {
    return this.why
  }
  async ask(env: FolderEnv, ms: number): Promise<Answer> {
    const dir = this.dir(env)
    await this.before?.("ask", dir)
    if (this.silent.has(dir)) return { kind: "not_known", says: `${this.word} didn't answer within ${ms / 1000} seconds.` }
    try {
      const whose = covered(JSON.parse(fs.readFileSync(path.join(dir, this.file), "utf8")).email)
      return { kind: "signed_in", ...(whose ? { whose } : {}), plan: "Plus" }
    } catch {
      return { kind: "signed_out" }
    }
  }
  async signOut(env: FolderEnv): Promise<void> {
    await this.before?.("sign_out", this.dir(env))
    this.signedOut.push(this.dir(env))
    if (!this.refuses) fs.rmSync(path.join(this.dir(env), this.file), { force: true })
  }
  signIn() {
    return { program: { command: process.execPath }, args: ["-e", "0"], env: {}, hosts: ["auth.openai.com"] }
  }
}

/** Every file below `dir` with its bytes; a link as where it leads. */
export function treeOf(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile() || e.isSymbolicLink()) out[path.relative(dir, p)] = e.isSymbolicLink() ? `-> ${fs.readlinkSync(p)}` : fs.readFileSync(p, "latin1")
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return out
}
