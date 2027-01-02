/**
 * Changing presets, lists, the agents' minutes and when old copies go (PROTOCOL §11.13 `isolated_choices.change`,
 * SAFETY TS-61, TS-63, TS-65): from a paired device by the message, and the narrower part of it in the owner's own shell.
 * Whatever gives agents more needs a device's yes for exactly what is shown; whatever takes away needs none.
 *
 * The slow looks (whether a folder is there, where a name leads) are done first; then the storage's one step judges the revision, asks
 * and changes, so nothing can come between what was seen and what is kept.
 */
import path from "node:path"
import { ok, refuse, serverBroke, type ChoicesChange, type IsolatedChoices, type IsolatedPreset, type PlaceList, type PresetWhat, type StartedBy } from "../../codec/src/index.ts"
import { isOneLine } from "../../codec/src/names.ts"
import { sealedImages } from "../../../contract/ts/reach.ts"
import type { Handlers } from "../../live/src/index.ts"
import { choicesAtFirst } from "../../storage/src/stores/isolated-choices.ts"
import { describePlace, parsePlace, placeProblem } from "../../box/src/door/places.ts"
import { isFolder, type Choices as KeptChoices } from "./isolated-choices.ts"
import { covers, given, plainPlace, type Reach, type Said } from "./who-may.ts"
import { CHOICE_SAYS as S } from "../../box/src/choice-words.ts"
import { SAYS } from "../../box/src/words.ts"
import { inside } from "../../box/src/util.ts"
import { LISTS_MAX, NAME_CHARS_MAX, PRESETS_MAX } from "../../box/src/values.ts"
import type { No } from "../../box/src/refused.ts"

type Choices = Omit<IsolatedChoices, "revision">
type By = { kind: "device"; deviceId: string; deviceName: string } | { kind: "computer" }

type Reply = Awaited<ReturnType<NonNullable<Handlers["isolated_choices.change"]>>>

export interface ChangeDeps {
  choices: KeptChoices
  now(): number
  deviceName(deviceId: string): string | undefined
  /** After a change, with whose it was. */
  changed(by: By): void
  /** Why agents may never be given this folder to read; null: they may. */
  neverRead(folder: string): Promise<string | null>
  /** Every address a name has now; none when it can't be told. */
  addresses(name: string): Promise<string[]>
  /** The first of these places that leads into the home network or to this computer now. */
  atHome(places: string[]): Promise<string | undefined>
  /** How many of the copies kept now would go today after so many days. */
  oldCopies(days: number): Promise<{ count: number; kept: number }>
}

/** What stands against a change, as `isolated_choices.change` answers it. */
type Against = { cause: "invalid" | "forbidden" | "too_large"; says: string; field?: string }

// ---- What agents get by it ----------------------------------------------------------------------------------------------

interface Gives {
  said: Said & { reach: Reach }
  places: string[]
  forFolder: string | undefined
}
const placesOfList = (c: Choices, id: string): string[] => (c.lists.find((l) => l.listId === id)?.places ?? []).map((p) => plainPlace(p.name))
function gives(c: Choices, p: IsolatedPreset): Gives {
  const said = given(p)
  return { said, forFolder: p.forFolder, places: said.reach === "places" ? [...new Set([...(said.lists ?? []).flatMap((id) => placesOfList(c, id)), ...(said.names ?? []).map(plainPlace)])] : [] }
}
const wideFolder = (was: string | undefined, is: string | undefined): boolean => was !== undefined && (is === undefined || !inside(path.resolve(is), path.resolve(was)))
const wideNames = (was: readonly string[], is: readonly string[]): boolean => is.some((n) => !was.some((o) => covers(o, n)))
const REACHES: Reach[] = ["maker_only", "places", "internet_only", "home_network"]
const CLEANER = ["no", "own_left_out", "project_left_out_too"]
/** Whether the preset gives anything the one before didn't. */
function widerPreset(a: Gives, b: Gives): boolean {
  const [x, y] = [a.said, b.said]
  const long = (s: Said): number => (s.finish?.kind === "never" ? Infinity : (s.finish as { minutes: number }).minutes)
  return REACHES.indexOf(y.reach) > REACHES.indexOf(x.reach)
    || (y.reach === "places" && x.reach === "places" && wideNames(a.places, b.places))
    || wideFolder(a.forFolder, b.forFolder)
    || CLEANER.indexOf(y.clean!) < CLEANER.indexOf(x.clean!)
    || (x.tools !== undefined && (y.tools === undefined || y.tools.some((t) => !x.tools!.includes(t))))
    || y.readFolders!.some((f) => !x.readFolders!.some((g) => inside(f, g)))
    || (x.onCopy === true && y.onCopy !== true)
    || (x.minutes !== undefined && (y.minutes === undefined || y.minutes > x.minutes))
    || long(y) > long(x)
    || (y.browser === true && !x.browser)
}
const listGives = (l: PlaceList): string[] => l.places.map((p) => plainPlace(p.name))

/** What agents would get that they hadn't: presets of theirs, lists of theirs, minutes. */
function widerFor(was: Choices, is: Choices): { presets: IsolatedPreset[]; lists: PlaceList[]; minutes: boolean } {
  return {
    presets: is.presets.filter((p) => {
      if (!p.agentsMay) return false
      const old = was.presets.find((x) => x.presetId === p.presetId)
      return !old?.agentsMay || widerPreset(gives(was, old), gives(is, p))
    }),
    lists: is.lists.filter((l) => {
      if (!l.agentsMay) return false
      const old = was.lists.find((x) => x.listId === l.listId)
      return !old?.agentsMay || wideNames(listGives(old), listGives(l)) || wideFolder(old.forFolder, l.forFolder)
    }),
    minutes: is.agentsMostMinutes > was.agentsMostMinutes,
  }
}
export const givesAgentsMore = (was: Choices, is: Choices): boolean => {
  const w = widerFor(was, is)
  return w.minutes || w.presets.length > 0 || w.lists.length > 0
}

/** The question for it: every name, and every preset that uses the list. */
function question(is: Choices, change: ChoicesChange, w: ReturnType<typeof widerFor>): { says: string; warning?: string } {
  if (change.kind === "agents_most_minutes") return { says: S.wider.minutes(is.agentsMostMinutes) }
  if (change.kind === "put_preset") {
    const p = is.presets.find((x) => x.presetId === change.presetId)!
    const g = gives(is, p)
    const { said } = g
    const says = S.wider.preset({
      name: p.name, reach: said.reach as "places", places: g.places, folders: said.readFolders!, tools: said.tools, clean: said.clean !== "no", onCopy: said.onCopy === true,
      minutes: said.minutes, browser: said.browser === true, finish: said.finish!.kind === "never" ? null : 0, forFolder: p.forFolder,
    })
    const warning = said.reach === "internet_only" ? S.anywhere : warningFor(g.places)
    return { says, ...(warning !== undefined ? { warning } : {}) }
  }
  const { listId } = change as { listId: string }
  const l = is.lists.find((x) => x.listId === listId)!
  const uses = is.presets.filter((p) => p.what.less?.places?.lists.includes(listId))
  const says = l.agentsMay ? S.wider.list(listGives(l), uses.map((p) => p.name)) : S.wider.listByPreset(listGives(l), w.presets.map((p) => p.name))
  const warning = warningFor(listGives(l))
  return { says, ...(warning !== undefined ? { warning } : {}) }
}
function warningFor(places: readonly string[]): string | undefined {
  const hosts = places.flatMap((n) => {
    const d = describePlace(n)
    const p = parsePlace(n)
    if (!d || !p) return []
    // A name for many stands for what isn't known: said as if anybody could.
    return d.warns.includes("anybody_can_put") || p.many ? [p.host] : []
  })
  return hosts.length > 0 ? S.anybody([...new Set(hosts)]) : undefined
}

// ---- What a change makes of them -------------------------------------------------------------------------------------------

const invalid = (field: string, says: string): Against => ({ cause: "invalid", says, field })
/** Whoever types a name doesn't tell capital letters apart. */
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

async function made(d: ChangeDeps, was: IsolatedChoices, c: ChoicesChange, setBy: By, now: number): Promise<{ next: Choices } | Against> {
  const { revision: _r, ...is } = was
  const setByPart = { setBy: setBy as StartedBy, at: now }
  switch (c.kind) {
    case "put_preset": {
      const against = await presetAgainst(d, was, c)
      if (against) return against
      const p: IsolatedPreset = {
        presetId: c.presetId, name: c.name.trim(), ...(c.forFolder !== undefined ? { forFolder: path.resolve(c.forFolder) } : {}), what: tidyWhat(c.what), agentsMay: c.agentsMay, ...setByPart,
      }
      const i = is.presets.findIndex((x) => x.presetId === c.presetId)
      return { next: { ...is, presets: i < 0 ? [...is.presets, p] : is.presets.with(i, p) } }
    }
    case "remove_preset":
      return { next: { ...is, presets: is.presets.filter((p) => p.presetId !== c.presetId) } }
    case "put_list": {
      if (!isOneLine(c.name) || c.name.trim().length > NAME_CHARS_MAX) return invalid("change.name", S.badName)
      if (is.lists.some((l) => l.listId !== c.listId && sameName(l.name, c.name))) return invalid("change.name", S.nameTaken("list", c.name.trim()))
      if (c.forFolder !== undefined && !(path.isAbsolute(c.forFolder) && isFolder(c.forFolder))) return invalid("change.forFolder", S.badFolder(c.forFolder))
      if (c.places.length === 0) return invalid("change.places", S.noPlaces)
      const i = is.lists.findIndex((x) => x.listId === c.listId)
      if (i < 0 && is.lists.length >= LISTS_MAX) return { cause: "too_large", says: S.listsFull(LISTS_MAX) }
      const names = [...new Set(c.places.map(plainPlace))]
      const bad = badPlace(names)
      if (bad) return invalid("change.places", bad)
      const home = await d.atHome(names)
      if (home !== undefined) return { cause: "forbidden", says: S.atHome(home), field: "change.places" }
      const places = await Promise.all(names.map(async (n) => {
        const { host, many } = parsePlace(n)!
        return describePlace(n, many ? [] : await d.addresses(host))!
      }))
      const l: PlaceList = {
        listId: c.listId, name: c.name.trim(), kind: i < 0 ? "own" : is.lists[i]!.kind, ...(c.forFolder !== undefined ? { forFolder: path.resolve(c.forFolder) } : {}), places, agentsMay: c.agentsMay, ...setByPart,
      }
      return { next: { ...is, lists: i < 0 ? [...is.lists, l] : is.lists.with(i, l) } }
    }
    case "remove_list": {
      const ready = choicesAtFirst().lists.find((l) => l.listId === c.listId)
      const lists = ready ? is.lists.map((l) => (l.listId === c.listId ? ready : l)) : is.lists.filter((l) => l.listId !== c.listId)
      return { next: { ...is, lists } }
    }
    case "agents_most_minutes":
      return { next: { ...is, agentsMostMinutes: c.minutes } }
    case "old_copies": {
      const { oldCopiesAfterDays: _d, ...rest } = is
      return { next: { ...rest, ...(c.days !== undefined ? { oldCopiesAfterDays: c.days } : {}) } }
    }
  }
}

function badPlace(names: readonly string[]): string | null {
  for (const n of names) {
    const why = placeProblem(n, true)
    if (why !== null) return why === "too_wide" ? S.ofAnybody(n) : S.notAPlace(n)
  }
  return null
}

async function presetAgainst(d: ChangeDeps, was: IsolatedChoices, c: Extract<ChoicesChange, { kind: "put_preset" }>): Promise<Against | null> {
  const { what } = c
  if (!isOneLine(c.name) || c.name.trim().length > NAME_CHARS_MAX) return invalid("change.name", S.badName)
  if (was.presets.some((p) => p.presetId !== c.presetId && sameName(p.name, c.name))) return invalid("change.name", S.nameTaken("preset", c.name.trim()))
  if (!was.presets.some((p) => p.presetId === c.presetId) && was.presets.length >= PRESETS_MAX) return { cause: "too_large", says: S.presetsFull(PRESETS_MAX) }
  if (c.agentsMay && (what.network === "home_network" || what.less?.network === "home_network")) return { cause: "forbidden", says: S.homeForAgents, field: "change.agentsMay" }
  if (c.forFolder !== undefined && !(path.isAbsolute(c.forFolder) && isFolder(c.forFolder))) return invalid("change.forFolder", S.badFolder(c.forFolder))
  const word = unknownWord(what)
  if (word) return invalid(`change.what.${word[0]}`, word[0] === "image" ? S.noImage(word[1]) : S.badWord(word[0], word[1]))
  const missing = what.readFolders.find((f) => !(path.isAbsolute(f) && isFolder(f)))
  if (missing !== undefined) return invalid("change.what.readFolders", S.badFolder(missing))
  const lost = what.less?.places?.lists.find((id) => !was.lists.some((l) => l.listId === id))
  if (lost !== undefined) return invalid("change.what.less.places.lists", S.noList(lost))
  const names = what.less?.places?.names ?? []
  const wrong = names.find((n) => placeProblem(plainPlace(n), false) !== null)
  if (wrong !== undefined) return invalid("change.what.less.places.names", wrong.startsWith("*.") ? S.ofAnybody(wrong) : S.notAPlace(wrong))
  const home = names.length > 0 ? await d.atHome(names.map(plainPlace)) : undefined
  if (home !== undefined) return { cause: "forbidden", says: S.atHome(home), field: "change.what.less.places.names" }
  if (c.agentsMay) {
    for (const f of what.readFolders) {
      const why = await d.neverRead(f)
      if (why !== null) return { cause: "forbidden", says: S.folderForAgents(f, why), field: "change.agentsMay" }
    }
  }
  return null
}
/** A word of a later version, or of nobody's: kept, no device could be told of this preset, and no start could hold to it. */
function unknownWord(w: PresetWhat): [field: string, word: string] | undefined {
  const known: [string, string | undefined, readonly string[]][] = [
    ["network", w.network, ["internet_only", "home_network", "less"]], ["less.network", w.less?.network, ["maker_only", "places", "internet_only", "home_network"]],
    ["less.clean", w.less?.clean, ["no", "own_left_out", "project_left_out_too"]], ["image", w.image, sealedImages],
  ]
  const [field, word] = known.find(([, x, all]) => x !== undefined && !all.includes(x)) ?? []
  return field !== undefined ? [field, word!] : undefined
}
const tidyWhat = (w: PresetWhat): PresetWhat => ({ ...w, readFolders: [...new Set(w.readFolders.map((f) => path.resolve(f)))] })

/** The same but for who said it and when. */
function alike(a: Choices, b: Choices): boolean {
  const plain = (c: Choices): string => JSON.stringify([
    c.presets.map((p) => [p.presetId, p.name, p.forFolder ?? null, canonical(p.what), p.agentsMay]),
    c.lists.map((l) => [l.listId, l.name, l.forFolder ?? null, l.places.map((p) => plainPlace(p.name)), l.agentsMay]), c.agentsMostMinutes, c.oldCopiesAfterDays ?? null,
  ])
  return plain(a) === plain(b)
}
const canonical = (v: unknown): unknown => (Array.isArray(v) ? v.map(canonical) : typeof v === "object" && v !== null ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)]) : v)

/** Puts what was made in the place of what is there. What is said of a preset that can't be used is reckoned anew each time, not kept. */
function put(draft: IsolatedChoices, next: Choices): void {
  draft.presets = next.presets.map(({ broken: _b, ...p }) => p)
  draft.lists = next.lists
  draft.agentsMostMinutes = next.agentsMostMinutes
  if (next.oldCopiesAfterDays === undefined) delete draft.oldCopiesAfterDays
  else draft.oldCopiesAfterDays = next.oldCopiesAfterDays
}

// ---- From a device ----------------------------------------------------------------------------------------------------------

export function choicesHandler(d: ChangeDeps): Required<Pick<Handlers, "isolated_choices.change">> {
  return {
    "isolated_choices.change": async (req, ctx) => {
      const stale = () => refuse("stale", S.stale, "now")
      const was = d.choices.view()
      if (req.basedOn !== was.revision) return stale()
      const c = req.change
      const setBy: By = { kind: "device", deviceId: ctx.deviceId, deviceName: d.deviceName(ctx.deviceId) ?? "" }
      const m = await made(d, was, c, setBy, d.now())
      if ("cause" in m) return d.choices.view().revision === was.revision ? refuse(m.cause as "invalid", m.says, "no", m.field !== undefined ? { field: m.field } : {}) : stale()
      if (alike(was, m.next)) return ok({ done: true, already: true })
      const days = c.kind === "old_copies" ? c.days : undefined
      const old = days !== undefined ? await d.oldCopies(days) : null
      const w = widerFor(was, m.next)
      const wider = w.minutes || w.presets.length > 0 || w.lists.length > 0
      let answer: Reply | undefined
      try {
        const kept = await d.choices.change({ deviceId: ctx.deviceId }, (draft) => {
          if (draft.revision !== was.revision) answer = stale()
          else {
            answer = ctx.ask(
              ...(old ? [{ kind: "discard_copies" as const, says: S.oldCopies(days!, old.count, old.kept) }] : []),
              ...(wider ? [{ kind: "isolated_wider" as const, ...question(m.next, c, w) }] : []),
            ) as typeof answer
          }
          if (!answer) put(draft, m.next)
          return { ok: true, already: answer !== undefined }
        })
        if (answer) return answer
        if (!kept.ok) return stale()
      } catch {
        return { refused: serverBroke() }
      }
      d.changed(setBy)
      return ok({ done: true, already: false })
    },
  }
}

// ---- At the computer ----------------------------------------------------------------------------------------------------------

/** What `nebrio sealed preset set|remove` and `places add|remove` ask. Whether agents may use it isn't theirs to say. */
export type ShellChange =
  | { kind: "put_preset"; name: string; forFolder?: string; what: PresetWhat }
  | { kind: "remove_preset"; name: string }
  | { kind: "put_list"; name: string; forFolder?: string; places: string[] }
  | { kind: "remove_list"; name: string }

const refused = (exitCode: No["exitCode"], says: string, cause: No["cause"]): No => ({ ok: false, exitCode, says, cause })

/** `yes`: typed in the owner's own shell. `shell`: whose it is, as the server found out itself; anybody else's changes nothing. */
export async function changeAtComputer(d: ChangeDeps, x: ShellChange, o: { shell: boolean; yes: boolean; newId: () => string }): Promise<{ ok: true; already: boolean } | No> {
  if (!o.shell) return refused(77, S.onlyOwnShell, "from_an_agent")
  const was = d.choices.view()
  if (typeof x.name !== "string") return refused(64, S.badName, "usage")
  const preset = was.presets.find((p) => p.presetId === x.name) ?? was.presets.find((p) => sameName(p.name, x.name))
  const list = was.lists.find((l) => l.listId === x.name) ?? was.lists.find((l) => sameName(l.name, x.name))
  let c: ChoicesChange
  switch (x.kind) {
    case "put_preset":
      if (x.what.network === "home_network" || x.what.less?.network === "home_network") return refused(1, S.noHomeAtComputer, "other")
      c = { kind: x.kind, presetId: preset?.presetId ?? `ps-${o.newId()}`, name: preset?.name ?? x.name, what: x.what, agentsMay: preset?.agentsMay ?? false, ...(x.forFolder !== undefined ? { forFolder: x.forFolder } : {}) }
      break
    case "put_list":
      c = { kind: x.kind, listId: list?.listId ?? `ls-${o.newId()}`, name: list?.name ?? x.name, places: x.places, agentsMay: list?.agentsMay ?? false, ...(x.forFolder !== undefined ? { forFolder: x.forFolder } : {}) }
      break
    case "remove_preset":
      if (!preset) return refused(1, S.noPreset(x.name), "not_found")
      c = { kind: x.kind, presetId: preset.presetId }
      break
    case "remove_list":
      if (!list) return refused(1, S.noList(x.name), "not_found")
      c = { kind: x.kind, listId: list.listId }
      break
    default:
      return refused(64, S.badName, "usage")
  }
  const by: By = { kind: "computer" }
  const m = await made(d, was, c, by, d.now())
  if (d.choices.view().revision !== was.revision) return refused(1, S.changedMeanwhile, "other")
  if ("cause" in m) return m.cause === "invalid" ? refused(64, m.says, "usage") : refused(1, m.says, "other")
  if (alike(was, m.next)) return { ok: true, already: true }
  if (givesAgentsMore(was, m.next)) return refused(1, S.onlyDevice, "other")
  if (!o.yes) return refused(64, S.yesFirst(S.needsYes), "needs_yes")
  // An agent may use what a device gave it: that this shell made it less doesn't make it this shell's word.
  const keepGiver = <T extends { agentsMay: boolean; setBy?: unknown }>(is: T, old: T | undefined): T => (is.agentsMay && old ? { ...is, setBy: old.setBy } : is)
  const next: Choices = {
    ...m.next,
    presets: m.next.presets.map((p) => keepGiver(p, was.presets.find((q) => q.presetId === p.presetId))),
    lists: m.next.lists.map((l) => keepGiver(l, was.lists.find((q) => q.listId === l.listId))),
  }
  let moved = false
  try {
    await d.choices.change("command", (draft) => {
      moved = draft.revision !== was.revision
      if (!moved) put(draft, next)
      return { ok: true, already: moved }
    })
  } catch {
    return refused(1, SAYS.notKept, "other")
  }
  if (moved) return refused(1, S.changedMeanwhile, "other")
  d.changed(by)
  return { ok: true, already: false }
}
