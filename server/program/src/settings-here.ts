/**
 * What `nebrio sealed off`, `limit`, `note` and `internet off` do to the settings while no server runs: the storage's own change, under the server's own lock, so
 * that none starts in between. All of them only take away (SAFETY NS-8).
 */
import fs from "node:fs"
import path from "node:path"
import type { SealedLimit } from "../../codec/src/index.ts"
import { SAYS } from "../../box/src/words.ts"
import { openServerStorage, realDisk } from "../../storage/src/index.ts"
import { takeLock } from "./lock.ts"
import { EXIT } from "./numbers.ts"
import { settingsFiles, takeOut } from "./own-settings.ts"

export type Lower = { kind: "off" } | { kind: "internet" } | { kind: "limit"; count?: number } | { kind: "note"; note: "may_offer" | "not_told" }
export type Here = { ok: true; already: boolean; limit?: SealedLimit; /** The gate is still in this settings file: it couldn't be written. */ gateLeft?: string } | { ok: false; exitCode: number; says: string } | { ok: false; busy: true }

export async function lowerHere(state: string, claudeConfigDir: string, x: Lower, now: () => number): Promise<Here> {
  // The gate goes whatever becomes of the setting: with nobody to answer it, no helper starts.
  let gateLeft: string | undefined
  let went = 0
  if (x.kind === "note" || x.kind === "off") {
    for (const f of settingsFiles(claudeConfigDir, state)) {
      const n = await takeOut(f, "gate").catch(() => null)
      if (n === null) gateLeft ??= f
      else went += n
    }
  }
  const gate = gateLeft === undefined ? {} : { gateLeft }
  if (!fs.existsSync(path.join(state, "settings.json"))) return { ok: true, already: went === 0, ...(x.kind === "limit" ? { limit: { kind: "up_to", count: 1 } as SealedLimit } : {}), ...gate }
  const l = takeLock(state)
  if (!l.ok) return l.why === "in_use" ? { ok: false, busy: true } : { ok: false, exitCode: EXIT.failed, says: l.says }
  try {
    const opened = await openServerStorage({ root: state, disk: realDisk, clock: { now }, notify: () => {}, settings: { projectsFolder: "/", phoneWayIn: false, withCodex: false } })
    if (!opened.ok) return { ok: false, exitCode: EXIT.failed, says: opened.check.says }
    const { settings } = opened.storage
    const r = x.kind === "off" ? await settings.isolatedOff("command")
      : x.kind === "internet" ? await settings.setIsolatedInternet(false, "command")
      : x.kind === "note" ? await settings.setNote(x.note, "command")
        : x.count === undefined ? { ok: true as const, already: true } : await settings.setLimit({ kind: "up_to", count: x.count }, "command")
    await opened.storage.idle()
    if (!r.ok) {
      const only = x.kind === "limit" ? SAYS.limit : SAYS.note
      return r.why === "needs_device" ? { ok: false, exitCode: EXIT.off, says: only.onlyLess } : { ok: false, exitCode: EXIT.usage, says: x.kind === "limit" ? SAYS.limit.wrong : SAYS.note.unknown }
    }
    return { ok: true, already: r.already && went === 0, ...(x.kind === "limit" ? { limit: settings.limit() } : {}), ...gate }
  } catch {
    return { ok: false, exitCode: EXIT.failed, says: SAYS.command.notKept }
  } finally {
    l.lock.release()
  }
}
