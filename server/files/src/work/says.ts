/** What is said when something about a copy or a project can't be told: whole sentences, no path, no address. */
import { LOOK, SECOND, WORK } from "../values.ts"
import { countWords } from "../words.ts"
import type { PlaceFound, WorkBack } from "./types.ts"

const READ_SECONDS = (WORK.readMs + LOOK.graceMs) / SECOND
/** What an answer that was cut short begins and ends with. */
export const STOPPED = `Stopped after ${READ_SECONDS} seconds; not everything was compared.`
export const NOTHING_FROM_HERE = "Nothing can be brought from here."
/** Every change is known, only too many to be compared one by one. */
export const ONLY_AS_A_BRANCH = "These can't be laid on top of your folder from here; the whole work can still be brought as a new branch."

type Cannot = Extract<WorkBack, { r: "cannot_tell" }>

const TELL: Record<Cannot["why"], string> = {
  busy: "The server is busy with other copies. Refresh when one of them is done.",
  folder_gone: "The project's folder is gone, so it can't be compared.",
  time: `Comparing it took longer than ${READ_SECONDS} seconds.`,
  too_many_files: `More than ${countWords(WORK.files)} files changed, too many to compare.`,
  unreadable: "This copy, or the project's repository, couldn't be read.",
}
export const cannotTell = (why: Cannot["why"]): Cannot => ({ r: "cannot_tell", why, says: TELL[why] })

export const cannotRead = (): Extract<PlaceFound, { r: "cannot" }> => ({ r: "cannot", why: "cannot_tell", says: "The project's git settings couldn't be read." })
