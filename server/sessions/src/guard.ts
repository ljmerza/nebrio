/**
 * How the watcher's texts and names go out (DESIGN §6.3). There is one masker, cleaner and cutter, the conversations' (`conversations/src/guard.ts`);
 * here is only what a card needs beside it: a text that is a plain string, a name as long as the contract lets it be, and a name to be typed.
 */
import { dropHidden, markHidden, shortText } from "../../conversations/src/guard.ts"

/** `guard`: masked, cleaned, cut, in this order. `guardName`: the same for a tool's name, which may look like a key and be none. */
export { clean, mask, shortName as guardName, shortText as guard } from "../../conversations/src/guard.ts"

/** The same for a field that is a string rather than a `ShortText`. */
export const guardPlain = (text: string, max: number): string => shortText(text, max).text

/**
 * A name somebody else chose (a branch, a device, a path), on one line with everything hidden made visible (NS-5), at most `max` UTF-16 units,
 * as the contract counts. Not masked: a branch such as `feature/AB-1234-Prune-the-apple-trees` looks like a key to the masks, and a name
 * covered up says nothing.
 */
export function shownName(name: string, max: number): string {
  const shown = markHidden(name)
  if (shown.length <= max) return shown
  // One unit is the "…"'s; the first half of a pair is left out with the other.
  return `${shown.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`
}

/** A name somebody gives, as the agent's box takes it: on one line, with nothing hidden in it. */
export const oneLine = (name: string): string => dropHidden(name.replace(/\s+/g, " ")).trim()
