/** The only file of the tests that knows where the contract lies. */
import { readFileSync } from "node:fs"
import { newContext, type Reader } from "../../contract/ts/read.ts"

export * from "../../contract/ts/cli.ts"

const folder = new URL("../../contract/", import.meta.url)

export const sample = (name: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, folder), "utf8")) as Record<string, unknown>

/** The text of a sample, as it lies in its file. */
export const sampleText = (name: string): string => readFileSync(new URL(`fixtures/${name}.json`, folder), "utf8")

/** Reads as a writer checks itself: nothing the contract doesn't have passes. */
export function strictly<T>(reader: Reader<T>, value: unknown): T {
  return reader(value, "$", newContext("write"))
}
