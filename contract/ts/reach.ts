/**
 * How much an isolated session may reach: the two choices that take reach away, and what a session tried
 * to reach and couldn't. The app's side is `nebrio.model.sealed` (`Reach.kt`).
 *
 * A start that takes something away says `network: "less"` where an ordinary one says `internet_only` or `home_network`,
 * and says here what is left.
 */
import { obj, str, int, bool, open, arr, lit, union, ReadError, shaped, neverLeftOut, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readShortText, type At, type ShortText } from "./common.ts"
import { readRoomSize, readSealedRoom, type RoomSize, type SealedRoom } from "./room.ts"

export interface SealedLess {
  /**
   * What it may reach. `maker_only`: nothing but the agent's own maker, for the model's answers ("no internet"). The other
   * two are as in an ordinary start, for one that only starts clean or with fewer tools. `places` (feature
   * `isolated_choices`): the maker, and the places `places` names; never the home network.
   */
  network: "maker_only" | "places" | "internet_only" | "home_network" | Unlisted
  /**
   * A clean start. `own_left_out`: without the person's own standing instructions and connected tools; what the folder
   * brings stays. `project_left_out_too`: without the project's own instructions either.
   */
  clean: "no" | "own_left_out" | "project_left_out_too" | Unlisted
  /** There exactly when `network` is `"places"`, and names at least one list or place. */
  places?: SealedPlaces
  /** Only these of the person's connected tools, by name. Empty: none of them. Absent: as ever. A clean start has none anyway. */
  tools?: string[]
}

/** The places one may reach: everything on the lists named, and each place named by itself. */
export interface SealedPlaces {
  /** `PlaceList.listId`s. */
  lists: string[]
  /** A place: its name in small letters, with `:port` where that isn't 443. A `*` has no business here. If none of the person's lists has it, they are asked. */
  names: string[]
}
/** A whole name with at least one dot, letters in ASCII, or `*.` before one with two; a port or none. Never an address or a name of the home network (DESIGN.md §10.15). */
export const PLACE_NAME = /^(?:\*\.(?=[^.]+\.[^.]+))?(?=[a-z0-9.-]{4,253}(?::|$))(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?!(?:local|lan|home|internal|localhost|arpa|onion|test|invalid)(?::|$))[a-z](?:[a-z0-9-]{0,61}[a-z0-9])(?::[1-9][0-9]{0,4})?$/
const inner = str({ min: 4, max: 260 })
/** `many`: a name for all that end in it (`*.example.org`) may stand here: only on a list, where the person sees it. */
export const readPlaceName = (many: boolean): Reader<string> => shaped({ is: "same", as: () => inner }, (v, p, ctx) => {
  const name = inner(v, p, ctx)
  if (ctx.mode !== "tolerant" && (!PLACE_NAME.test(name) || (!many && name.startsWith("*")) || Number(name.split(":")[1] ?? 443) > 65535)) throw new ReadError(p, "not the name of a place", "wrong_type")
  return name
})
const places = obj({ lists: arr(str({ min: 1, max: 64 }), { max: 10 }), names: arr(readPlaceName(false), { max: 50 }) }) as Reader<SealedPlaces>

const less = obj(
  { network: open(["maker_only", "places", "internet_only", "home_network"] as const), clean: open(["no", "own_left_out", "project_left_out_too"] as const) },
  { places, tools: arr(str({ min: 1, max: 200 }), { max: 100 }) },
) as Reader<SealedLess>
/** The server reading a start refuses a field here that it doesn't know: it may be one more thing to take away. */
export const readSealedLess: Reader<SealedLess> = shaped({ is: "same", as: () => less }, (v, p, ctx) => {
  const known = ctx.extras.length
  const out = less(v, p, ctx)
  if (ctx.mode === "request" && ctx.extras.length > known) throw new ReadError(p, "a choice this version doesn't know", "extra")
  if (ctx.mode !== "tolerant") {
    if (out.network === "places" && !(out.places && out.places.lists.length + out.places.names.length)) throw new ReadError(`${p}.places`, "missing", "missing")
    if (out.network !== "places" && out.places) throw new ReadError(`${p}.places`, `only with network "places"`, "not_both")
  }
  return out
})

/**
 * Around the reader of every object that has `network` and may have `less`: each start is said in one way only. In a request,
 * and in what the server writes: `less` is there exactly when `network` is `"less"`, and takes something away. An app that
 * meets `"less"` alone shows "reaches less than usual", never an ordinary session.
 */
export const lessSaidOnce = <T>(inner: Reader<T>): Reader<T> => shaped({ is: "same", as: () => inner }, (v, p, ctx) => {
  const out = inner(v, p, ctx)
  if (ctx.mode === "tolerant") return out
  const said = out as unknown as { network?: string; less?: SealedLess }
  if (said.network === "less" && !said.less) throw new ReadError(`${p}.less`, "missing", "missing")
  if (said.network !== "less" && said.less) throw new ReadError(`${p}.less`, `only with network "less"`, "not_both")
  if (said.less && said.less.network !== "maker_only" && said.less.network !== "places" && said.less.clean === "no" && !said.less.tools) throw new ReadError(`${p}.less`, "takes nothing away", "not_both")
  return out
})

/** What a session without internet tried to reach and couldn't. Absent: it has the internet, or nothing was counted yet. */
export interface SealedTried {
  /** Every try that was seen, those not named below too; 0: none was. Tries that ask no name and use no proxy aren't seen. */
  times: number
  /** Most tried first, at most 20. */
  places: {
    /** `address`: a name or address it asked for. `makers_web`: the maker was asked to search, read or run something for it. */
    kind: "address" | "makers_web" | Unlisted
    /** The session's own words, guarded: never a link. */
    name: ShortText
    times: number
  }[]
}
export const readSealedTried: Reader<SealedTried> = obj({
  times: int({ min: 0 }),
  places: arr(obj({ kind: open(["address", "makers_web"] as const), name: readShortText, times: int({ min: 1 }) }), { max: 20 }),
}) as Reader<SealedTried>

// ---------------------------------------------------------------------------------------------------------------------
// What a start may say besides, and what is said of a session that runs or ran. All of it with the
// feature `isolated_choices`, `browser` with `isolated_browser`.

/** When it ends by itself after its last word, if nothing more is asked of it (§12.2). Absent in a start: after ten minutes. */
export type SealedFinish = { kind: "after"; minutes: number } | { kind: "never" }
export const readSealedFinish: Reader<SealedFinish | Unrecognised<string>> = union("kind", {
  after: obj({ kind: lit("after"), minutes: int({ min: 1, max: 60 }) }),
  never: obj({ kind: lit("never") }),
} as never)

/** The most minutes one may have in all, whoever started it and however often more was given. */
export const SEALED_MOST_MINUTES = 240

/** What stands ready inside. `with_tools`: the usual tools for building and packages. `small`: the agent and git, not much more. */
export const sealedImages = ["small", "with_tools"] as const
export type SealedImageWord = (typeof sealedImages)[number]

export interface SealedStartMore {
  /** How long in all, 1 to 240. Absent, from a device: without an end by time, as ever. */
  minutes?: number
  finish?: SealedFinish | Unrecognised<string>
  /** With a browser of its own inside. It reaches what the session reaches. Beside `network` `less` it is refused until it was seen to run like this with a real agent (PROTOCOL.md §11.17). */
  browser?: boolean
  /** The preset the form was filled from, for its name only: what holds is what the start itself says. */
  presetId?: string
  /** Absent: `with_tools`. */
  image?: SealedImageWord
  /** How much this one may write (`isolated_room`). Absent: as the server is set. More than that is a person's to give. */
  disk?: RoomSize | Unrecognised<string>
}
export const sealedStartMore = { image: neverLeftOut(open(sealedImages)), minutes: int({ min: 1, max: SEALED_MOST_MINUTES }), finish: readSealedFinish, browser: bool(), presetId: str({ min: 1, max: 64 }), disk: readRoomSize }

/** What it talked to (§12.5): names and numbers only, never what was sent. */
export interface SealedReached {
  /** The unusual first, then by how much was sent. At most 50; `placesTotal` counts all. */
  places: ReachedPlace[]
  placesTotal: number
  /** Bytes it sent in all, to everything, the maker too. */
  sentBytes: number
  refusedTimes: number
  /** False: something may have gone past the count. Never shown as the whole. */
  complete: boolean
  at: At
}
export interface ReachedPlace {
  /** `maker`: for the model's answers. `package`: fetched by the server for it. `address`: asked for by number, without a name. */
  kind: "address" | "maker" | "package" | "place" | Unlisted
  /** The session's own words, guarded: never a link. */
  name: ShortText
  /** Connections or requests let through, and refused. */
  times: number
  refused: number
  sentBytes: number
  gotBytes: number
  /** Why the last one was refused. There exactly when `refused` isn't 0. */
  why?: "another_name" | "makers_web" | "name_hidden" | "no_internet" | "not_on_list" | "not_only_fetching" | "private_address" | "this_computer" | /** A sign-in for the agent's maker was on its way to somebody else, unprotected. */ "sign_in_elsewhere" | Unlisted
  /** Why it stands first. Empty: nothing unusual. */
  unusual: ("by_address" | "much_sent" | "never_before" | "odd_name" | "often_refused" | Unlisted)[]
}
const readReachedPlace = obj(
  {
    kind: open(["address", "maker", "package", "place"] as const),
    name: readShortText,
    times: int({ min: 0 }),
    refused: int({ min: 0 }),
    sentBytes: int({ min: 0 }),
    gotBytes: int({ min: 0 }),
    unusual: arr(open(["by_address", "much_sent", "never_before", "odd_name", "often_refused"] as const), { max: 8 }),
  },
  { why: open(["another_name", "makers_web", "name_hidden", "no_internet", "not_on_list", "not_only_fetching", "private_address", "sign_in_elsewhere", "this_computer"] as const) },
) as Reader<ReachedPlace>
export const readSealedReached: Reader<SealedReached> = obj({
  places: arr(readReachedPlace, { max: 50 }),
  placesTotal: int({ min: 0 }),
  sentBytes: int({ min: 0 }),
  refusedTimes: int({ min: 0 }),
  complete: bool(),
  at: readAt,
}) as Reader<SealedReached>

/**
 * Where an isolated session's way in to its maker lies. `box`: a subscription, signed in to by the agent itself, once, for all
 * isolated sessions; the one file it keeps that in is shared by them, so what runs inside can use that sign-in. `key_outside`: an API key of the person's own, which the
 * server keeps and puts on outside the container; nothing inside can read it.
 */
export const sealedSignInPlaces = ["box", "key_outside"] as const
export type SealedSignInPlace = (typeof sealedSignInPlaces)[number]

/** Beside the other fields of `SessionSummary.sealed`. */
export interface SealedRunMore {
  finish?: SealedFinish | Unrecognised<string>
  /** It has said its last word and ends then unless somebody writes to it. Absent: it is at work, waits for an answer, or doesn't end so. */
  finishesAt?: At
  /** Minutes it may still be given beyond `endsAt`. 0: it has the most there is. Absent: it has no end by time, or has ended. */
  moreMinutes?: number
  browser?: boolean
  /** The name of the preset it was started with, as it was then. */
  preset?: string
  /** With `less.network` `"places"`: every name it may reach, as the lists were when it began. They don't change with the lists. */
  mayReach?: string[]
  reached?: SealedReached
  /** Why it ended. `finished`: it was done and nothing more was asked, which is not `time_up`. `nobody_waited`: it stood in for a helper, and whoever waited for it was gone.
   * With `isolated_room`: `room_used_up`: it had written as much as it may; `computer_full`: the disk had too little room left, whatever this one may write;
   * `memory_used_up`: the agent itself was stopped for want of memory; `gave_way`: its work was over and another start needed its memory or its place. After
   * each of the four nothing of its work is lost and it can be picked up. Absent: it hasn't, or not known. */
  overBecause?: "broke" | "computer_full" | "finished" | "gave_way" | "memory_used_up" | "nobody_waited" | "room_used_up" | "stopped" | "time_up" | Unlisted
  signIn?: SealedSignInPlace | Unlisted
  /** What stood ready inside. */
  image?: SealedImageWord | Unlisted
  /** What it may take and has taken (`isolated_room`). */
  room?: SealedRoom
  /**
   * With `less.network` `"maker_only"`: it reaches its maker's addresses alone, but what it says there isn't read by Nebrio, so that the
   * maker looks something up for it is only switched off in the agent and not held (Codex). Absent: it is read and held.
   */
  makerUnread?: boolean
  /** Settings of the project's that would have changed where the agent goes or how it signs in, by name: it runs without them. Absent: none. */
  heldOff?: string[]
}
export const sealedRunMore = {
  finish: readSealedFinish,
  finishesAt: readAt,
  moreMinutes: int({ min: 0, max: SEALED_MOST_MINUTES }),
  browser: bool(),
  preset: str({ min: 1, max: 36 }),
  mayReach: arr(str({ max: 260 }), { max: 500 }),
  reached: readSealedReached,
  overBecause: open(["broke", "computer_full", "finished", "gave_way", "memory_used_up", "nobody_waited", "room_used_up", "stopped", "time_up"] as const),
  signIn: open(sealedSignInPlaces),
  image: open(sealedImages),
  room: readSealedRoom,
  makerUnread: bool(),
  heldOff: arr(str({ max: 200 }), { max: 50 }),
}
