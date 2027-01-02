/**
 * Conversations somebody went back in through this server. Claude Code writes nothing down until the next prompt (recorded), so until then
 * only the server that pressed the keys can say it: every reading of the file takes the messages out at the same place.
 * Kept only while the server runs: after a restart the file alone speaks, and the next prompt says it there.
 */
export interface WentBackMark {
  /** The last line that stays. */
  toLine: number
  /** How many lines the file had when it went back; what comes after them is the new branch. */
  lines: number
  at: number
}

export class WentBack {
  readonly #marks = new Map<string, WentBackMark>()
  readonly #heard = new Set<(path: string) => void>()

  /** `entryId`: the message gone back to; it goes too. */
  set(path: string, entryId: string, lines: number, at: number): void {
    const line = Number(/^L(\d+)\./.exec(entryId)?.[1])
    if (!Number.isInteger(line) || line >= lines) return
    this.#marks.set(path, { toLine: line - 1, lines, at })
    for (const f of [...this.#heard]) f(path)
  }

  of(path: string): WentBackMark | undefined {
    return this.#marks.get(path)
  }

  onChange(heard: (path: string) => void): () => void {
    this.#heard.add(heard)
    return () => void this.#heard.delete(heard)
  }
}
