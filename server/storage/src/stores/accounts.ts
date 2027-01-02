/**
 * `accounts.json`, `providers.json` (0600) and `session-use.json` (STORAGE §2.6).
 *
 * - accounts: missing/damaged → standing unknown until the next read (empty here).
 * - providers: damaged/newer/unreadable → set aside (or left in place), providers shown as none and `lost` true, so the
 *   caller stops sessions on them with `provider_gone`; the owner is told; never guessed. Keys stay in this file only.
 * - session-use: missing/damaged → not known; a week after last seen.
 */
import type { AccountsFile, ProvidersFile, SessionUseFile } from "../../../../contract/ts/storage.ts"
import type { AgentKind } from "../../../../contract/ts/common.ts"
import { JsonStore, keepWhere, OverFile } from "../json-store.ts"
import type { StateFolder } from "../state-folder.ts"
import { accountsShape, providersShape, sessionUseShape } from "../shapes.ts"
import { SESSION_USE_FOR } from "../limits.ts"

// ---------------------------------------------------------------------------------------------------------------------

export const ACCOUNTS = "accounts.json"
export type AgentStandingEntry = AccountsFile["agents"][number]

export class AccountsStore extends OverFile<JsonStore<AccountsFile>> {
  static async open(folder: StateFolder): Promise<AccountsStore> {
    return new AccountsStore(
      await JsonStore.open<AccountsFile>(folder, { file: ACCOUNTS, mode: 0o600, shape: accountsShape, empty: () => ({ format: 1, agents: [] }) }),
    )
  }

  get(agent: AgentKind | string): AgentStandingEntry | undefined {
    return this.store.get().agents.find((a) => a.agent === agent)
  }

  /** Changes one agent's record, making it if there is none. */
  change<R>(agent: AgentKind | string, fn: (a: AgentStandingEntry) => R): Promise<R> {
    return this.store.update((d) => {
      let a = d.agents.find((x) => x.agent === agent)
      if (!a) {
        a = { agent: agent as AgentKind }
        d.agents.push(a)
      }
      return fn(a)
    })
  }

  /** Sets or (with `undefined`) ends the trouble of an agent. */
  setTrouble(agent: AgentKind | string, trouble: AgentStandingEntry["trouble"]): Promise<void> {
    return this.change(agent, (a) => {
      if (trouble === undefined) delete a.trouble
      else a.trouble = structuredClone(trouble)
    })
  }
}

// ---------------------------------------------------------------------------------------------------------------------

export const PROVIDERS = "providers.json"
export type ProviderEntry = ProvidersFile["providers"][number]

export class ProvidersStore extends OverFile<JsonStore<ProvidersFile>> {
  static async open(folder: StateFolder): Promise<ProvidersStore> {
    return new ProvidersStore(
      await JsonStore.open<ProvidersFile>(folder, {
        file: PROVIDERS,
        mode: 0o600,
        shape: providersShape,
        empty: () => ({ format: 1, providers: [] }),
        onLost: (_read, how) => ({ kind: "providers_lost", ...how }),
      }),
    )
  }

  /**
   * True when the file was found damaged, newer or unreadable at start: providers are shown as none and sessions on
   * them are stopped with `provider_gone`.
   */
  get lost(): boolean {
    return this.store.lost
  }

  /** Every provider, removed ones (tombstones) included. Holds keys: never send as is. */
  all(): readonly ProviderEntry[] {
    return this.store.get().providers
  }

  /** Providers not removed. */
  active(): readonly ProviderEntry[] {
    return this.all().filter((p) => p.removedAt === undefined)
  }

  get(id: string): ProviderEntry | undefined {
    return this.all().find((p) => p.id === id)
  }

  /** Saves (adds or replaces by id) a provider. */
  save(p: ProviderEntry): Promise<void> {
    return this.store.update((d) => {
      const i = d.providers.findIndex((x) => x.id === p.id)
      const next = structuredClone(p)
      if (i >= 0) {
        // Fields this version doesn't know stay; known optional fields left out (or undefined) are removed.
        const merged = d.providers[i] as unknown as Record<string, unknown>
        for (const [k, v] of Object.entries(next)) if (v !== undefined) merged[k] = v
        for (const k of ["key", "serviceId", "removedAt", "trouble"] as const) if (next[k] === undefined) delete merged[k]
      } else {
        for (const [k, v] of Object.entries(next)) if (v === undefined) delete (next as unknown as Record<string, unknown>)[k]
        d.providers.push(next)
      }
    })
  }

  /** Removes a provider: it stays as a tombstone for its sessions, and its key is deleted. False if unknown. */
  remove(id: string, at: number): Promise<boolean> {
    return this.store.update((d) => {
      const p = d.providers.find((x) => x.id === id)
      if (!p) return false
      p.removedAt ??= at
      delete p.key
      return true
    })
  }
}

// ---------------------------------------------------------------------------------------------------------------------

export const SESSION_USE = "session-use.json"
export type SessionUseEntry = SessionUseFile["sessions"][number]

export class SessionUseStore extends OverFile<JsonStore<SessionUseFile>> {
  static async open(folder: StateFolder): Promise<SessionUseStore> {
    return new SessionUseStore(
      await JsonStore.open<SessionUseFile>(folder, {
        file: SESSION_USE,
        mode: 0o600,
        shape: sessionUseShape,
        empty: () => ({ format: 1, sessions: [] }),
        limit: (d, now) => keepWhere(d.sessions, (s) => now - s.lastSeenAt < SESSION_USE_FOR),
      }),
    )
  }

  /** The latest figures of a session; `undefined` = not known. */
  get(sessionId: string): SessionUseEntry | undefined {
    const now = this.store.folder.clock.now()
    return this.store.get().sessions.find((s) => s.sessionId === sessionId && now - s.lastSeenAt < SESSION_USE_FOR)
  }

  record(e: SessionUseEntry): Promise<void> {
    return this.store.update((d) => {
      keepWhere(d.sessions, (s) => s.sessionId !== e.sessionId)
      d.sessions.push(structuredClone(e))
    })
  }
}
