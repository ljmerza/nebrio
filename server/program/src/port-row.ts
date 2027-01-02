/**
 * Where this server listens (PROTOCOL §11.10, STORAGE §2.8): three ports in a row, for the apps, for web links, and on loopback for the agents' hooks.
 * `nebrio setup` alone chooses a row and writes it into `program.json`; the server reads it, and never takes another by itself, as pairings, the
 * firewall and the hooks rest on it. Where that file is missing or damaged the row is read from what `setup` wrote elsewhere.
 */
import fs from "node:fs"
import path from "node:path"
import type { ProgramFile } from "../../../contract/ts/storage.ts"
import { int, lit, newContext, obj, type Reader } from "../../../contract/ts/read.ts"
import { HOOK_PATH } from "../../asks/src/index.ts"
import { WAY_IN_PORT } from "../../way-in/src/index.ts"
import { readInstalled, remember, writeWhole } from "./installed.ts"
import { settingsFiles } from "./own-settings.ts"
import { PORT_ROWS } from "./numbers.ts"

export type PortRow = ProgramFile["ports"]

export const FIRST_PORT = WAY_IN_PORT
export const rowAt = (first: number): PortRow => ({ apps: first, webLinks: first + 1, hooks: first + 2 })
/** The row that begins with a port the owner names; null: it can't. Below 1024 only root listens, and the third has to be a port too. */
export const rowFrom = (first: number): PortRow | null => (Number.isInteger(first) && first >= 1024 && first <= 65_533 ? rowAt(first) : null)
export const portsOf = (r: PortRow): number[] => [r.apps, r.webLinks, r.hooks]
/** The rows `setup` chooses from, one for each user of a computer. */
export const ROWS: readonly PortRow[] = Array.from({ length: PORT_ROWS }, (_, i) => rowAt(FIRST_PORT + 3 * i))
export const LAST_PORT = ROWS.at(-1)!.hooks
/** Every port that a Nebrio of anybody's on this computer may have. */
export const ROW_PORTS: readonly number[] = ROWS.flatMap(portsOf)

const port = int({ min: 1, max: 65_535 })
const shape: Reader<ProgramFile> = obj({ format: lit(1), ports: obj({ apps: port, webLinks: port, hooks: port }), chosenAt: int({ min: 0 }) })
/** The file holds three numbers and a time: what is longer than this isn't ours. */
const MAX = 64 * 1024

export const programFile = (state: string): string => path.join(state, "program.json")

export function readRow(state: string): { state: "ok"; row: PortRow } | { state: "damaged" | "missing" } {
  try {
    const st = fs.lstatSync(programFile(state))
    if (!st.isFile() || st.size > MAX) return { state: "damaged" }
    const { ports } = shape(JSON.parse(fs.readFileSync(programFile(state), "utf8")), "$", newContext())
    return new Set(portsOf(ports)).size === 3 ? { state: "ok", row: ports } : { state: "damaged" }
  } catch (e) {
    return { state: (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "damaged" }
  }
}

/** `setup`'s alone. The row is written down a second time in `installed.json`, where it is found again when this file is lost. */
export function writeRow(state: string, row: PortRow, now: number): void {
  const r = readRow(state)
  if (r.state !== "ok" || portsOf(r.row).join() !== portsOf(row).join()) writeWhole(programFile(state), `${JSON.stringify({ format: 1, ports: row, chosenAt: now } satisfies ProgramFile, null, 1)}\n`, 0o600)
  remember(state, { kind: "file", path: programFile(state), line: portsOf(row).join(" ") }, now)
}

/** The row this server has, by `program.json` or else by what `setup` wrote elsewhere; null: nothing says, and the server listens on none. `claudeConfigDir` null: the hooks there are another Nebrio's. */
export function keptRow(state: string, claudeConfigDir: string | null): PortRow | null {
  const r = readRow(state)
  if (r.state === "ok") return r.row
  const installed = readInstalled(state)
  const line = installed.state === "ok" ? installed.items.find((i) => i.kind === "file" && i.path === programFile(state))?.line : undefined
  const three = /^(\d{1,5}) (\d{1,5}) (\d{1,5})$/.exec(line ?? "")?.slice(1).map(Number)
  if (three && three.every((p) => p >= 1 && p <= 65_535) && new Set(three).size === 3) return { apps: three[0]!, webLinks: three[1]!, hooks: three[2]! }
  for (const f of claudeConfigDir === null ? [] : settingsFiles(claudeConfigDir, state)) {
    const hooks = hookPortIn(f)
    if (hooks !== null && hooks > 2) return rowAt(hooks - 2)
  }
  return null
}

const OWN_HOOK = new RegExp(`"http://127\\.0\\.0\\.1:(\\d{1,5})${HOOK_PATH}/[A-Za-z]{1,64}(?:/gate)?"`)
/** The port that Nebrio's hooks in these settings go to: the last of its row. */
function hookPortIn(file: string): number | null {
  try {
    const m = OWN_HOOK.exec(fs.readFileSync(file, "utf8"))
    return m ? Number(m[1]) : null
  } catch {
    return null
  }
}
