/** The joins to the pieces around it, by their own types: this file says nothing while it runs that the type check hasn't said before. */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { AccountAgent as CodexAgent, AccountsPort as ForCodex, IsolatedBox as CodexsBox } from "../../codex/src/ports.ts"
import type { HiddenLookUps } from "../../conversations/src/ports.ts"
import type { AccountsSource as ForSessions } from "../../sessions/src/ports.ts"
import type { Accounts as ForStartsAccounts, Models as ForStartsModels, Providers as ForStartsProviders } from "../../start/src/ports.ts"
import type { AccountAgent, AccountPlaces, Accounts, IsolatedBox } from "../src/index.ts"
import { manyWorld } from "./kit/many.ts"

/** Compiles only when what is handed in fits. */
const fits = <Port>(_: (given: never) => Port): void => {}
fits<ForStartsAccounts>((a: Accounts) => a.forStarts.accounts)
fits<ForStartsProviders>((a: Accounts) => a.forStarts.providers)
fits<ForStartsModels>((a: Accounts) => a.forStarts.models)
fits<HiddenLookUps>((a: Accounts) => a.hidden)
fits<ForSessions>((p: AccountPlaces) => p)
fits<ForCodex>((p: AccountPlaces) => p)
fits<AccountAgent>((x: CodexAgent) => x)
fits<IsolatedBox>((x: CodexsBox) => x)

test("every request that is this part's has its handler, and no other", { timeout: 60_000 }, async () => {
  const w = await manyWorld()
  try {
    assert.deepEqual(Object.keys(w.accounts.handlers).sort(), [
      "account.check", "accounts.add", "accounts.remove", "accounts.rename", "accounts.set_main", "accounts.signin", "accounts.signin.stop", "accounts.use",
      "activity.report", "agent.sign_out", "allowance.refresh", "models.list", "provider.check", "provider.credit", "provider.remove", "provider.save",
      "runs_on.services", "runs_on.use", "session.go_on", "signin.cancel", "signin.code", "signin.on_computer", "signin.start",
    ])
  } finally {
    await w.close()
  }
})
