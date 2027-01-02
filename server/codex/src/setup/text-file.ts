/**
 * One settings file, read and written. Never through a link and never in a folder that would have to be made (AS-22); written whole beside itself and
 * put in its place, and only while it still is what was read. What changes in it is worked out elsewhere, as spans (AS-23).
 */
import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { SETTINGS_MAX } from "../numbers.ts"
import type { Span, TextEditor } from "../ports.ts"
import { SAYS, stop } from "./refuse.ts"

export type Kind = "json" | "toml"

export interface Held {
  file: string
  /** The folder this file is reached from; the steps below it are looked at, those above aren't. */
  within: string
  kind: Kind
  there: boolean
  text: string
  /** What it means; an empty table where there is no file. */
  means: Record<string, unknown>
  sha: string
  mode: number
}

/** What a new file may be read by: the person alone; one that belongs to the project, whoever reads the project. */
const OWN_MODE = 0o600
const PROJECT_MODE = 0o644
const BOM = "\uFEFF"

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex")

/** Throws `Stop` with why it can't be read or changed. */
export function readSettings(within: string, file: string, kind: Kind, editor: TextEditor, o: { project?: boolean } = {}): Held {
  steps(within, file)
  let fd: number
  try {
    // Without waiting: what isn't a file (a pipe) never holds the server up.
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === "ENOENT") return { file, within, kind, there: false, text: "", means: {}, sha: "", mode: o.project ? PROJECT_MODE : OWN_MODE }
    if (code === "ELOOP") return stop("file_refused", SAYS.isLink, { why: "in_words" })
    return stop("file_refused", SAYS.readOnly, { why: "in_words" })
  }
  try {
    const st = fs.fstatSync(fd)
    if (!st.isFile()) stop("file_refused", SAYS.broken(kind), { why: "in_words" })
    // Another name of the same file elsewhere: putting a new one here would part the two.
    if (st.nlink > 1) stop("file_refused", SAYS.isLink, { why: "in_words" })
    if (st.size > SETTINGS_MAX) stop("file_refused", SAYS.fileOverTheMost, { why: "in_words" })
    const raw = fs.readFileSync(fd)
    let text: string
    let means: Record<string, unknown>
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw)
      means = editor.read(text.startsWith(BOM) ? text.slice(1) : text)
    } catch {
      return stop("file_refused", SAYS.broken(kind), { why: "in_words" })
    }
    return { file, within, kind, there: true, text, means, sha: sha256(text), mode: st.mode & 0o777 }
  } finally {
    fs.closeSync(fd)
  }
}

/** Whether this user may change it. Asked before the person is asked for a yes. */
export function mayWrite(h: Held): void {
  const no = (): never => stop("file_refused", SAYS.readOnly, { why: "in_words" })
  const me = process.getuid?.()
  try {
    fs.accessSync(path.dirname(h.file), fs.constants.W_OK)
    if (!h.there) return
    const st = fs.lstatSync(h.file)
    if ((me !== undefined && st.uid !== me) || (st.mode & 0o200) === 0) no()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === undefined) throw e
    no()
  }
}

/** Puts `text` in the file's place. Refused `stale` where it isn't what was read any more. */
export function writeSettings(h: Held, text: string): void {
  mayWrite(h)
  const beside = path.join(path.dirname(h.file), `.${path.basename(h.file)}.${randomBytes(6).toString("hex")}.tmp`)
  try {
    const fd = fs.openSync(beside, "wx", h.mode)
    try {
      fs.writeFileSync(fd, text, "utf8")
      // The mode at the opening is narrowed by the process's own mask.
      fs.fchmodSync(fd, h.mode)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    if (!same(h)) stop("stale", SAYS.stale)
    fs.renameSync(beside, h.file)
  } finally {
    fs.rmSync(beside, { force: true })
  }
  const dir = fs.openSync(path.dirname(h.file), fs.constants.O_RDONLY)
  try {
    fs.fsyncSync(dir)
  } catch {
    /* not every file system can */
  } finally {
    fs.closeSync(dir)
  }
}

/** The text with the spans in it. The mark some editors put at the start of a file stays outside of what the spans count. */
export function withSpans(text: string, spans: readonly Span[]): string {
  const mark = text.startsWith(BOM) ? BOM : ""
  let out = text.slice(mark.length)
  let end = out.length
  for (const s of [...spans].sort((a, b) => b.from - a.from || b.to - a.to)) {
    if (s.from < 0 || s.from > s.to || s.to > end) throw new Error("spans")
    out = out.slice(0, s.from) + s.put + out.slice(s.to)
    end = s.from
  }
  return mark + out
}
export const bare = (text: string): string => (text.startsWith(BOM) ? text.slice(1) : text)

/** Every step from `within` down to the file: none is a link, and every folder is there. */
function steps(within: string, file: string): void {
  const rest = path.relative(within, file)
  if (rest === "" || rest.startsWith("..") || path.isAbsolute(rest)) throw new Error("outside")
  let at = within
  for (const name of rest.split(path.sep)) {
    at = path.join(at, name)
    let st: fs.Stats
    try {
      st = fs.lstatSync(at)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") stop("file_refused", SAYS.readOnly, { why: "in_words" })
      if (at !== file) stop("file_refused", SAYS.noFolder(name), { why: "in_words" })
      return
    }
    if (st.isSymbolicLink()) stop("file_refused", SAYS.isLink, { why: "in_words" })
  }
}

function same(h: Held): boolean {
  steps(h.within, h.file)
  try {
    const now = sha256(fs.readFileSync(h.file, "utf8"))
    return h.there && now === h.sha
  } catch (e) {
    return !h.there && (e as NodeJS.ErrnoException).code === "ENOENT"
  }
}
