/**
 * Every refusal of this part and its sentence: what happened and what to do, in plain words, never a system's message, a path or a
 * name from outside. Numbers in sentences are made from `values.ts`. Where the contract has a sample, the sentence is the sample's.
 */
import type { WontOpen, FileWhy, Refusal } from "../../codec/src/index.ts"
import { FILES, GB, KB, MB, UPLOADS } from "./values.ts"

/** The program's name on the computer, as a Mac shows it in its settings. */
const HOST = "nebrio-host"

type Is<C extends Refusal["cause"]> = Refusal & { cause: C }

/** 26214400 → `25 MB`; one decimal below ten, none that is nought. */
export function sizeWords(bytes: number): string {
  const [unit, word] = bytes >= GB ? [GB, "GB"] : bytes >= MB ? [MB, "MB"] : bytes >= KB ? [KB, "KB"] : [1, "bytes"]
  const n = bytes / unit
  // Rounded down: 2.04 GB isn't said to be 2.1, and nothing over a limit is said to be the limit (`tooBig` below).
  return `${n >= 10 ? Math.floor(n) : Math.floor(n * 10) / 10} ${word}`
}

/** 12406 → `12,406`. */
export const countWords = (n: number): string => n.toLocaleString("en-US")
/** `1 commit`, `3 commits`. */
export const counted = (n: number, one: string, many = `${one}s`): string => `${countWords(n)} ${n === 1 ? one : many}`

// ---- files that won't open -------------------------------------------------------------------------------------------

/** What the judge can find. The app is told what to draw (`wordFor`), the person reads in the sentence which of these it was and what to do. */
export type Found =
  | "ask_first" | "mac_switch_off" | "no_permission"
  | "private_place" | "telling_name" | "out_of_reach" | "no_picture"
  | "too_big"
  | "gone" | "not_kept" | "is_folder" | "not_folder" | "swapped"

/** What the app draws something of its own for; anything else is `in_words`. */
const DRAWN: Partial<Record<Found, FileWhy>> = { ask_first: "ask_first", private_place: "kept_shut", telling_name: "kept_shut", out_of_reach: "kept_shut", no_picture: "kept_shut" }
export const wordFor = (found: Found): FileWhy => DRAWN[found] ?? "in_words"

export interface WhyMore {
  allowIn?: "files_and_folders" | "full_disk_access"
  size?: number
  limit?: number
  /** For `mac_switch_off`: the Mac's own name of the folder it guards (Documents), never a path. */
  place?: string
  /** What was asked for. */
  of?: "file" | "folder"
}

function sentence(why: Found, x: WhyMore): string {
  const it = x.of ?? "file"
  switch (why) {
    case "ask_first":
      return it === "folder" ? "None of your devices has seen this folder yet. It opens once you say so." : "None of your devices has seen the folder this lies in. It opens once you say so."
    case "private_place":
      return "At the computer it opens normally. From afar it stays shut: programs keep their keys and sign-ins here."
    case "telling_name":
      return "At the computer it opens normally. From afar it stays shut: a name like this often means a password or key inside."
    case "out_of_reach":
      return "No device may see this place."
    case "gone":
      return `This ${it} isn't there any more.`
    case "not_kept":
      return `Look for the original where it was sent from. The copy that was here went after ${UPLOADS.days} days.`
    case "is_folder":
      return "This is a folder now. Open it from the folder it lies in."
    case "not_folder":
      return "This is a single file, not a folder."
    case "swapped":
      return "Something else took its place while it was being opened. Look at the folder again."
    case "no_permission":
      return `Your user may not read this ${it}. Whoever it belongs to can allow that at the computer.`
    case "too_big": {
      const limit = x.limit ?? FILES.downloadBytes
      const size = x.size !== undefined && sizeWords(x.size) !== sizeWords(limit) ? sizeWords(x.size) : `More than ${sizeWords(limit)}`
      return limit === FILES.viewBytes ? `${size} is more than can be shown (${sizeWords(limit)}).` : `${size} is more than can be fetched (${sizeWords(limit)}).`
    }
    case "mac_switch_off": {
      const closed = x.place !== undefined ? `the ${x.place} folder` : "this place"
      const where = x.allowIn === "full_disk_access" || x.place === undefined ? `Full Disk Access › ${HOST}` : `Files and Folders › ${HOST} › ${x.place} Folder`
      return `At the Mac, switch Nebrio on under System Settings › Privacy & Security › ${where}. Until somebody does, macOS keeps ${closed} shut to it, and this ${it} with it.`
    }
    case "no_picture":
      return "Only pictures can be seen in a scratch folder, and this isn't one."
  }
}

export const LEADS_OUT = "This leads out of the session's own folder."

/** `file_refused`, with its sentence and only the details its word takes. */
export function fileRefused(why: Found, x: WhyMore = {}, says = sentence(why, x)): Is<"file_refused"> {
  const file: WontOpen = { why: wordFor(why) }
  if (why === "mac_switch_off") file.allowIn = x.allowIn ?? (x.place === undefined ? "full_disk_access" : "files_and_folders")
  if (why === "too_big") {
    if (x.size !== undefined) file.size = x.size
    file.limit = x.limit ?? FILES.downloadBytes
  }
  if (why === "not_kept") file.keptDays = UPLOADS.days
  return { cause: "file_refused", says, retry: "no", file }
}

// ---- the others ------------------------------------------------------------------------------------------------------

export function invalid(says: string, field?: string): Is<"invalid"> {
  return { cause: "invalid", says, retry: "no", ...(field !== undefined ? { field } : {}) }
}
export const badPath = (field = "path"): Is<"invalid"> => invalid("That isn't a path the server can use.", field)

export function tooLargeBytes(limit: number, size: number | undefined, says: string): Is<"too_large"> {
  return { cause: "too_large", says, retry: "no", limit, limitUnit: "bytes", ...(size !== undefined ? { size } : {}) }
}
/** The sample's sentence, for whatever may hold at most so many bytes. */
export const attachmentTooLarge = (limit: number, size?: number): Is<"too_large"> => tooLargeBytes(limit, size, `A file may have at most ${sizeWords(limit)}.`)

export function asksTooMuch(retryAfterSeconds: number, says: string): Is<"wait_first"> {
  return { cause: "wait_first", says, retry: "later", retryAfterSeconds: Math.max(1, Math.ceil(retryAfterSeconds)) }
}

export function busy(says: string, retryAfterSeconds?: number | "later"): Is<"busy"> {
  if (retryAfterSeconds === undefined) return { cause: "busy", says, retry: "no" }
  return { cause: "busy", says, retry: "later", ...(typeof retryAfterSeconds === "number" ? { retryAfterSeconds } : {}) }
}

export const gone = (says: string): Is<"gone"> => ({ cause: "gone", says, retry: "no" })
export const stale = (says: string): Is<"stale"> => ({ cause: "stale", says, retry: "no" })

export function forbidden(says: string, field?: string): Is<"forbidden"> {
  return { cause: "forbidden", says, retry: "no", ...(field !== undefined ? { field } : {}) }
}

export const serverBroke = (says = "A fault in the server stopped this."): Is<"server_broke"> => ({ cause: "server_broke", says, retry: "now" })
export const featureOff = (says: string): Is<"feature_off"> => ({ cause: "feature_off", says, retry: "no" })
export const sessionsFolderMissing = (): Is<"folder_gone"> => ({ cause: "folder_gone", says: "That session's folder isn't there any more. Its conversation can still be read.", retry: "no" })

export const WEB_OFF = "Web links are off on this server."
