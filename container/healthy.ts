/**
 * Whether the container is healthy (DESIGN §11.6): its server answers on its own sockets and holds its volume. The container program runs this every
 * so often and keeps the line it prints. Whether phones can come in is said apart and changes nothing: the owner may want it so.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { isFull, nebrio, standing, STATE_VARIABLE, tryWriting, type Nebrio, type Standing } from "./own.ts"

const WAY_IN: Record<Standing["wayIn"], string> = {
  on: "Phones can come in.",
  off: "The way in for phones is off.",
  failed: "The way in for phones couldn't be opened; `nebrio status` says why.",
}

export interface Health { good: boolean; says: string }

export async function health(i: { state: string; host: string; run: Nebrio }): Promise<Health> {
  const no = (says: string): Health => ({ good: false, says })
  const s = await standing(i.run)
  if (!s) return no("The server doesn't answer. The container's log and `nebrio logs` say more.")
  if (path.resolve(s.state) !== path.resolve(i.state)) return no("The server keeps its state outside the volume, where it goes with the container.")
  const other = holder(path.join(i.state, "server.lock"), s.pid, i.host)
  if (other) return no(other)
  const wrong = tryWriting(i.state)
  if (wrong) return no(isFull(wrong) ? "The server answers, but its volume is full: it can keep nothing. Make room." : `The server answers, but its volume can't be written (${wrong}).`)
  return { good: true, says: `Nebrio ${s.version} answers and holds its volume. ${WAY_IN[s.wayIn]}` }
}

/** What is wrong with the server's lock in the volume; null: it is this server's, or written in a way that isn't known here. */
function holder(file: string, pid: number, host: string): string | null {
  let text: string
  try {
    text = fs.readFileSync(file, "utf8")
  } catch {
    return "The server answers, but its volume isn't the one it was started on any more."
  }
  try {
    const l = JSON.parse(text) as { pid?: unknown; host?: unknown }
    if ((typeof l.pid === "number" && l.pid !== pid) || (typeof l.host === "string" && l.host !== host)) return "Another server has taken this volume. Stop one of the two."
  } catch {
    /* not known */
  }
  return null
}

if (import.meta.main) {
  const h = await health({ state: process.env[STATE_VARIABLE] ?? "/data/state", host: os.hostname(), run: nebrio })
  process.stdout.write(`${h.says}\n`)
  process.exitCode = h.good ? 0 : 1
}
