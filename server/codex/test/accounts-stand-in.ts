/**
 * A stand-in for the accounts: a list of them, each a folder; which one is in use; what the agent itself answers when it is asked. Signing in is the
 * agent's own command in a terminal the test holds. Nothing is chosen, moved or kept here that a test doesn't say.
 */
import fs from "node:fs"
import path from "node:path"
import type { AccountAgent, AccountsPort, Answer } from "../src/ports.ts"

export const USUAL = "ac-usual"

/** The stand-in answers in a moment; watched by strace on a busy computer it is many. */
const ANSWERS = 30_000

export interface SignInTerminals {
  start(o: { program: { command: string; argsBefore?: string[] }; args: string[]; env: Record<string, string> }): Promise<{ terminalId: string }>
  ended(terminalId: string): boolean
}
interface Account {
  accountId: string
  name: string
  folder: string
  removed: boolean
  says: Answer | undefined
}

export class StandInAccounts implements AccountsPort {
  readonly #agent: AccountAgent
  readonly #terminals: SignInTerminals
  readonly #dir: string
  readonly #all: Account[]
  #inUse = USUAL

  constructor(o: { agent: AccountAgent; terminals: SignInTerminals; dir: string }) {
    this.#agent = o.agent
    this.#terminals = o.terminals
    this.#dir = o.dir
    this.#all = [{ accountId: USUAL, name: "Usual", folder: o.agent.usualFolder, removed: false, says: undefined }]
  }

  #env(a: Account): Record<string, string> {
    return a.accountId === USUAL ? {} : { [this.#agent.variable]: a.folder }
  }
  #get(id: string): Account | undefined {
    return this.#all.find((a) => a.accountId === id && !a.removed)
  }

  startWith(_agent: "codex", accountId = this.#inUse) {
    const a = this.#get(accountId)
    return a && { accountId: a.accountId, folder: a.folder, usual: a.accountId === USUAL, env: this.#env(a) }
  }
  folders(_agent: "codex") {
    return this.#all.map((a) => ({ accountId: a.accountId, usual: a.accountId === USUAL, removed: a.removed, folder: a.folder }))
  }

  inUse(): string {
    return this.#inUse
  }
  use(accountId: string): void {
    if (!this.#get(accountId)) throw new Error("no such account")
    this.#inUse = accountId
  }
  /** What each says of itself, asked now. */
  async look(): Promise<Record<string, Answer>> {
    for (const a of this.#all) if (!a.removed) a.says = await this.#agent.ask(this.#env(a), ANSWERS)
    return Object.fromEntries(this.#all.filter((a) => !a.removed).map((a) => [a.accountId, a.says!]))
  }

  /** A new folder, and the agent's own sign-in in a terminal: over when that terminal is. */
  async add(name: string, signed: (folder: string) => void | Promise<void>): Promise<string> {
    const cannot = await this.#agent.cannot()
    if (cannot) throw new Error(cannot.says)
    const accountId = `ac-${this.#all.length}`
    const a: Account = { accountId, name, folder: path.join(this.#dir, accountId), removed: false, says: undefined }
    fs.mkdirSync(a.folder, { recursive: true, mode: 0o700 })
    this.#all.push(a)
    const s = this.#agent.signIn()!
    const { terminalId } = await this.#terminals.start({ program: s.program, args: s.args, env: { ...s.env, ...this.#env(a) } })
    await signed(a.folder)
    while (!this.#terminals.ended(terminalId)) await new Promise((r) => setTimeout(r, 5))
    a.says = await this.#agent.ask(this.#env(a), ANSWERS)
    if (a.says.kind !== "signed_in") throw new Error("not signed in")
    return accountId
  }
  async remove(accountId: string): Promise<void> {
    const a = this.#get(accountId)!
    await this.#agent.signOut(this.#env(a), ANSWERS)
    a.removed = true
  }
}
