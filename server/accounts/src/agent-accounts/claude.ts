/**
 * Claude Code's own word on whose account a folder has (`claude auth status --json`, DESIGN §10.5). The address is covered in half in the function
 * that reads it and the rest dropped there (AS-7, TS-15). Nothing in the folder is opened for it.
 */
import fs from "node:fs/promises"
import type { ClaudeCommands } from "../claude/auth.ts"
import { compareVersions, printedStatus, storedSignIn } from "../claude/auth.ts"
import { OLDEST_CLAUDE } from "../limits.ts"
import type { AccountAgent, Answer, CannotAdd, FolderEnv, Program } from "../ports.ts"
import { MAC_KEYCHAIN, ORGANISATION_DECIDES, answerUnread, didntAnswerWithin, notInstalledHere, tooOldToSay } from "../says.ts"

/** The hosts Claude Code's maker names for its sign-in's page (LISTS §15: code.claude.com, "Authentication" and "Network configuration"). */
export const CLAUDE_HOSTS = ["claude.ai", "claude.com", "platform.claude.com"] as const

/** What `whose` holds in the contract. */
const WHOSE_LONGEST = 120

/** The address with its first part covered: `priya@orchard.example` → `p…a@orchard.example`. Undefined when it isn't a plain one. */
export function covered(email: unknown): string | undefined {
  const m = typeof email === "string" ? /^([^@\s]+)@([\p{L}\p{N}.-]+)$/u.exec(email.trim()) : null
  if (!m) return undefined
  const first = [...m[1]!]
  const plain = (c: string | undefined): string => (c && /^[\p{L}\p{N}]$/u.test(c) ? c : "")
  const out = `${first.length > 2 ? plain(first[0]) : ""}…${first.length > 3 ? plain(first.at(-1)) : ""}@${m[2]}`
  return out.length <= WHOSE_LONGEST ? out : undefined
}

/** What `auth status --json` printed, as an answer. Undefined: it isn't one. */
export function readAnswer(stdout: string): Answer | undefined {
  const printed = printedStatus(stdout)
  const s = storedSignIn(printed)
  if (!s) return undefined
  if (!s.loggedIn) return { kind: "signed_out" }
  const whose = covered(printed?.email)
  return { kind: "signed_in", ...(whose ? { whose } : {}), ...(s.plan ? { plan: s.plan } : {}), ...(s.endsAt !== undefined ? { endsAt: s.endsAt } : {}) }
}

export class ClaudeAccounts implements AccountAgent {
  readonly agent = "claude_code"
  readonly word = "Claude Code"
  readonly variable = "CLAUDE_CONFIG_DIR"
  readonly usualFolder: string
  readonly #o: { program: Program; commands: ClaudeCommands; managedSettings: string[]; machine: string; env: FolderEnv }

  constructor(o: { program: Program; commands: ClaudeCommands; usualFolder: string; managedSettings: string[]; machine: string; /** What the host starts Claude Code with. */ env: FolderEnv }) {
    this.#o = o
    this.usualFolder = o.usualFolder
  }

  async cannot(): Promise<CannotAdd | undefined> {
    const v = await this.#o.commands.version()
    if (v.kind === "missing") return { why: "not_installed", says: notInstalledHere(this.word) }
    if (v.kind === "ok" && compareVersions(v.value, OLDEST_CLAUDE) < 0) return { why: "too_old", says: tooOldToSay(this.word) }
    // Whether the keychain keeps a sign-in for each folder isn't answered yet.
    if (this.#o.machine === "mac") return { why: "managed", says: MAC_KEYCHAIN }
    for (const f of this.#o.managedSettings) {
      const text = await fs.readFile(f, "utf8").catch(() => "")
      if (/"forceLogin(OrgUUID|Method)"/.test(text)) return { why: "managed", says: ORGANISATION_DECIDES(this.word) }
    }
    return undefined
  }

  async ask(env: FolderEnv, timeoutMs: number): Promise<Answer> {
    const r = await this.#o.commands.statusText(env, timeoutMs)
    if (r.end === "not_there") return { kind: "not_known", says: notInstalledHere(this.word) }
    if (r.end === "too_long") return { kind: "not_known", says: didntAnswerWithin(this.word, timeoutMs) }
    return readAnswer(r.said) ?? { kind: "not_known", says: answerUnread(this.word) }
  }

  signOut(env: FolderEnv, timeoutMs: number): Promise<void> {
    return this.#o.commands.logout(env, timeoutMs)
  }

  signIn() {
    return { program: this.#o.program, args: ["auth", "login"], env: this.#o.env, hosts: CLAUDE_HOSTS }
  }
}
