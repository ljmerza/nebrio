/**
 * How much disk and memory an isolated session may take: the sizes a server is set to, what one session has
 * taken, and how the computer stands. How it is counted and reckoned: DESIGN.md §10.33, §10.34; on the wire PROTOCOL.md §11.20.
 * All of it with the feature `isolated_room`. The app's side is `nebrio.model.sealed` (`Room.kt`).
 */
import { obj, str, int, bool, open, arr, lit, union, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readShortText, type At, type ShortText } from "./common.ts"

/** The sizes there are to choose from, in GB (1,024 times 1,024 times 1,024 bytes); after the last comes "no limit". A server takes no other number. */
export const DISK_SIZES = [5, 10, 20, 50] as const
export const MEMORY_SIZES = [2, 4, 8, 16] as const

/** `no_limit` is a choice, never "not known". The room the computer keeps for itself holds beside it all the same. */
export type RoomSize = { kind: "up_to"; gb: number } | { kind: "no_limit" }
export const readRoomSize: Reader<RoomSize | Unrecognised<string>> = union("kind", {
  up_to: obj({ kind: lit("up_to"), gb: int({ min: 1, max: 1000 }) }),
  no_limit: obj({ kind: lit("no_limit") }),
} as never)

/** `ServerSettings.isolatedRoom`: what each isolated session may take from its next start on. */
export interface RoomSettings {
  disk: RoomSize | Unrecognised<string>
  memory: RoomSize | Unrecognised<string>
}
export const readRoomSettings: Reader<RoomSettings> = obj({ disk: readRoomSize, memory: readRoomSize }) as Reader<RoomSettings>

/** `isolated_room.set`: one of the two. */
export type RoomChange = { kind: "disk"; size: RoomSize } | { kind: "memory"; size: RoomSize }
export const readRoomChange: Reader<RoomChange | Unrecognised<string>> = union("kind", {
  disk: obj({ kind: lit("disk"), size: readRoomSize }),
  memory: obj({ kind: lit("memory"), size: readRoomSize }),
} as never)

/** `SessionSummary.sealed.room`: what this one may take and has taken. */
export interface SealedRoom {
  /** What it may write in all: the server's size at its start, or what the person gave this one. */
  disk: RoomSize | Unrecognised<string>
  memory: RoomSize | Unrecognised<string>
  /** Written since its start, as last counted. Absent: not counted yet, which is never "nothing". */
  usedBytes?: number
  countedAt?: At
  /** It nears its limit and has been told. Never true with `no_limit`. */
  near: boolean
  /** What takes the most, the most first, at most 5: folders, in the session's own words. Empty: not looked at, or nothing stands out. */
  most: { where: ShortText; bytes: number }[]
  /** Programs in there that were stopped for want of memory. Absent: none that is known. */
  memoryStops?: { times: number; /** The last one's name. */ program: ShortText; at: At }
}
export const readSealedRoom: Reader<SealedRoom> = obj(
  { disk: readRoomSize, memory: readRoomSize, near: bool(), most: arr(obj({ where: readShortText, bytes: int({ min: 0 }) }), { max: 5 }) },
  { usedBytes: int({ min: 0 }), countedAt: readAt, memoryStops: obj({ times: int({ min: 1 }), program: readShortText, at: readAt }) },
) as Reader<SealedRoom>

/** `isolated_room.read`: how the computer stands now, for the page where the sizes are chosen. */
export interface IsolatedRoom {
  readAt: At
  /** Of the disk with the least room among those isolated sessions write to. */
  disk: {
    freeBytes: number
    /** With less than this free nothing starts. */
    keptFreeBytes: number
    /** All that isolated sessions take now: copies, and their own files, of running and of ended ones. Absent: not counted yet. */
    takenBytes?: number
  }
  memory: {
    /** What there is for isolated sessions and everything else: of the computer, or of the machine Docker has for itself. */
    totalBytes: number
    freeBytes: number
    /** What isolated sessions take now. */
    takenBytes: number
    /** Docker runs in a machine of its own here, and the numbers are that machine's. */
    ownMachine: boolean
    /** For each size, how many sessions that fill it fit when nothing else runs. 0: one alone doesn't fit, and it can't be chosen. */
    sizes: { gb: number; fits: number }[]
  }
  /** One more could start now. */
  roomForOne: boolean
  /** The server's sentence for that: how many more fit now, or what is short. */
  says: string
}
export const readIsolatedRoom: Reader<IsolatedRoom> = obj({
  readAt: readAt,
  disk: obj({ freeBytes: int({ min: 0 }), keptFreeBytes: int({ min: 0 }) }, { takenBytes: int({ min: 0 }) }),
  memory: obj({
    totalBytes: int({ min: 0 }),
    freeBytes: int({ min: 0 }),
    takenBytes: int({ min: 0 }),
    ownMachine: bool(),
    sizes: arr(obj({ gb: int({ min: 1, max: 1000 }), fits: int({ min: 0 }) }), { max: 10 }),
  }),
  roomForOne: bool(),
  says: str({ max: 500 }),
}) as Reader<IsolatedRoom>

/** Of an answer to `session.start` or `session.pick_up` whose session hasn't begun: it stands in the line, and begins by itself. */
export interface StartWaits {
  waitId: string
  for: "memory" | Unlisted
}
export const readStartWaits: Reader<StartWaits> = obj({ waitId: str({ min: 1, max: 64 }), for: open(["memory"] as const) }) as Reader<StartWaits>
