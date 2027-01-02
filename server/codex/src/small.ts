/**
 * What more than one file of this part needs, and is too small for a file of its own.
 */
import type { Timer } from "./ports.ts"

/** Tells somebody something. What goes wrong at their end is theirs: it stops nothing here, and isn't logged, as it may hold what was told. */
export function quietly(tell: () => void): void {
  try {
    tell()
  } catch {
    /* theirs */
  }
}

/** The computer's own clock. A wait of ours alone keeps no program running. */
export const realTimer: Timer = {
  after(ms, fn) {
    const t = setTimeout(fn, ms)
    t.unref()
    return () => clearTimeout(t)
  },
}
