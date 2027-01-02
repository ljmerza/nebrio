/**
 * Who may choose what (PROTOCOL §11.13 "Whose choice it is", SAFETY TS-44, TS-62, TS-63, TS-65). The one place
 * where a choice is compared with a limit: every start of an isolated session is judged here before anything is made for
 * it, and once more when one that waited gets its turn. By who asks, never by what the command says of itself.
 *
 * Nothing is quietly made less or more: what isn't theirs to choose is refused and said.
 */
import path from "node:path"
import type { IsolatedChoices, IsolatedPreset, PlaceList, SealedFinish, SealedLess } from "../../codec/src/index.ts"
import { sealedImages, type SealedImageWord } from "../../../contract/ts/reach.ts"
import type { ChoicesReport } from "../../../contract/ts/cli.ts"
import { parsePlace, placeProblem } from "../../box/src/door/places.ts"
import type { ProjectCode } from "../../box/src/door/registries.ts"
import type { Allowed as BoxAllowed, ChoiceRefused, Reach } from "../../box/src/ports.ts"
import { CHOICE_SAYS as S } from "../../box/src/choice-words.ts"
import { inside } from "../../box/src/util.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"
import { reachNow, type Switches } from "./allowed.ts"
import { FINISH_AS_EVER, LISTS_IN_START_MAX, MINUTES_DEFAULT, MINUTES_MAX, PLACES_IN_START_MAX, PLACES_REACHED_MAX } from "../../box/src/values.ts"

/** `shell`: the owner's own. `device`: a paired one, or a schedule it made. Everybody else is an agent, whoever they say they are. */
export type Asker = "agent" | "shell" | "device"
export type { Reach }
export type Clean = "no" | "own_left_out" | "project_left_out_too"

/** What was said of a start; everything left out is as ever, or as the preset has it. */
export interface Said {
  reach?: Reach
  /** Lists by their id or name, and places by themselves. */
  lists?: string[]
  names?: string[]
  clean?: Clean
  tools?: string[]
  readFolders?: string[]
  onCopy?: boolean
  minutes?: number
  finish?: SealedFinish
  browser?: boolean
  /** What stands ready inside. */
  image?: SealedImageWord
  /** What it may write to the disk, other than all of them. */
  disk?: RoomSize
  /** A preset, by its id or name. */
  preset?: string
}
export interface Where {
  asker: Asker
  /** The real folder it is to work in. */
  folder: string
  choices: IsolatedChoices
  /** How far any may reach now. */
  switches: Switches
  /** What each may write to the disk here. */
  disk: RoomSize
  /** Where the project's code is kept, as the real folder says. */
  code: ProjectCode | null
}
/** A yes it needs besides that for starting one: a device is asked with `sealed_places`, the owner's shell with words. */
export interface NeedsYes {
  kind: "sealed_places" | "not_for_agents"
  says: string
  warning?: string
}
export interface Allowed extends BoxAllowed {
  projectCode?: ProjectCode
  /** The lists' names as they are now, for saying later which one is gone. */
  listNames?: Record<string, string>
  needs: NeedsYes[]
}
export type Refused = ChoiceRefused

const RANK: Record<Reach, number> = { maker_only: 0, places: 1, internet_only: 2, home_network: 3 }
const CLEAN: Clean[] = ["no", "own_left_out", "project_left_out_too"]
const no = (cause: Refused["cause"], says: string, field?: Refused["field"]): Refused => ({ ok: false, cause, says, ...(field ? { field } : {}) })
const notYours = (says: string): Refused => no("not_yours_to_choose", says)

/** A place in one writing: 443 is never said. */
export const plainPlace = (name: string): string => name.replace(/:443$/, "")
/** Whether everything `inner` stands for is in what `outer` stands for. */
export function covers(outer: string, inner: string): boolean {
  const a = parsePlace(outer)
  const b = parsePlace(inner)
  if (!a || !b || a.port !== b.port) return false
  if (!a.many) return !b.many && a.host === b.host
  return b.many ? b.host === a.host || b.host.endsWith(`.${a.host}`) : b.host.endsWith(`.${a.host}`)
}
const covered = (name: string, by: readonly string[]): boolean => by.some((o) => covers(o, name))
/** What both have: of two that overlap, the one that stands for less. */
export function both(a: readonly string[], b: readonly string[]): string[] {
  return [...new Set([...a.filter((x) => covered(x, b)), ...b.filter((x) => covered(x, a))])]
}

/** Whether a list or preset for one folder is for a start in this one. */
const isFor = (x: { forFolder?: string }, folder: string): boolean => x.forFolder === undefined || inside(folder, path.resolve(x.forFolder))
/** By its id first, which nobody else can have; else by its name, as it is typed. */
function byName<T extends { name: string }>(all: readonly T[], idOf: (x: T) => string, said: string): T | undefined {
  const low = said.trim().toLowerCase()
  return all.find((x) => idOf(x) === said) ?? all.find((x) => x.name.toLowerCase() === low)
}
const listBy = (c: IsolatedChoices, said: string): PlaceList | undefined => byName(c.lists, (l) => l.listId, said)
const presetBy = (c: IsolatedChoices, said: string): IsolatedPreset | undefined => byName(c.presets, (p) => p.presetId, said)

/** The names of one list for this project: of the places code is kept at, only the one this project's is. */
export function namesOn(l: PlaceList, code: ProjectCode | null): string[] {
  const names = l.places.map((p) => plainPlace(p.name))
  return l.kind === "project_code" ? names.filter((n) => code !== null && parsePlace(n)?.host === code.host) : names
}

/** What a preset gives, in the words of a start. */
export function given(p: IsolatedPreset): Said & { reach: Reach } {
  const { what } = p
  const less = what.network === "less" ? what.less : undefined
  return {
    reach: (less?.network ?? what.network) as Reach,
    ...(less?.places ? { lists: less.places.lists, names: less.places.names } : {}),
    clean: (less?.clean ?? "no") as Clean,
    ...(less?.tools ? { tools: less.tools } : {}),
    readFolders: what.readFolders, onCopy: what.onCopy === true, browser: what.browser === true, ...(what.image !== undefined ? { image: what.image as SealedImageWord } : {}),
    ...(what.minutes !== undefined ? { minutes: what.minutes } : {}),
    finish: (what.finish as SealedFinish | undefined) ?? FINISH_AS_EVER,
  }
}
const finishFor = (f: SealedFinish): number => (f.kind === "never" ? Infinity : f.minutes)

/** `sealed` of a start as a device or a schedule sends it. */
export function saidOf(sealed: { network: string; less?: SealedLess; readFolders: string[]; onCopy?: boolean; minutes?: number; finish?: unknown; browser?: boolean; presetId?: string; image?: SealedImageWord; disk?: RoomSize }): Said {
  const less = sealed.network === "less" ? sealed.less : undefined
  return {
    reach: (less?.network ?? sealed.network) as Reach,
    ...(less?.places ? { lists: less.places.lists, names: less.places.names } : {}),
    ...(less ? { clean: less.clean as Clean } : {}), ...(less?.tools ? { tools: less.tools } : {}),
    readFolders: sealed.readFolders, onCopy: sealed.onCopy === true,
    ...(sealed.minutes !== undefined ? { minutes: sealed.minutes } : {}), ...(sealed.finish !== undefined ? { finish: sealed.finish as SealedFinish } : {}),
    ...(sealed.browser !== undefined ? { browser: sealed.browser } : {}), ...(sealed.presetId !== undefined ? { preset: sealed.presetId } : {}), ...(sealed.image !== undefined ? { image: sealed.image } : {}),
    ...(sealed.disk !== undefined ? { disk: sealed.disk } : {}),
  }
}

/** The one judge. */
export function mayStart(said: Said, w: Where): Allowed | Refused {
  const agent = w.asker === "agent"
  let preset: IsolatedPreset | undefined
  if (said.preset !== undefined) {
    preset = presetBy(w.choices, said.preset)
    // Whether there is one that isn't for agents isn't told to them.
    if (agent && !(preset?.agentsMay && isFor(preset, w.folder))) return notYours(S.notYourPreset(said.preset))
    if (!preset) return no("invalid", S.noPreset(said.preset), "sealed.presetId")
    if (!isFor(preset, w.folder)) return no("invalid", S.notHere("preset", preset.name, preset.forFolder!), "sealed.presetId")
    if (preset.broken !== undefined) return no("invalid", S.brokenPreset(preset.name, preset.broken), "sealed.presetId")
  }
  if (said.image !== undefined && !(sealedImages as readonly unknown[]).includes(said.image)) return no("invalid", S.noImage(String(said.image)), "sealed.image")
  const from = preset && w.asker !== "device" ? given(preset) : undefined
  // The switch stands above everything, a preset and a list too.
  const held = reachNow(said.reach ?? (said.lists?.length || said.names?.length ? "places" : from?.reach), w.asker, w.switches)
  if (!held.ok) return held
  const { reach } = held
  if (reach === "home_network" && w.asker !== "device") return notYours(S.noHome)

  const needs: NeedsYes[] = []
  if (preset && w.asker === "shell" && !preset.agentsMay) needs.push({ kind: "not_for_agents", says: S.shellPreset(preset.name) })
  const beyond = (what: string): Refused => notYours(S.beyond(preset!.name, what))
  const holds = agent ? from : undefined

  // ---- What it reaches
  if (holds && RANK[reach] > RANK[holds.reach]) return beyond(S.more.reach)
  const own = said.lists !== undefined || said.names !== undefined || said.reach !== undefined
  const lists = reach !== "places" ? [] : (own ? said.lists : from?.lists) ?? []
  const names = reach !== "places" ? [] : ((own ? said.names : from?.names) ?? []).map(plainPlace)
  if (lists.length > LISTS_IN_START_MAX || names.length > PLACES_IN_START_MAX) return no("invalid", S.tooManyNamed(LISTS_IN_START_MAX, PLACES_IN_START_MAX), "sealed.less.places")
  const bad = names.find((n) => placeProblem(n, false) !== null)
  if (bad !== undefined) return no("invalid", bad.startsWith("*.") ? S.ofAnybody(bad) : S.notAPlace(bad), "sealed.less.places")

  /** Every name the preset gives, for an agent that says less beside it. */
  const inPreset = holds?.reach === "places" ? [...namesOf(holds.lists ?? [], w), ...(holds.names ?? []).map(plainPlace)] : null
  const found: PlaceList[] = []
  const reached = new Set<string>()
  const fromList = new Set<string>()
  for (const x of lists) {
    const l = listBy(w.choices, x)
    const ofPreset = l !== undefined && holds?.lists?.includes(l.listId) === true
    if (agent && !ofPreset && !(l?.agentsMay && isFor(l, w.folder))) return notYours(S.notYourList(x))
    if (!l) return no("invalid", S.noList(x), "sealed.less.places")
    if (!isFor(l, w.folder)) return no("invalid", S.notHere("list", l.name, l.forFolder!), "sealed.less.places")
    if (found.includes(l)) continue
    found.push(l)
    if (w.asker === "shell" && !l.agentsMay && !from?.lists?.includes(l.listId)) needs.push({ kind: "not_for_agents", says: S.shellList(l.name) })
    const on = namesOn(l, w.code)
    const outside = inPreset && !ofPreset ? on.find((n) => !covered(n, inPreset)) : undefined
    if (outside !== undefined) return beyond(S.more.place(outside))
    for (const n of on) {
      reached.add(n)
      fromList.add(n)
    }
  }
  const mine = w.choices.lists.filter((l) => isFor(l, w.folder)).map((l) => ({ l, on: namesOn(l, w.code) }))
  const onNone: string[] = []
  for (const n of names) {
    if (inPreset) {
      if (!covered(n, inPreset)) return beyond(S.more.place(n))
    } else if (agent) {
      if (!mine.some(({ l, on }) => l.agentsMay && covered(n, on))) return notYours(S.notOnList(n))
    }
    const its = mine.filter(({ on }) => covered(n, on))
    if (its.length > 0) {
      fromList.add(n)
      // One place of a list that isn't for agents needs the same word as the whole of it.
      const says = S.shellList(its[0]!.l.name)
      if (w.asker === "shell" && !its.some(({ l }) => l.agentsMay) && !from?.names?.map(plainPlace).includes(n) && !needs.some((x) => x.says === says)) needs.push({ kind: "not_for_agents", says })
    }
    // What a preset of theirs names was said yes to when it was made.
    else if (!agent && !from?.names?.map(plainPlace).includes(n)) onNone.push(n)
    reached.add(n)
  }
  if (reach === "places" && reached.size === 0) return no("invalid", found.some((l) => l.kind === "project_code") ? S.noCode : S.nothingToReach, "sealed.less.places")
  if (reached.size > PLACES_REACHED_MAX) return no("invalid", S.tooManyPlaces, "sealed.less.places")
  if (onNone.length > 0) needs.push({ kind: "sealed_places", says: S.places(onNone), warning: S.placesWarning })

  // ---- What else it gets: beside a preset an agent only takes away
  const clean = CLEAN[Math.max(CLEAN.indexOf(said.clean ?? "no"), holds || said.clean === undefined ? CLEAN.indexOf(from?.clean ?? "no") : 0)]!
  const tools = said.tools ?? from?.tools
  if (holds) {
    const tool = holds.tools && said.tools?.find((t) => !holds.tools!.includes(t))
    if (tool) return beyond(S.more.tool(tool))
    const folder = said.readFolders?.find((f) => !holds.readFolders!.some((g) => inside(f, g)))
    if (folder !== undefined) return beyond(S.more.folder(folder))
    if (holds.minutes !== undefined && said.minutes !== undefined && said.minutes > holds.minutes) return beyond(S.more.minutes(said.minutes))
    if (said.finish && finishFor(said.finish) > finishFor(holds.finish!)) return beyond(S.more.finish)
    if (said.browser === true && !holds.browser) return beyond(S.more.browser)
    if (holds.image === "small" && said.image !== undefined && said.image !== "small") return beyond(S.more.image)
  }
  const most = agent ? w.choices.agentsMostMinutes : MINUTES_MAX
  if (said.minutes !== undefined && said.minutes > most) return agent ? notYours(S.tooLong(most)) : no("invalid", S.badWord("minutes", String(said.minutes)), "sealed.minutes")
  const minutes = said.minutes ?? (from?.minutes !== undefined ? Math.min(from.minutes, most) : w.asker === "device" ? undefined : Math.min(MINUTES_DEFAULT, most))

  if (agent && said.disk && w.disk.kind === "up_to" && (said.disk.kind === "no_limit" || said.disk.gb > w.disk.gb)) return notYours(S.moreDisk(w.disk.gb))

  const image = said.image ?? from?.image
  if (image !== undefined && !(sealedImages as readonly unknown[]).includes(image)) return no("invalid", S.noImage(String(image)), "sealed.image")

  const takesAway = reach === "maker_only" || reach === "places" || clean !== "no" || tools !== undefined
  const code = w.code !== null && [...reached].some((n) => parsePlace(n)?.host === w.code!.host) ? w.code : null
  return {
    ok: true, reach, needs,
    ...(takesAway ? { less: { network: reach, clean, ...(reach === "places" ? { places: { lists: found.map((l) => l.listId), names } } : {}), ...(tools !== undefined ? { tools: [...tools] } : {}) } } : {}),
    ...(reach === "places" ? { mayReach: [...reached], onLists: [...fromList], listNames: Object.fromEntries(found.map((l) => [l.listId, l.name])) } : {}),
    ...(code ? { projectCode: code } : {}),
    readFolders: said.readFolders ?? from?.readFolders ?? [],
    onCopy: said.onCopy === true || (from?.onCopy === true && said.onCopy !== false) || holds?.onCopy === true,
    ...(minutes !== undefined ? { minutes } : {}),
    finish: said.finish ?? from?.finish ?? FINISH_AS_EVER,
    browser: said.browser ?? from?.browser ?? false,
    ...(image !== undefined ? { image } : {}), ...(said.disk ? { disk: said.disk } : {}),
    ...(preset ? { preset: { id: preset.presetId, name: preset.name } } : {}),
  }
}
const namesOf = (lists: readonly string[], w: Where): string[] => lists.flatMap((id) => {
  const l = w.choices.lists.find((x) => x.listId === id)
  return l && isFor(l, w.folder) ? namesOn(l, w.code) : []
})

// ---- At its turn ---------------------------------------------------------------------------------------------------------

/** What was agreed to when it began to wait, as it is kept with it. */
export interface Agreed {
  reach: Reach
  less?: SealedLess
  /** Every name the yes for it covered. */
  mayReach?: string[]
  listNames?: Record<string, string>
  projectCode?: ProjectCode
  readFolders: string[]
  onCopy: boolean
  minutes?: number
  finish?: SealedFinish
  browser?: boolean
  image?: SealedImageWord
  disk?: RoomSize
  preset?: { id: string; name: string }
  providerId?: string
}
/** `waits`: it isn't over; it stays in the line until the internet is on again (SAFETY TS-154). */
export type NotAnyMore = { ok: false; why: "internet_off" | "choice_gone"; says: string; waits?: true }

/**
 * Whether what was agreed still is (TS-47, TS-65, TS-66). The lists count as they are now, but only the names its yes
 * covered: one put on since is left out until it is agreed anew. Whatever is gone or taken from agents starts nothing.
 */
export function stillMay(a: Agreed, w: Where, says: { internetOff: string; internetNone: string }): { ok: true; mayReach?: string[]; onLists?: string[] } | NotAnyMore {
  const agent = w.asker === "agent"
  const gone = (text: string): NotAnyMore => ({ ok: false, why: "choice_gone", says: text })
  const held = reachNow(a.reach, w.asker, w.switches)
  if (!held.ok) return { ok: false, why: "internet_off", says: held.switch ? says.internetNone : says.internetOff, ...(held.switch ? { waits: true } : {}) }
  if (agent && a.minutes !== undefined && a.minutes > w.choices.agentsMostMinutes) return gone(S.gone.minutes(w.choices.agentsMostMinutes))

  let now: (Said & { reach: Reach }) | undefined
  if (a.preset) {
    const p = w.choices.presets.find((x) => x.presetId === a.preset!.id)
    if (!p) return gone(S.gone.preset(a.preset.name))
    if (agent && !p.agentsMay) return gone(S.gone.presetTaken(p.name))
    if (p.broken !== undefined) return gone(S.gone.presetBroken(p.name, p.broken))
    if (agent) {
      now = given(p)
      const less = RANK[a.reach] > RANK[now.reach] || !isFor(p, w.folder) || (now.onCopy === true && !a.onCopy)
        || CLEAN.indexOf((a.less?.clean ?? "no") as Clean) < CLEAN.indexOf(now.clean!)
        || (now.tools !== undefined && (a.less?.clean ?? "no") === "no" && (a.less?.tools === undefined || a.less.tools.some((t) => !now!.tools!.includes(t))))
        || a.readFolders.some((f) => !now!.readFolders!.some((g) => inside(f, g)))
        || (now.minutes !== undefined && a.minutes !== undefined && a.minutes > now.minutes)
        || finishFor(a.finish ?? FINISH_AS_EVER) > finishFor(now.finish!) || (a.browser === true && !now.browser) || (now.image === "small" && a.image !== "small")
      if (less) return gone(S.gone.presetLess(p.name))
    }
  }
  if (a.reach !== "places") return { ok: true }

  const inPreset = now?.reach === "places" ? [...namesOf(now.lists ?? [], w), ...(now.names ?? []).map(plainPlace)] : null
  const fromLists: string[] = []
  for (const id of a.less?.places?.lists ?? []) {
    const l = w.choices.lists.find((x) => x.listId === id)
    if (!l) return gone(S.gone.list(a.listNames?.[id] ?? id))
    if (!isFor(l, w.folder)) return gone(S.gone.scope(l.name))
    if (agent && !l.agentsMay && !now?.lists?.includes(id)) return gone(S.gone.listTaken(l.name))
    fromLists.push(...namesOn(l, w.code))
  }
  const names = (a.less?.places?.names ?? []).map(plainPlace)
  if (agent) {
    const theirs = inPreset ?? w.choices.lists.filter((l) => l.agentsMay && isFor(l, w.folder)).flatMap((l) => namesOn(l, w.code))
    const off = names.find((n) => !covered(n, theirs))
    if (off !== undefined) return gone(S.gone.place(off))
  }
  const listed = inPreset ? both(fromLists, inPreset) : fromLists
  const all = both([...new Set([...listed, ...names])], a.mayReach ?? [])
  if (all.length === 0) return gone(S.gone.empty)
  return { ok: true, mayReach: all, onLists: all.filter((n) => covered(n, fromLists)) }
}

// ---- What may be chosen here ----------------------------------------------------------------------------------------------

/** `cli.sealed.choices`: to an agent only what agents may use, and not a word of what else there is. */
export function choicesFor(w: Where): ChoicesReport {
  const agent = w.asker === "agent"
  // What isn't there isn't offered: an agent would ask for it, and be refused.
  const only = !reachNow("places", w.asker, w.switches).ok
  const mine = (x: { agentsMay: boolean; forFolder?: string }): boolean => isFor(x, w.folder) && (!agent || x.agentsMay)
  return {
    mostMinutes: agent ? w.choices.agentsMostMinutes : MINUTES_MAX, ...(agent && w.disk.kind === "up_to" ? { mostDisk: w.disk } : {}),
    noInternetOnly: only,
    presets: w.choices.presets.filter((p) => mine(p) && p.broken === undefined && (!only || given(p).reach === "maker_only") && (w.asker === "device" || given(p).reach !== "home_network"))
      .map((p) => ({ name: p.name, what: p.what })),
    lists: only ? [] : w.choices.lists.filter(mine).map((l) => ({ name: l.name, places: l.kind === "project_code" && w.code ? namesOn(l, w.code) : l.places.map((x) => x.name) })),
  }
}
