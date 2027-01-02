/** One thing of somebody else's, as a list of what was resolved names it. */
export type Part = {
  /** `npm:<name>@<version>`, `maven:<group>:<name>@<version>` or `system:<name>@<version>`; entries by hand point at it. */
  readonly key: string
  readonly name: string
  readonly version: string
  readonly from: string
  /** As its maker names it; empty when it names none. */
  readonly licence: string
  /** Who brought it in. Nobody, when the product itself asks for it. */
  readonly neededBy: readonly string[]
}

/** What a list says, and what is wrong with the list itself. */
export type List<P extends Part = Part> = { readonly parts: readonly P[]; readonly wrong: readonly string[] }

export const called = (part: Part): string => `${part.name} ${part.version}${part.neededBy.length ? ` (needed by ${part.neededBy.join(", ")})` : ""}`

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
