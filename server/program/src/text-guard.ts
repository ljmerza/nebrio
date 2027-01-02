/** The program's one cleaner and masker (the conversations'), in the shape the files piece and its threads take it. A module of its own: a thread loads nothing else. */
import { clean as cleaned, mask as masked, shortText as short } from "../../conversations/src/guard.ts"

export const clean = (text: string, as: "line" | "text") => cleaned(text, as === "line")
export const mask = (text: string): string => masked(text).text
export const shortText = (text: string, max: number) => short(text, max)
