/**
 * Marks that are drawn over, under or around the letter before them, and how many in a row are writing.
 *
 * The general ones (the Unicode blocks of combining marks, the accents of Latin, Greek and phonetics) go on any letter, and no language puts more
 * than two on one. A script's own marks have their places around the letter, and writing needs up to four in a row: Burmese has two medials, a vowel
 * and a tone, Hebrew with points a dot, a dagesh, a vowel and an accent. What comes after that is a pile: no writing needs it, and it is drawn over the
 * letters around.
 */
const GENERAL = "\\u0300-\\u036F\\u1AB0-\\u1AFF\\u1DC0-\\u1DFF\\u20D0-\\u20FF\\uFE20-\\uFE2F"
const PILED = new RegExp(`(?<=[${GENERAL}]{2})[${GENERAL}]|(?<=\\p{M}{4})\\p{M}`, "gu")
const ENDS_PILED = new RegExp(`(?:[${GENERAL}]{3}|\\p{M}{5})$`, "u")

/** Every mark of a pile replaced; left out where nothing is said. */
export const withoutPiles = (text: string, by: (mark: string) => string = () => ""): string => text.replace(PILED, (mark) => by(mark))

/** Whether the last of these marks, which follow one letter, is one too many. */
export const isPile = (marks: string): boolean => ENDS_PILED.test(marks)
