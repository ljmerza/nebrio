/**
 * The sixteen parts of the server, and which may lean on which: a part imports only from parts of an earlier wave.
 * Two parts of one wave stand beside each other, so what one needs of the other comes in through its `src/ports.ts`.
 */
export type Part = {
  /** Its folder under `server/`. */
  readonly name: string
  readonly wave: number
}

/** In the order of the waves. */
export const PARTS: readonly Part[] = [
  { name: "codec", wave: 0 },
  { name: "storage", wave: 0 },
  { name: "live", wave: 1 },
  { name: "way-in", wave: 1 },
  { name: "conversations", wave: 1 },
  { name: "terminals", wave: 1 },
  { name: "files", wave: 1 },
  { name: "sessions", wave: 2 },
  { name: "asks", wave: 2 },
  { name: "codex", wave: 2 },
  { name: "upkeep", wave: 2 },
  { name: "start", wave: 3 },
  { name: "accounts", wave: 3 },
  { name: "box", wave: 3 },
  { name: "isolated", wave: 4 },
  { name: "program", wave: 5 },
]

/**
 * What brings the server to a computer. They lie beside `server/` and are built on all of it: each may use any part, none another of them, and no part
 * uses one. Beside `test/` each has `try/`, for what only real containers and real systems can show.
 */
export const AROUND: readonly Part[] = [
  { name: "container", wave: 6 },
  { name: "install", wave: 6 },
  { name: "package", wave: 6 },
]

export function partNamed(name: string): Part | undefined {
  return PARTS.find((p) => p.name === name)
}

export const folderOf = (part: Part): string => (AROUND.includes(part) ? part.name : `server/${part.name}`)
