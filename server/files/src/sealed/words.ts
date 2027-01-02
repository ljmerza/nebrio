/** Names made from a session's words: of a branch, of a patch. */
import { PUSH } from "../values.ts"

/**
 * "Cut the rehearsal recordings into songs" → `Cut-the-rehearsal-recordings`: the title itself, so that whoever meets the name finds the session
 * by it, in any script. Its words stay as they were written; what stands between them becomes one `-`, so nothing git, a shell or a file system
 * reads as something else gets in. As many whole words as fit; of a first word that alone is too long, its beginning. "" without a word in it.
 */
export function nameFromTitle(title: string): string {
  const words = title.normalize("NFC").replace(/(?<=\p{L})['’](?=\p{L})/gu, "").match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []
  let name = [...(words[0] ?? "")].slice(0, PUSH.nameLetters).join("")
  for (const word of words.slice(1)) {
    const longer = `${name}-${word}`
    if ([...longer].length > PUSH.nameLetters) break
    name = longer
  }
  return name
}
