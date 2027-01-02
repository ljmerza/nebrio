/** What a start's or a preset's own words may be: looked at by the command before anything is asked of the server, and by the server again. */
import { sealedImages } from "../../../contract/ts/reach.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import { ROOM_GB_MOST } from "../../box/src/values.ts"
import { FINISH_MINUTES, TASK_MINUTES } from "./numbers.ts"

const within = (v: unknown, m: { least: number; most: number }): boolean => Number.isInteger(v) && (v as number) >= m.least && (v as number) <= m.most

/** What is wrong with them, in a sentence; null: nothing. */
export function wrongWords({ clean, disk, finish, internet, image, minutes, noInternet, reach, sites }: Record<string, unknown>): string | null {
  const some = (v: unknown): boolean => Array.isArray(v) && v.length > 0
  if (clean !== undefined && clean !== "own_left_out" && clean !== "project_left_out_too") return "--clean stands alone, or: --clean=project-too."
  if (finish !== undefined && finish !== "never" && !within(finish, FINISH_MINUTES)) return `--finish takes a number from ${FINISH_MINUTES.least} to ${FINISH_MINUTES.most}, or never.`
  if (image !== undefined && !(sealedImages as readonly unknown[]).includes(image)) return "--image takes small or with-tools."
  if (minutes !== undefined && !within(minutes, TASK_MINUTES)) return `--minutes takes a number from ${TASK_MINUTES.least} to ${TASK_MINUTES.most}.`
  if (disk !== undefined && disk !== "none" && !within(disk, { least: 1, most: ROOM_GB_MOST })) return `--disk takes whole GB from 1 to ${ROOM_GB_MOST}, or none.`
  if (noInternet === true && (internet === true || some(reach) || some(sites))) return CHOICE_SAYS.notTogether
  if (internet === true && (some(reach) || some(sites))) return CHOICE_SAYS.notBoth
  return null
}
