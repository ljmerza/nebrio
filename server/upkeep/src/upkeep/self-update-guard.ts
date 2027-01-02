/**
 * The self-update's guard (SAFETY CS-53): a small process of its own, started just before the server restarts into a new version. It waits until the new
 * one has shown that it runs, by a file in the state folder. If none is there in time, it points the installation back at the version before, and has
 * that one started.
 *
 * `node self-update-guard.ts '<json>'`, with `GuardArgs`.
 */
import { existsSync, promises as fsp } from "node:fs"
import { spawn } from "node:child_process"
import { basename, dirname, join } from "node:path"
import { PROOF_LOOK_MS } from "../numbers.ts"

export interface GuardArgs {
  /** The link the service runs through. */
  current: string
  /** Where it led before. */
  previous: string
  /** The file the new version writes once it runs. */
  shown: string
  proofMs: number
  /** What starts the service anew: a program by its whole path, and its words. */
  restart: string[]
}

/** Points a link somewhere else in one step: a new one beside it, put in its place. */
export async function pointLink(link: string, target: string): Promise<void> {
  const tmp = join(dirname(link), `.${basename(link)}.${process.pid}.tmp`)
  await fsp.rm(tmp, { force: true })
  await fsp.symlink(target, tmp)
  await fsp.rename(tmp, link)
}

export async function guard(a: GuardArgs): Promise<"put_back" | "shown"> {
  const end = Date.now() + a.proofMs
  while (!existsSync(a.shown)) {
    if (Date.now() < end) {
      await new Promise((r) => setTimeout(r, PROOF_LOOK_MS))
      continue
    }
    await pointLink(a.current, a.previous)
    if (a.restart[0]?.startsWith("/")) {
      const c = spawn(a.restart[0], a.restart.slice(1), { detached: true, stdio: "ignore" })
      c.on("error", () => {})
      c.unref()
    }
    return "put_back"
  }
  return "shown"
}

if (process.argv[1] !== undefined && basename(process.argv[1]) === basename(import.meta.url)) {
  guard(JSON.parse(process.argv[2] ?? "{}") as GuardArgs).then(
    () => process.exit(0),
    () => process.exit(1),
  )
}
