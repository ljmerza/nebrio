/** A session's calls put together, file by file, as the worker takes them. Paths as the agent wrote them; nothing is opened. */
import type { FileCall, WorkCall, WorkNews } from "../ports.ts"
import { REPO } from "../values.ts"
import type { Touched, Window } from "./jobs.ts"

const keyOf = (c: WorkCall): string => `${c.helperId ?? ""}\0${c.callId}`

/** What was told of a session so far: whole at first, then what is new or changed (`WorkNews`). */
export class Calls {
  readonly #by = new Map<string, WorkCall>()

  take(news: Pick<WorkNews, "calls" | "whole">): void {
    if (news.whole) this.#by.clear()
    for (const c of news.calls) this.#by.set(keyOf(c), c)
  }

  /** Those that were refused before they ran. */
  notRun(): string[] {
    return [...this.#by.values()].filter((c) => c.kind === "file" && c.state === "not_run").map((c) => c.callId)
  }

  windows(now: number): Window[] {
    const out: Window[] = []
    for (const c of this.#by.values()) {
      if (c.kind !== "command" || c.copied || c.state === "not_run" || c.startedAt === undefined) continue
      out.push({ from: c.startedAt, to: Math.max(c.startedAt, c.endedAt ?? now), text: c.command })
    }
    return out.sort((a, b) => a.from - b.from).slice(-REPO.windows)
  }

  workedOn(): Touched[] {
    const files = new Map<string, Touched>()
    const calls = [...this.#by.values()].filter((c): c is FileCall => c.kind === "file" && !c.copied && c.state !== "not_run" && c.state !== "running")
    const when = (c: FileCall): number => c.startedAt ?? c.endedAt ?? 0
    calls.sort((a, b) => when(a) - when(b))
    for (const c of calls) {
      // It ran, but nothing says that it did what it was to do.
      const maybe = c.state !== "done"
      const at = c.endedAt ?? c.startedAt
      for (const f of c.files) {
        if (f.how === "moved" && f.from !== undefined && !maybe) {
          const was = files.get(f.from)
          files.delete(f.from)
          const origin = was?.origin ?? f.from
          const wasMade = was?.wasMade ?? false
          files.set(f.path, {
            path: f.path, origin, how: wasMade ? "made" : origin === f.path ? "changed" : "moved", wasMade, maybe: false,
            ...over(was, c.endedAt), ...(at !== undefined ? { at } : {}),
          })
          continue
        }
        for (const path of f.how === "moved" && f.from !== undefined ? [f.from, f.path] : [f.path]) {
          const was = files.get(path)
          const how = maybe ? (was?.how ?? (f.how === "moved" ? "changed" : f.how)) : together(was, f.how)
          // What is known from the first call that did something: a failed one before it says nothing.
          const wasMade = was && !was.maybe ? was.wasMade : !maybe && f.how === "made"
          files.set(path, {
            path, origin: was?.origin ?? path, ...(how !== undefined ? { how } : {}), wasMade, maybe: maybe && (was?.maybe ?? true),
            ...over(was, c.endedAt), ...(at !== undefined ? { at } : {}),
          })
        }
      }
    }
    // Made and taken away again by the session itself: there is nothing to show.
    return [...files.values()].filter((t) => !(t.wasMade && t.how === "removed"))
  }
}

const over = (was: Touched | undefined, endedAt: number | undefined): { firstOverAt?: number } => {
  const t = was ? was.firstOverAt : endedAt
  return t !== undefined ? { firstOverAt: t } : {}
}

/** One file after another call: made stays made while it is changed; taken away and made again is changed. */
function together(was: Touched | undefined, how: Touched["how"]): Touched["how"] {
  if (!was || was.maybe || was.how === undefined) return how
  if (how === "removed") return "removed"
  if (was.wasMade) return "made"
  if (was.how === "removed") return "changed"
  return was.how
}
