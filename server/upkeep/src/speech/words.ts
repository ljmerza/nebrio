/**
 * What a recogniser answers is text for the box and nothing else (SAFETY TS-23): on one line, cut, and without anything
 * hidden in it. It is taken out here, not marked, since the person edits these words and sends them as their own.
 */

/** The most one reading may give, and the most a take holds (`speech.words`, `speech.done`). */
export const WORDS_MAX = 10_000
export const TAKE_WORDS_MAX = 40_000

const HIDDEN = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB]|[\u{E0000}-\u{E01EF}]/gu

/** At most `max` UTF-16 units, never half a character. */
export function cutWords(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, /[\uD800-\uDBFF]/.test(text[max - 1]!) ? max - 1 : max)
}

export function cleanWords(text: string): string {
  // Cut first: what comes may be millions of characters long.
  const some = cutWords(text, WORDS_MAX * 4).toWellFormed()
  return cutWords(some.replace(HIDDEN, "").replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim(), WORDS_MAX).trimEnd()
}
