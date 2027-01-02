/**
 * `installed.json` (STORAGE §2.8): the diary of what `setup`, `shell on`, `hooks on` and `service install` did on this computer outside the state
 * folder. `uninstall` reads it to know what there is to undo, `doctor` to know what ought to be there. Written whole, 0600, by the owner's command, and by
 * the server for the hooks, which it puts in when that command asks. One item per kind and place.
 */
import fs from "node:fs"
import path from "node:path"
import type { InstalledFile, SetupNotesFile } from "../../../contract/ts/storage.ts"
import { INSTALLED_FILE, SETUP_NOTES_FILE } from "./names.ts"

export type InstalledItem = InstalledFile["items"][number]
export type InstalledRead = { state: "ok"; items: InstalledItem[] } | { state: "missing" } | { state: "damaged" }

const KINDS = new Set(["file", "folder", "hook", "path_link", "service", "shell_line"])
/** A line for each thing put on the computer, some twenty of them: what is longer than this isn't our file. */
const MAX = 256 * 1024

export const installedPath = (state: string): string => path.join(state, INSTALLED_FILE)

export function readInstalled(state: string): InstalledRead {
  let text: string
  try {
    const st = fs.lstatSync(installedPath(state))
    if (!st.isFile() || st.size > MAX) return { state: "damaged" }
    text = fs.readFileSync(installedPath(state), "utf8")
  } catch (e) {
    return { state: (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "damaged" }
  }
  try {
    const v = JSON.parse(text) as InstalledFile
    if (v?.format !== 1 || !Array.isArray(v.items)) return { state: "damaged" }
    // An item that isn't whole is left out rather than guessed at.
    return { state: "ok", items: v.items.filter((i) => i && KINDS.has(i.kind) && typeof i.path === "string" && path.isAbsolute(i.path)) }
  } catch {
    return { state: "damaged" }
  }
}

function write(state: string, items: InstalledItem[]): void {
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  writeWhole(installedPath(state), `${JSON.stringify({ format: 1, items } satisfies InstalledFile, null, 1)}\n`, 0o600)
}

/** A file written whole beside its place, then renamed over it. */
export function writeWhole(file: string, content: string | Uint8Array, mode: number): void {
  const tmp = `${file}.tmp-${process.pid}`
  try {
    fs.writeFileSync(tmp, content, { mode })
    fs.chmodSync(tmp, mode)
    fs.renameSync(tmp, file)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
}

/** Remembers one thing put in. The same thing again changes nothing, its moment included. */
export function remember(state: string, item: Omit<InstalledItem, "at">, now: number): void {
  const r = readInstalled(state)
  if (r.state === "damaged") fs.renameSync(installedPath(state), `${installedPath(state)}.damaged-${now}`)
  const items = r.state === "ok" ? r.items : []
  const i = items.findIndex((x) => x.kind === item.kind && x.path === item.path)
  const { at: _at, ...was } = i >= 0 ? items[i]! : { at: 0 }
  if (i >= 0 && JSON.stringify(sorted(was)) === JSON.stringify(sorted(item))) return
  const next: InstalledItem = { ...item, at: now }
  if (i >= 0) items[i] = next
  else items.push(next)
  write(state, items)
}

/** Forgets one thing taken out. */
export function forget(state: string, kind: InstalledItem["kind"], at: string): void {
  const r = readInstalled(state)
  if (r.state !== "ok") return
  const items = r.items.filter((x) => !(x.kind === kind && x.path === at))
  if (items.length === r.items.length) return
  if (items.length === 0) fs.rmSync(installedPath(state), { force: true })
  else write(state, items)
}

const sorted = (o: object): [string, unknown][] => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))

// ---- setup-notes.json (STORAGE §2.9): what `setup` left as it was, and where the older program's own commands led

export type SetupNotes = SetupNotesFile

const notesPath = (state: string): string => path.join(state, SETUP_NOTES_FILE)
const isEntry = (v: unknown, ...keys: string[]): boolean => typeof v === "object" && v !== null && keys.every((k) => typeof (v as Record<string, unknown>)[k] === "string")

export function readNotes(state: string): SetupNotes {
  try {
    const v = JSON.parse(fs.readFileSync(notesPath(state), "utf8")) as Partial<SetupNotes>
    if (v?.format === 1) {
      return {
        format: 1,
        leftBehind: (Array.isArray(v.leftBehind) ? v.leftBehind : []).filter((x) => isEntry(x, "path", "why")),
        olderLinks: (Array.isArray(v.olderLinks) ? v.olderLinks : []).filter((x) => isEntry(x, "path", "to")),
      }
    }
  } catch {
    /* none */
  }
  return { format: 1, leftBehind: [], olderLinks: [] }
}

export function changeNotes(state: string, change: (n: SetupNotes) => void): void {
  const n = readNotes(state)
  const was = JSON.stringify(n)
  change(n)
  if (JSON.stringify(n) === was) return
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  if (n.leftBehind.length + n.olderLinks.length === 0) fs.rmSync(notesPath(state), { force: true })
  else writeWhole(notesPath(state), `${JSON.stringify(n, null, 1)}\n`, 0o600)
}

/** Notes one thing that stays as it was, and why: said again, or no more (`null`), for the same place. */
export function noteLeft(state: string, at: string, why: string | null, now: number): void {
  changeNotes(state, (n) => {
    if (why !== null && n.leftBehind.some((x) => x.path === at && x.why === why)) return
    n.leftBehind = n.leftBehind.filter((x) => x.path !== at)
    if (why !== null) n.leftBehind.push({ path: at, why, at: now })
  })
}
