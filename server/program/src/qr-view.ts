/**
 * The pairing code for a terminal that writes dark on light. The way in draws it for one that writes light on dark: what is filled there is a light
 * module. A character holds two modules, one above the other, so here each half is filled that wasn't, and the code reads the same.
 */

/** The four ways a character can be filled, at the number its halves make: 1 for the upper, 2 for the lower. */
const HALVES = " ▀▄█"
const UPPER = 1
const LOWER = 2

export function qrForLightTerminal(darkText: string): string {
  const lines = darkText.replace(/\n$/, "").split("\n")
  const drawn = lines.map((line, i) => {
    // A code has an odd number of rows, so under its last there is half a line of nothing. That half is background, and stays it.
    const underIt = i === lines.length - 1 && ![...line].some((c) => HALVES.indexOf(c) & LOWER)
    const turned = underIt ? UPPER : UPPER | LOWER
    return [...line].map((c) => HALVES[HALVES.indexOf(c) ^ turned]).join("")
  })
  return drawn.join("\n") + (darkText.endsWith("\n") ? "\n" : "")
}

/** The whites among a terminal's sixteen colours (ECMA-48's eight, and the same again bright): 7 and 15. */
const WHITES = ["15", "7"]

/** Whether the terminal says that its background is light: `COLORFGBG` ends with the background's colour. One that says nothing is taken for dark. */
export const lightBackground = (env: NodeJS.ProcessEnv): boolean => WHITES.includes(env.COLORFGBG?.split(";").at(-1) ?? "")
