/**
 * Codex's servers, one place for each account. An account is a folder of Codex's own (`CODEX_HOME`), and a server
 * runs with one folder for as long as it lives: so whoever runs on it stays with that account, and using another only says where new work goes.
 *
 * In one folder there can be more than one server for a while: when somebody signed in there anew, a running one may still be under the sign-in
 * from before (not measured). New work then goes to one of our own started since; what runs stays where it is.
 *
 * The shared server is the person's as much as ours: it is never stopped. A private one of ours ends once nothing is left on it and no new work
 * goes there. Nothing here chooses an account, asks Codex to renew one, or opens a sign-in file (TS-15, TS-20).
 */
import path from "node:path"
import { LONG_NAME_WAIT_MS, SOCKET_NAME_MAX, WHOSE_MS } from "../numbers.ts"
import type { AccountsPort } from "../ports.ts"
import { quietly } from "../small.ts"
import { accountSaid } from "./accounts.ts"
import { WayToCodex, NotReady, WORDS, type Connected, type LinkOptions } from "./link.ts"
import type { CodexProgram } from "./run.ts"

export class AccountGone extends Error {
  constructor() {
    super("account_gone")
  }
}

export interface ServersHeard {
  up(link: WayToCodex, c: Connected): void
  down(link: WayToCodex): void
  /** Something runs on it, or is being begun there. */
  busy(link: WayToCodex): boolean
}

/** One account's servers. */
export interface Place {
  /** Absent where nobody knows of accounts. */
  accountId?: string
  /** Its folder; absent for the usual one, which is meant by not naming it. */
  folder?: string
  /** The one asked first: the shared one where there is one. */
  main: WayToCodex
  /** The one new work went to last. */
  work: WayToCodex
  /** Every one there is, those only waiting for their last session too. */
  links: Set<WayToCodex>
  choosing?: Promise<WayToCodex>
}

/** Where Codex's shared server listens in its folder. Whether Codex has a way round a name too long for a socket (`SOCKET_NAME_MAX`) isn't known: it is
 *  asked for all the same, but not waited for as long. */
const SOCKET = "app-server-control/app-server-control.sock"

export class Servers {
  readonly #o: LinkOptions
  readonly #heard: ServersHeard
  readonly #usual: Place
  readonly #places = new Map<string, Place>()
  /** Isolated sessions' own, one for each. */
  readonly #isolated = new Set<WayToCodex>()
  readonly #modes = new WeakMap<WayToCodex, Connected["mode"]>()
  /** Whose sign-in a folder holds, as a Codex started afresh said last; compared and nothing else. "": the usual folder. */
  readonly #fresh = new Map<string, string>()
  #accounts?: AccountsPort
  #rounds = 0
  #kept = 0
  #closed = false

  constructor(o: LinkOptions, heard: ServersHeard) {
    this.#o = o
    this.#heard = heard
    this.#usual = this.#place({})
  }

  #place(of: Pick<Place, "accountId" | "folder">): Place {
    const p = { ...of, links: new Set<WayToCodex>() } as Place
    p.main = p.work = this.#make(p)
    return p
  }

  #make(p: Pick<Place, "folder" | "links">, more: Partial<LinkOptions> = {}): WayToCodex {
    const { folder } = p
    const own: Partial<LinkOptions> = folder === undefined ? {} : { folder, env: { CODEX_HOME: folder }, ...(path.join(folder, SOCKET).length > SOCKET_NAME_MAX ? { daemonStartWaitMs: Math.min(this.#o.daemonStartWaitMs ?? LONG_NAME_WAIT_MS, LONG_NAME_WAIT_MS) } : {}) }
    const link = new WayToCodex({ ...this.#o, ...own, ...more, nextRound: () => ++this.#rounds })
    p.links.add(link)
    link.onUp((c) => {
      this.#modes.set(link, c.mode)
      this.#heard.up(link, c)
    })
    link.onDown(() => this.#heard.down(link))
    return link
  }

  useAccounts(port: AccountsPort): () => void {
    this.#accounts = port
    return () => {
      if (this.#accounts === port) this.#accounts = undefined
    }
  }

  /** The account of a session whose record names none: the usual one. */
  usualId(): string | undefined {
    return this.#accounts?.folders("codex").find((f) => f.usual)?.accountId
  }

  /** Where an account's work goes: the one in use at this moment, or the one named. Throws `AccountGone`. */
  place(accountId?: string): Place {
    const port = this.#accounts
    if (!port) return this.#usual
    const s = port.startWith("codex", accountId)
    if (!s) throw new AccountGone()
    if (s.usual) {
      this.#usual.accountId = s.accountId
      return this.#usual
    }
    let p = this.#places.get(s.accountId)
    if (!p) this.#places.set(s.accountId, (p = this.#place({ accountId: s.accountId, folder: s.folder })))
    return p
  }

  /** The place of a link; undefined for an isolated session's. */
  placeOf(link: WayToCodex): Place | undefined {
    return this.#all().find((p) => p.links.has(link))
  }

  #all(): Place[] {
    return [this.#usual, ...this.#places.values()]
  }

  /** Every connection open now to a server outside the containers. */
  open(): WayToCodex[] {
    return this.#all().flatMap((p) => [...p.links]).filter((l) => l.current)
  }

  /** The shared servers of the other accounts that run already, joined. None is started. */
  async joinRunning(): Promise<void> {
    const inUse = this.place()
    for (const f of this.#accounts?.folders("codex") ?? []) {
      if (f.removed || f.accountId === inUse.accountId || this.#closed) continue
      try {
        const { main } = this.place(f.accountId)
        if (await main.runs()) await main.ensure()
      } catch {
        /* not to be had now: joined when somebody goes on there */
      }
    }
    this.tidy()
  }

  /** An isolated session's server, in its container: talked to, never started again. */
  isolated(attached: () => Promise<CodexProgram>): WayToCodex {
    return this.#make({ links: this.#isolated }, { attached, share: "private" })
  }

  isIsolated(link: WayToCodex): boolean {
    return this.#isolated.has(link)
  }

  drop(link: WayToCodex): void {
    this.#isolated.delete(link)
    for (const p of this.#all()) p.links.delete(link)
    link.close()
  }

  /** While something is being begun, no server goes. Gives what ends that. */
  keep(): () => void {
    this.#kept++
    let kept = true
    return () => {
      if (!kept) return
      kept = false
      this.#kept--
      this.tidy()
    }
  }

  /** Private servers with nothing on them that no new work goes to are ended; a shared one that is gone isn't started again for nobody. */
  tidy(): void {
    if (this.#kept || this.#closed || !this.#accounts) return
    let inUse: Place | undefined
    try {
      inUse = this.place()
    } catch {
      /* none can be named: nothing is for new work */
    }
    for (const p of this.#all()) {
      if (p.choosing) continue
      for (const l of [...p.links]) {
        if (this.#heard.busy(l) || (l.current && this.#modes.get(l) === "shared")) continue
        if (l !== p.main && l !== p.work) this.drop(l)
        else if (p !== inUse && this.#modes.has(l)) {
          this.drop(l)
          if (p.main === l) p.main = this.#make(p)
          if (p.work === l) p.work = p.main
        }
      }
    }
  }

  close(): void {
    this.#closed = true
    for (const l of [...this.#all().flatMap((p) => [...p.links]), ...this.#isolated]) l.close()
  }

  /** What a Codex started afresh in this folder just said of its sign-in (`CodexAccounts`): a running one that says otherwise is from before. */
  answered(folder: string | undefined, as: string | undefined): void {
    if (as === undefined) this.#fresh.delete(folder ?? "")
    else this.#fresh.set(folder ?? "", as)
  }

  /** The server for new work with this account, connected. Rejects with `NotReady`: none could be had. */
  forNew(p: Place = this.place()): Promise<WayToCodex> {
    p.choosing ??= this.#choose(p).finally(() => (p.choosing = undefined))
    return p.choosing
  }

  async #choose(p: Place): Promise<WayToCodex> {
    const key = p.folder ?? ""
    const says = new Map<WayToCodex, string | undefined>()
    let missing: unknown
    for (const link of new Set([p.main, p.work])) {
      let c: Connected
      try {
        c = await link.ensure()
      } catch (e) {
        if (!this.#fresh.has(key)) throw e
        missing = e
        continue
      }
      if (!this.#fresh.has(key)) return (p.work = link)
      const as = await this.#as(c)
      // One that can't say is used: nothing shows that it is from before.
      if (as === undefined || as === this.#fresh.get(key)) return (p.work = link)
      says.set(link, as)
    }
    if (this.#closed) throw new NotReady(WORDS.lost)
    // Nothing could be reached at all: one more wouldn't be reached either.
    if (missing && !says.size) throw missing
    const fresh = this.#make(p, { share: "private" })
    let as: string | undefined
    try {
      as = await this.#as(await fresh.ensure())
    } catch (e) {
      this.drop(fresh)
      throw e
    }
    this.answered(p.folder, as)
    // Somebody signed in at the computer since the last answer, and a running server is under that already.
    const same = [...says].find(([, s]) => s === as)?.[0]
    if (same) {
      this.drop(fresh)
      return (p.work = same)
    }
    quietly(() => this.#o.report?.({ kind: "codex_account", what: "new_server" }))
    if (this.#modes.get(p.main) === "private") p.main = fresh
    return (p.work = fresh)
  }

  /** Never with `refreshToken`: a server from before would then write its own sign-in over the one just made. */
  async #as(c: Connected): Promise<string | undefined> {
    try {
      return accountSaid(await c.conn.request("account/read", {}, { timeoutMs: WHOSE_MS }))?.as
    } catch {
      return undefined
    }
  }
}
