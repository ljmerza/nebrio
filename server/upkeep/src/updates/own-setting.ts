/**
 * Whether an agent updates itself in the background, and turning that off or on by its own documented setting (PROTOCOL §6.11 `agent.update.own`,
 * SAFETY TS-119). One setting, edited as a span of the text; nothing else of the file is changed. Copilot's file is opened by `find` alone, which only a
 * person's request for this very change calls.
 */
import { dirname, join } from "node:path"
import { fromHome } from "../../../codec/src/index.ts"
import { getIn, isObj, parseDoc, type Obj } from "../setup/doc.ts"
import { readSettingsFile, writeSettingsFile } from "../setup/files.ts"
import { jsonRemove, jsonSet, type JPath } from "../text/jsonc.ts"
import { writable, type Installed } from "./installed.ts"
import type { FromShell } from "./shell.ts"

export type Itself = "cannot_tell" | "no" | "yes"

/** Copilot leaves its background update out on a build machine: any of these, by the alphabet (`copilot help environment` 1.0.129). */
const BUILD_MACHINE = ["BUILD_NUMBER", "CI", "RUN_ID", "SYSTEM_COLLECTIONURI"]
/** `1`, `true`: how both makers' variables are switched on; "0" and the like leave them off. */
const isOn = (v: unknown): boolean => v === true || v === 1 || (typeof v === "string" && /^(?:1|on|true|yes)$/i.test(v.trim()))
const isOff = (v: unknown): boolean => v === false || v === 0 || (typeof v === "string" && /^(?:0|false|no|off)$/i.test(v.trim()))

export interface OwnPlaces {
  /** Claude Code's folder for the person's own terminal, and an organisation's files. */
  claudeConfigDir: string
  claudeManaged: readonly string[]
  /** `~`, for what is shown. */
  home: string
}

const parses = (text: string): boolean => parseDoc("json", text) !== null
async function values(path: string): Promise<Obj> {
  const r = await readSettingsFile(path, parses, { neverWritten: true })
  return (r.state !== "broken" && r.text !== undefined ? parseDoc("json", r.text) : null) ?? {}
}
const envOf = (o: Obj): Obj => (isObj(o.env) ? o.env : {})

/** Claude Code's settings that count for its updates: a variable of the shell's, an organisation's, or the person's own. */
async function claudeSays(name: string, shell: FromShell, p: OwnPlaces): Promise<{ value: unknown; by: "nobody" | "organisation" | "person" | "shell" }> {
  for (const file of p.claudeManaged) {
    const v = envOf(await values(file))[name]
    if (v !== undefined) return { value: v, by: "organisation" }
  }
  const mine = envOf(await values(join(p.claudeConfigDir, "settings.json")))[name]
  if (mine !== undefined) return { value: mine, by: "person" }
  return shell[name] !== undefined ? { value: shell[name], by: "shell" } : { value: undefined, by: "nobody" }
}

/** Whether every update is stopped, the one by hand too (code.claude.com/docs/en/env-vars, `DISABLE_UPDATES`, read 2026-12-24). */
export async function updatesStopped(i: Installed, shell: FromShell, p: OwnPlaces): Promise<boolean> {
  return i.program === "claude_code" && isOn((await claudeSays("DISABLE_UPDATES", shell, p)).value)
}

export async function whetherItself(i: Installed, shell: FromShell, p: OwnPlaces): Promise<Itself> {
  if (i.program === "codex") return "cannot_tell"
  if (i.program === "copilot") return isOff(shell.COPILOT_AUTO_UPDATE) || BUILD_MACHINE.some((n) => shell[n]) ? "no" : "yes"
  if ((await updatesStopped(i, shell, p)) || i.way === "apt" || i.way === "dnf" || i.way === "apk") return "no"
  if (isOn((await claudeSays("DISABLE_AUTOUPDATER", shell, p)).value)) return "no"
  if (i.way === "homebrew") return isOn((await claudeSays("CLAUDE_CODE_PACKAGE_MANAGER_AUTO_UPDATE", shell, p)).value) ? "yes" : "no"
  if (i.way === "npm") return writable(dirname(i.touched[1] ?? i.real)) ? "yes" : "no"
  return i.way === "own_installer" ? "yes" : "cannot_tell"
}

export interface OwnChange {
  /** For the confirmation: the file and the exact change. */
  command: string
  /** What the file was when this was worked out. */
  revision: string
  write(): Promise<"done" | "not_written" | "stale">
}

export type OwnFound =
  | { already: true }
  | { cannot: string }
  | OwnChange

/** The change that turns it `on` or off, or why there is none. */
export async function findOwnChange(i: Installed, on: boolean, name: string, shell: FromShell, p: OwnPlaces): Promise<OwnFound> {
  const set = await settingFor(i, on, name, shell, p)
  if ("cannot" in set) return set
  const { file, path, value } = set
  const said = fromHome(p.home).read(file)
  const r = await readSettingsFile(file, parses)
  if (r.state === "broken") return { cannot: `${said} can't be read as JSON. Mend it at the computer.` }
  if (r.state === "link") return { cannot: `${said} is a link to another place, so it isn't changed from here.` }
  if (r.state === "read_only") return { cannot: `${said} may not be written by your user.` }
  const now = r.text === undefined ? {} : parseDoc("json", r.text)!
  const has = getIn(now, path)
  if (value === undefined ? has === undefined : has === value) return { already: true }
  const before = r.text ?? "{}\n"
  const text = value === undefined ? jsonRemove(before, path) : jsonSet(before, path, value)
  return {
    command: `${said}: ${path.join(".")} ${value === undefined ? "taken out" : `= ${JSON.stringify(value)}`}`,
    revision: r.revision,
    async write() {
      const w = await writeSettingsFile(file, r.revision, text)
      return !("refused" in w) ? "done" : w.refused === "stale" ? "stale" : "not_written"
    },
  }
}

/** `value` undefined: the setting is taken out, and the program does as it does without. */
async function settingFor(i: Installed, on: boolean, name: string, shell: FromShell, p: OwnPlaces): Promise<{ file: string; path: JPath; value: string | boolean | undefined } | { cannot: string }> {
  const byShell = (variable: string) => ({ cannot: `${variable} in your shell's own files decides this. Change it there.` })
  if (i.program === "codex") return { cannot: `${name} has no documented setting for this.` }
  if (i.program === "copilot") {
    if (shell.COPILOT_AUTO_UPDATE !== undefined) return byShell("COPILOT_AUTO_UPDATE")
    const build = BUILD_MACHINE.find((n) => shell[n])
    if (build) return byShell(build)
    return { file: join(shell.COPILOT_HOME || join(p.home, ".copilot"), "settings.json"), path: ["autoUpdate"], value: on ? undefined : false }
  }
  if (i.way === "apt" || i.way === "dnf" || i.way === "apk") return { cannot: `${name} came with this system's own package tool, which alone updates it.` }
  if (await updatesStopped(i, shell, p)) return { cannot: `DISABLE_UPDATES stops every update of ${name}.` }
  // Installed by a package manager it stays as it is unless it is told to; by itself or with npm it updates itself unless it is told not to.
  const variable = i.way === "homebrew" ? "CLAUDE_CODE_PACKAGE_MANAGER_AUTO_UPDATE" : "DISABLE_AUTOUPDATER"
  const said = await claudeSays(variable, shell, p)
  if (said.by === "organisation") return { cannot: "Your organisation decides this setting." }
  if (said.by === "shell") return byShell(variable)
  return { file: join(p.claudeConfigDir, "settings.json"), path: ["env", variable], value: (i.way === "homebrew") === on ? "1" : undefined }
}
