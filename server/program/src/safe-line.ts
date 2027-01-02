/** Text from outside as this computer's commands print it: through the one masker and the one cleaner (SAFETY NS-22, NS-27). */
import { clean, mask } from "../../conversations/src/index.ts"

/** Six rows of a terminal 80 wide: the longest thing that is still read as one line. */
const LINE_CHARS = 500
/** This program's own names for what lies in Docker, as `uninstall` says how to delete it: the name by itself, and what follows it by itself. */
const OWN_NAME = /\b(nebrio-box-(?:signin-(?:claude|codex)|home))-(?=[A-Za-z0-9])/g
const HYPHEN = "\u0003"
/** Stands for the `/` of a path while the text is masked; nothing that is said has it (and `clean` would show it). */
const SLASH = "\u0002"

/** Masked as the log is, and every character that could move the cursor or hide text visible; line breaks become spaces. */
export function safeText(text: string): string {
  // To the masker a long path looks like a long key, and a hidden path makes `chmod 600 …` useless: a path is masked folder by folder, so that a
  // key in one of them still goes.
  const parted = text.replaceAll(SLASH, " ").replaceAll(HYPHEN, " ").replace(OWN_NAME, (_all, stem: string) => stem.replaceAll("-", HYPHEN) + HYPHEN).replace(/(^|[\s'"(=])(~?\/[^\s'"]*)/g, (_all, before: string, p: string) => before + p.replaceAll("/", SLASH))
  return clean(mask(parted).text.replaceAll(SLASH, "/").replaceAll(HYPHEN, "-")).text
}

/** The same, for one line of a report. */
export function safeLine(text: string): string {
  const t = safeText(text)
  return t.length <= LINE_CHARS ? t : `${t.slice(0, LINE_CHARS - 1)}…`
}

/** The command's own line: what a session says never begins so. */
export const ours = (text: string): string => `nebrio: ${clean(text).text}\n`
