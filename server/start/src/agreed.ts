/**
 * What a schedule's yes was for, as it is kept beside it (SAFETY NS-16, TS-65): one sentence for each thing, so that whoever opens the file can read
 * it, and so that a start whose sentences are others by its moment starts nothing. Names stand in quotes: none can end its sentence early.
 */
import type { IsolatedFacts, WriteFolder } from "./ports.ts"

const q = (s: string): string => JSON.stringify(s)
const all = (names: readonly string[]): string => names.map(q).join(", ") || "none"
const mayReach = (name: string): string => `It may reach ${q(name)}.`
const ownName = (name: string): string => `${q(name)} is on none of the lists.`
/** With the folder itself, not only its name: another one put in its place is another thing. */
const writes = (w: WriteFolder): string => `It may change ${q(w.folder)}, named as ${q(w.asked)}, the folder ${w.dev}:${w.ino}.`

/** Everything but the names, which may become fewer. The preset it was made with says nothing beside what it came to. */
function fixed(f: IsolatedFacts): string[] {
  const { less, finish } = f
  return [
    `It starts ${f.agent}.`,
    `It starts in ${q(f.folder)}.`,
    f.onCopy ? "It works on a copy." : "It works in the folder itself.",
    ...f.readFolders.map((r) => `It may read ${q(r)}.`),
    ...f.writeFolders.map(writes),
    `Its network is ${f.network}.`,
    ...(less ? [`Of that it is left ${less.network}.`, `Left out of what it starts with: ${less.clean}.`] : []),
    ...(less?.tools ? [`Of the connected tools it gets: ${all(less.tools)}.`] : []),
    ...(less?.places ? [`Its places are of the lists: ${all(less.places.lists)}.`, `Its places by name: ${all(less.places.names)}.`] : []),
    ...(f.mayReach ? ["It may reach only what is named here."] : []),
    ...(f.minutes !== undefined ? [`It is stopped after ${f.minutes} minutes.`] : []),
    ...(finish ? [finish.kind === "after" ? `It ends ${finish.minutes} minutes after it is done.` : "It doesn't end by itself."] : []),
    ...(f.browser ? ["It has a browser."] : []),
    ...(f.image ? [`Its image is ${f.image}.`] : []),
    ...(f.providerId !== undefined ? [`Its provider is ${q(f.providerId)}.`] : []),
    `Its sign-in is ${f.signIn}.`,
  ]
}

export const agreedTo = (f: IsolatedFacts): string[] => [...fixed(f), ...(f.mayReach ?? []).map(mayReach), ...f.ownNames.map(ownName)]

/**
 * What it may start with now: the same as was agreed to, its names as they are now but without one the yes didn't show. Null: it is something else.
 */
export function stillAgreed(agreed: readonly string[], now: IsolatedFacts): IsolatedFacts | null {
  const had = new Set(agreed)
  const is = fixed(now)
  // Every other sentence it had must be of a name: a thing that is no longer so makes it another start too.
  const others = agreed.filter((s) => !is.includes(s))
  if (!is.every((s) => had.has(s)) || others.some((s) => !s.startsWith("It may reach \"") && !s.endsWith("\" is on none of the lists."))) return null
  if (!now.mayReach) return now
  return { ...now, mayReach: now.mayReach.filter((n) => had.has(mayReach(n))), ownNames: now.ownNames.filter((n) => had.has(ownName(n))) }
}
