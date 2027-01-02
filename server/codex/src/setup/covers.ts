/**
 * Covers: what stands in the page, and in the setup history, where a secret stands in the file (AS-8, NS-24). One that comes back means "leave it as it
 * is", at its own place and nowhere else (AS-10).
 */
import type { Cover, Edit, Path, TextEditor } from "../ports.ts"
import { at, eachText, equal, isTable, samePath } from "./paths.ts"
import { SAYS, stop } from "./refuse.ts"
import { bare, withSpans } from "./text-file.ts"

const COVER = /⟦hidden(?::\d+)?⟧/g

export const hasCover = (text: string): boolean => text.search(COVER) >= 0

/** The value as it is to be written at `where`, each cover in it put back to what it hides there. Refused where one isn't in its own place. */
export function uncovered(value: unknown, where: Path, covers: readonly Cover[], field: string): unknown {
  if (typeof value === "string") {
    const here = covers.filter((c) => samePath(c.path, where))
    return value.replace(COVER, (word) => {
      const i = here.findIndex((c) => c.cover === word)
      return i < 0 ? stop("invalid", SAYS.badCover, { field }) : here.splice(i, 1)[0]!.hides
    })
  }
  if (Array.isArray(value)) return value.map((v, i) => uncovered(v, [...where, i], covers, field))
  if (!isTable(value)) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => {
    if (hasCover(k)) stop("invalid", SAYS.badCover, { field })
    return [k, uncovered(v, [...where, k], covers, field)]
  }))
}

/** The same for a whole text. A cover in a comment or in a name has no place it came from. */
export function uncoveredText(text: string, covers: readonly Cover[], editor: TextEditor, field: string): string {
  const all = text.match(COVER)?.length ?? 0
  if (all === 0) return text
  const edits: Edit[] = []
  let inValues = 0
  eachText(editor.read(bare(text)), (s, path) => {
    const n = s.match(COVER)?.length ?? 0
    if (n === 0) return
    inValues += n
    edits.push({ path, value: uncovered(s, path, covers, field) })
  })
  if (inValues !== all) stop("invalid", SAYS.badCover, { field })
  return withSpans(text, editor.spans(bare(text), edits))
}

/**
 * The text as it may lie in the setup history: every secret covered. Undefined where one couldn't be, or stands a second time where the reader
 * doesn't see it: then nothing is kept.
 */
export function coveredText(text: string, covers: readonly Cover[], editor: TextEditor): string | undefined {
  if (covers.length === 0) return text
  const means = editor.read(bare(text))
  const paths: Path[] = []
  for (const c of covers) if (!paths.some((p) => samePath(p, c.path))) paths.push(c.path)
  const edits: Edit[] = []
  for (const path of paths) {
    let value = at(means, path)
    if (typeof value !== "string") return undefined
    for (const c of covers.filter((x) => samePath(x.path, path))) {
      if (!c.hides || !(value as string).includes(c.hides)) return undefined
      value = (value as string).replace(c.hides, () => c.cover)
    }
    edits.push({ path, value })
  }
  const out = withSpans(text, editor.spans(bare(text), edits))
  return covers.some((c) => out.includes(c.hides)) ? undefined : out
}

/** The text of the history with the secrets back in it, each from the same place of the file as it is now. Undefined where one isn't there any more. */
export function restoredText(kept: string, now: Record<string, unknown>, covers: readonly Cover[], editor: TextEditor): string | undefined {
  const plain = (s: string): string => s.replace(COVER, "⟦hidden⟧")
  const edits: Edit[] = []
  let gone = false
  let inValues = 0
  eachText(editor.read(bare(kept)), (s, path) => {
    const n = s.match(COVER)?.length ?? 0
    if (n === 0) return
    inValues += n
    let there = at(now, path)
    const value = there
    for (const c of covers.filter((x) => samePath(x.path, path))) if (typeof there === "string") there = there.replace(c.hides, () => c.cover)
    if (typeof there !== "string" || plain(there) !== plain(s)) gone = true
    else edits.push({ path, value })
  })
  if (gone || inValues !== (kept.match(COVER)?.length ?? 0)) return undefined
  return edits.length ? withSpans(kept, editor.spans(bare(kept), edits)) : kept
}

/** Whether every covered value is still the same at the same place: only then can the change be taken back without having kept one. */
export function secretsStay(before: Record<string, unknown>, after: Record<string, unknown>, covers: readonly Cover[]): boolean {
  return covers.every((c) => equal(at(before, c.path), at(after, c.path)))
}
