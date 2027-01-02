/**
 * Isolated sessions that are easier to live with: the choices a person keeps (presets, lists of places, what
 * agents may at most, old copies), pushing a session's work and opening a pull request, and what old copies and packages take
 * up. What one session may reach and did reach is in `reach.ts`. The app's side is `nebrio.model.sealed` (`Isolated.kt`).
 */
import { obj, str, int, bool, open, arr, each, lit, union, neverLeftOut, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readShortText, type At, type SessionId, type ShortText } from "./common.ts"
import { readStartedBy, type StartedBy } from "./sealed.ts"
import { lessSaidOnce, readPlaceName, readSealedFinish, readSealedLess, sealedImages, SEALED_MOST_MINUTES, type SealedFinish, type SealedImageWord, type SealedLess } from "./reach.ts"

// ---------------------------------------------------------------------------------------------------------------------
// Lists of places (§12.4).

export interface Place {
  /** `name`, `name:port`, or `*.name` for all that end in it. */
  name: string
  /**
   * `fetch_only`: the server speaks to it for the session and lets nothing but fetching through. `open`: a connection the
   * server can't read, held to by its name (DESIGN.md §10.15).
   */
  how: "fetch_only" | "open" | Unlisted
  /** Said beside it. `anybody_can_put`: anybody can have an account there and be sent things. `shared_address`: other sites answer at the same address. `many_names`: it stands for more than one. */
  warns: ("anybody_can_put" | "many_names" | "shared_address" | Unlisted)[]
}
export interface PlaceList {
  listId: string
  name: string
  /** `packages`: where packages come from. `project_code`: of these, only the one the project's code is kept at, and only that project. `own`: made by the person. */
  kind: "own" | "packages" | "project_code" | Unlisted
  /** Only for starts in this folder. Absent: for all. */
  forFolder?: string
  places: Place[]
  /** Agents may choose it. False also when the device that said so was removed. */
  agentsMay: boolean
  /** Who changed it last. Absent: it is as the program brought it. */
  setBy?: StartedBy | Unrecognised<string>
  at?: At
}
export const readPlaceList: Reader<PlaceList> = obj(
  {
    listId: str({ min: 1, max: 64 }),
    name: str({ min: 1, max: 36 }),
    kind: open(["own", "packages", "project_code"] as const),
    places: arr(obj({ name: readPlaceName(true), how: open(["fetch_only", "open"] as const), warns: arr(open(["anybody_can_put", "many_names", "shared_address"] as const), { max: 8 }) }), { max: 100 }),
    agentsMay: bool(),
  },
  { forFolder: str({ max: 4096 }), setBy: readStartedBy, at: readAt },
) as Reader<PlaceList>

// ---------------------------------------------------------------------------------------------------------------------
// Presets (§12.8).

/** A start's `sealed` without write folders: those are agreed to one by one, each time. */
export interface PresetWhat {
  network: "home_network" | "internet_only" | "less" | Unlisted
  readFolders: string[]
  onCopy?: boolean
  less?: SealedLess
  minutes?: number
  finish?: SealedFinish | Unrecognised<string>
  browser?: boolean
  /** Absent: `with_tools`. */
  image?: SealedImageWord
}
export const readPresetWhat: Reader<PresetWhat> = lessSaidOnce(obj(
  { network: open(["home_network", "internet_only", "less"] as const), readFolders: arr(str({ max: 4096 }), { max: 8 }) },
  { onCopy: bool(), less: readSealedLess, minutes: int({ min: 1, max: SEALED_MOST_MINUTES }), finish: readSealedFinish, browser: bool(), image: neverLeftOut(open(sealedImages)) },
) as Reader<PresetWhat>)

export interface IsolatedPreset {
  presetId: string
  name: string
  forFolder?: string
  what: PresetWhat
  /** Agents may use it by its name. Never with the home network. False also when the device that said so was removed. */
  agentsMay: boolean
  setBy: StartedBy | Unrecognised<string>
  at: At
  /** It can't be used as it is, and why: a list or folder it names is gone. */
  broken?: string
}
export const readIsolatedPreset: Reader<IsolatedPreset> = obj(
  { presetId: str({ min: 1, max: 64 }), name: str({ min: 1, max: 36 }), what: readPresetWhat, agentsMay: bool(), setBy: readStartedBy, at: readAt },
  { forFolder: str({ max: 4096 }), broken: str({ max: 300 }) },
) as Reader<IsolatedPreset>

/** Everything of this the person keeps, sent whole (`snapshot.isolatedChoices`, `isolated_choices_changed`). */
export interface IsolatedChoices {
  /** Changes with every change; one that changes them names the revision the person saw. */
  revision: string
  presets: IsolatedPreset[]
  lists: PlaceList[]
  /** The most minutes an agent may start one with, or bring it to by asking for more time. It begins at 240, which is also the most there is; a person may set it lower, from 1. Where the file was damaged or wrongly sealed it is 30 (STORAGE.md §2.9). */
  agentsMostMinutes: number
  /** Copies whose work is safely back are thrown away by themselves after so many days. Absent: never (how it begins). */
  oldCopiesAfterDays?: number
}
export const readIsolatedChoices: Reader<IsolatedChoices> = obj(
  {
    revision: str({ min: 1, max: 64 }),
    presets: each(readIsolatedPreset, { max: 50 }),
    lists: arr(readPlaceList, { max: 30 }),
    agentsMostMinutes: int({ min: 1, max: SEALED_MOST_MINUTES }),
  },
  { oldCopiesAfterDays: int({ min: 1, max: 365 }) },
) as Reader<IsolatedChoices>

/** One change to them. A `put` makes it or replaces the one with that id, whole. */
export type ChoicesChange =
  | { kind: "put_preset"; presetId: string; name: string; forFolder?: string; what: PresetWhat; agentsMay: boolean }
  | { kind: "remove_preset"; presetId: string }
  | { kind: "put_list"; listId: string; name: string; forFolder?: string; places: string[]; agentsMay: boolean }
  /** One the program brought is put back as it came. */
  | { kind: "remove_list"; listId: string }
  | { kind: "agents_most_minutes"; minutes: number }
  /** Without `days`: never by itself. */
  | { kind: "old_copies"; days?: number }
export const readChoicesChange: Reader<ChoicesChange | Unrecognised<string>> = union("kind", {
  put_preset: obj({ kind: lit("put_preset"), presetId: str({ min: 1, max: 64 }), name: str({ min: 1, max: 36 }), what: readPresetWhat, agentsMay: bool() }, { forFolder: str({ max: 4096 }) }),
  remove_preset: obj({ kind: lit("remove_preset"), presetId: str({ min: 1, max: 64 }) }),
  put_list: obj({ kind: lit("put_list"), listId: str({ min: 1, max: 64 }), name: str({ min: 1, max: 36 }), places: arr(readPlaceName(true), { max: 100 }), agentsMay: bool() }, { forFolder: str({ max: 4096 }) }),
  remove_list: obj({ kind: lit("remove_list"), listId: str({ min: 1, max: 64 }) }),
  agents_most_minutes: obj({ kind: lit("agents_most_minutes"), minutes: int({ min: 1, max: SEALED_MOST_MINUTES }) }),
  old_copies: obj({ kind: lit("old_copies") }, { days: int({ min: 1, max: 365 }) }),
} as never)

/** `sealed.more_time`: when it ends now, and how many minutes it may still be given after that. */
export interface MoreTime {
  endsAt: At
  moreMinutes: number
}
export const readMoreTime: Reader<MoreTime> = obj({ endsAt: readAt, moreMinutes: int({ min: 0, max: SEALED_MOST_MINUTES }) }) as Reader<MoreTime>

// ---------------------------------------------------------------------------------------------------------------------
// Pushing its work, and a pull request (§12.6).

/** Where the project's code is kept, as the real folder says; never as the copy says. */
export type PushPlace =
  | {
      kind: "can"
      /** Shown whole before anything leaves. */
      host: string
      path: string
      over: "https" | "ssh" | Unlisted
      /** The branch a pull request would go into. */
      base: string
      /** The real folder named another place, or none, when the session began. Said in the question. */
      changedSince: boolean
      /** Changes with anything above: a push names the one the person saw. */
      mark: string
      pull: { kind: "can"; with: "gh" | "glab" | Unlisted } | { kind: "cannot"; why: "host_not_known" | "no_tool" | "not_signed_in" | Unlisted; says: string } | Unrecognised<string>
    }
  | { kind: "cannot"; why: "address_not_allowed" | "cannot_tell" | "no_git" | "no_place" | Unlisted; says: string }
export const readPushPlace: Reader<PushPlace | Unrecognised<string>> = union("kind", {
  can: obj({
    kind: lit("can"),
    host: str({ min: 1, max: 260 }),
    path: str({ min: 1, max: 500 }),
    over: open(["https", "ssh"] as const),
    base: str({ min: 1, max: 255 }),
    changedSince: bool(),
    mark: str({ min: 1, max: 128 }),
    pull: union("kind", {
      can: obj({ kind: lit("can"), with: open(["gh", "glab"] as const) }),
      cannot: obj({ kind: lit("cannot"), why: open(["host_not_known", "no_tool", "not_signed_in"] as const), says: str({ max: 500 }) }),
    } as never),
  }),
  cannot: obj({ kind: lit("cannot"), why: open(["address_not_allowed", "cannot_tell", "no_git", "no_place"] as const), says: str({ max: 500 }) }),
} as never)

/** `sealed.work.proposal`: what the person is shown to begin with. Nothing of it leaves unless they send it. */
export interface PushProposal {
  sessionId: SessionId
  /** Of the work it was made from (`SealedWork.digest`). */
  digest: string
  place: PushPlace | Unrecognised<string>
  /** Free at the place's last known state; the push itself makes sure. */
  branch: string
  /** Made from the session's words: a draft, shown as such, for the person to change. */
  title: string
  text: string
  /** Whose name stands on the commit: the person's, as their own git has it. Absent: it has none, and "Nebrio" stands there. */
  author?: string
  /** The session's own commit messages, whole, oldest first, at most 200: they leave only with `as_they_are`. */
  messages: { id: string; message: ShortText }[]
  /** Files that would leave, and those among them the place may run by itself or the project protects. */
  files: number
  marked: string[]
  /** Closed files: never pushed. With one of them in a commit, `as_they_are` isn't possible. */
  closed: string[]
}
export const readPushProposal: Reader<PushProposal> = obj(
  {
    sessionId: str({ max: 128 }),
    digest: str({ min: 64, max: 64 }),
    place: readPushPlace,
    branch: str({ max: 200 }),
    title: str({ max: 256 }),
    text: str({ max: 60_000 }),
    messages: arr(obj({ id: str({ min: 40, max: 64 }), message: readShortText }), { max: 200 }),
    files: int({ min: 0 }),
    marked: arr(str({ max: 4096 }), { max: 2000 }),
    closed: arr(str({ max: 4096 }), { max: 100 }),
  },
  { author: str({ max: 300 }) },
) as Reader<PushProposal>

/** `one`: one commit, made by the server, with the person's title and text. `as_they_are`: the session's commits and their messages too. */
export const pushCommits = ["as_they_are", "one"] as const

export interface PullRequest {
  number: number
  /** At the place the work was pushed to, checked by the server. */
  url: string
}
export const readPullRequest: Reader<PullRequest> = obj({ number: int({ min: 1 }), url: str({ max: 2000 }) }) as Reader<PullRequest>

/** `sealed.work.push`: the branch is there. Whether the pull request is too is said apart. */
export interface Pushed {
  at: At
  host: string
  path: string
  branch: string
  commit: string
  pull?: PullRequest
  /** One was asked for and isn't there, or it couldn't be told whether it is. The branch is there all the same. */
  pullFailed?: { why: "no_answer" | "refused" | "other" | Unlisted; says: string }
}
export const readPushed: Reader<Pushed> = obj(
  { at: readAt, host: str({ max: 260 }), path: str({ max: 500 }), branch: str({ max: 200 }), commit: str({ min: 40, max: 64 }) },
  { pull: readPullRequest, pullFailed: obj({ why: open(["no_answer", "refused", "other"] as const), says: str({ max: 500 }) }) },
) as Reader<Pushed>

// ---------------------------------------------------------------------------------------------------------------------
// Old copies, and packages kept once (§12.7, §12.9).

/** Whether a copy's work is back in the project, looked at now. Only `nothing_changed` and `back` may go together with others. */
export type CopyWork =
  | { kind: "running" }
  | { kind: "nothing_changed" }
  /** All of it, with the same contents: `committed` in a branch of the real folder, or lying there `in_files`. */
  | { kind: "back"; how: "committed" | "in_files" | Unlisted }
  /** Some of it isn't. `pushed`: it is at the place the code is kept, which can't be counted on. */
  | { kind: "not_back"; files: number; commits: number; pushed: boolean }
  | { kind: "cannot_tell"; says: string }
export const readCopyWork: Reader<CopyWork | Unrecognised<string>> = union("kind", {
  running: obj({ kind: lit("running") }),
  nothing_changed: obj({ kind: lit("nothing_changed") }),
  back: obj({ kind: lit("back"), how: open(["committed", "in_files"] as const) }),
  not_back: obj({ kind: lit("not_back"), files: int({ min: 0 }), commits: int({ min: 0 }), pushed: bool() }),
  cannot_tell: obj({ kind: lit("cannot_tell"), says: str({ max: 300 }) }),
} as never)

export interface KeptCopy {
  sessionId: SessionId
  name: ShortText
  /** The real folder it was made from. */
  real: string
  bytes: number
  endedAt?: At
  work: CopyWork | Unrecognised<string>
}
/** `sealed.kept.read`. */
export interface KeptRoom {
  readAt: At
  /** Changes when a copy comes, goes or its `work` is another. */
  revision: string
  /** Largest first, at most 500. */
  copies: KeptCopy[]
  copiesTotal: number
  copiesBytes: number
  packages: { count: number; bytes: number; mostBytes: number }
}
export const readKeptRoom: Reader<KeptRoom> = obj({
  readAt: readAt,
  revision: str({ min: 1, max: 64 }),
  copies: each(obj({ sessionId: str({ max: 128 }), name: readShortText, real: str({ max: 4096 }), bytes: int({ min: 0 }), work: readCopyWork }, { endedAt: readAt }), { max: 500 }),
  copiesTotal: int({ min: 0 }),
  copiesBytes: int({ min: 0 }),
  packages: obj({ count: int({ min: 0 }), bytes: int({ min: 0 }), mostBytes: int({ min: 0 }) }),
}) as Reader<KeptRoom>

/** What to throw away: copies whose work is back, each by its id, or the packages. A copy that isn't back goes only by `sealed.work.discard`. */
export type KeptDiscard = { kind: "copies"; sessionIds: SessionId[] } | { kind: "packages" }
export const readKeptDiscard: Reader<KeptDiscard | Unrecognised<string>> = union("kind", {
  copies: obj({ kind: lit("copies"), sessionIds: arr(str({ max: 128 }), { max: 500 }) }),
  packages: obj({ kind: lit("packages") }),
} as never)
export interface KeptDiscarded {
  freedBytes: number
  /** Copies left where they are, since they weren't safely back any more when their turn came; packages in use by a session. */
  left: number
}
export const readKeptDiscarded: Reader<KeptDiscarded> = obj({ freedBytes: int({ min: 0 }), left: int({ min: 0 }) }) as Reader<KeptDiscarded>

export type { At }
