/** The marks of Nebrio's block in a shell's start file, as the terminals write them. */
import { shellBlock } from "../../../terminals/src/index.ts"
export { sourcedFile } from "../../src/shell-line.ts"

const lines = shellBlock("/home/priya/.local/state/nebrio").trimEnd().split("\n")
export const MARK_BEGIN = lines[0]!
export const MARK_END = lines.at(-1)!
