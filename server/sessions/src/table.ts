/**
 * The records of the sessions, by what the messages call each and by the agent's own id. The same id may be in two accounts: `own` is the
 * agent's, which its files and its news say; `id` is what the messages call the session (`rowsOf` in `accounts.ts`), and that changes when a
 * second one with the same id comes or goes.
 */
import { NO_ACCOUNT, readRowId, rowId } from "./accounts.ts"
import type { FileEntry } from "./agent-files.ts"
import type { AgentKind } from "./ports.ts"
import { newDossier, type Dossier } from "./dossier.ts"
import type { Folders } from "./watch/folders.ts"

export interface TableOptions {
  folders: Folders
  now(): number
  /** It leaves the list, for its file is gone or it is called otherwise from now on. */
  leaves(r: Dossier, why: "deleted" | "ended"): void
  /** It has another conversation than before: what was read of the one before is let go. */
  dropHold(r: Dossier): void
}

export class Table {
  readonly #o: TableOptions
  readonly #byName = new Map<string, Dossier>()
  readonly #byOwn = new Map<string, Set<Dossier>>()

  constructor(o: TableOptions) {
    this.#o = o
  }

  all(): Dossier[] {
    return [...this.#byName.values()]
  }
  get(id: string): Dossier | undefined {
    return this.#byName.get(id)
  }
  /** Every session with this id of the agent's own. */
  ofOwn(own: string): Dossier[] {
    return [...(this.#byOwn.get(own) ?? [])]
  }

  /** The session of that name, made when there is none. */
  dossier(id: string, agent: AgentKind): Dossier {
    let r = this.#byName.get(id)
    if (!r) {
      const own = readRowId(id)
      r = newDossier(id, own.sessionId, own.accountId, agent, this.#o.now())
      this.#byName.set(id, r)
      this.#byOwn.set(r.own, (this.#byOwn.get(r.own) ?? new Set()).add(r))
    } else if (r.agentGuessed) {
      r.agent = agent
      r.agentGuessed = false
    }
    return r
  }

  /** The session an agent's own word is about. */
  dossierOf(own: string, agent: AgentKind, acct?: string): Dossier {
    const r = this.dossier(this.idAt(own, acct), agent)
    if (acct !== undefined) r.acct ??= acct
    return r
  }

  /** One nothing is left of. */
  drop(r: Dossier): void {
    this.#o.leaves(r, r.fileGone ? "deleted" : "ended")
    this.#byName.delete(r.id)
    const same = this.#byOwn.get(r.own)
    same?.delete(r)
    if (same?.size === 0) this.#byOwn.delete(r.own)
  }

  /**
   * What a session is called that somebody names by the agent's own id, and by the account when that is known. By the id alone, where there
   * are several: the one written last.
   */
  idAt(own: string, acct?: string): string {
    const dossiers = this.ofOwn(own)
    if (dossiers.length === 0) return own
    if (acct === undefined) {
      const at = (r: Dossier) => Math.max(r.file?.mtimeMs ?? -Infinity, r.said?.stirredAt ?? -Infinity)
      return dossiers.reduce((a, b) => (at(b) > at(a) ? b : a)).id
    }
    const mine = dossiers.find((r) => r.acct === acct) ?? dossiers.find((r) => r.acct === undefined)
    if (mine) return mine.id
    // One file that this account shows too, through a link.
    const shown = this.#o.folders.of(own).filter((e) => this.#o.folders.idOfFile(e) === acct)
    const same = dossiers.find((r) => shown.some((e) => e.file === r.file?.file))
    if (same) return same.id
    return acct === NO_ACCOUNT || !this.#byName.has(own) ? own : rowId(own, acct)
  }

  /** A session by a name it had, or could have: `<id>@<accountId>` where the id alone is enough now. */
  nameNow(id: string): string {
    if (this.#byName.has(id)) return id
    const { sessionId, accountId } = readRowId(id)
    return (accountId !== undefined && this.ofOwn(sessionId).find((r) => r.acct === accountId)?.id) || id
  }

  /** The session of any name it had. */
  find(sessionId: string): Dossier | undefined {
    return this.#byName.get(this.nameNow(sessionId))
  }

  /**
   * Gives each file its session, and the sessions their names, for these ids of the agents'. A session follows its file and its account:
   * what is known of it goes along when it is called otherwise. One whose file is gone and that nothing carries makes room.
   */
  async name(owns: Iterable<string>): Promise<{ gone: string[]; renames: Map<string, string> }> {
    const gone: string[] = []
    const renames = new Map<string, string>()
    for (const own of owns) {
      const dossiers = this.ofOwn(own)
      const rows = await this.#o.folders.named(own, new Set(dossiers.flatMap((r) => (r.file ? [r.file] : []))))
      const left = new Set(dossiers)
      const take = (is: (r: Dossier) => boolean) => {
        const r = [...left].find(is)
        if (r) left.delete(r)
        return r
      }
      const taken = rows.map((n) => take((r) => r.file === n.file))
      rows.forEach((n, i) => (taken[i] ??= take((r) => r.acct === n.accountId)))
      rows.forEach((_n, i) => (taken[i] ??= take((r) => r.acct === undefined && r.file === undefined)))
      const want: [Dossier, string][] = []
      for (const r of left) {
        if (r.file) {
          r.fileGone = true
          this.#fileIs(r, undefined)
          gone.push(r.id)
        }
        if (rows.length === 0) continue
        // Without a file it goes on only while something carries it: under its account's name where a file has its own.
        const carried = r.alive === true || r.carrier.job !== undefined || r.carrier.terminal !== undefined
        const shown = this.#o.folders.of(own).some((e) => this.#o.folders.idOfFile(e) === r.acct) // through a link: it is that other one
        if (!carried || shown || !r.acct) this.drop(r)
        else if (rows.some((n) => n.id === r.id)) want.push([r, rowId(own, r.acct)])
      }
      rows.forEach((n, i) => {
        const r = taken[i]
        if (r && r.id !== n.id) want.push([r, n.id])
      })
      for (const [r] of want) this.#o.leaves(r, "ended")
      for (const [r] of want) this.#byName.delete(r.id)
      for (const [r, id] of want) {
        renames.set(r.id, id)
        r.id = id
        r.notedUse = undefined
        r.sealed = undefined
        this.#byName.set(id, r)
      }
      rows.forEach((n, i) => {
        const r = taken[i] ?? this.dossier(n.id, n.file.agent)
        if (r.agentGuessed) {
          r.agent = n.file.agent
          r.agentGuessed = false
        }
        r.acct = n.accountId
        r.twin = n.twin
        r.fileGone = false
        this.#fileIs(r, n.file)
      })
    }
    return { gone, renames }
  }

  /** Another file than before is read anew, from its first line. */
  #fileIs(r: Dossier, file: FileEntry | undefined): void {
    r.file = file
    if (!file) return
    if (r.unwatch && r.watching !== file.path) this.#o.dropHold(r)
    if (r.lastPath !== undefined && r.lastPath !== file.path) {
      r.head = undefined
      r.headTried = false
      r.said = undefined
      r.saidClaim = undefined
      r.saidKey = undefined
    }
    r.lastPath = file.path
  }
}
