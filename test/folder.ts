/** Throwaway folders for tests, in `place.ts`'s, gone when the test ends. */
import { existsSync, mkdirSync, mkdtempSync, rmSync, chmodSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { TestContext } from "node:test"
import { PLACE as SCRATCH } from "./place.ts"


export function folder(t: Pick<TestContext, "after">): string {
  mkdirSync(SCRATCH, { recursive: true })
  const made = mkdtempSync(join(SCRATCH, "t-"))
  t.after(() => remove(made))
  return made
}

/** The programs in a folder end when it is gone; until then one of them may still write or take something away, and the removal stops half way. */
async function remove(made: string): Promise<void> {
  for (let left = 50; existsSync(made); left--) {
    try {
      rmSync(made, { recursive: true, force: true })
    } catch (e) {
      if (left <= 0) throw e
    }
    if (left <= 0) throw new Error(`${made} stays`)
    await new Promise((d) => setTimeout(d, 20))
  }
}

/**
 * Writes a program that a server under test can be pointed at by its path. Its settings are written into it, because a
 * server doesn't hand its own environment on to an agent. The name always begins with `fake-`: nothing here can be taken
 * for a real program, nor found in its stead.
 */
export function writeProgram(where: string, name: string, script: string, settings: unknown): string {
  if (!name.startsWith("fake-")) throw new Error("a fake program's name begins with fake-")
  const path = join(where, name)
  const quoted = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
  writeFileSync(path, `#!/bin/sh\nexec ${quoted(process.execPath)} ${quoted(script)} ${quoted(JSON.stringify(settings))} "$@"\n`)
  chmodSync(path, 0o755)
  return path
}
