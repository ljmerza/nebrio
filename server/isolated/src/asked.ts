/**
 * What was typed after `nebrio sealed start`, looked at before anything else is done (PROTOCOL §10.3, SAFETY NS-9): everything wrong with it at
 * once, each folder as it really is and inside the projects folder, and nothing taken over that a command can't ask for.
 */
import fs from "node:fs"
import path from "node:path"
import { sealedImages, type SealedImageWord } from "../../../contract/ts/reach.ts"
import type { StartedBy } from "../../codec/src/index.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import { inside, isObj } from "../../box/src/util.ts"
import { FINISH_MINUTES_MAX, FINISH_MINUTES_MIN, LISTS_IN_START_MAX, MINUTES_DEFAULT, MINUTES_MAX, MINUTES_MIN, PATH_CHARS, PLACES_IN_START_MAX, READ_FOLDERS_MAX, ROOM_GB_MOST, TASK_CHARS_MAX } from "../../box/src/values.ts"
import type { Asker, Said } from "./who-may.ts"
import { SAYS } from "../../box/src/words.ts"

/** A start as the program hands it on. A list or a preset is said by its name or its id. */
export interface CommandStart {
  task: string
  folder: string
  readFolders?: string[]
  minutes?: number
  /** Whose shell the command was typed in, as the program found it: never what the command says of itself. */
  startedBy: StartedBy
  /** `--wait` */
  wait?: boolean
  /** `--copy` */
  onCopy?: boolean
  /** `--no-internet` */
  noInternet?: boolean
  /** `--internet` */
  internet?: boolean
  /** `--disk <GB>|none` */
  disk?: number | "none"
  /** `--no-wait`: refused where it can't start now, and not put in the line. */
  noWait?: boolean
  /** `--clean`, `--clean=project-too` */
  clean?: "own_left_out" | "project_left_out_too"
  /** `--reach`, each time it is said, and `--site` */
  reach?: string[]
  sites?: string[]
  /** `--tools`; none of them is a choice too. */
  tools?: string[]
  preset?: string
  /** `--finish <minutes>|never` */
  finish?: number | "never"
  browser?: boolean
  /** `--image with_tools|small` */
  image?: SealedImageWord
  /** `--on`: a name or an id of the list of what Claude Code runs on. */
  on?: string
  /** Typed in the owner's own shell: yes to what this start needs one for. It counts for nobody else. */
  yes?: boolean
}
/** What it comes to: real folders, and the words `who-may.ts` judges. */
export interface Asked {
  task: string
  folder: string
  said: Said
  on?: string
  wait: boolean
  noWait: boolean
  yes: boolean
  startedBy: StartedBy
}

/** A place's name with everything around it, an MCP server's with its tool: longer ones are no names. */
const NAME_MAX = 300
const TOOL_NAME_MAX = 200
const TOOLS_MAX = 100
const KEYS = new Set(["task", "folder", "readFolders", "minutes", "startedBy", "wait", "onCopy", "noInternet", "internet", "disk", "noWait", "clean", "reach", "sites", "tools", "preset", "finish", "browser", "image", "on", "yes"])
/** Whose shell a command can be typed in: no device and no schedule has one. */
const KINDS = new Set(["computer", "session"])

/** By who asks, as the server found out: an agent, unless it is known to be somebody else (TS-44, TS-62). */
export function askerOf(startedBy: unknown): Asker {
  const kind = isObj(startedBy) ? startedBy.kind : undefined
  return kind === "computer" ? "shell" : kind === "device" || kind === "schedule" ? "device" : "agent"
}
export function realOf(f: string): string | null {
  try {
    return fs.realpathSync.native(f)
  } catch {
    return null
  }
}
/** The folder it really is, when that is inside the projects folder and not that folder itself. */
export function inProjects(f: unknown, projectsFolder: string): string | null {
  const projects = realOf(projectsFolder)
  if (typeof f !== "string" || !path.isAbsolute(f) || f.length > PATH_CHARS || projects === null) return null
  const real = realOf(f)
  return real !== null && real !== projects && inside(real, projects) ? real : null
}

export function readAsked(a: CommandStart, projectsFolder: string): Asked | { wrong: string } {
  if (!isObj(a)) return { wrong: SAYS.command.noTask }
  const wrong: string[] = []
  // Another folder to change, another network: not a command's to ask for, so named and not left out silently.
  for (const [k, v] of Object.entries(a)) if (!KEYS.has(k) && v !== undefined) wrong.push(SAYS.command.notAnOption(k.replace(/[^\w-]/g, "").slice(0, 40)))
  for (const k of ["wait", "noWait", "onCopy", "noInternet", "internet", "browser", "yes"] as const) if (a[k] !== undefined && typeof a[k] !== "boolean") wrong.push(SAYS.command.notAnOption(k))
  if (!isObj(a.startedBy) || !KINDS.has(a.startedBy.kind as string)) wrong.push(SAYS.command.notAnOption("startedBy"))

  if (typeof a.task !== "string" || a.task.trim() === "") wrong.push(SAYS.command.noTask)
  else if (a.task.length > TASK_CHARS_MAX) wrong.push(SAYS.command.longTask)
  const folder = inProjects(a.folder, projectsFolder)
  if (folder === null) wrong.push(SAYS.command.notInProject(String(a.folder), projectsFolder))
  const reads: string[] = []
  if (a.readFolders !== undefined && (!Array.isArray(a.readFolders) || a.readFolders.length > READ_FOLDERS_MAX)) wrong.push(SAYS.tooMany)
  else for (const f of a.readFolders ?? []) {
    const real = inProjects(f, projectsFolder)
    if (real === null) wrong.push(SAYS.command.notInProject(String(f), projectsFolder))
    else reads.push(real)
  }
  const whole = (n: unknown, least: number, most: number): boolean => Number.isInteger(n) && (n as number) >= least && (n as number) <= most
  if (a.minutes !== undefined && !whole(a.minutes, MINUTES_MIN, MINUTES_MAX)) wrong.push(SAYS.command.minutes(String(a.minutes)))

  const names = (x: unknown, most: number): x is string[] => Array.isArray(x) && x.length > 0 && x.length <= most && x.every((n) => typeof n === "string" && n.trim() !== "" && n.length <= NAME_MAX)
  const bad = (option: string, given: unknown): void => void wrong.push(CHOICE_SAYS.badWord(option, String(given)))
  if (a.clean !== undefined && a.clean !== "own_left_out" && a.clean !== "project_left_out_too") bad("--clean", a.clean)
  if (a.reach !== undefined && !names(a.reach, LISTS_IN_START_MAX)) bad("--reach", a.reach)
  if (a.sites !== undefined && !names(a.sites, PLACES_IN_START_MAX)) bad("--site", a.sites)
  if (a.tools !== undefined && !(Array.isArray(a.tools) && (a.tools.length === 0 || (names(a.tools, TOOLS_MAX) && a.tools.every((t) => t.length <= TOOL_NAME_MAX))))) bad("--tools", a.tools)
  if (a.preset !== undefined && !(typeof a.preset === "string" && a.preset.trim() !== "")) bad("--preset", a.preset)
  if (a.finish !== undefined && a.finish !== "never" && !whole(a.finish, FINISH_MINUTES_MIN, FINISH_MINUTES_MAX)) bad("--finish", a.finish)
  if (a.image !== undefined && !(sealedImages as readonly unknown[]).includes(a.image)) bad("--image", a.image)
  if (a.disk !== undefined && a.disk !== "none" && !whole(a.disk, 1, ROOM_GB_MOST)) bad("--disk", a.disk)
  if (a.on !== undefined && !(typeof a.on === "string" && a.on.trim() !== "" && a.on.length <= NAME_MAX)) bad("--on", a.on)
  if (a.noInternet && (a.reach || a.sites || a.internet)) wrong.push(CHOICE_SAYS.notTogether)
  if (a.internet && (a.reach || a.sites)) wrong.push(CHOICE_SAYS.notBoth)
  if (wrong.length > 0 || folder === null) return { wrong: wrong.join(" ") }
  return {
    task: a.task, folder, wait: a.wait === true, noWait: a.noWait === true, yes: a.yes === true, startedBy: a.startedBy, ...(a.on !== undefined ? { on: a.on } : {}),
    said: {
      ...(a.noInternet ? { reach: "maker_only" as const } : a.internet ? { reach: "internet_only" as const } : a.reach || a.sites ? { reach: "places" as const, lists: a.reach ?? [], names: (a.sites ?? []).map((s) => s.trim().toLowerCase()) } : {}),
      ...(a.clean ? { clean: a.clean } : {}), ...(a.tools ? { tools: a.tools } : {}), ...(a.preset !== undefined ? { preset: a.preset } : {}), ...(a.browser !== undefined ? { browser: a.browser } : {}),
      ...(a.image !== undefined ? { image: a.image } : {}), ...(a.finish !== undefined ? { finish: a.finish === "never" ? { kind: "never" as const } : { kind: "after" as const, minutes: a.finish } } : {}),
      ...(a.readFolders !== undefined ? { readFolders: reads } : {}), ...(a.minutes !== undefined ? { minutes: a.minutes } : {}), ...(a.onCopy ? { onCopy: true } : {}),
      ...(a.disk !== undefined ? { disk: a.disk === "none" ? { kind: "no_limit" as const } : { kind: "up_to" as const, gb: a.disk } } : {}),
    },
  }
}
/** What one is given that nobody said anything of. */
export const minutesOf = (m: number | undefined): number => m ?? MINUTES_DEFAULT

/** Text of at most `max` UTF-16 units, as the contract counts; never half a character. */
export function fit(text: string, max: number): string {
  if (text.length <= max) return text
  let end = max - 1
  const c = text.charCodeAt(end - 1)
  if (c >= 0xd800 && c <= 0xdbff) end--
  return `${text.slice(0, end)}…`
}
