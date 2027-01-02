/**
 * The requests this part answers (PROTOCOL §6.8, §11.5, and `session.go_on` of §6.5), for the live core's `serve`. Whether a feature is there at
 * all is settled before one gets here.
 */
import { ok, refuse, type AgentKind, type ReportPeriod } from "../../codec/src/index.ts"
import type { Handlers } from "../../live/src/index.ts"
import type { Activity } from "./activity.ts"
import type { AccountRefused, AgentAccounts } from "./agent-accounts/service.ts"
import { ACCOUNTS_MOST, SIGN_IN_FIRST_PAGE } from "./limits.ts"
import type { Models } from "./models.ts"
import type { AgentName, Storage } from "./ports.ts"
import type { Providers, Refused } from "./providers/index.ts"
import { SERVICES } from "./providers/services.ts"
import type { RunsOnList } from "./runs-on.ts"
import * as SAYS from "./says.ts"
import type { SignIns } from "./signin.ts"
import { WORD, type Standing } from "./standing.ts"
import type { Action, Stops } from "./stops.ts"

export interface Requests {
  standing: Standing
  signIns: SignIns
  agentAccounts: AgentAccounts
  providers: Providers
  runsOn: RunsOnList
  stops: Stops
  models: Models
  activity: Activity
  remembered: Pick<Storage["remembered"], "forget">
  computer(): string
  withCodex(): boolean
  /** Claude Code's own sign-out of the account in use; whether it says so itself afterwards. */
  signOut(): Promise<boolean>
}

export function accountRequests(a: Requests): Handlers {
  const nameOf = (agent: AgentKind): AgentName => (agent === "codex" ? "codex" : "claude_code")
  const refuseWithoutCodex = () => refuse("feature_off", SAYS.codexTurnedOff(a.computer()))
  const off = (agent: AgentKind): boolean => agent === "codex" && !a.withCodex()
  const many = a.agentAccounts
  /** Whose the account in use is, covered in half. */
  const whose = (): string | undefined => {
    const s = many.standsNow("claude_code", many.inUseId("claude_code"))
    return s.kind === "signed_in" ? s.whose : undefined
  }
  // Which causes each request can have is kept to where they are made; the codec looks once more as it writes.
  const accountRefused = (r: AccountRefused): never => refused(r) as never
  const refused = (r: AccountRefused) => {
    if (r.refused === "invalid") return refuse("invalid", r.says, r.retry, { field: r.field ?? "accountId" })
    if (r.refused === "too_large") return refuse("too_large", r.says, r.retry, { limit: r.limit ?? ACCOUNTS_MOST, limitUnit: "accounts", size: r.limit ?? ACCOUNTS_MOST })
    return refuse(r.refused, r.says, r.retry)
  }
  const sayProviderRefused = (r: Refused): never =>
    (r.cause === "invalid" ? refuse("invalid", r.says, "no", { field: r.field ?? "providerId" }) : refuse(r.cause, r.says, r.cause === "stale" ? "now" : r.cause === "server_broke" ? "later" : "no", r.field !== undefined ? { field: r.field } : {})) as never

  return {

    // ---- Signing in to Claude Code from the phone

    "signin.start": async (req, ctx) => {
      const can = a.standing.canSignIn()
      if (!can.ok) return refuse("machine_cannot", can.says)
      if (many.signingIn("claude_code")) return refuse("busy", SAYS.SOMEBODY_ADDS, "later")
      let s = a.signIns.running() ? a.signIns.current() : undefined
      if (!s) {
        const replacing = a.standing.signedIn()
        const no = replacing ? ctx.ask({ kind: "replace_account", says: SAYS.replacesAccount(whose(), a.computer()) }) : undefined
        if (no) return no
        a.standing.setSignInRunning(true)
        s = a.signIns.start(req.kind, replacing)
      }
      const { attemptId } = s
      // The answer holds the page's address: once that is of no use, it is kept nowhere (AS-1).
      a.signIns.whenOver(attemptId, () => void a.remembered.forget(ctx.deviceId, ctx.requestId).catch(() => {}))
      const now = (await a.signIns.settled(attemptId, SIGN_IN_FIRST_PAGE)) ?? s
      if ("says" in now.step && now.step.says === SAYS.KEYCHAIN_LOCKED) return refuse("machine_cannot", SAYS.KEYCHAIN_LOCKED)
      return ok(now)
    },
    "signin.code": async (req) => {
      const r = await a.signIns.code(req.attemptId, req.code)
      return "refused" in r ? refuse(r.refused, r.says, "later") : ok(r.ok)
    },
    "signin.cancel": async (req) => ok({ done: true, already: a.signIns.cancel(req.attemptId).already }),
    "signin.on_computer": async (req) => {
      const r = await a.signIns.onComputer(req.attemptId)
      return "refused" in r ? refuse(r.refused, r.says) : ok({ done: true, already: false })
    },
    "agent.sign_out": async (req, ctx) => {
      if (off(req.agent)) return refuseWithoutCodex()
      if (nameOf(req.agent) === "codex") return refuse("machine_cannot", SAYS.CODEX_SIGNS_OUT_THERE)
      const can = a.standing.canSignIn()
      if (!can.ok) return refuse("machine_cannot", can.says)
      if (a.standing.auth()?.loggedIn === false) return ok({ done: true, already: true })
      const no = ctx.ask({ kind: "sign_out_everywhere", says: SAYS.signsOutAll(WORD.claude_code, a.computer()), command: "claude auth logout" })
      if (no) return no
      return (await a.signOut()) ? ok({ done: true, already: false }) : refuse("machine_cannot", SAYS.didntSignOut(WORD.claude_code))
    },

    // ---- How an account stands

    "account.check": async (req) => {
      if (off(req.agent)) return refuseWithoutCodex()
      const agent = nameOf(req.agent)
      // Its page is open: how each of its accounts stands is asked too.
      void many.look(agent)
      return ok(await a.standing.check(agent))
    },
    "allowance.refresh": async (req) => {
      if (off(req.agent)) return refuseWithoutCodex()
      const agent = nameOf(req.agent)
      if (a.standing.installed(agent) === false) return refuse("machine_cannot", SAYS.notInstalled(WORD[agent], a.computer()))
      if (agent === "claude_code" && a.signIns.running()) return refuse("busy", SAYS.SIGN_IN_FIRST, "later")
      const read = await a.standing.refreshAllowance(agent)
      return read ? ok(read) : refuse("server_broke", SAYS.didntAnswer(WORD[agent]), "later")
    },

    // ---- Providers

    "provider.check": async (req) => {
      const r = await a.providers.check(req)
      return "refused" in r ? sayProviderRefused(r) : ok(r.ok)
    },
    "provider.save": async (req) => {
      const r = await a.providers.save(req)
      return "refused" in r ? sayProviderRefused(r) : ok(r.ok)
    },
    "provider.remove": async (req, ctx) => {
      if (req.providerId === "subscription") return refuse("invalid", SAYS.SUBSCRIPTION_STAYS, "no", { field: "providerId" })
      const e = a.providers.get(req.providerId)
      if (!e) return refuse("gone", SAYS.PROVIDER_GONE)
      if (e.removedAt !== undefined) return ok({ done: true, already: true })
      const no = ctx.ask({ kind: "remove_provider", says: SAYS.removesProvider(e.name, a.providers.whoUses(req.providerId).length) })
      if (no) return no
      const r = await a.providers.remove(req.providerId)
      if ("refused" in r) return sayProviderRefused(r)
      ctx.afterAnswer(() => void a.stops.lookAll())
      return ok({ done: true, already: r.ok.already })
    },
    // ---- What Claude Code runs on

    "runs_on.services": async () => ok({ services: [...SERVICES] }),
    "runs_on.use": async (req, ctx) => {
      const r = await a.runsOn.use({ entryId: req.entryId, basedOn: req.basedOn, deviceId: ctx.deviceId }, (q) => ctx.ask(q))
      if ("ask" in r) return r.ask
      return "refused" in r ? (r.refused === "invalid" ? refuse("invalid", r.says, r.retry, { field: "entryId" }) : accountRefused(r)) : ok(r.ok)
    },

    "provider.credit": async (req) => {
      const r = await a.providers.credit(req.providerId)
      return "refused" in r ? sayProviderRefused(r) : ok(r.ok)
    },
    "models.list": async (req) => {
      if (off(req.agent)) return refuseWithoutCodex()
      const r = await a.models.list(nameOf(req.agent), req.providerId, req.query)
      return "gone" in r ? refuse("gone", r.gone) : ok(r)
    },

    "activity.report": async (req) => ok(await a.activity.report(req.period as ReportPeriod)),

    "session.go_on": async (req) => {
      const r = await a.stops.whatNext(req.sessionId, req.action as Action)
      if ("ok" in r) return ok({ whatNext: r.ok })
      if (r.refused === "moved") {
        const to = a.stops.o.sessions.movedTo(req.sessionId)
        return to ? refuse("moved", r.says, "no", { moved: to }) : refuse("gone", SAYS.SESSION_GONE)
      }
      if (r.refused === "not_controllable") return refuse("not_controllable", r.says, "no", { howAtTerminal: r.howAtTerminal ?? SAYS.TYPE_CONTINUE })
      return refuse(r.refused, r.says, r.refused === "busy" ? "later" : "no")
    },

    // ---- Several accounts for each agent

    "accounts.add": async (req, ctx) => {
      if (off(req.agent)) return refuseWithoutCodex()
      const r = await many.add({ agent: nameOf(req.agent), name: req.name, shares: req.shares, deviceId: ctx.deviceId })
      return "refused" in r ? accountRefused(r) : ok(r.ok)
    },
    "accounts.signin": async (req, ctx) => {
      if (off(req.agent)) return refuseWithoutCodex()
      const asked = { agent: nameOf(req.agent), where: req.where, deviceId: ctx.deviceId }
      const r = await many.signIn(asked, (q) => ctx.ask(q))
      return "ask" in r ? r.ask : "refused" in r ? accountRefused(r) : ok(r.ok)
    },
    "accounts.signin.stop": async (req, ctx) => ok(many.stopSignIn(req.attemptId, ctx.deviceId)),
    "accounts.use": async (req, ctx) => {
      if (off(req.agent)) return refuseWithoutCodex()
      const r = await many.use({ agent: nameOf(req.agent), accountId: req.accountId, basedOn: req.basedOn, deviceId: ctx.deviceId }, (q) => ctx.ask(q))
      return "ask" in r ? r.ask : "refused" in r ? accountRefused(r) : ok(r.ok)
    },
    "accounts.rename": async (req, ctx) => {
      if (off(req.agent)) return refuseWithoutCodex()
      const r = await many.rename({ agent: nameOf(req.agent), accountId: req.accountId, name: req.name, deviceId: ctx.deviceId })
      return "refused" in r ? accountRefused(r) : ok(r.ok)
    },
    "accounts.set_main": async (req, ctx) => {
      if (off(req.agent)) return refuseWithoutCodex()
      const r = await many.setMain({ agent: nameOf(req.agent), accountId: req.accountId, deviceId: ctx.deviceId })
      return "refused" in r ? accountRefused(r) : ok(r.ok)
    },
    "accounts.remove": async (req, ctx) => {
      if (off(req.agent)) return refuseWithoutCodex()
      const r = await many.remove({ agent: nameOf(req.agent), accountId: req.accountId, deviceId: ctx.deviceId }, (q) => ctx.ask(q))
      return "ask" in r ? r.ask : "refused" in r ? accountRefused(r) : ok(r.ok)
    },
  }
}
