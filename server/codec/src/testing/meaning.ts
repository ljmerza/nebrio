/**
 * Whether two JSON values mean the same, for tests. Each is spread out into its leaves, one place and what stands there (`$.session.asks[0].digest`), and the
 * two sets of places are compared. So the order of an object's keys can't matter, that of a list's items does, and the first place that differs
 * is the answer to where.
 *
 * As in JSON a field that is `undefined` isn't there, and `-0` is `0`. A text handed in by itself is JSON text: what a writer made can be held
 * against a sample's value as it is.
 */
import { AssertionError } from "node:assert"

/**
 * What a place holds: a text, number, word or nothing as JSON writes it; of a list that it is one, and how long; of an
 * object only that it is one.
 */
function* leaves(v: unknown, place: string): Generator<[place: string, holds: string]> {
  if (Array.isArray(v)) {
    yield [place, "[]"]
    yield [`${place}.length`, String(v.length)]
    for (const [i, item] of v.entries()) yield* leaves(item, `${place}[${i}]`)
  } else if (typeof v === "object" && v !== null) {
    yield [place, "{}"]
    for (const [k, x] of Object.entries(v)) if (x !== undefined) yield* leaves(x, /^\w+$/.test(k) ? `${place}.${k}` : `${place}[${JSON.stringify(k)}]`)
  } else yield [place, v === undefined ? "nothing" : JSON.stringify(v)]
}

const spread = (v: unknown): Map<string, string> => new Map(leaves(typeof v === "string" ? JSON.parse(v) : v, "$"))

/** The first place at which they differ, or undefined when they mean the same. */
export function meaningDifference(a: unknown, b: unknown): string | undefined {
  const [inA, inB] = [spread(a), spread(b)]
  for (const place of new Set([...inA.keys(), ...inB.keys()])) if (inA.get(place) !== inB.get(place)) return place
  return undefined
}

export function sameMeaning(a: unknown, b: unknown): boolean {
  return meaningDifference(a, b) === undefined
}

/** Fails naming where the two first differ. */
export function assertSameMeaning(actual: unknown, expected: unknown, message?: string): void {
  const where = meaningDifference(actual, expected)
  if (where !== undefined) throw new AssertionError({ message: `${message ? `${message}: ` : ""}JSON differs in meaning at ${where}`, actual, expected, operator: "assertSameMeaning" })
}
