/**
 * What's new (PROTOCOL §10.6 `release.notes`): the notes of the project's releases, from the same place as its updates and nowhere else (SAFETY NS-26),
 * kept in `release-notes/<of>.json` until they are read again, so that they can be read offline.
 *
 * They are passed on as text: hidden and control characters made visible, nothing else touched. Showing them without HTML, images or scripts is the
 * app's part. When the releases can't be reached, what is kept is answered, and that it couldn't be read anew.
 */
import { ok } from "../../../codec/src/index.ts"
import type { Handlers } from "../../../live/src/index.ts"
import type { StateFolder } from "../../../storage/src/index.ts"
import { NOTES, NOTES_ANSWER_MS, NOTES_FRESH_MS } from "../numbers.ts"
import type { Clock, Log, Timer } from "../ports.ts"
import { isObj } from "../setup/doc.ts"
import { clean } from "../text/shown.ts"
import { compareVersions, isVersion } from "../versions.ts"
import type { PublishedNote, ReleaseSource } from "./releases.ts"

const UNREACHED = "The release page couldn't be reached. Once this computer is online, open the notes again."

export type NotesOf = "app" | "server"
type Note = PublishedNote
interface Kept {
  notes: Note[]
  fetchedAt: number
}
export interface NotesAnswer {
  notes: (Note & { cut: boolean })[]
  readAt: number
  unavailable?: string
}

/** Text over several lines with nothing hidden in it: the text guard's marks, line by line, its layout kept. */
function visible(text: string): string {
  return text.toWellFormed().replace(/\r\n?/g, "\n").replace(/[^\n\t\x20-\x7e]+/g, (run) => Array.from(run).map((c) => (/\s/u.test(c) ? " " : clean(c).text)).join(""))
}

/** At most `max` UTF-16 units, never half a character. */
function shortened(text: string, max: number): string {
  if (text.length <= max) return text
  const at = /[\uD800-\uDBFF]/.test(text[max - 1]!) ? max - 1 : max
  return text.slice(0, at)
}

export interface ReleaseNotesOptions {
  folder: StateFolder
  /** Absent: nobody has said where the releases are. */
  source?: Pick<ReleaseSource, "notes">
  clock: Clock
  timer: Timer
  log?: Log
}

export class ReleaseNotes {
  readonly #o: ReleaseNotesOptions
  #fetching: Promise<boolean> | null = null

  constructor(o: ReleaseNotesOptions) {
    this.#o = o
  }

  readonly handlers: Handlers = {
    "release.notes": async (req) => ok(await this.read(req.of === "app" ? "app" : "server", req.since)),
  }

  async read(of: NotesOf, since?: string): Promise<NotesAnswer> {
    // The time runs from the question on, for the disk as for the page: a computer under load can be slow at both.
    let cancel = () => {}
    const late = new Promise<false>((r) => (cancel = this.#o.timer.after(NOTES_ANSWER_MS, () => r(false))))
    const have: { kept: Kept | null } = { kept: null }
    const look = async (): Promise<boolean> => {
      have.kept = await this.#kept(of)
      if (have.kept && this.#o.clock.now() - have.kept.fetchedAt < NOTES_FRESH_MS && have.kept.fetchedAt <= this.#o.clock.now()) return true
      if (!(await this.#fetch())) return false
      have.kept = await this.#kept(of)
      return true
    }
    const reached = await Promise.race([look(), late]).finally(() => cancel())
    const { kept } = have
    // A version that can't be compared leaves nothing out.
    const from = isVersion(since) ? since : undefined
    const notes = (kept?.notes ?? []).filter((n) => from === undefined || compareVersions(n.version, from) > 0).slice(0, NOTES.most)
    return {
      notes: notes.map((n) => ({ version: n.version, ...(n.at !== undefined ? { at: n.at } : {}), markdown: shortened(n.markdown, NOTES.chars), cut: n.markdown.length > NOTES.chars })),
      readAt: kept?.fetchedAt ?? this.#o.clock.now(),
      ...(reached && kept ? {} : { unavailable: UNREACHED }),
    }
  }

  /** One look for everybody who asks meanwhile; both files are written from it. */
  #fetch(): Promise<boolean> {
    this.#fetching ??= this.#look()
      .catch(() => false)
      .finally(() => (this.#fetching = null))
    return this.#fetching
  }

  async #look(): Promise<boolean> {
    const all = await this.#o.source?.notes()
    if (!all) {
      this.#o.log?.("release_notes_not_read")
      return false
    }
    const notes = all
      .sort((a, b) => compareVersions(b.version, a.version))
      .slice(0, NOTES.kept)
      // A little more than is shown is kept, so that it can still be said that it was cut.
      .map((n): Note => ({ version: n.version, ...(n.at !== undefined ? { at: n.at } : {}), markdown: shortened(visible(shortened(n.markdown, NOTES.chars * 2)), NOTES.chars + 100) }))
    // One number for server and app (DESIGN §11.2), and so one page of notes.
    for (const whose of ["server", "app"] as const) {
      const text = JSON.stringify({ format: 1, of: whose, notes, fetchedAt: this.#o.clock.now() }, null, 2) + "\n"
      try {
        await this.#o.folder.writeFile(`release-notes/${whose}.json`, text, { mode: 0o644 })
        this.#here.delete(whose)
      } catch {
        // It can't be kept (a full disk, a link in its place): still answered from memory.
        this.#here.set(whose, { notes, fetchedAt: this.#o.clock.now() })
      }
    }
    return true
  }

  readonly #here = new Map<NotesOf, Kept>()

  async #kept(of: NotesOf): Promise<Kept | null> {
    const here = this.#here.get(of)
    if (here) return here
    const r = await this.#o.folder.readFile(`release-notes/${of}.json`)
    if (r.kind !== "ok") return null
    let v: unknown
    try {
      v = JSON.parse(r.data.toString("utf8"))
    } catch {
      return null
    }
    if (!isObj(v) || v.format !== 1 || v.of !== of || !Array.isArray(v.notes) || typeof v.fetchedAt !== "number" || !Number.isSafeInteger(v.fetchedAt)) return null
    const notes: Note[] = []
    for (const n of v.notes) {
      if (!isObj(n) || typeof n.version !== "string" || n.version.length > 40 || typeof n.markdown !== "string") return null
      notes.push({ version: n.version, ...(typeof n.at === "number" && Number.isSafeInteger(n.at) ? { at: n.at } : {}), markdown: n.markdown })
    }
    return { notes, fetchedAt: v.fetchedAt }
  }
}
