/**
 * Codex's part of the accounts: `codex login` and `codex logout` with a folder, and `account/read` of its app-server, the one question that says
 * whose account it is. Codex signs in, renews and signs out by itself; no sign-in is read, kept or passed on here, and the file it lies in is
 * never opened (TS-15).
 */
import { ADDRESS_MAIL_MAX, COMMAND_MS, PLAN_MAX, SECOND } from "../numbers.ts"
import type { AccountAgent, Answer, CannotAdd, FolderEnv, Program, TextEditors } from "../ports.ts"
import { FoldersSettings, codexHomeOf } from "../setup/files.ts"
import { WayToCodex, NotReady, WORDS, type LinkOptions } from "./link.ts"
import { RpcError } from "./rpc.ts"
import { realRunner, type CodexProgram } from "./run.ts"

/** Where Codex's own sign-in has its page. Not seen in a run here; a page anywhere else is only shown in the terminal, never opened as Codex's. */
export const CODEX_HOSTS: readonly string[] = ["auth.openai.com"]

const SAYS = {
  keyring: "Codex is set to keep its sign-in somewhere else than in its folder, and it isn't known yet whether it keeps one for each.",
  late: (s: number) => `Codex didn't answer in ${s} ${s === 1 ? "second" : "seconds"}.`,
  mac: "On a Mac, it isn't known yet whether Codex keeps a sign-in for each folder.",
  codexSilent: "Codex couldn't be asked.",
  notInstalled: "Codex isn't installed here.",
  noVersion: "Codex didn't say which version it is, so it isn't known whether it can say whose account it uses.",
  settings: "Codex's settings on this computer couldn't be read, so it isn't known where it keeps its sign-in. Put its config.toml right first.",
  cannotSayWhose: "This Codex can't say whose account it uses. Update it first.",
  unread: "Codex's answer couldn't be read.",
}

/**
 * The one place that reads what Codex says of its account. The address is covered in half here and the rest dropped. `as`: the same for the same
 * sign-in, to tell two servers of one folder apart; it holds no more than the covered address. Undefined: it isn't an answer.
 */
export function accountSaid(v: unknown): { answer: Exclude<Answer, { kind: "not_known" }>; as?: string } | undefined {
  if (typeof v !== "object" || v === null || !("account" in v)) return undefined
  const a = (v as { account: unknown }).account
  if (a === null) return { answer: { kind: "signed_out" }, as: "signed_out" }
  if (typeof a !== "object") return undefined
  const { type, email, planType } = a as { type?: unknown; email?: unknown; planType?: unknown }
  if (typeof type !== "string") return undefined
  if (type !== "chatgpt") return { answer: { kind: "signed_in" }, as: `other:${type}` }
  const whose = covered(email)
  const plan = typeof planType === "string" && planType.length <= PLAN_MAX && /^[a-z][a-z0-9_ ]*$/i.test(planType) && planType !== "unknown" ? planAsShown(planType) : undefined
  return { answer: { kind: "signed_in", ...(whose ? { whose } : {}), ...(plan ? { plan } : {}) }, ...(whose ? { as: `chatgpt:${whose}` } : {}) }
}

/** An address as "p…a@quaver.example": the first and the last letter of the name and what stands after the `@`. Undefined where it isn't one. */
export function covered(email: unknown): string | undefined {
  const m = typeof email === "string" && email.length <= ADDRESS_MAIL_MAX ? /^([^\s@])(?:[^\s@]+([^\s@]))?[^\s@]*@([a-z0-9.-]+)$/i.exec(email) : null
  return m ? `${m[1]}…${m[2] ?? ""}@${m[3]!.toLowerCase()}` : undefined
}

const planAsShown = (word: string): string => (word[0]!.toUpperCase() + word.slice(1)).replaceAll("_", " ")

export interface CodexAccountsOptions extends Pick<LinkOptions, "candidates" | "program" | "runner" | "version"> {
  /** The person's home folder, where the usual Codex folder is. Absent: this account's own. */
  home?: string
  /** Told after each answer of a Codex started for the question (`CodexServer.accountAnswered`). */
  answered?: (folder: string | undefined, as: string | undefined) => void
  platform?: NodeJS.Platform
  /** Codex's usual folder, when it isn't where Codex itself would look. */
  codexHome?: string
  /** Reads Codex's settings: where it keeps its sign-in stands there. */
  texts: Pick<TextEditors, "toml">
}

export class CodexAccounts implements AccountAgent {
  readonly agent = "codex"
  readonly word = "Codex"
  readonly variable = "CODEX_HOME"
  readonly usualFolder: string
  readonly #o: CodexAccountsOptions
  #program?: CodexProgram
  /** This Codex has no such question. */
  #cannotSay = false

  constructor(o: CodexAccountsOptions) {
    this.#o = o
    this.#program = o.program
    this.usualFolder = o.codexHome ?? codexHomeOf({ env: { ...process.env, ...o.program?.env }, ...(o.home !== undefined ? { home: o.home } : {}) })
  }

  #link(env: FolderEnv, timeoutMs: number): WayToCodex {
    const folder = env.CODEX_HOME
    return new WayToCodex({ ...this.#o, share: "private", joinWithinMs: timeoutMs, env, ...(folder !== undefined ? { folder } : {}) })
  }

  /** Looked for anew: Codex may have been put there or updated since. */
  async #find(): Promise<CodexProgram> {
    const link = this.#link({}, COMMAND_MS)
    try {
      return (this.#program = (await link.program()).p)
    } finally {
      link.close()
    }
  }

  async cannot(): Promise<CannotAdd | undefined> {
    try {
      await this.#find()
    } catch (e) {
      const says = e instanceof NotReady ? e.says : ""
      if (says === WORDS.notInstalled) return { why: "not_installed", says: SAYS.notInstalled }
      return { why: "too_old", says: says === WORDS.versionUnreadable ? SAYS.noVersion : SAYS.cannotSayWhose }
    }
    if (this.#cannotSay) return { why: "too_old", says: SAYS.cannotSayWhose }
    // Whether there is one for each folder on a Mac isn't measured yet.
    if ((this.#o.platform ?? process.platform) === "darwin") return { why: "managed", says: SAYS.mac }
    const store = new FoldersSettings({ codexHome: this.usualFolder, toml: this.#o.texts.toml }).signInStore()
    if (store === "not_known") return { why: "managed", says: SAYS.settings }
    return store === "elsewhere" ? { why: "managed", says: SAYS.keyring } : undefined
  }

  /** Asked of a Codex started for this alone, so it says what the folder holds now, whatever runs already. It is ended again at once. */
  async ask(env: FolderEnv, timeoutMs: number): Promise<Answer> {
    const link = this.#link(env, timeoutMs)
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<Answer>((resolve) => {
      timer = setTimeout(() => resolve({ kind: "not_known", says: SAYS.late(Math.round(timeoutMs / SECOND)) }), timeoutMs)
    })
    try {
      return await Promise.race([this.#ask(link, env, timeoutMs), late])
    } finally {
      clearTimeout(timer)
      link.close()
    }
  }

  async #ask(link: WayToCodex, env: FolderEnv, timeoutMs: number): Promise<Answer> {
    const no = (says: string): Answer => ({ kind: "not_known", says })
    try {
      const { conn } = await link.ensure()
      // Without `refreshToken`: only Codex decides when it renews (TS-90).
      const r = accountSaid(await conn.request("account/read", {}, { timeoutMs }))
      if (!r) return no(SAYS.unread)
      this.#cannotSay = false
      this.#o.answered?.(env.CODEX_HOME, r.as)
      return r.answer
    } catch (e) {
      if (e instanceof RpcError && e.kind === "not_there") {
        this.#cannotSay = true
        return no(SAYS.cannotSayWhose)
      }
      return no(e instanceof NotReady && e.says === WORDS.notInstalled ? SAYS.notInstalled : SAYS.codexSilent)
    }
  }

  async signOut(env: FolderEnv, timeoutMs: number): Promise<void> {
    const p = this.#program ?? (await this.#find())
    await (this.#o.runner ?? realRunner).run({ ...p, env: { ...p.env, ...env } }, ["logout"], { timeoutMs })
  }

  /** Undefined until Codex was found once: whoever adds an account asks `cannot` first. */
  signIn(): { program: Program; args: string[]; env: FolderEnv; hosts: readonly string[] } | undefined {
    const p = this.#program
    return p && { program: { command: p.command, ...(p.args ? { argsBefore: p.args } : {}) }, args: ["login"], env: { ...p.env }, hosts: CODEX_HOSTS }
  }
}
