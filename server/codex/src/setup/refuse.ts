/**
 * How a change of an agent's setup ends: done, in need of a yes, or refused, with the words the person reads.
 */
import type { RefusalOf } from "../../../codec/src/index.ts"
import type { AgentName } from "../ports.ts"

export type SetupCause = "feature_off" | "file_refused" | "folder_gone" | "forbidden" | "invalid" | "server_broke" | "stale"

export interface Changed {
  outcome: "done"
  /** Of the level now. */
  revision: string
  counts: "new_sessions" | "next_update"
  undoPossible: boolean
}
/** Nothing was done. The person is shown exactly this, and after a yes the same change comes again with `yes`. */
export interface NeedsYes {
  outcome: "needs_yes"
  says: string
  confirmation: { says: string; command?: string }
}
export interface Refused<C extends SetupCause | "gone" = SetupCause> {
  outcome: "refused"
  refusal: RefusalOf<C>
}

const AGENT: Record<AgentName, string> = { claude_code: "Claude Code", codex: "Codex" }
export const nameOf = (agent: AgentName): string => AGENT[agent]

export const SAYS = {
  badAddress: "An MCP server's address begins with https:// or http://.",
  badCommand: "That isn't a command.",
  badCover: "A covered value can only stay where it was. Type the value itself, or leave the cover in its place.",
  badDefinition: "An MCP server needs either an address or a command.",
  badKey: "That isn't a setting's name.",
  badName: "That name can't be used.",
  badPair: "A name is used twice, or a name or value can't be used there.",
  badServerName: "An MCP server's name can have letters, digits, - and _.",
  badSource: "That isn't where a marketplace can come from.",
  badValue: "That value can't be set from here.",
  broken: (as: "json" | "toml") => `The settings file can't be read as ${as === "json" ? "JSON" : "TOML"}. Mend it at the computer.`,
  cantUndo: "A value kept secret has changed since, so that can't be undone.",
  noSuchFolder: "That folder isn't there any more.",
  half: "Only a part of the change was written. Look at the page again.",
  isLink: "The settings file only points to another file. Change that one, at the computer.",
  needsFolder: "This is kept for one project. Open the page from a session or a folder of that project.",
  noFolder: (name: string) => `There's no ${name} folder here yet, and none is made from a device. Start the agent there once, then try again.`,
  noPlace: (agent: AgentName) => `It isn't known where ${nameOf(agent)} keeps this, so it isn't changed from here.`,
  noSignIn: "Signing in to an MCP server isn't possible from here. Do it at the computer.",
  notDone: (agent: AgentName) => `${nameOf(agent)} didn't make the change. Look at the page again, or do it at the computer.`,
  nothingToUndo: "There's nothing left to undo.",
  notKnown: (agent: AgentName) => `${nameOf(agent)} didn't answer, so it isn't known whether that was changed. Look at the page again.`,
  notRun: (agent: AgentName) => `${nameOf(agent)} couldn't be run, so nothing was changed. Check that it works on this computer.`,
  notTaken: "The change couldn't be made without touching something else in the file, so nothing was written. Make it at the computer.",
  offEverywhere: "Claude Code can't switch an MCP server off in every project at once. Switch it off in one project, or remove it.",
  otherAgent: "This agent's settings can't be changed from here.",
  otherLevel: "Open the project's own settings to change this.",
  readOnly: "Your user may not write the settings file. Change that at the computer, then try again.",
  ruleGone: "That rule isn't there any more. The page shows how it is now.",
  serverGone: (name: string) => `There's no MCP server called ${name} here any more.`,
  serverThere: (name: string) => `There is an MCP server called ${name} already.`,
  settingGone: "That setting isn't there any more. The page shows how it is now.",
  stale: "The file changed since you opened it; nothing was written. The page shows it as it is now.",
  fileOverTheMost: "This settings file is longer than Nebrio takes on. Whatever is to change in it, write it at the computer.",
  variableGone: "That variable isn't there any more. The page shows how it is now.",
  wrongLevel: "This can't be kept in that settings file.",
} as const

/** A refusal from anywhere within. */
export class Stop extends Error {
  readonly refused: Refused<SetupCause | "gone">
  constructor(refused: Refused<SetupCause | "gone">) {
    super("refused")
    this.refused = refused
  }
}

export function refusal(cause: SetupCause | "gone", says: string, more: { field?: string; why?: "in_words" } = {}): Refused<SetupCause | "gone"> {
  const r = {
    cause, says, retry: cause === "server_broke" ? "later" : "no",
    ...(more.field !== undefined ? { field: more.field } : {}), ...(more.why !== undefined ? { file: { why: more.why } } : {}),
  }
  return { outcome: "refused", refusal: r as Refused<SetupCause | "gone">["refusal"] }
}

export function stop(cause: SetupCause | "gone", says: string, more: Parameters<typeof refusal>[2] = {}): never {
  throw new Stop(refusal(cause, says, more))
}
