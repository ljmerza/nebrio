/**
 * The server's storage: what every other part uses to keep things on disk (STORAGE.md).
 *
 *   const s = await openServerStorage({ root, disk: realDisk, clock: systemClock, notify, settings: { projectsFolder, phoneWayIn: true } })
 *   if (!s.ok) { print(s.check.says); exit(1) }
 *   const { storage } = s
 *   const list = storage.devices.read()       // { kind: "ok", devices } | { kind: "broken", why }
 *   await storage.remembered.remember({...})  // then send the answer
 *   await storage.removeDevice(deviceId)      // and everything it had said ends with it
 *
 * `program/src/server.ts` shows the rest.
 */
import type { Disk, StorageError } from "./disk.ts"
import { asStorageError } from "./disk.ts"
import type { Clock } from "./clock.ts"
import { DeviceNotices, type Notify } from "./notices.ts"
import type { ServerNotice } from "../../../contract/ts/connection.ts"
import { StateFolder } from "./state-folder.ts"
import { checkStateFolder, OUR_FOLDERS, type StateCheck } from "./state-check.ts"
import { Files, FILES } from "./files.ts"
import { SealKey } from "./seal.ts"
import { DevicesStore, type Device } from "./stores/devices.ts"
import { SettingsStore, type SettingsDefaults } from "./stores/settings.ts"
import { IsolatedChoicesStore } from "./stores/isolated-choices.ts"
import { IsolatedAnswersStore } from "./stores/isolated-answers.ts"
import { AgentFoldersStore } from "./stores/agent-folders.ts"
import { RememberedStore } from "./stores/remembered.ts"
import { KeptMessagesStore } from "./stores/kept-messages.ts"
import { RedirectsStore, SessionsStateStore, RefusedCallsStore, WaitingStore } from "./stores/sessions.ts"
import { ContinuationsStore } from "./stores/continuations.ts"
import { AccountsStore, ProvidersStore, SessionUseStore } from "./stores/accounts.ts"
import { UpkeepStore, SelfUpdateStore, AppOfferStore, SetupHistoryStore } from "./stores/upkeep.ts"
import { SchedulesStore } from "./stores/schedules.ts"
import { SealedLineStore } from "./stores/sealed-line.ts"
import { TurnedCallsStore } from "./stores/turned-calls.ts"
import { AwaitedStore } from "./stores/awaited.ts"
import { IsolatedSessionsStore } from "./stores/isolated-sessions.ts"
import { IdentityStore } from "./stores/identity.ts"

export * from "./disk.ts"
export * from "./clock.ts"
export * from "./limits.ts"
export * from "./notices.ts"
export * from "./state-folder.ts"
export * from "./state-check.ts"
export * from "./json-store.ts"
export * from "./sealed-store.ts"
export * from "./seal.ts"
export * from "./files.ts"
export * from "./box-volumes.ts"
export * from "./stores/devices.ts"
export * from "./stores/settings.ts"
export * from "./stores/isolated-choices.ts"
export * from "./stores/isolated-answers.ts"
export * from "./stores/agent-folders.ts"
export * from "./stores/remembered.ts"
export * from "./stores/kept-messages.ts"
export * from "./stores/sessions.ts"
export * from "./stores/continuations.ts"
export * from "./stores/accounts.ts"
export * from "./stores/upkeep.ts"
export * from "./stores/schedules.ts"
export * from "./stores/sealed-line.ts"
export * from "./stores/turned-calls.ts"
export * from "./stores/awaited.ts"
export * from "./stores/isolated-sessions.ts"
export * from "./stores/identity.ts"

export interface StorageOptions {
  /** The state folder, handed in by the host. */
  root: string
  /** Folders of an older program, in none of which the state folder may lie or lead. */
  notIn?: readonly string[]
  disk: Disk
  clock: Clock
  /** Where notices for the owner go (the server's own screen and log). */
  notify: Notify
  settings: SettingsDefaults
}

/** What ended with a removed device: for the events to every other device. */
export interface DeviceEnded {
  /** `sealedLimit`, `isolatedNote`, `upkeep:<program>`: `settings_changed`, `agent_changed`, `companions_changed`. */
  settings: string[]
  /** `list:<id>`, `preset:<id>`, `agents_most_minutes`, `old_copies`: `isolated_choices_changed`. */
  choices: string[]
  /** `answer:<agent>:<question>`, `folder:<agent>`: `isolated_answers_changed`. */
  answers: string[]
  /** Ids of the schedules that stopped: `schedules_changed`. */
  schedules: string[]
  /** Waits that won't start any more: `sealed_line_changed`. */
  line: string[]
  /** Files the disk refused: what ended there has ended all the same, and is written with the next change or at the next start. */
  failed: StorageError[]
}

export interface ServerStorage {
  folder: StateFolder
  /** The one key and seal for every sealed file. */
  sealKey: SealKey
  identity: IdentityStore
  devices: DevicesStore
  settings: SettingsStore
  isolatedChoices: IsolatedChoicesStore
  isolatedAnswers: IsolatedAnswersStore
  agentFolders: AgentFoldersStore
  remembered: RememberedStore
  kept: KeptMessagesStore
  redirects: RedirectsStore
  sessionsState: SessionsStateStore
  refusedCalls: RefusedCallsStore
  waiting: WaitingStore
  continuations: ContinuationsStore
  accounts: AccountsStore
  providers: ProvidersStore
  sessionUse: SessionUseStore
  upkeep: UpkeepStore
  selfUpdate: SelfUpdateStore
  appOffer: AppOfferStore
  schedules: SchedulesStore
  sealedLine: SealedLineStore
  turnedCalls: TurnedCallsStore
  awaited: AwaitedStore
  isolatedSessions: IsolatedSessionsStore
  /** Every other JSON file, one owner each (`FILES`). */
  files: Files
  /** Opens `setup-history/<agent>.json` (one store per agent; opened once and kept). */
  setupHistory(agent: string): Promise<SetupHistoryStore>
  /** Which provider a session runs with. `null`: not known; that it is the subscription is never taken for granted. */
  paidThrough(sessionId: string): Promise<string | null>
  /** Adds a device that was let in. One of the same installation with another key is replaced, and what it had said ends. */
  pairDevice(device: Device): Promise<{ replaced: string | null; ended: DeviceEnded | null }>
  /** Removes a device and all it had said for good (SAFETY NS-15, TS-6, TS-66, TS-116). `null`: it wasn't there. Rejects only if the device itself couldn't be removed. */
  removeDevice(deviceId: string): Promise<DeviceEnded | null>
  /** The owner's reset of pairing at the computer: no device is left, nor what any had said. */
  resetPairing(): Promise<DeviceEnded>
  /**
   * What every device is told of the server's files while this server runs (`server_changed.notices`, STORAGE §1), the oldest first:
   * what the start found, and what is found later (`notify` is called each time). A notice stays the same object, so who sends them
   * can keep which device had which.
   */
  notices(): readonly ServerNotice[]
  /** Waits until no store has a write queued or under way, nor a word held back for one. The last thing before the server stops. */
  idle(): Promise<void>
}

/** Folders with a folder for each session, upload or device in which we write files ourselves. */
const ONE_FOLDER_EACH = ["app-logs", "attachments", "changes", "copies", "outgoing", "sealed/.runs"]

/** Removes what stopped writes left behind, and what was only half fetched. Only in folders we write files in ourselves. */
async function sweepLeftovers(folder: StateFolder): Promise<void> {
  const quiet = (p: Promise<unknown>): Promise<unknown> => p.catch(() => {})
  for (const d of ["", ...OUR_FOLDERS]) await quiet(folder.cleanTemps(d))
  for (const d of ONE_FOLDER_EACH) for (const n of await folder.list(d).catch(() => [])) if ((await folder.info(`${d}/${n}`).catch(() => null))?.kind === "folder") await quiet(folder.cleanTemps(`${d}/${n}`))
  for (const d of ["packages/part", "speech/part"]) await quiet(folder.removeTree(d))
  // A door from before has nobody behind it. The folder itself stays: a container may have it mounted.
  for (const n of await folder.list("less-reach").catch(() => [])) await quiet(folder.empty(`less-reach/${n}/door`))
}

/**
 * Checks the state folder, removes leftovers of stopped writes, and opens every store. Refuses (`ok: false`) as STORAGE
 * says; the server must then not start.
 */
export async function openServerStorage(o: StorageOptions): Promise<{ ok: true; storage: ServerStorage } | { ok: false; check: StateCheck & { ok: false } }> {
  const check = await checkStateFolder(o.root, o.disk, o.notIn)
  if (!check.ok) return { ok: false, check }
  const told = new DeviceNotices(o.clock)
  const notify: Notify = (n) => {
    told.add(n)
    o.notify(n)
  }
  for (const n of check.notices) notify(n)
  const folder = new StateFolder({ root: o.root, disk: o.disk, clock: o.clock, notify })
  await sweepLeftovers(folder)

  const sealKey = new SealKey(folder)
  const files = new Files(folder)
  const stores = {
    identity: await IdentityStore.open(folder),
    devices: await DevicesStore.open(folder),
    settings: await SettingsStore.open(folder, sealKey, o.settings),
    isolatedChoices: await IsolatedChoicesStore.open(folder, sealKey),
    isolatedAnswers: await IsolatedAnswersStore.open(folder, sealKey),
    agentFolders: await AgentFoldersStore.open(folder, sealKey),
    remembered: await RememberedStore.open(folder),
    kept: await KeptMessagesStore.open(folder),
    redirects: await RedirectsStore.open(folder),
    sessionsState: await SessionsStateStore.open(folder),
    refusedCalls: await RefusedCallsStore.open(folder),
    waiting: await WaitingStore.open(folder),
    continuations: await ContinuationsStore.open(folder),
    accounts: await AccountsStore.open(folder),
    providers: await ProvidersStore.open(folder),
    sessionUse: await SessionUseStore.open(folder),
    upkeep: await UpkeepStore.open(folder),
    selfUpdate: await SelfUpdateStore.open(folder),
    appOffer: await AppOfferStore.open(folder),
    schedules: await SchedulesStore.open(folder),
    sealedLine: await SealedLineStore.open(folder),
    turnedCalls: await TurnedCallsStore.open(folder),
    awaited: await AwaitedStore.open(folder),
    isolatedSessions: new IsolatedSessionsStore(folder),
    files,
  }
  const histories = new Map<string, Promise<SetupHistoryStore>>()

  /** Everything these devices had said ends. One file the disk refuses keeps no other from ending. */
  const gone = async (deviceIds: readonly string[]): Promise<DeviceEnded> => {
    const ended: DeviceEnded = { settings: [], choices: [], answers: [], schedules: [], line: [], failed: [] }
    const at = o.clock.now()
    const each = async (into: string[], file: string, end: (id: string) => Promise<string[]>): Promise<void> => {
      for (const id of deviceIds) await end(id).then((what) => into.push(...what), (e) => ended.failed.push(asStorageError(e, file)))
    }
    const { schedules, sealedLine } = stores
    const running = schedules.list().filter((s) => deviceIds.includes(s.schedule.setBy.deviceId)).map((s) => s.schedule.id)
    await Promise.all([
      each(ended.settings, "settings.json", (id) => stores.settings.store.removeDevice(id)),
      each(ended.choices, "isolated-choices.json", (id) => stores.isolatedChoices.store.removeDevice(id)),
      each(ended.answers, "isolated-answers.json", (id) => stores.isolatedAnswers.store.removeDevice(id)),
      each(ended.schedules, "schedules.json", (id) => schedules.store.committer.removeDevice(id, at)),
      each(ended.line, "sealed-line.json", (id) => sealedLine.store.committer.removeDevice(id, at)),
      ...(running.length > 0 ? [sealedLine.schedulesStopped(running, at).then((what) => ended.line.push(...what), (e) => ended.failed.push(asStorageError(e, "sealed-line.json")))] : []),
      ...deviceIds.map((id) => stores.remembered.forgetDevice(id).catch((e) => ended.failed.push(asStorageError(e, "remembered.json")))),
    ])
    // A file that can't be read at all holds nobody's word for us.
    ended.failed = ended.failed.filter((e) => e.why !== "blocked")
    return ended
  }

  const storage: ServerStorage = {
    folder,
    sealKey,
    ...stores,
    setupHistory(agent) {
      let p = histories.get(agent)
      if (!p) {
        p = SetupHistoryStore.open(folder, agent)
        histories.set(agent, p)
        p.catch(() => histories.delete(agent))
      }
      return p
    },
    async paidThrough(sessionId) {
      return (await files.open(FILES.sessionProviders)).get().sessions.find((s) => s.sessionId === sessionId)?.providerId ?? null
    },
    async pairDevice(device) {
      const { replaced } = await stores.devices.add(device)
      return { replaced, ended: replaced === null ? null : await gone([replaced]) }
    },
    async removeDevice(deviceId) {
      return (await stores.devices.remove(deviceId)) ? gone([deviceId]) : null
    },
    async resetPairing() {
      await stores.devices.resetPairing()
      told.over("devices_from_prev")
      return gone(whoSaidSomething())
    },
    notices() {
      if (stores.devices.status.kind === "ok") told.over("devices_broken")
      return told.list()
    },
    async idle() {
      await Promise.all([...Object.values(stores).map((s) => ("idle" in s ? s.idle() : undefined)), ...[...histories.values()].map((h) => h.then((x) => x.idle(), () => {}))])
    },
  }
  const whoSaidSomething = (): string[] => [
    ...new Set([
      ...stores.settings.store.deviceIds(),
      ...stores.isolatedChoices.store.deviceIds(),
      ...stores.isolatedAnswers.store.deviceIds(),
      ...stores.schedules.store.deviceIds(),
      ...stores.sealedLine.store.deviceIds(),
    ]),
  ]
  // The server may have stopped after a device was removed and before what it had said ended. A list that can't be trusted says
  // nothing about who is gone.
  const devices = stores.devices.read()
  if (devices.kind === "ok") {
    const there = new Set(devices.devices.map((d) => d.deviceId))
    await gone(whoSaidSomething().filter((id) => !there.has(id)))
    const stopped = stores.schedules.list().filter((s) => (s.schedule.state as { why?: string }).why === "setter_removed").map((s) => s.schedule.id)
    await stores.sealedLine.schedulesStopped(stopped, o.clock.now()).catch(() => {})
  }
  return { ok: true, storage }
}
