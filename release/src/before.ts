/** Fetches the archive and the phone app of the newest release, to be updated from; nothing before the first one. For the tries only. */
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { githubReleases } from "../../server/upkeep/src/upkeep/releases.ts"
import { readSettings } from "./settings.ts"

export async function before(root: string, out: string, ask: typeof fetch = fetch): Promise<string | undefined> {
  const { settings } = readSettings(root)
  // With the server's own reader: it looks at the repository's number, at every redirect, and at each fingerprint.
  const source = githubReleases({ repository: settings.repository, number: settings.number }, { fetch: ask })
  const found = await source.latest()
  if (found.kind === "none") return undefined
  if (found.kind !== "release") throw new Error(`the release before couldn't be read (${found.kind})`)
  mkdirSync(out, { recursive: true })
  for (const f of [found.release.server, found.release.app]) {
    const got = await source.fetch(f, join(out, f.name))
    if (got !== "ok") throw new Error(`${f.name} of the release before couldn't be fetched (${got})`)
  }
  return found.release.version
}
