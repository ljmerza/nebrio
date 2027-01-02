/**
 * Which provider each Claude Code session runs on, for the watcher's part `provider`. Sessions moved or started here are known; others are read
 * from what their process was started with (`ANTHROPIC_BASE_URL`, on Linux from `/proc/<pid>/environ`; nothing else of the environment is kept,
 * and never a key). An address no provider here has is left as the watcher shows it.
 *
 * An isolated session's process is the one outside its container and says nothing of its provider: only what was said at its start counts, or
 * what its record names. With neither it is on the subscription only if it uses the isolated sessions' own sign-in, else it is "Not known" (the
 * subscription isn't taken for granted) until it is started again. What is known goes with a session to its new id, and is dropped once
 * the session is off the list.
 */
import fs from "node:fs/promises"
import type { Sessions, Timer } from "./ports.ts"
import { NOT_KNOWN, type Providers } from "./providers/index.ts"
import { HOUR, NAME_LONGEST } from "./limits.ts"

const NAMED = "ANTHROPIC_BASE_URL="

/** The address a process was started with: empty when with none, undefined where that can't be read. */
async function startedAt(pid: number): Promise<string | undefined> {
  const all = await fs.readFile(`/proc/${pid}/environ`, "utf8").catch(() => undefined)
  return all?.split("\0").find((one) => one.startsWith(NAMED))?.slice(NAMED.length) ?? (all === undefined ? undefined : "")
}

export interface SessionProvidersOptions {
  sessions: Sessions
  providers: Providers
  timer: Timer
  /** Off the list only until it is used again: then it is still known. */
  takenOff: (sessionId: string) => boolean
  /** The provider an isolated session's own record names; undefined: none, or there is no record. */
  recorded?: (sessionId: string) => string | undefined
  /** The address a process was started with, for tests: empty for none, undefined where it can't be read. */
  addressOf?: (pid: number) => Promise<string | undefined>
  /** The provider whose key's own folder this account's is (DESIGN §10.37): such a session goes to the subscription's address and is known by where it runs. */
  keyOf?: (accountId: string) => string | undefined
}

export class SessionProviders {
  readonly o: SessionProvidersOptions
  #seen = new Map<string, number>()
  #unsubs: (() => void)[] = []

  constructor(o: SessionProvidersOptions) {
    this.o = o
  }

  async start(): Promise<void> {
    this.#unsubs.push(
      this.o.sessions.onChange((id, k) => {
        if (k) void this.#look(id)
        else this.#gone(id)
      }),
      this.o.providers.onSessionTold((id) => void this.#look(id)),
      // Sessions that went while the server was away: by then the watcher has listed what there is.
      this.o.timer.after(HOUR, () => {
        for (const id of this.o.providers.sessionIds()) if (this.o.providers.sessionUse(id)!.how === "kept" && !this.o.sessions.get(id)) this.#gone(id)
      }),
    )
    for (const k of this.o.sessions.list()) await this.#look(k.id)
  }

  stop(): void {
    for (const u of this.#unsubs.splice(0)) u()
  }

  #gone(sessionId: string): void {
    this.#seen.delete(sessionId)
    const u = this.o.providers.sessionUse(sessionId)
    if (!u) return
    const to = this.#wentOnAs(sessionId)
    if (to !== undefined && !this.o.providers.sessionUse(to)) {
      void this.o.providers.setSessionProvider(to, u.providerId, "kept")
      void this.#look(to)
    }
    if (!this.o.takenOff(sessionId)) this.o.providers.forgetSession(sessionId)
  }

  /** The id a session goes on under with the same provider. */
  #wentOnAs(sessionId: string): string | undefined {
    const m = this.o.sessions.movedTo(sessionId)
    return m && m.how !== "moved_agent" && m.how !== "moved_provider" ? m.to : undefined
  }

  async #look(sessionId: string): Promise<void> {
    const { providers, sessions } = this.o
    const k = sessions.get(sessionId)
    if (!k || k.summary.agent !== "claude_code") return
    if (k.summary.sealed) {
      if (providers.sessionUse(sessionId)?.how === "seen") {
        // Read from the process outside, before it was known to be isolated.
        providers.forgetSession(sessionId)
        sessions.part(sessionId, "provider", null)
      }
      if (!providers.sessionUse(sessionId)) {
        const from = providers.sessionIds().find((id) => this.#wentOnAs(id) === sessionId)
        if (from !== undefined) void providers.setSessionProvider(sessionId, providers.paidThrough(from)!, "kept")
        else {
          const recorded = this.o.recorded?.(sessionId) ?? (k.summary.sealed.signIn === "box" ? "subscription" : undefined)
          if (recorded !== undefined) void providers.setSessionProvider(sessionId, recorded, "kept")
          // The watcher shows the subscription for want of anything else.
          else if (sessions.get(sessionId)?.summary.provider.id === "subscription") sessions.part(sessionId, "provider", { ...NOT_KNOWN })
        }
      }
      this.#show(sessionId)
      return
    }
    const account = k.summary.account?.accountId
    const byFolder = account === undefined ? undefined : this.o.keyOf?.(account)
    if (byFolder !== undefined && providers.paidThrough(sessionId) !== byFolder) void providers.setSessionProvider(sessionId, byFolder, "seen")
    this.#show(sessionId)
    // Its conversation lies in the folder of its key: it can't have been picked up with anything else.
    if (byFolder !== undefined || providers.get(providers.paidThrough(sessionId) ?? "")?.kind === "anthropic_key") return
    // What is only kept from before gives way to what its process says now: it may have been picked up at the computer since.
    const use = providers.sessionUse(sessionId)
    if ((use && use.how !== "kept") || !k.pid || this.#seen.get(sessionId) === k.pid) return
    this.#seen.set(sessionId, k.pid)
    const address = await (this.o.addressOf ?? startedAt)(k.pid)
    if (address === undefined || providers.sessionUse(sessionId)?.how === "told" || !sessions.get(sessionId) || sessions.get(sessionId)!.summary.sealed) return
    const id = providers.providerForAddress(address, providers.paidThrough(sessionId))
    if (!id) return
    void providers.setSessionProvider(sessionId, id, "seen")
    this.#show(sessionId)
  }

  #show(sessionId: string): void {
    const id = this.o.providers.paidThrough(sessionId)
    if (id === undefined || this.o.sessions.get(sessionId)?.summary.provider.id === id) return
    this.o.sessions.part(sessionId, "provider", { id, name: (this.o.providers.nameOf(id) ?? "Provider").slice(0, NAME_LONGEST) })
  }
}
