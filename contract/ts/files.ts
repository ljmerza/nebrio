/**
 * Files part: browsing, viewing, choosing a folder, web pages. The app's side is
 * `nebrio.model.files`. A path is followed to its end first, through every link on the way, and only what stands there is judged (DESIGN.md §6.5):
 * for a path that is asked for and for one that is shown.
 */
import { obj, str, int, bool, open, arr, each, lit, union, byFlag, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readWontOpen, fileWhys, type At, type WontOpen, type FileWhy } from "./common.ts"

/** Whether a press leads somewhere: into a folder, to a file, or to an explanation of why it is kept back. */
export type Access =
  | { open: true }
  /** Locked: the contents never leave the computer. The reasons: PROTOCOL.md §6.10. */
  | { open: false; why: FileWhy | Unlisted }

export interface FileEntry {
  name: string
  kind: "file" | "folder" | "other" | Unlisted
  /** It is a link; `kind` says what it leads to. */
  link: boolean
  /** Absent when it can't be read (never shown as zero). */
  size?: number
  /** Absent when it can't be read (never shown as 1970). */
  modifiedAt?: At
  access: Access
}
export const readFileEntry: Reader<FileEntry> = obj(
  {
    name: str({ max: 1024 }),
    kind: open(["file", "folder", "other"] as const),
    link: bool(),
    access: byFlag("open", obj({ open: lit(true) }), obj({ open: lit(false), why: open(fileWhys) })),
  },
  { size: int({ min: 0 }), modifiedAt: readAt },
) as Reader<FileEntry>

export interface FolderListing {
  /** The folder, as the server resolved it. */
  path: string
  /** From the permitted root down to here. */
  crumbs: { name: string; path: string }[]
  /** What can be opened further before what can be read, each by name. No more than 1,000; how many there really are says `total`. */
  entries: FileEntry[]
  /** How many there are in all. */
  total: number
}
export const readFolderListing: Reader<FolderListing> = obj({
  path: str(),
  crumbs: arr(obj({ name: str(), path: str() }), { max: 100 }),
  entries: each(readFileEntry, { max: 1000 }),
  total: int({ min: 0 }),
}) as Reader<FolderListing>

/** What opening a file will give, decided before anything big is sent. */
export type FileView =
  /** Text: its beginning (100,000 characters). `markdown` when it can also be read as a page. */
  | { kind: "text"; size: number; text: string; cut: boolean; markdown: boolean; etag: string }
  /** A picture (by content): fetch it over HTTP with `etag`. */
  | { kind: "picture"; size: number; mime: string; etag: string }
  /** Bigger than the viewer takes (32 MB): offer to download instead, up to `downloadLimit`. */
  | { kind: "too_big"; size: number; viewLimit: number; downloadable: boolean; downloadLimit: number; etag: string }
  /** The phone can't show this kind of file; said without downloading it. */
  | { kind: "cant_show"; size: number; mime?: string; downloadable: boolean; downloadLimit: number; etag: string }
const etag = str({ max: 128 })
export const readFileView: Reader<FileView | Unrecognised<string>> = union("kind", {
  text: obj({ kind: lit("text"), size: int({ min: 0 }), text: str(), cut: bool(), markdown: bool(), etag }),
  picture: obj({ kind: lit("picture"), size: int({ min: 0 }), mime: str(), etag }),
  too_big: obj({ kind: lit("too_big"), size: int({ min: 0 }), viewLimit: int({ min: 0 }), downloadable: bool(), downloadLimit: int({ min: 0 }), etag }),
  cant_show: obj({ kind: lit("cant_show"), size: int({ min: 0 }), downloadable: bool(), downloadLimit: int({ min: 0 }), etag }, { mime: str() }),
} as never)

/** A folder offered when choosing where a new session starts. */
export interface FolderToStartIn {
  path: string
  name: string
  latestUseAt?: At
  /** The repository it is a working copy of, so copies of one repository are kept together. */
  repository?: string
  hidden: boolean
  /** The computer may ask its user before Nebrio can open it; the server doesn't touch it to find out. */
  computerMayAsk: boolean
}
export const readFolderToStartIn: Reader<FolderToStartIn> = obj(
  { path: str(), name: str(), hidden: bool(), computerMayAsk: bool() },
  { latestUseAt: readAt, repository: str() },
) as Reader<FolderToStartIn>

export type { WontOpen }
export { readWontOpen }
