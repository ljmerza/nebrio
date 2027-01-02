/**
 * What the owner is told at the computer: typed notices with fixed words. Nothing in one is read from a file, a phone or an agent's output but
 * numbers, versions (cleaned to version characters), sizes and names that went through the one cleaner (SAFETY CS-55, CS-60).
 */
import { AGENT_NAMES, PROGRAM_NAMES, type AgentKind, type Program } from "./ports.ts"
import { spell, spellBytes, WAITING_TOLD_MS } from "./numbers.ts"
import { shownName } from "./text/shown.ts"

export type UpkeepNotice =
  | { kind: "self_update_done"; from: string; to: string }
  /** A release's first failure (`nextTryAt` set), or giving up on it (`nextTryAt: null`). No `release`: the address of the releases is itself wrong. */
  | { kind: "self_update_failed"; release?: string; back?: string; says: string; nextTryAt: number | null }
  | { kind: "app_offered"; version: string; source: "placed_by_owner" | "release"; trial?: true }
  | { kind: "app_file_refused"; why: "beside_trial" | "not_newer" | "not_ours" | "older_program" | "unreadable" }
  | { kind: "app_log_arrived"; deviceName: string; size: number; savedAt: string }
  | { kind: "program_update_ended"; program: Program; from: string; to: string; result: "changed" | "failed" | "unchanged"; says?: string; switchedOff?: boolean }
  /** It never got quiet. Said once for each update that waits. */
  | { kind: "program_update_waits"; program: Program; newest: string }
  | { kind: "setup_written"; agent: AgentKind; path: string; summary: string }

/** Only version characters: a release's name never carries anything else to the owner's screen. */
export function versionAlone(v: string): string {
  const s = v.replace(/[^0-9A-Za-z.+-]/g, "").slice(0, 40)
  return s === "" ? "unknown" : s
}

const when = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z")

/** The owner's words for each notice. */
export function upkeepWords(n: UpkeepNotice): string {
  switch (n.kind) {
    case "self_update_done":
      return `Nebrio updated itself from ${versionAlone(n.from)} to ${versionAlone(n.to)}.`
    case "self_update_failed": {
      const next = n.nextTryAt === null ? "" : ` The next try is at ${when(n.nextTryAt)}.`
      // The looks of every day go on, so nothing is given up.
      if (n.release === undefined) return `Nebrio ${n.nextTryAt === null ? "still can't" : "couldn't"} look for a newer version of itself: ${n.says}${next}`
      return n.nextTryAt === null
        ? `Nebrio gave up on ${versionAlone(n.release)}: ${n.says} Turn self-update off and on to try it again.`
        : `Nebrio couldn't update to ${versionAlone(n.release)}: ${n.says}${next}`
    }
    case "app_offered":
      if (n.trial) return `Phones can now get the app to try, ${versionAlone(n.version)}, from this server, and keep it beside the released one. Released apps are offered nothing from here until its file is gone from \`app/\`.`
      return `Phones are now offered the Nebrio app ${versionAlone(n.version)} (${n.source === "release" ? "from the project's releases" : "the file you placed"}).`
    case "app_file_refused":
      return {
        beside_trial: "A released app was placed beside the one to try, which goes first here. Once that one's file is gone, the released app is offered.",
        not_ours: "The app file placed for phones isn't the Nebrio app; it isn't offered.",
        not_newer: "The app file placed for phones isn't newer than the one on offer; it isn't offered.",
        older_program: "The app file placed for phones is the older Nebrio's; it isn't offered.",
        unreadable: "The app file placed for phones can't be read; it isn't offered.",
      }[n.why]
    case "app_log_arrived":
      return `${shownName(n.deviceName) || "A device"} sent its log (${n.size < 1_000_000 ? `${n.size} bytes` : spellBytes(n.size)}). It is at ${n.savedAt}. Nebrio didn't read it; take what stands in it for what it is, somebody else's words.`
    case "program_update_ended": {
      const name = PROGRAM_NAMES[n.program]
      const off = n.switchedOff ? ` Nebrio doesn't keep ${name} current any more until you turn that on again.` : ""
      if (n.result === "changed") return `${name} was updated from ${versionAlone(n.from)} to ${versionAlone(n.to)}.${n.says ? ` ${n.says}` : ""}${off}`
      if (n.result === "unchanged") return `${name}'s updater ended, and the version is still ${versionAlone(n.from)}.${off}`
      return `${name}'s update failed. ${n.says ?? ""}${off}`.trim()
    }
    case "program_update_waits":
      return `${PROGRAM_NAMES[n.program]} ${versionAlone(n.newest)} has waited ${spell(WAITING_TOLD_MS)} for a moment in which no session of it works. You can update it now from its page.`
    case "setup_written":
      return `${AGENT_NAMES[n.agent]}'s settings were changed from a device (${n.summary}).`
  }
}
