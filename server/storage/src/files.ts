/**
 * Every JSON file of the state folder that is nobody's but a list or a note: where it lies, its rights, its shape, what it is
 * when there is none (STORAGE §2.6, §2.8, §2.9). Those with rules of their own have a store in `stores/`.
 *
 *   const copy = await storage.files.open(FILES.copyAbout, sessionId)
 *   await copy.update((d) => { d.endedAt = clock.now() })
 *
 * One store for each path while the server runs: two owners would overwrite each other. A damaged one is set aside and begins
 * empty, as §1 says, but for those marked `goes`: their whole folder is worth nothing without them and is deleted.
 */
import type {
  ActivityYearFile, AppLogsIndex, AttachmentMeta, BerthsFile, BringingFile, BroughtFile, ChangeStoreIndex, CopiesLookedFile, CopyAboutFile, InstalledFile, OlderProgramFile,
  OwnSpeechFile, PackagesFile, PullAskedFile, PushingFile, ReleaseNotesFile, SealedCommandsFile, SealedImageFile, SentMessagesFile, SessionProvidersFile, SetupNotesFile,
} from "../../../contract/ts/storage.ts"
import type { Reader } from "../../../contract/ts/read.ts"
import { StorageError } from "./disk.ts"
import { JsonStore, keepNewest } from "./json-store.ts"
import { COMMANDS_ENDED_MOST, SENT_MESSAGES_MOST } from "./limits.ts"
import type { StateFolder } from "./state-folder.ts"
import * as shapes from "./shapes.ts"

export interface FileKind<T, Ids extends string[]> {
  path: (...ids: Ids) => string
  /** STORAGE: 0600 for anything private, 0644 where it says so. */
  mode: 0o600 | 0o644
  shape: Reader<unknown>
  /** What it is when there is none. `undefined`: it is only there while something is under way, and missing says that nothing is. */
  empty?: (...ids: Ids) => T
  limit?: (d: T) => void
  /** Damaged: this folder is deleted, and with it what the file spoke of. */
  goes?: (...ids: Ids) => string
}

/** One that is there from the first write on, and empty until then. */
export type StandingFile<T, Ids extends string[]> = FileKind<T, Ids> & { empty: (...ids: Ids) => T }
const kind = <T, Ids extends string[] = []>(k: StandingFile<T, Ids>): StandingFile<T, Ids> => k
/** One that is only there while it says something. */
const note = <T, Ids extends string[] = []>(k: FileKind<T, Ids>): FileKind<T, Ids> => k

/** One step of a path made of something we were given: no separator, nothing hidden, not too long for a file system. */
export function step(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(id)) throw new StorageError("io", "(name)", undefined, "not a name for a file")
  return id
}

export const FILES = {
  /** Whoever makes a year anew from the agents' files writes `partial: true` with it. */
  activityYear: kind<ActivityYearFile, [year: string]>({ path: (y) => `activity/${step(y)}.json`, mode: 0o600, shape: shapes.activityYearShape, empty: (y) => ({ format: 1, year: Number(y), days: [] }) }),
  attachment: note<AttachmentMeta, [uploadId: string]>({ path: (id) => `attachments/${step(id)}/meta.json`, mode: 0o600, shape: shapes.attachmentShape, goes: (id) => `attachments/${step(id)}` }),
  appLogs: kind<AppLogsIndex, [deviceId: string]>({ path: (id) => `app-logs/${step(id)}/index.json`, mode: 0o600, shape: shapes.appLogsShape, empty: () => ({ format: 1, logs: [], recent: [] }) }),
  berths: kind<BerthsFile>({ path: () => "berths.json", mode: 0o600, shape: shapes.berthsShape, empty: () => ({ format: 1, berths: [] }) }),
  installed: kind<InstalledFile>({ path: () => "installed.json", mode: 0o600, shape: shapes.installedShape, empty: () => ({ format: 1, items: [] }) }),
  releaseNotes: kind<ReleaseNotesFile, [of: "app" | "server"]>({ path: (of) => `release-notes/${step(of)}.json`, mode: 0o644, shape: shapes.releaseNotesShape, empty: (of) => ({ format: 1, of, notes: [], fetchedAt: 0 }) }),
  changes: kind<ChangeStoreIndex, [sessionId: string]>({
    path: (id) => `changes/${step(id)}/index.json`,
    mode: 0o600,
    shape: shapes.changeStoreShape,
    empty: (sessionId) => ({ format: 1, sessionId, startHeads: [], files: [], bytes: 0 }),
    goes: (id) => `changes/${step(id)}`,
  }),
  sentMessages: kind<SentMessagesFile>({
    path: () => "sent-messages.json", mode: 0o600, shape: shapes.sentMessagesShape, empty: () => ({ format: 1, sent: [] }),
    limit: (d) => void d.sent.splice(0, d.sent.length - SENT_MESSAGES_MOST),
  }),
  sessionProviders: kind<SessionProvidersFile>({ path: () => "session-providers.json", mode: 0o600, shape: shapes.sessionProvidersShape, empty: () => ({ format: 1, sessions: [] }) }),
  setupNotes: kind<SetupNotesFile>({ path: () => "setup-notes.json", mode: 0o600, shape: shapes.setupNotesShape, empty: () => ({ format: 1, leftBehind: [], olderLinks: [] }) }),
  olderProgram: note<OlderProgramFile>({ path: () => "older-program.json", mode: 0o600, shape: shapes.olderProgramShape }),
  commandSessions: kind<SealedCommandsFile>({
    path: () => "sealed/.commands.json",
    mode: 0o600,
    shape: shapes.sealedCommandsShape,
    empty: () => ({ format: 1, sessions: [] }),
    limit: (d) => keepNewest(d.sessions, COMMANDS_ENDED_MOST, (s) => s.ended?.at),
  }),
  /** None: the image has to be built. */
  image: note<SealedImageFile>({ path: () => "sealed/image.json", mode: 0o600, shape: shapes.sealedImageShape }),
  imageSmall: note<SealedImageFile>({ path: () => "sealed/image.small.json", mode: 0o600, shape: shapes.sealedImageShape }),
  imageBrowser: note<SealedImageFile>({ path: () => "sealed/image.browser.json", mode: 0o600, shape: shapes.sealedImageShape }),
  /** None: the look is due. */
  copiesLooked: note<CopiesLookedFile>({ path: () => "copies/looked.json", mode: 0o600, shape: shapes.copiesLookedShape }),
  copyAbout: kind<CopyAboutFile, [sessionId: string]>({ path: (id) => `copies/${step(id)}/about.json`, mode: 0o600, shape: shapes.copyAboutShape, empty: (sessionId) => ({ format: 1, sessionId }) }),
  bringing: note<BringingFile, [sessionId: string]>({ path: (id) => `copies/${step(id)}/bringing.json`, mode: 0o600, shape: shapes.bringingShape }),
  brought: kind<BroughtFile, [sessionId: string]>({ path: (id) => `copies/${step(id)}/brought.json`, mode: 0o600, shape: shapes.broughtShape, empty: () => ({ format: 1, times: [] }) }),
  pushing: note<PushingFile, [sessionId: string]>({ path: (id) => `outgoing/${step(id)}/pushing.json`, mode: 0o600, shape: shapes.pushingShape }),
  asked: note<PullAskedFile, [sessionId: string]>({ path: (id) => `outgoing/${step(id)}/asked.json`, mode: 0o600, shape: shapes.pullAskedShape }),
  packages: kind<PackagesFile>({ path: () => "packages/index.json", mode: 0o600, shape: shapes.packagesShape, empty: () => ({ format: 1, kept: [] }) }),
  ownSpeech: note<OwnSpeechFile>({ path: () => "speech/own.json", mode: 0o644, shape: shapes.ownSpeechShape }),
} as const

/** A file that is only there while it says something: nothing to read is `null`. */
export class NoteStore<T extends object> {
  readonly store: JsonStore<{ format: 1 } | T>
  #there: boolean
  constructor(store: JsonStore<{ format: 1 } | T>) {
    this.store = store
    this.#there = store.origin === "file"
  }
  get(): Readonly<T> | null {
    return this.#there ? (this.store.get() as T) : null
  }
  /** Writes it whole; what an earlier one held besides goes. Resolves once on disk. */
  async put(v: T): Promise<void> {
    const next = structuredClone(v)
    await this.store.update((d) => {
      for (const k of Object.keys(d)) delete (d as Record<string, unknown>)[k]
      Object.assign(d, next)
    })
    this.#there = true
  }
  update<R>(fn: (d: T) => R): Promise<R> {
    if (!this.#there) return Promise.reject(new Error("nothing is there"))
    return this.store.update((d) => fn(d as T))
  }
  /** It is over: the file goes. */
  async remove(): Promise<void> {
    await this.store.idle()
    await this.store.folder.remove(this.store.spec.file)
    this.#there = false
    this.store.committer.reset({ format: 1 })
  }
  idle(): Promise<void> {
    return this.store.idle()
  }
}

export class Files {
  readonly folder: StateFolder
  readonly #open = new Map<string, Promise<JsonStore<never>>>()
  readonly #notes = new Map<string, Promise<NoteStore<never>>>()

  constructor(folder: StateFolder) {
    this.folder = folder
  }

  /** The one store of this file. */
  open<T, Ids extends string[]>(k: StandingFile<T, Ids>, ...ids: Ids): Promise<JsonStore<T>> {
    return this.#one(k, () => k.empty(...ids), ids)
  }

  /** The one store of a file that is only there while something is under way. */
  note<T extends object, Ids extends string[]>(k: FileKind<T, Ids>, ...ids: Ids): Promise<NoteStore<T>> {
    const path = k.path(...ids)
    let n = this.#notes.get(path)
    if (!n) {
      n = this.#one<{ format: 1 } | T, Ids>(k as FileKind<{ format: 1 } | T, Ids>, () => ({ format: 1 }), ids).then((s) => new NoteStore<T>(s)) as unknown as Promise<NoteStore<never>>
      this.#notes.set(path, n)
      n.catch(() => this.#notes.delete(path))
    }
    return n as unknown as Promise<NoteStore<T>>
  }

  #one<T, Ids extends string[]>(k: FileKind<T, Ids>, empty: () => T, ids: Ids): Promise<JsonStore<T>> {
    const file = k.path(...ids)
    let p = this.#open.get(file)
    if (!p) {
      p = JsonStore.open<T>(this.folder, { file, mode: k.mode, shape: k.shape, empty, ...(k.limit ? { limit: k.limit } : {}) }).then(async (s) => {
        // `lost` stays, so that whoever asks can say that it is gone.
        if (k.goes && s.setAsideAs !== undefined) await this.folder.removeTree(k.goes(...ids))
        return s
      }) as unknown as Promise<JsonStore<never>>
      this.#open.set(file, p)
      p.catch(() => this.#open.delete(file))
    }
    return p as unknown as Promise<JsonStore<T>>
  }

  /** Deletes a folder of one session, upload or device with everything in it, after what was still being written there. */
  async removeFolder(relDir: string): Promise<boolean> {
    for (const map of [this.#open, this.#notes] as Map<string, Promise<{ idle(): Promise<void> }>>[]) {
      for (const [file, p] of map) {
        if (!file.startsWith(`${relDir}/`)) continue
        map.delete(file)
        const s = (await p.catch(() => null)) as JsonStore<never> | NoteStore<never> | null
        if (!s) continue
        const store = s instanceof NoteStore ? s.store : s
        // Whoever still holds it can't bring the folder back.
        store.committer.block(new StorageError("blocked", file, undefined, `${file}: its folder was deleted`))
        await store.idle()
      }
    }
    return this.folder.removeTree(relDir)
  }

  async idle(): Promise<void> {
    await Promise.all([...this.#open.values()].map((p) => p.then((s) => s.idle(), () => {})))
  }
}
