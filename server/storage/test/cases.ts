/** Every JSON file the server keeps, with one change to it: the tables of `files.test.ts` and `power.test.ts` go over these. */
import type { StateFolder } from "../src/state-folder.ts"
import type { ServerStorage } from "../src/index.ts"
import { FILES, Files, type FileKind, type NoteStore, type StandingFile } from "../src/files.ts"
import { SealKey } from "../src/seal.ts"
import { SettingsStore, PLAIN } from "../src/stores/settings.ts"
import { IsolatedChoicesStore } from "../src/stores/isolated-choices.ts"
import { IsolatedAnswersStore } from "../src/stores/isolated-answers.ts"
import { AgentFoldersStore } from "../src/stores/agent-folders.ts"
import { RememberedStore } from "../src/stores/remembered.ts"
import { KeptMessagesStore } from "../src/stores/kept-messages.ts"
import { RedirectsStore, SessionsStateStore, RefusedCallsStore, WaitingStore } from "../src/stores/sessions.ts"
import { ContinuationsStore } from "../src/stores/continuations.ts"
import { AccountsStore, ProvidersStore, SessionUseStore } from "../src/stores/accounts.ts"
import { SelfUpdateStore, AppOfferStore, SetupHistoryStore, UpkeepStore } from "../src/stores/upkeep.ts"
import { SchedulesStore } from "../src/stores/schedules.ts"
import { SealedLineStore } from "../src/stores/sealed-line.ts"
import { TurnedCallsStore } from "../src/stores/turned-calls.ts"
import { AwaitedStore } from "../src/stores/awaited.ts"
import { samples, queued, T0 } from "./samples.ts"

export const DEFAULTS = { projectsFolder: "/home/owner/projects", phoneWayIn: true }
export const PHONE = { kind: "device", deviceId: "phone-1", deviceName: "Pantry phone" } as const

/** What the tables need of a store, whichever it is. */
export interface Opened {
  get(): any
  /** `file`, `missing`, or how it was lost. */
  found: string
  change(): Promise<unknown>
}

export interface Case {
  file: string
  open: (f: StateFolder) => Promise<Opened>
  /** The same store out of the opened whole. */
  of: (s: ServerStorage) => Promise<Opened>
  isEmpty: (v: any) => boolean
  /** After damage, where that differs from an empty one. */
  isLost?: (v: any) => boolean
  /** Whether the change can be seen. */
  isChanged: (v: any) => boolean
  /** What the owner hears besides that it was set aside. */
  alsoTold?: string
  mode?: number
  /** Fields its seal doesn't cover; there: it is sealed. */
  sealedBut?: readonly string[]
  /** Damaged: its whole folder is deleted. */
  goes?: string
  /** The change is answered though the disk refuses. */
  staysInMemory?: true
}

type Plain = { store: { get(): any; origin: string } }
type Sealed = { store: { get(): any; found: string } }

function typed<S extends Plain | Sealed>(c: Omit<Case, "of" | "open"> & { open: (f: StateFolder) => Promise<S>; of: (s: ServerStorage) => S | Promise<S>; change: (s: S) => Promise<unknown> }): Case {
  const opened = (s: S): Opened => ({ get: () => s.store.get(), found: "found" in s.store ? s.store.found : s.store.origin, change: () => c.change(s) })
  return { ...c, open: async (f) => opened(await c.open(f)), of: async (s) => opened(await c.of(s)) }
}

/** A file of the catalogue, changed by a field of ours. */
function listed<T, Ids extends string[]>(k: StandingFile<T, Ids>, isEmpty: (v: any) => boolean, more: Partial<Case>, ...ids: Ids): Case {
  const open = async (files: Files): Promise<Opened> => {
    const s = await files.open(k, ...ids)
    return { get: () => s.get(), found: s.origin, change: () => s.update((d: any) => (d.added = "by a test")) }
  }
  return { file: k.path(...ids), mode: k.mode, isEmpty, isChanged: (v) => v.added === "by a test", open: (f) => open(new Files(f)), of: (s) => open(s.files), ...more }
}

const withKey = <S>(open: (f: StateFolder, key: SealKey) => Promise<S>) => (f: StateFolder) => open(f, new SealKey(f))

export const cases: Case[] = [
  typed({
    file: "settings.json",
    open: withKey((f, key) => SettingsStore.open(f, key, DEFAULTS)),
    of: (s) => s.settings,
    sealedBut: PLAIN,
    isEmpty: (v) => v.phoneWayIn === true && v.selfUpdate === true && v.allowedFolders === undefined && v.continueAfterSignIn === true && v.projectsFolder === DEFAULTS.projectsFolder && !v.sealed.on && !v.agentsNoInternet,
    isLost: (v) => v.phoneWayIn === false && v.phoneWayInOffBecause === "settings_damaged" && v.selfUpdate === true && !v.sealed.on && v.agentsNoInternet.on,
    alsoTold: "sealed_reset",
    isChanged: (v) => v.withCodex === true,
    change: (s: SettingsStore) => s.set("withCodex", true),
  }),
  typed({
    file: "isolated-choices.json",
    open: withKey(IsolatedChoicesStore.open),
    of: (s) => s.isolatedChoices,
    sealedBut: [],
    isEmpty: (v) => v.choices.agentsMostMinutes === 240 && v.choices.presets.length === 0 && v.choices.lists.length === 2,
    isLost: (v) => v.choices.agentsMostMinutes === 30 && v.choices.presets.length === 0 && v.choices.lists.length === 2,
    alsoTold: "sealed_reset",
    isChanged: (v) => v.choices.oldCopiesAfterDays === 3,
    change: (s: IsolatedChoicesStore) => s.change(PHONE, (c) => ((c.oldCopiesAfterDays = 3), { ok: true, already: false })),
  }),
  typed({
    file: "isolated-answers.json",
    open: withKey(IsolatedAnswersStore.open),
    of: (s) => s.isolatedAnswers,
    sealedBut: [],
    isEmpty: (v) => v.answers.length + v.folders.length === 0,
    alsoTold: "sealed_reset",
    isChanged: (v) => v.answers.some((a: any) => a.agent === "codex"),
    change: (s: IsolatedAnswersStore) => s.give({ agent: "codex", question: "works_unasked", digest: "5".repeat(64) }, PHONE),
  }),
  typed({
    file: "agent-folders/index.json",
    open: withKey(AgentFoldersStore.open),
    of: (s) => s.agentFolders,
    sealedBut: [],
    isEmpty: (v) => v.agents.length === 0,
    alsoTold: "sealed_reset",
    isChanged: (v) => v.agents.some((a: any) => a.agent === "codex" && a.usual.name === "Work"),
    change: (s: AgentFoldersStore) => s.change("codex", (a) => (a.usual.name = "Work")),
  }),
  typed({
    file: "remembered.json",
    open: RememberedStore.open,
    of: (s) => s.remembered,
    staysInMemory: true,
    isEmpty: (v) => v.answers.length === 0,
    isChanged: (v) => v.answers.some((a: any) => a.requestId === "r-2"),
    change: (s: RememberedStore) => s.remember({ deviceId: "phone-1", requestId: "r-2", type: "x", requestSha256: "e".repeat(64), ok: {} }),
  }),
  typed({
    file: "kept-messages.json",
    open: KeptMessagesStore.open,
    of: (s) => s.kept,
    isEmpty: (v) => v.messages.length + v.pendingNames.length + v.laterSent.length === 0,
    alsoTold: "kept_messages_lost",
    isChanged: (v) => v.messages.some((m: any) => m.queued.messageId === "m-2"),
    change: (s: KeptMessagesStore) => s.keep({ sessionId: "s-1", deviceId: "phone-1", queued: queued("m-2") }),
  }),
  typed({
    file: "redirects.json",
    open: RedirectsStore.open,
    of: (s) => s.redirects,
    isEmpty: (v) => v.redirects.length === 0,
    isChanged: (v) => v.redirects.some((r: any) => r.from === "s-a"),
    change: (s: RedirectsStore) => s.add({ from: "s-a", move: { to: "s-b", how: "cleared", old: "still_there", at: T0 } }),
  }),
  typed({
    file: "sessions-state.json",
    open: SessionsStateStore.open,
    of: (s) => s.sessionsState,
    isEmpty: (v) => v.takenOff.length + v.open.length + v.computerWentDown.length + v.reported.length + v.goOnSwitch.length + v.startedBy.length === 0,
    isChanged: (v) => v.takenOff.some((t: any) => t.sessionId === "s-x"),
    change: (s: SessionsStateStore) => s.takeOff("s-x", T0),
  }),
  typed({
    file: "refused-calls.json",
    open: RefusedCallsStore.open,
    of: (s) => s.refusedCalls,
    isEmpty: (v) => v.calls.length === 0,
    isChanged: (v) => v.calls.some((c: any) => c.id === "c-2"),
    change: (s: RefusedCallsStore) => s.add({ sessionId: "s-1", id: "c-2", at: T0, tool: "Bash", action: { kind: "run", command: "ls" }, reason: "r", by: "agent" }),
  }),
  typed({
    file: "waiting.json",
    open: WaitingStore.open,
    of: (s) => s.waiting,
    isEmpty: (v) => v.since.length + v.asks.length === 0,
    isChanged: (v) => v.since.some((s: any) => s.sessionId === "s-2"),
    change: (s: WaitingStore) => s.setSince("s-2", T0),
  }),
  typed({
    file: "continuations.json",
    open: ContinuationsStore.open,
    of: (s) => s.continuations,
    isEmpty: (v) => v.arrangements.length + v.signInRounds.length === 0,
    isChanged: (v) => v.arrangements.some((a: any) => a.sessionId === "s-2"),
    change: (s: ContinuationsStore) =>
      s.arrange({ sessionId: "s-2", stopId: "st", wall: { kind: "other", says: "x" }, whatNext: { kind: "something_first", first: "pay" }, continuedAt: [], keepUntil: T0 + 1000 }),
  }),
  typed({
    file: "accounts.json",
    open: AccountsStore.open,
    of: (s) => s.accounts,
    isEmpty: (v) => v.agents.length === 0,
    isChanged: (v) => v.agents.some((a: any) => a.agent === "codex"),
    change: (s: AccountsStore) => s.setTrouble("codex", { trouble: { kind: "other" }, since: T0, occurrence: "o-2" }),
  }),
  typed({
    file: "providers.json",
    open: ProvidersStore.open,
    of: (s) => s.providers,
    isEmpty: (v) => v.providers.length === 0,
    alsoTold: "providers_lost",
    isChanged: (v) => v.providers.some((p: any) => p.id === "p-2"),
    change: (s: ProvidersStore) => s.save({ id: "p-2", kind: "anthropic_compatible", name: "Local", address: "http://127.0.0.1:4000", models: {}, revision: "r1" }),
  }),
  typed({
    file: "session-use.json",
    open: SessionUseStore.open,
    of: (s) => s.sessionUse,
    isEmpty: (v) => v.sessions.length === 0,
    isChanged: (v) => v.sessions.some((x: any) => x.sessionId === "s-2"),
    change: (s: SessionUseStore) => s.record({ sessionId: "s-2", lastSeenAt: T0, tokens: { fresh: 0, written: 0, reread: 0, output: 0 }, saidByAgent: false }),
  }),
  typed({
    file: "self-update.json",
    open: SelfUpdateStore.open,
    of: (s) => s.selfUpdate,
    isEmpty: (v) => Object.keys(v).length === 1,
    isChanged: (v) => v.lastLookedAt === T0 + 1,
    change: (s: SelfUpdateStore) => s.update((d) => (d.lastLookedAt = T0 + 1)),
  }),
  typed({
    file: "app/offer.json",
    open: AppOfferStore.open,
    of: (s) => s.appOffer,
    isEmpty: (v) => v.offer === null,
    isChanged: (v) => v.file === "nebrio-phone-1.1.0.apk",
    change: (s: AppOfferStore) => s.store.update((d) => (d.file = "nebrio-phone-1.1.0.apk")),
  }),
  typed({
    file: "setup-history/claude_code.json",
    open: (f) => SetupHistoryStore.open(f, "claude_code"),
    of: (s) => s.setupHistory("claude_code"),
    isEmpty: (v) => v.changes.length === 0,
    isChanged: (v) => v.changes.some((c: any) => c.at === T0 + 1),
    change: (s: SetupHistoryStore) => s.add({ at: T0 + 1, deviceId: "phone-1", path: "/p", before: "{}", afterSha256: "e".repeat(64), summary: "s" }),
  }),
  typed({
    file: "upkeep.json",
    open: UpkeepStore.open,
    of: (s) => s.upkeep,
    isEmpty: (v) => v.programs.length === 0,
    isChanged: (v) => v.programs.some((p: any) => p.program === "copilot" && p.running.from === "1"),
    change: (s: UpkeepStore) => s.begin("copilot", { from: "1", startedAt: T0, outputPath: "/x", how: "tap" }),
  }),
  typed({
    file: "schedules.json",
    open: SchedulesStore.open,
    of: (s) => s.schedules,
    isEmpty: (v) => v.schedules.length === 0,
    alsoTold: "list_lost",
    isChanged: (v) => v.lastTickAt === T0 + 60_000,
    change: (s: SchedulesStore) => s.update((d) => (d.lastTickAt = T0 + 60_000)),
  }),
  typed({
    file: "sealed-line.json",
    open: SealedLineStore.open,
    of: (s) => s.sealedLine,
    isEmpty: (v) => v.waiting.length === 0,
    alsoTold: "list_lost",
    isChanged: (v) => v.waiting.some((w: any) => w.waiting.waitId === "wait-9"),
    change: (s: SealedLineStore) => s.join({ ...(samples["sealed-line.json"] as any).waiting[0], waiting: { ...(samples["sealed-line.json"] as any).waiting[0].waiting, waitId: "wait-9" } }, 20),
  }),
  typed({
    file: "turned-calls.json",
    open: TurnedCallsStore.open,
    of: (s) => s.turnedCalls,
    isEmpty: (v) => v.calls.length + v.outside.length === 0,
    isChanged: (v) => v.calls.some((c: any) => c.ticket === "ticket-two"),
    change: (s: TurnedCallsStore) => s.make({ ticket: "ticket-two", toolUseId: "tu-2", askedIn: "s-1", askedAs: "x", task: "t" }),
  }),
  typed({
    file: "awaited.json",
    open: AwaitedStore.open,
    of: (s) => s.awaited,
    isEmpty: (v) => v.announced.length + v.programs.length + v.said.length === 0,
    isChanged: (v) => v.announced.some((w: any) => w.workId === "work-2"),
    change: (s: AwaitedStore) => s.begin({ workId: "work-2", sessionId: "s-1", name: { text: "Parts", cut: false, covered: false, cleaned: false }, process: { pid: 7, began: "b" } }),
  }),
  listed(FILES.activityYear, (v) => v.days.length === 0 && v.year === 2026, {}, "2026"),
  listed(FILES.appLogs, (v) => v.logs.length + v.recent.length === 0, {}, "phone-1"),
  listed(FILES.berths, (v) => v.berths.length === 0, {}),
  listed(FILES.installed, (v) => v.items.length === 0, {}),
  listed(FILES.releaseNotes, (v) => v.notes.length === 0 && v.of === "app", {}, "app"),
  listed(FILES.changes, (v) => v.files.length === 0 && v.sessionId === "s-1", { goes: "changes/s-1" }, "s-1"),
  listed(FILES.sentMessages, (v) => v.sent.length === 0, {}),
  listed(FILES.sessionProviders, (v) => v.sessions.length === 0, {}),
  listed(FILES.setupNotes, (v) => v.leftBehind.length + v.olderLinks.length === 0, {}),
  listed(FILES.commandSessions, (v) => v.sessions.length === 0, {}),
  listed(FILES.copyAbout, (v) => v.sessionId === "s-1" && v.endedAt === undefined, {}, "s-1"),
  listed(FILES.brought, (v) => v.times.length === 0, {}, "s-1"),
  listed(FILES.packages, (v) => v.kept.length === 0, {}),
]

/** The files that are only there while something is under way, or once something was done. */
export const noteCases: { file: string; mode: number; open: (f: Files) => Promise<NoteStore<any>> }[] = (
  [
    [FILES.attachment, "u-1"],
    [FILES.olderProgram],
    [FILES.bringing, "s-1"],
    [FILES.pushing, "s-1"],
    [FILES.asked, "s-1"],
    [FILES.ownSpeech],
    [FILES.image],
    [FILES.imageSmall],
    [FILES.imageBrowser],
    [FILES.copiesLooked],
  ] as [FileKind<any, any>, ...string[]][]
).map(([k, ...ids]) => ({ file: k.path(...ids), mode: k.mode, open: (f: Files) => f.note(k, ...ids) }))
