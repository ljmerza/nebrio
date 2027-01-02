/**
 * What whoever starts a session asks of the accounts, the providers and the models (`Accounts`, `Providers`, `Models` of its ports).
 * Nothing here chooses another account, provider or model than the one asked for (AS-25), and nothing gives out a part of a sign-in.
 */
import path from "node:path"
import type { AgentAccounts } from "./agent-accounts/service.ts"
import { agentPath, readSettingsFile } from "./agent-accounts/paths.ts"
import type { EntryKind, RunsOnEntry } from "../../codec/src/index.ts"
import { insideOf, type Given, type Givens } from "./given.ts"
import type { LookBeforeStart } from "./last-look.ts"
import { seenBy, type RunsOnList } from "./runs-on.ts"
import type { Models } from "./models.ts"
import type { AgentName } from "./ports.ts"
import type { Providers } from "./providers/index.ts"
import { notSignedIn, notSignedInTo } from "./says.ts"
import { WORD, type Standing } from "./standing.ts"

/** Typed by what is given here; that it is what `start` asks for is held by `test/joined.test.ts`. */
export interface ForStarts {
  accounts: Pick<AgentAccounts, "folders" | "inUseId" | "startWith"> & {
    /** Whether it can begin, as far as the server knows. With a key nobody has to be signed in: then only the program has to be there. */
    ready(agent: AgentName, accountId: string, given?: Given): Promise<{ ready: true } | { ready: false; says: string }>
    /** Whether it stands at its allowance or its money. Undefined: not known. */
    atLimit(agent: AgentName, accountId: string): boolean | undefined
    /** Whether Claude Code with that account's folder would ask whether to trust this folder. Undefined: not known. */
    wouldAskTrust(accountId: string, folder: string): Promise<boolean | undefined>
    /** Claude Code's `permissions.deny` of the usual folder and of the one in use. Null: they couldn't be read. */
    neverRules(): Promise<readonly string[] | null>
    /** The look every start goes past, taken beforehand by who would end something for it. */
    lastLook: LookBeforeStart["look"]
    /** What a session goes with: the one place (`given.ts`). */
    given: Givens["make"]
    clean: Givens["clean"]
    over: Givens["over"]
    /** The same for an isolated session, whose door puts the key on outside it. Null: there is none any more. */
    inside(providerId: string): Record<string, string> | null
    /** One of the list, and what a person is told of it before a session goes there. Null: it isn't in the list. */
    entry(entryId: string): (RunsOnEntry & { sees: string; isSubscription: boolean }) | null
    /** What a start gets that names nothing. */
    forNew(): string
  }
  providers: {
    /** Null: not set up on this server. It is asked for when something is about to begin with it, so what is left there is read afresh (PROTOCOL §6.10). */
    get(providerId: string): {
      id: string
      name: string
      charges: boolean
      isFree(model: string | undefined): boolean
      price(model: string): { in: number; out: number } | null
    } | null
    nameOf(providerId: string): string | undefined
    /** The subscription: null. */
    uses(sessionId: string, providerId: string | null): Promise<void>
  }
  models: {
    list: Models["refs"]
    standard: Models["standard"]
    newestOn(): boolean
  }
}

export function forStarts(o: {
  givens: Givens
  runsOn: RunsOnList
  agentAccounts: AgentAccounts
  standing: Pick<Standing, "status" | "trouble">
  providers: Pick<Providers, "aboutToSpend" | "charges" | "freeModel" | "get" | "nameOf" | "price" | "setSessionProvider">
  models: Pick<Models, "refs" | "standard">
  newestOn(): boolean
  lastLook: LookBeforeStart
}): ForStarts {
  const { agentAccounts: many, standing, providers } = o
  return {
    accounts: {
      lastLook: (start, given) => o.lastLook.look(start, given),
      given: (asked) => o.givens.make(asked),
      clean: (given, base) => o.givens.clean(given, base),
      over: (given, added) => o.givens.over(given, added),
      inside: (id) => insideOf(providers.get(id)),
      entry(id) {
        const e = o.runsOn.list()?.entries.find((x) => x.entryId === id)
        return e ? { ...e, sees: seenBy(e.kind as EntryKind, providers.get(id)), isSubscription: e.kind === "subscription" || e.kind === "own_setup" } : null
      },
      forNew: () => o.runsOn.forNew(),
      startWith: (agent, id) => many.startWith(agent, id),
      folders: (agent) => many.folders(agent),
      inUseId: (agent) => many.inUseId(agent),
      async ready(agent, id, given) {
        await many.beforeStart(agent)
        const key = given !== undefined && given.providerId !== null
        if (key || many.inUseId(agent) === id) {
          const r = standing.status(agent).readiness
          return r.ready || (key && r.why === "signed_out") ? { ready: true } : { ready: false, says: r.says }
        }
        // Not known isn't a no: the agent says itself what it lacks.
        if (many.standsNow(agent, id).kind !== "signed_out") return { ready: true }
        const name = many.startWith(agent, id)?.name
        return { ready: false, says: name === undefined ? notSignedIn(WORD[agent]) : notSignedInTo(WORD[agent], name) }
      },
      // Only of the one in use is it known.
      atLimit(agent, id) {
        if (many.inUseId(agent) !== id) return undefined
        const t = standing.trouble(agent)?.trouble
        return t?.kind === "pay" || (t?.kind === "wait" && t.window !== "service")
      },
      async wouldAskTrust(id, folder) {
        const a = many.startWith("claude_code", id)
        // Claude Code keeps its own file beside the usual folder, and in an added one.
        const kept = a && (await objectIn(agentPath("claude_code", a.usual ? path.dirname(a.folder) : a.folder, ".claude.json", { for: "approvals" })))
        if (!kept) return undefined
        if (kept === "none") return true
        const projects = kept.projects as Record<string, { hasTrustDialogAccepted?: unknown } | null> | undefined
        // A yes to a folder counts for what lies in it.
        for (let d = path.resolve(folder); ; d = path.dirname(d)) {
          if (projects?.[d]?.hasTrustDialogAccepted === true) return false
          if (d === path.dirname(d)) return true
        }
      },
      async neverRules() {
        const usual = many.folders("claude_code").find((f) => f.usual)
        const inUse = many.startWith("claude_code")
        const out = new Set<string>()
        for (const folder of new Set([usual?.folder, inUse?.folder])) {
          if (folder === undefined) continue
          const s = await objectIn(agentPath("claude_code", folder, "settings.json"))
          if (!s) return null
          if (s === "none") continue
          const deny = (s.permissions as { deny?: unknown } | undefined)?.deny
          if (deny === undefined) continue
          if (!Array.isArray(deny) || deny.some((r) => typeof r !== "string")) return null
          for (const r of deny as string[]) out.add(r)
        }
        return [...out]
      },
    },
    providers: {
      get(id) {
        const p = providers.get(id)
        if (!p || p.removedAt !== undefined) return null
        if (providers.charges(id)) providers.aboutToSpend(id)
        return {
          id, name: p.name, charges: providers.charges(id),
          isFree: (model) => providers.freeModel(id, model),
          price: (model) => providers.price(id, model),
        }
      },
      nameOf: (id) => providers.nameOf(id),
      uses: (sessionId, id) => providers.setSessionProvider(sessionId, id ?? "subscription"),
    },
    models: {
      list: (agent: AgentName) => o.models.refs(agent),
      standard: (agent: AgentName) => o.models.standard(agent),
      newestOn: () => o.newestOn(),
    },
  }
}

/** A file of the agent's as the object it holds. Undefined: something is there that can't be read. */
async function objectIn(file: string): Promise<Record<string, unknown> | "none" | undefined> {
  const r = await readSettingsFile(file)
  if (r.kind !== "text") return r.kind === "none" ? "none" : undefined
  try {
    const v: unknown = JSON.parse(r.text)
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
