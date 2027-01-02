/** What a person reads: letter for letter as the contract's samples have it, wherever one has it. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { sample } from "./kit/world.ts"
import * as SAYS from "../src/says.ts"
import { ANSWER_WAIT, SIGN_IN_PAGE_WAIT } from "../src/limits.ts"

const CLAUDE = "Claude Code"
const refused = (name: string): string => sample(name).refused.says
const asked = (name: string): string => sample(name).refused.confirmation.says
/** Every `says` anywhere in a sample. */
function said(name: string): string[] {
  const out: string[] = []
  const walk = (v: unknown): void => {
    if (typeof v !== "object" || v === null) return
    for (const [k, x] of Object.entries(v)) k === "says" && typeof x === "string" ? out.push(x) : walk(x)
  }
  walk(sample(name))
  return out
}

test("the refusals and questions of the accounts are the samples' own sentences", () => {
  const pairs: [string, string][] = [
    [refused("accounts.add.answer~busy"), SAYS.finishOrStop(CLAUDE)],
    [refused("accounts.add.answer~managed"), SAYS.ORGANISATION_DECIDES(CLAUDE)],
    [refused("accounts.add.answer~name-taken"), SAYS.accountNameTaken("Work")],
    [refused("accounts.add.answer~too-many"), SAYS.tooManyAccounts(CLAUDE)],
    [refused("accounts.remove.answer~did-not-sign-out"), SAYS.didntSignOutOf(CLAUDE, "Work")],
    [refused("accounts.remove.answer~in-use"), SAYS.accountInUse("Work")],
    [asked("accounts.remove.answer~needs-confirmation"), SAYS.removesAccount(CLAUDE, "Work", 41)],
    [refused("accounts.remove.answer~usual"), SAYS.usualFolder(CLAUDE)],
    [refused("accounts.rename.answer~gone"), SAYS.ACCOUNT_REMOVED],
    [refused("accounts.rename.answer~name-taken"), SAYS.accountNameTaken("Home")],
    [refused("accounts.set_main.answer~gone"), SAYS.ACCOUNT_REMOVED],
    [refused("accounts.signin.answer~busy"), SAYS.beingSignedIn("Codex")],
    [refused("accounts.signin.answer~gone"), SAYS.ACCOUNT_GONE],
    [refused("signin.start.answer~machine-cannot"), SAYS.KEYCHAIN_LOCKED],
    [asked("accounts.signin.answer~replaces"), SAYS.signsInAgain("Choir committee", "c…e@choir.example", 2)],
    [refused("accounts.use.answer~gone"), SAYS.ACCOUNT_REMOVED],
    [refused("accounts.use.answer~managed"), SAYS.setOutside("CLAUDE_CONFIG_DIR")],
    [asked("accounts.use.answer~needs-confirmation"), SAYS.usesFromNow("Work", ["Home"], 3)],
    [refused("accounts.use.answer~not-signed-in"), SAYS.notSignedInTo(CLAUDE, "Work")],
    [refused("accounts.use.answer~stale"), SAYS.ACCOUNTS_CHANGED_SINCE],
  ]
  for (const [theirs, ours] of pairs) assert.equal(ours, theirs)
})

test("what stands beside an account in the picture is the samples' own", () => {
  const has = (name: string, says: string): void => assert.ok(said(name).includes(says), `${name}: ${says}`)
  has("accounts_changed~closed-too-early", SAYS.CLOSED_EARLY)
  has("accounts_changed~managed", SAYS.ORGANISATION_DECIDES(CLAUDE))
  has("accounts_changed~not-installed", SAYS.notInstalledHere("Codex"))
  has("accounts_changed~not-known", SAYS.didntAnswerWithin(CLAUDE, ANSWER_WAIT))
  has("accounts_changed~not-known", SAYS.FOLDER_UNREAD)
  has("accounts_changed~set-outside", SAYS.setOutside("CODEX_HOME"))
  has("accounts_changed~sign-in-failed", SAYS.noTerminal("attic-box"))
  has("accounts_changed~too-old", SAYS.tooOldToSay("Codex"))
  has("signin.start.answer~busy", SAYS.SOMEBODY_ADDS)
  has("signin_changed~agent-failed", SAYS.ENDED_BEFORE)
  has("agent_changed~not-installed", SAYS.notInstalled("Codex", "attic-box"))
})

test("the providers' sentences are the samples' own", () => {
  const pairs: [string, string][] = [
    [refused("provider.save.answer~line-break"), SAYS.KEY_LINE_BREAK],
    [refused("provider.save.answer~new-host"), SAYS.ANOTHER_HOST],
    [refused("provider.save.answer~plain-address"), SAYS.PLAIN_ADDRESS],
    [refused("provider.save.answer~stale"), SAYS.CHANGED_SINCE],
    [asked("provider.remove.answer~needs-confirmation"), SAYS.removesProvider("Basalt relay", 2)],
  ]
  for (const [theirs, ours] of pairs) assert.equal(ours, theirs)
  assert.match(refused("provider.save.answer~name-taken"), /^".+" is in the list already\. Choose another name\.$/)
})

test("one is said as one, and a number in a sentence is the number that holds", () => {
  assert.equal(SAYS.removesProvider("X", 1), "Open the 1 session with X first and choose another provider there, if it is to go on without a stop. Otherwise it waits for you to choose: Nebrio takes none for you, not even the subscription. The key is deleted here, and to add this provider again you will need it.")
  assert.equal(SAYS.usesFromNow("Work", ["Home"], 1), 'New sessions start with "Work" from now on, in its own folder. 1 session runs with "Home"; it stays there until it is restarted.')
  assert.equal(SAYS.removesAccount(CLAUDE, "Work", 1).endsWith("and so does its 1 conversation here."), true)
  assert.match(SAYS.KEY_LENGTH, /4,096/)
  assert.match(SAYS.NO_PAGE, new RegExp(`${SIGN_IN_PAGE_WAIT / 1000} seconds`))
})

test("TS-94: nothing that is said of a limit, of money or of going on names another account", () => {
  const texts = [SAYS.CLEAR_ALREADY, SAYS.GO_ON_AFTER_LIMIT, SAYS.GO_ON_AFTER_PROVIDER, SAYS.NOT_CLEAR, SAYS.NOT_KEPT, SAYS.NOT_STOPPED, SAYS.NOT_TAKEN, SAYS.STOPPED_WITH_AN_ERROR, SAYS.TYPE_CONTINUE, ...Object.values(SAYS.OFFERED), SAYS.UNARRANGED, SAYS.FIRST.answer, SAYS.FIRST.pay, SAYS.FIRST.provider]
  for (const t of texts) assert.doesNotMatch(t!, /account/i)
})

test("each sentence is said somewhere, and none is written a second time beside this list", () => {
  const src = path.resolve(import.meta.dirname, "../src")
  const files = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && f !== "says.ts").map((f) => [f, fs.readFileSync(path.join(src, f), "utf8")] as const)
  for (const [name, v] of Object.entries(SAYS)) {
    assert.ok(files.some(([, t]) => new RegExp(`\\b${name}\\b`).test(t)), `${name} isn't said anywhere`)
    if (typeof v === "string") for (const [f, t] of files) assert.ok(!t.includes(v), `${name} is written again in ${f}`)
  }
  for (const [f, t] of files) for (const m of t.matchAll(/\bsays: "([^"]+)"/g)) assert.fail(`${f} has a sentence of its own: ${m[1]}`)
})
