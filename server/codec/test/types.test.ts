/**
 * What the compiler holds a handler and a writer to. Nothing here runs: `tsc -p .` fails when something that has to compile doesn't, and when an
 * error that is expected below stops being one. The functions go by what is asked of the types, not by the requests.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  defineHandlers, emptyHandlers, ok, ownQuestionDigest, refuse, trustDigest, writeCli, writeEvent, writeSpeech,
  type AccountOfSession, type AccountsOfAgent, type AgentAccount, type HandlerTable, type IsolatedChoices, type IsolatedSignIn, type KeptRoom, type ListedPlace,
  type OwnAnswers, type OwnQuestionAsked, type OwnQuestionWord, type PushProposal, type Reply, type RequestOf, type RequestType, type SealedFinish, type SealedImage,
  type SealedImageWord, type SealedLess, type SealedReached, type SealedRunMore, type SealedSignInPlace, type SealedTried, type SharedPart, type SigningIn,
  type SignInPlace, type StartMore, type StartReach, type Withdraw, type ToolCallNow, type ToolCallsList, type ToolCallsNow, type TrustedFolder,
} from "../src/index.ts"
import type { AgentFoldersFile, IsolatedAnswersFile } from "../../../contract/ts/storage.ts"

type Device = { deviceId: string }
const none = emptyHandlers<Device>()

/** A table names every request; each handler has its own request, and the context it is run with. */
function whatAHandlerIsGiven() {
  defineHandlers<Device>({
    ...none,
    "session.rename": (r) => ok({ taken: r.name.length > 60 ? "later" : "now" }),
    "session.stop": (_r, c) => (c.deviceId ? ok({ done: true, already: false }) : refuse("not_controllable", "Only watched.")),
    "changes.diff": (r) => ok({ kind: "unchanged", path: r.path }),
    "accounts.add": (r) => { const parts: SharedPart[] = r.shares; return parts.length > 4 ? refuse("too_large", "x", "no", { limit: 10, limitUnit: "accounts" }) : ok({ accountId: "a", attemptId: "b" }) },
    // @ts-expect-error a page of the chat has no `text`
    "chat.page": (r) => ok({ entries: [], reachedStart: r.text === "" }),
    // @ts-expect-error the state of the isolated sessions is asked for without a folder
    "sealed.status": (r) => refuse(r.folder ? "machine_cannot" : "machine_cannot", "x"),
    // @ts-expect-error the note has three words, and no switch
    "isolated_note.set": (r) => refuse(r.on ? "feature_off" : "feature_off", "x"),
  })
  // @ts-expect-error one request without a place
  const gap: HandlerTable<Device> = { ...none, "schedule.put": undefined }
  // @ts-expect-error nearly all without one
  const one: HandlerTable<Device> = { "session.stop": null }
  void [gap, one]
}

/** What is told apart by kind has no unknown kind left once it was read. */
function kindsAreClosed() {
  defineHandlers<Device>({
    ...none,
    "accounts.signin": (r) => (r.where.kind === "isolated" ? refuse("machine_cannot", "x") : ok({ attemptId: r.where.accountId })),
    "isolated_answers.give": (r) => { const q: OwnQuestionWord = r.question; return q === "welcome" && r.choice === undefined ? refuse("invalid", "x", "no", { field: "choice" }) : ok({ done: true, already: true }) },
    "isolated_answers.take_back": (r) => { const w: Withdraw = r.what; return w.kind === "folder" && w.folder ? refuse("feature_off", "x") : ok({ done: true, already: false }) },
    "isolated_choices.change": (r) => { if (r.change.kind === "put_list") void r.change.places; return refuse("too_large", "x") },
    "menu.choose": (r) => (r.press.kind === "allow" && r.press.digest ? refuse("menu_changed", "x") : ok({ done: true, already: false })),
    "schedule.put": (r) => (r.what.kind === "message" ? refuse("gone", "That session is gone.") : refuse("would_ask", "It would ask.", "no", { wouldAsk: "trust" })),
    "sealed.image.build": (r) => { const i: SealedImageWord = r.image ?? "with_tools"; return i ? ok({ done: true, already: false }) : refuse("feature_off", "x") },
    "sealed.work.bring": (r) => (r.how.kind === "branch" ? ok({ how: "branch", branch: r.how.name, files: 1, commits: 1, notBrought: [], at: 1 }) : refuse("folder_changed", "x", "no", { realFolder: { state: "moved_on", files: [] } })),
  })
}

declare function startOrdinary(network: "home_network" | "internet_only"): void
declare function startWithoutPlaces(network: "home_network" | "internet_only" | "maker_only"): void

/** PROTOCOL §11.12: whoever starts a session can't take one that reaches less for an ordinary one, or one held to places for another. */
function lessIsNeverOverlooked() {
  defineHandlers<Device>({
    ...none,
    "session.start": (r) => {
      const { sealed } = r
      if (!sealed) return ok({ sessionId: "s" })
      // @ts-expect-error it may be `less`
      startOrdinary(sealed.network)
      if (sealed.network !== "less") { startOrdinary(sealed.network); return ok({ sessionId: "s" }) }
      const less: StartReach = sealed.less
      // @ts-expect-error it may be held to places
      startWithoutPlaces(less.network)
      if (less.network === "places") void less.places.names
      const [finish, image]: [SealedFinish | undefined, SealedImageWord | undefined] = [sealed.finish, sealed.image]
      return finish || image === "small" ? refuse("busy", "x") : refuse("not_shut", "x", "now", { field: "sealed.less" })
    },
  })
  const start = { type: "session.start", requestId: "r", folder: "/orchard", agent: "claude_code", caution: "ask" } as const
  type Start = RequestOf<"session.start">
  const right: Start[] = [
    { ...start, sealed: { network: "internet_only", readFolders: [], writeFolders: ["/orchard/pears"] } },
    { ...start, sealed: { network: "less", readFolders: [], less: { network: "maker_only", clean: "no" } } },
    { ...start, sealed: { network: "less", readFolders: [], less: { network: "places", clean: "no", places: { lists: ["packages"], names: [] } }, minutes: 30, finish: { kind: "never" } } },
  ]
  // @ts-expect-error less, without what is left
  const unsaid: Start = { ...start, sealed: { network: "less", readFolders: [] } }
  // @ts-expect-error what is left, beside an ordinary network
  const both: Start = { ...start, sealed: { network: "internet_only", readFolders: [], less: { network: "maker_only", clean: "no" } } }
  // @ts-expect-error places, without saying which
  const which: StartReach = { network: "places", clean: "no" }
  // @ts-expect-error places, beside another reach
  const beside: StartReach = { network: "maker_only", clean: "no", places: { lists: ["packages"], names: [] } }
  void [right, unsaid, both, which, beside]
}

declare const calls: ToolCallsList
declare const proposal: PushProposal
declare const room: KeptRoom

/** What stands in `ok` is the request's own result. */
function whatItMayAnswer() {
  defineHandlers<Device>({
    ...none,
    "accounts.use": (r) => (r.basedOn ? refuse("stale", "x", "now") : ok({ done: true, already: false, running: 0 })),
    "message.send": (r) => (r.ifStill ? refuse("moved_on", "It said more since.") : ok({ delivered: "typed", sessionId: r.sessionId, missing: [] })),
    "release.notes": (r) => ok({ notes: r.since ? [] : [{ version: "9.0.0", markdown: "x", cut: false }], readAt: 1 }),
    "sealed.kept.read": () => ok(room),
    "sealed.more_time": (r) => (r.endsAt > 0 ? ok({ endsAt: r.endsAt, moreMinutes: 0 }) : refuse("stale", "x")),
    "sealed.work.proposal": () => ok(proposal),
    "session.restart": (r) => (r.accountId ? ok({ done: true, already: false, sessionId: "s" }) : r.trust?.digest ? ok({ done: true, already: false, handedOver: true }) : ok({ done: true, already: false, movedTo: { id: "claude-opus-5-6", label: "Opus 5.6" } })),
    "session.tool_calls": (r) => (r.sessionId ? ok(calls) : refuse("gone", "x")),
    // @ts-expect-error an answer says whether it was so already
    "accounts.set_main": () => ok({ done: true }),
    // @ts-expect-error a pass has its end
    "speech.pass": () => ok({ pass: "p" }),
    // @ts-expect-error following gives the whole view, not one file's
    "changes.follow": () => ok({ kind: "unchanged", path: "a" }),
    // @ts-expect-error `done` is true, not a word
    "schedule.remove": () => ok({ done: "yes", already: false }),
    // @ts-expect-error it says how much was freed
    "sealed.kept.discard": () => ok({ done: true, already: false }),
    // @ts-expect-error a cleared session goes on as another, which is named
    "session.clear": () => ok({ done: true, already: false }),
    // @ts-expect-error now or later, and no third word
    "session.set_caution": async () => ok({ turnUnderway: "soon" }),
    // @ts-expect-error a result by itself is no reply
    "session.use": () => ({ memory: { kind: "unknown", why: "not_known" }, usesPlanWindows: true, readAt: 1 }),
    // @ts-expect-error how the recogniser stands, not that something was done
    "speech.check": () => ok({ done: true, already: false }),
  })
}

/** Every refusal is one PROTOCOL.md lists for the request, or a general one. */
function whatItMayRefuseWith() {
  defineHandlers<Device>({
    ...none,
    "sealed.work.push": () => refuse("not_pushed", "x", "later"),
    "session.end": async () => refuse("server_broke", "The clerk dropped it.", "now"),
    "session.move_provider": () => refuse("forbidden", "x"),
    "session.pick_up": (r) => (r.accountId ? refuse("gone", "x", "no", { field: "accountId" }) : r.trust ? refuse("machine_cannot", "x") : refuse("needs_trust", "x")),
    "session.restart": () => refuse("not_shut", "x"),
    "session.tool_call.stop": (r) => (r.callId === "" ? refuse("terminal_has_words", "x", "no", { terminalWords: { text: "a", digest: "b" } }) : ok({ done: true, already: false })),
    "speech.pass": () => refuse("busy", "x", "later"),
    // @ts-expect-error `stale` is for what names a list it saw
    "accounts.add": () => refuse("stale", "x"),
    // @ts-expect-error the usual folder can't be removed; renaming it is fine
    "accounts.rename": () => refuse("forbidden", "x"),
    // @ts-expect-error nothing starts when a schedule is set
    "schedule.put": () => refuse("not_shut", "x"),
    // @ts-expect-error whether it would ask was found out when it was set
    "schedule.run_now": () => refuse("would_ask", "x"),
    // @ts-expect-error a branch at home isn't pushed
    "sealed.work.bring": () => refuse("not_pushed", "x"),
    // @ts-expect-error reading compares with no folder
    "sealed.work.read": () => refuse("folder_changed", "x"),
    // @ts-expect-error trust is asked where a session begins, not where it is cleared
    "session.clear": () => refuse("needs_trust", "x"),
    // @ts-expect-error going back starts from what is there now
    "session.go_back": () => refuse("stale", "x"),
    // @ts-expect-error `moved_on` is a message's
    "toolserver.signin.finish": () => refuse("moved_on", "x"),
  })
  // @ts-expect-error a restart names nothing it saw
  const restart: HandlerTable<Device>["session.restart"] = () => refuse("stale", "x")
  // @ts-expect-error stopping starts no agent
  const stop: HandlerTable<Device>["session.stop"] = () => refuse("not_shut", "x")
  // @ts-expect-error nor does it need a yes
  const stopAsks: HandlerTable<Device>["session.stop"] = () => refuse("needs_confirmation", "x")
  const right: [Reply<"ask.answer">, Reply<"schedule.put">] = [
    { refused: { cause: "already_settled", says: "Answered on the computer.", retry: "no" } },
    { refused: { cause: "too_large", says: "Fifty already.", retry: "no", limit: 50, limitUnit: "schedules" } },
  ]
  // @ts-expect-error a menu's, not a question's
  const wrong: Reply<"ask.answer"> = { refused: { cause: "menu_changed", says: "x", retry: "no" } }
  void [restart, stop, stopAsks, right, wrong]
}

/** A request made by hand has every field, and only words of the contract. */
function requestsHaveTheirWords() {
  const right: { [K in RequestType]?: RequestOf<K> } = {
    "isolated_note.set": { type: "isolated_note.set", requestId: "r", note: "always" },
    "message.send": { type: "message.send", requestId: "r", sessionId: "s", messageId: "m", text: "t", attachments: [] },
    "settings.change": { type: "settings.change", requestId: "r", setting: "agents_no_internet", on: true },
  }
  // @ts-expect-error a message has an id of its own
  const message: RequestOf<"message.send"> = { type: "message.send", requestId: "r", sessionId: "s", text: "t", attachments: [] }
  // @ts-expect-error no such switch
  const setting: RequestOf<"settings.change"> = { type: "settings.change", requestId: "r", setting: "sealed_everything", on: true }
  // @ts-expect-error not one of the three
  const note: RequestOf<"isolated_note.set"> = { type: "isolated_note.set", requestId: "r", note: "sometimes" }
  // @ts-expect-error a part nobody can share
  const add: RequestOf<"accounts.add"> = { type: "accounts.add", requestId: "r", agent: "codex", name: "Work", shares: ["plugins"] }
  // @ts-expect-error an answer is for the words seen
  const give: RequestOf<"isolated_answers.give"> = { type: "isolated_answers.give", requestId: "r", agent: "claude_code", question: "welcome" }
  // @ts-expect-error an image is one of two
  const build: RequestOf<"sealed.image.build"> = { type: "sealed.image.build", requestId: "r", image: "mine" }
  // @ts-expect-error no request keeps a sign-in in an app
  const keep: RequestOf<"signins.keep"> | undefined = undefined
  void [right, message, setting, note, add, give, build, keep]
}

declare const accounts: AccountsOfAgent[]
declare const answers: OwnAnswers[]

/** Events and the command's records: what isn't the server's, or has a field nobody may see, doesn't compile. */
function whatLeaves() {
  writeEvent({ type: "accounts_changed", seq: 1, accounts })
  writeEvent({ type: "isolated_answers_changed", seq: 1, answers, changedBy: "Priya's phone" })
  // @ts-expect-error no such event
  writeEvent({ type: "signins_changed", seq: 1, signIns: [] })
  // @ts-expect-error the app's
  writeSpeech({ type: "speech.stop", takeId: "t", keep: true })
  writeCli("cli.accounts", { at: 1, accounts })
  writeCli("cli.refused", { cause: "answer_in_app", says: "x", exitCode: 69 })
  writeCli("cli.sealed.started", { sessionId: "s", endsAt: 1 })
  // @ts-expect-error what has only begun has no exit code
  writeCli("cli.sealed.started", { sessionId: "s", endsAt: 1, exitCode: 0 })
  // @ts-expect-error what was refused has one
  writeCli("cli.refused", { cause: "usage", says: "x" })
  // @ts-expect-error no field a sign-in could stand in
  const account: Partial<AgentAccount> = { token: "x" }
  // @ts-expect-error nor one for what a call was given
  const call: Partial<ToolCallNow> = { input: "x" }
  void [account, call]
}

/** Types other parts take from here, by name. */
type Handed = [
  AccountOfSession, AgentFoldersFile, IsolatedAnswersFile, IsolatedChoices, IsolatedSignIn, ListedPlace, OwnQuestionAsked, SealedImage, SealedLess, SealedReached,
  SealedRunMore, SealedSignInPlace, SealedTried, SigningIn, SignInPlace, StartMore, ToolCallsNow, TrustedFolder,
]
function whatIsHandedOn(_: Handed): [string, string] {
  return [ownQuestionDigest({ question: "welcome", words: "x" }), trustDigest("/orchard", "x")]
}

test("what is above compiles, and what mustn't doesn't (`npm run check`)", () => {
  for (const f of [whatAHandlerIsGiven, kindsAreClosed, lessIsNeverOverlooked, whatItMayAnswer, whatItMayRefuseWith, requestsHaveTheirWords, whatLeaves, whatIsHandedOn]) assert.equal(typeof f, "function")
})
