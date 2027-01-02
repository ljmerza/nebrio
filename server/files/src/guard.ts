/**
 * The program's one cleaner (`TextGuard`), for the code of this part that runs in threads as well. A function can't be handed to a thread,
 * so each thread begins in a module of whoever joins the parts, which imports the cleaner and hands it to `changesThread` or
 * `workThread`. Used before it was set, it throws: nothing is ever shown uncleaned for want of it.
 */
import type { TextGuard } from "./ports.ts"

let guard: TextGuard | undefined

export function useGuard(g: TextGuard): void {
  guard = g
}

const own = (): TextGuard => {
  if (!guard) throw new Error("no cleaner was set")
  return guard
}

export const clean: TextGuard["clean"] = (text, as) => own().clean(text, as)
export const mask: TextGuard["mask"] = (text) => own().mask(text)
export const shortText: TextGuard["shortText"] = (text, max) => own().shortText(text, max)
