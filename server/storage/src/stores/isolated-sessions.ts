/**
 * `sealed/<sessionId>.json` (0600; STORAGE §2.8 to §2.10): what an isolated session was allowed and what it set aside. The files
 * it set aside lie in `sealed/<sessionId>/`; what a running one needs outside its container in `sealed/.runs/<sessionId>/` (0700).
 *
 * What is missing or can't be read is read to the closed side (`closedSide`): never as "nothing found", never as "may reach
 * more", and never so that it could be started again with less than was agreed. Each part by itself, so that one bad part costs
 * only itself. A record damaged as a whole is set aside and made anew from the files that lie there; where they came from isn't
 * known then, so none can be put back by pressing.
 */
import { readAt, type At } from "../../../../contract/ts/common.ts"
import { readRoomSize, type RoomSize } from "../../../../contract/ts/room.ts"
import type { SealedFile } from "../../../../contract/ts/storage.ts"
import type { Reader } from "../../../../contract/ts/read.ts"
import { newContext, arr, int, obj, open, str, lit, union } from "../../../../contract/ts/read.ts"
import { readSealedFinish, readSealedLess, readSealedReached, sealedSignInPlaces, type SealedFinish, type SealedLess, type SealedReached } from "../../../../contract/ts/reach.ts"
import { readSealedLook, type SealedLook } from "../../../../contract/ts/sealed.ts"
import { step } from "../files.ts"
import { JsonStore } from "../json-store.ts"
import { FINISH_AFTER_MINUTES } from "../limits.ts"
import type { StateFolder } from "../state-folder.ts"
import { isolatedSessionShape, inWordsWhat } from "../shapes.ts"

export const sealedRecord = (sessionId: string): string => `sealed/${step(sessionId)}.json`
export const sealedFolder = (sessionId: string): string => `sealed/${step(sessionId)}`
export const sealedPatch = (sessionId: string): string => `sealed/${step(sessionId)}.patch`

export interface ClosedSide {
  /** It can be started again as it was agreed. `false`: refused `not_shut`; it can still be read and taken off. */
  mayStartAgain: boolean
  /** `null`: not looked, which is not "nothing found". */
  look: SealedLook | null
  /** Only for one on a copy; `unreadable`: every file is marked. */
  protectedList: { kind: "read"; lines: string[] } | { kind: "none" } | { kind: "unreadable" }
  /** Nothing known of it is `complete: false` as well: something may have gone past the count. */
  reached: SealedReached
  finish: SealedFinish
  less: SealedLess | null
  mayReach: string[] | null
  /** Where the code was kept when it began. `null`: said to have changed since. */
  pushPlaceThen: { host: string; path: string } | null
  /** What it may write. `null`: not said, so the server's size holds. */
  disk: RoomSize | null
  /** What lay in its folders before its first start. One that isn't there counts from nothing: too much is counted, never too little. */
  before: NonNullable<SealedFile["before"]>
  /** `null`: never counted, or not to be read, which is never "nothing". */
  written: NonNullable<SealedFile["written"]> | null
  roomToldAt: 75 | 90 | null
  heldOff: string[]
  left: NonNullable<SealedFile["left"]>
}

function readable<T>(reader: Reader<T>, v: unknown): T | null {
  if (v === undefined) return null
  try {
    return reader(v, "$", newContext())
  } catch {
    return null
  }
}

const readProtected = union("kind", { read: obj({ kind: lit("read"), lines: arr(str()) }), none: obj({ kind: lit("none") }), unreadable: obj({ kind: lit("unreadable") }) }) as Reader<{ kind: string }>
const readPushPlaceThen = obj({ host: str({ min: 1 }), path: str({ min: 1 }) }) as Reader<{ host: string; path: string }>
const count = int({ min: 0 })
const readBefore = arr(obj({ folder: str({ min: 1 }), bytes: count, files: count })) as Reader<NonNullable<SealedFile["before"]>>
const readWritten = obj({ bytes: count, files: count, at: readAt }) as Reader<NonNullable<SealedFile["written"]>>
const readLeft = arr(obj({ id: str({ min: 1 }), folder: str(), rel: str(), why: str(), how: str(), says: str(), at: readAt }, { dealtAt: readAt })) as Reader<NonNullable<SealedFile["left"]>>
const readMayReach = arr(str({ min: 1 }))
const readSignInPlace = open(sealedSignInPlaces)

/** `null` as well for a kind this version doesn't know: a reader hands that on without a `kind`. */
function known<T>(v: T | null): T | null {
  return inWordsWhat(v) === "" ? null : v
}

/** `less` in words and fields this version knows all of: another may take something away that nobody here would keep to. */
const allKnown = (l: SealedLess, asWritten: object): boolean =>
  Object.keys(asWritten).every((k) => ["clean", "network", "places", "tools"].includes(k)) && ["home_network", "internet_only", "maker_only", "places"].includes(l.network) && ["no", "own_left_out", "project_left_out_too"].includes(l.clean)

/** What the record says, read to the closed side. `now`: when a count that isn't there was looked for. */
export function closedSide(r: Readonly<SealedFile>, now: At): ClosedSide {
  const less = readable(readSealedLess, r.less)
  const mayReach = readable(readMayReach, r.mayReach)
  const look = known(readable(readSealedLook, r.look)) as SealedLook | null
  const list = readable(readProtected, r.protectedList)
  const finish = known(readable(readSealedFinish, r.finish)) as SealedFinish | null
  const reached = readable(readSealedReached, r.reached)
  const signIn = readable(readSignInPlace, r.signIn)
  const keyNamed = typeof r.providerId === "string" && r.providerId.length > 0
  return {
    mayStartAgain:
      (r.less === undefined ? r.network === "internet_only" || r.network === "home_network" : r.network === "less" && less !== null && allKnown(less, r.less)) &&
      !(less?.network === "places" && mayReach === null) &&
      !(signIn === "key_outside" && !keyNamed),
    look,
    protectedList: list?.kind === "read" || list?.kind === "none" ? (list as ClosedSide["protectedList"]) : { kind: "unreadable" },
    reached: reached ?? { places: [], placesTotal: 0, sentBytes: 0, refusedTimes: 0, complete: false, at: now },
    finish: finish ?? { kind: "after", minutes: FINISH_AFTER_MINUTES },
    less,
    mayReach,
    pushPlaceThen: readable(readPushPlaceThen, r.pushPlaceThen),
    disk: known(readable(readRoomSize, r.disk)) as RoomSize | null,
    before: readable(readBefore, r.before) ?? [],
    written: readable(readWritten, r.written),
    roomToldAt: r.roomToldAt === 75 || r.roomToldAt === 90 ? r.roomToldAt : null,
    heldOff: readable(arr(str({ min: 1 })), r.heldOff) ?? [],
    left: readable(readLeft, r.left) ?? [],
  }
}

export class IsolatedSessionsStore {
  readonly folder: StateFolder
  readonly #open = new Map<string, Promise<JsonStore<SealedFile>>>()

  constructor(folder: StateFolder) {
    this.folder = folder
  }

  /** The sessions there is a record of, or that left files behind. */
  async ids(): Promise<string[]> {
    const ids = new Set<string>()
    for (const n of await this.folder.list("sealed")) {
      if (n.startsWith(".") || /^image(\.small|\.browser)?\.json/.test(n) || /\.(patch|damaged-|tmp-)/.test(n)) continue
      ids.add(n.endsWith(".json") ? n.slice(0, -".json".length) : n)
    }
    return [...ids].sort()
  }

  /** What is known when the record can't be used: the files that lie there, and nothing of what was allowed. */
  async #fromFolder(sessionId: string): Promise<SealedFile> {
    const setAside: SealedFile["setAside"] = []
    for (const n of await this.folder.list(sealedFolder(sessionId)).catch(() => [])) {
      const i = await this.folder.info(`${sealedFolder(sessionId)}/${n}`).catch(() => null)
      if (i) setAside.push({ id: n, originalPath: "", storedAs: n, why: "", at: Math.floor(i.mtimeMs) })
    }
    // `less` without saying what it was given is never started again.
    return { format: 1, sessionId, network: "less", writeFolder: "", readFolders: [], setAside }
  }

  /** The one store of a session's record. `null`: there is none and nothing was left behind. */
  async open(sessionId: string): Promise<JsonStore<SealedFile> | null> {
    const file = sealedRecord(sessionId)
    let p = this.#open.get(sessionId)
    if (!p) {
      if (!(await this.folder.info(file)) && !(await this.folder.info(sealedFolder(sessionId)))) return null
      p = this.#open.get(sessionId) ?? this.#load(sessionId, file)
      this.#open.set(sessionId, p)
    }
    return p
  }

  async #load(sessionId: string, file: string): Promise<JsonStore<SealedFile>> {
    const anew = await this.#fromFolder(sessionId)
    const s = await JsonStore.open<SealedFile>(this.folder, { file, mode: 0o600, shape: isolatedSessionShape, empty: () => anew })
    if (s.origin !== "file") await s.committer.rewrite().catch(() => {})
    return s
  }

  /** Written before anything of the session is made. */
  async create(record: SealedFile): Promise<JsonStore<SealedFile>> {
    const { sessionId } = record
    const file = sealedRecord(sessionId)
    if (this.#open.has(sessionId) || (await this.folder.info(file))) throw new Error("there is a record of this session")
    const p = JsonStore.open<SealedFile>(this.folder, { file, mode: 0o600, shape: isolatedSessionShape, empty: () => structuredClone(record) })
    this.#open.set(sessionId, p)
    try {
      const s = await p
      await s.committer.rewrite()
      return s
    } catch (e) {
      this.#open.delete(sessionId)
      throw e
    }
  }

  async idle(): Promise<void> {
    await Promise.all([...this.#open.values()].map((p) => p.then((s) => s.idle(), () => {})))
  }
}
