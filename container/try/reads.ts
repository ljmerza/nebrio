/**
 * What a step of `try-real-docker.sh` compares, taken out of the JSON on standard input: `node reads.ts <what>`. Each prints the value itself and nothing
 * around it, one to a line where there are several, and an empty line for one that isn't there: so a step that compares it fails.
 */
import { readFileSync } from "node:fs"

type Told = Record<string, any>
const READS: Record<string, (told: Told) => unknown[]> = {
  // Out of `nebrio status --json`.
  "computer-inside": (told) => [told.server?.status?.serverId],
  // Out of `app.ts facts`, what the phone was told.
  "computer": (told) => [told.serverId],
  "isolated-asked": (told) => [told.sealed],
  "isolated-possible": (told) => [told.canSealed?.possible, told.canSealed?.why],
  "phone-addresses": (told) => [...new Set([...told.addresses, ...(told.statedAddress ? [told.statedAddress] : [])].map((a: Told) => `${a.host}:${a.port}`))],
  "projects": (told) => [told.projectsFolder],
  "update-by": (told) => [told.serverUpdate?.why],
}

const read = READS[process.argv[2] ?? ""]
if (!read) {
  console.error(`one of: ${Object.keys(READS).join(", ")}`)
  process.exit(64)
}
for (const value of read(JSON.parse(readFileSync(0, "utf8")))) console.log(value === undefined || value === null ? "" : String(value))
