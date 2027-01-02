/**
 * Which folders an isolated session may have (PROTOCOL §6.3, SAFETY VS-13, NS-19): those it changes and those it only reads. Each is judged by its
 * real path, in this order: is it there, whose is it, what is it, what lies in it; the files piece, which knows what a session may use at all, has
 * the last word. A container needs more looked at than a session without one: whatever is mounted is open to it whole.
 */
import fs from "node:fs"
import path from "node:path"
import { HOME_CLOSED } from "../../files/src/names.ts"
import type { FolderRefusal } from "./words.ts"
import { BOX_VOLUME_STEMS } from "../../storage/src/index.ts"
import { inside, overlaps } from "./util.ts"
import { PATH_CHARS, READ_FOLDERS_MAX, WRITE_FOLDERS_MAX } from "./values.ts"

/** The files piece's judge. */
export interface FolderJudge {
  verdict(folder: string, use: "session_folder"): Promise<{ open: true; real: string } | { open: false; why: string }>
}

export interface FolderPlaces {
  home: string
  /** Claude Code's and Codex's own folders and files (`~/.claude`, `$CLAUDE_CONFIG_DIR`, `~/.codex`, `~/.claude.json`). */
  agentFolders: string[]
  /** The server's own: its state folder, where it is installed, the terminals' folder. */
  serverFolders: string[]
  /** The server's PATH, split. */
  pathDirs: string[]
  /** The folders other isolated sessions change now. */
  othersWritable: string[]
  /** `/proc/self/mountinfo`'s text ("" when not known). */
  mountinfo: string
}

/** The same folder later: how a swap between judging and mounting is seen. */
export interface FolderIdentity {
  dev: number
  ino: number
}

export type FolderVerdict = { ok: true; real: string; id: FolderIdentity } | { ok: false; why: FolderRefusal }

const SYSTEM = ["/bin", "/boot", "/dev", "/etc", "/lib", "/lib32", "/lib64", "/libx32", "/opt", "/proc", "/root", "/run", "/sbin", "/snap", "/srv", "/sys", "/usr", "/var"]
const SYSTEM_EXACT = ["/home", "/media", "/mnt", "/tmp", "/var/tmp"]
const REMOTE_FS = /^(9p|afs|ceph|cifs|fuse\.glusterfs|fuse\.mergerfs|fuse\.rclone|fuse\.sshfs|glusterfs|nfs|nfs4|smb3|smbfs)$/
const COMPOSE_FILE = /^(docker-)?compose([.-][A-Za-z0-9_.-]*)?\.ya?ml$/
/**
 * Names that mark a home when found inside a folder (a copy of one, a folder of homes): of lists 1 and 2 (`files/src/names.ts`) those whose tools put them
 * into a home alone. A project may have a `.docker` or a `.wrangler` of its own, so those say nothing.
 */
const KEY_NAMES = new Set([".aws", ".claude.json", ".gnupg", ".kube", ".mozilla", ".netrc", ".password-store", ".pki", ".ssh", ".thunderbird", ".vault-token"])
/** An agent's own folder found inside: a project's `.claude` (its settings) isn't one; one with sign-ins or conversations is. */
const AGENT_MARKS: Record<string, string[]> = { ".claude": [".credentials.json", "projects", "sessions"], ".codex": ["auth.json", "sessions"] }

const ANSWERS: ReadonlySet<string> = new Set<FolderRefusal>(["outside_permitted", "private", "no_permission", "privacy_controls", "agent_folder", "key_place", "system_folder", "server_folder", "not_folder", "network_filesystem"])

/** Judges one folder. */
export async function weighFolder(asked: string, writable: boolean, places: FolderPlaces, judge: FolderJudge): Promise<FolderVerdict> {
  const no = (why: FolderRefusal): FolderVerdict => ({ ok: false, why })
  if (asked.length === 0 || asked.length > PATH_CHARS) return no("bad_path")
  // Docker's --mount splits on commas; control characters have no place in a folder handed to it.
  if (/[,\u0000-\u001f\u007f]/.test(asked)) return no("bad_path")
  if (!path.isAbsolute(asked)) return no("not_absolute")

  // Is it there, and reached through no link.
  let real: string
  try {
    // The kernel's own reading: `a/link/..` is where the link leads, not `a`.
    real = fs.realpathSync.native(asked)
  } catch (e) {
    const code = (e as { code?: string }).code
    return no(code === "ENOENT" || code === "ENOTDIR" ? "missing" : code === "EACCES" ? "no_permission" : "link")
  }
  if (real !== path.resolve(asked)) return no("link")

  // Whose is it.
  const home = path.resolve(places.home)
  if (real === "/") return no("root")
  if (inside(home, real)) return no("home")
  if (places.agentFolders.some((d) => d && overlaps(real, path.resolve(d)))) return no("agent_folder")
  if (places.serverFolders.some((d) => d && overlaps(real, path.resolve(d)))) return no("server_folder")
  // Where Docker runs as the owner, its volumes lie in the owner's reach: the closed box is refused by its name (TS-86).
  if (real.split("/").some((p) => Object.values(BOX_VOLUME_STEMS).some((v) => p.normalize("NFKC").toLowerCase().startsWith(v)))) return no("key_place")
  if (HOME_CLOSED.some((k) => overlaps(real, path.join(home, k)))) return no("key_place")
  if (places.othersWritable.some((d) => overlaps(real, d))) return no("other_session")

  // What is it.
  let st: fs.Stats
  try {
    st = fs.lstatSync(real)
  } catch {
    return no("missing")
  }
  if (st.isSymbolicLink()) return no("link")
  if (!st.isDirectory()) return no("not_folder")
  if (SYSTEM.some((s) => inside(real, s)) || SYSTEM_EXACT.includes(real)) return no("system_folder")
  if (onRemoteFs(real, places.mountinfo)) return no("network_filesystem")
  if (writable) {
    if (overlaps(real, path.join(home, ".local", "bin")) || places.pathDirs.some((d) => path.isAbsolute(d) && overlaps(real, path.resolve(d)))) return no("on_path")
    if (["systemd", "autostart"].some((d) => overlaps(real, path.join(home, ".config", d)))) return no("runs_at_login")
  }

  // What lies in it, or what does it lie in.
  if (inStacks(real) || holdsBelow(real, 2, stacksHere)) return no("stacks_folder")
  if (holdsBelow(real, 2, keyHere)) return no("key_place")

  const v = await judge.verdict(real, "session_folder")
  if (!v.open) return no(v.why === "not_there" ? "missing" : v.why === "link_swapped" ? "link" : ANSWERS.has(v.why) ? (v.why as FolderRefusal) : "private")
  if (v.real !== real) return no("link")
  return { ok: true, real, id: { dev: st.dev, ino: st.ino } }
}

export type FoldersVerdict =
  | { ok: true; folder: string; readFolders: string[]; ids: FolderIdentity[] }
  | { ok: false; cause: "forbidden" | "folder_gone" | "invalid"; folder: string; why: FolderRefusal }

/** Judges the folder it changes and the folders it reads, together. */
export async function weighFolders(folder: string, readFolders: string[], places: FolderPlaces, judge: FolderJudge): Promise<FoldersVerdict> {
  if (readFolders.length > READ_FOLDERS_MAX) return { ok: false, cause: "invalid", folder, why: "too_many" }
  const all = [{ p: folder, writable: true }, ...readFolders.map((p) => ({ p, writable: false }))]
  const reals: string[] = []
  const ids: FolderIdentity[] = []
  for (const [i, f] of all.entries()) {
    const v = await weighFolder(f.p, f.writable, places, judge)
    if (!v.ok) {
      return { ok: false, cause: causeOf(v.why), folder: f.p, why: v.why }
    }
    if (reals.includes(v.real)) continue
    if (i > 0 && reals.some((r) => overlaps(r, v.real))) return { ok: false, cause: "invalid", folder: v.real, why: "nested" }
    reals.push(v.real)
    ids.push(v.id)
  }
  return { ok: true, folder: reals[0]!, readFolders: reals.slice(1), ids }
}

/** Only folders to read, beside a folder that is no person's to judge. */
export async function weighReads(readFolders: string[], places: FolderPlaces, judge: FolderJudge): Promise<{ ok: true; readFolders: string[]; ids: FolderIdentity[] } | Extract<FoldersVerdict, { ok: false }>> {
  if (readFolders.length > READ_FOLDERS_MAX) return { ok: false, cause: "invalid", folder: readFolders[0]!, why: "too_many" }
  const reals: string[] = []
  const ids: FolderIdentity[] = []
  for (const p of readFolders) {
    const v = await weighFolder(p, false, places, judge)
    if (!v.ok) return { ok: false, cause: causeOf(v.why), folder: p, why: v.why }
    if (reals.includes(v.real)) continue
    if (reals.some((r) => overlaps(r, v.real))) return { ok: false, cause: "invalid", folder: v.real, why: "nested" }
    reals.push(v.real)
    ids.push(v.id)
  }
  return { ok: true, readFolders: reals, ids }
}

export type WriteFoldersVerdict =
  | { ok: true; writes: { asked: string; real: string; id: FolderIdentity }[] }
  | { ok: false; cause: "forbidden" | "folder_gone" | "invalid"; folder: string; why: FolderRefusal }

/**
 * Looks over the folders it may write in beside its own (NS-19). Links are followed to the end before anything else,
 * and from there on only the place they lead to is judged, shown and mounted. The same place twice, or the session's
 * own, is one.
 */
export async function weighWriteFolders(asked: string[], folder: string, readFolders: string[], places: FolderPlaces, judge: FolderJudge): Promise<WriteFoldersVerdict> {
  const writes: { asked: string; real: string; id: FolderIdentity }[] = []
  if (asked.length > WRITE_FOLDERS_MAX) return { ok: false, cause: "invalid", folder, why: "too_many" }
  for (const a of asked) {
    let real = a
    if (path.isAbsolute(a) && a.length <= PATH_CHARS) {
      try {
        real = fs.realpathSync.native(a)
      } catch {
        /* judged as it was asked for, which says why it can't be */
      }
    }
    const v = await weighFolder(real, true, places, judge)
    if (!v.ok) return { ok: false, cause: causeOf(v.why), folder: a, why: v.why }
    if (v.real === folder || writes.some((w) => w.real === v.real)) continue
    if ([folder, ...readFolders, ...writes.map((w) => w.real)].some((r) => overlaps(r, v.real))) return { ok: false, cause: "invalid", folder: v.real, why: "nested" }
    writes.push({ asked: a, real: v.real, id: v.id })
  }
  return { ok: true, writes }
}

export const causeOf = (why: FolderRefusal): "forbidden" | "folder_gone" | "invalid" =>
  why === "missing" ? "folder_gone" : why === "not_absolute" || why === "bad_path" ? "invalid" : "forbidden"

/** Whether `real` is still the very folder judged: no link now, same device and inode. */
export function stillSame(real: string, id: FolderIdentity): boolean {
  try {
    if (fs.realpathSync.native(real) !== real) return false
    const st = fs.lstatSync(real)
    return st.isDirectory() && !st.isSymbolicLink() && st.dev === id.dev && st.ino === id.ino
  } catch {
    return false
  }
}

function names(dir: string): string[] {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}
const isDir = (p: string): boolean => {
  try {
    return fs.lstatSync(p).isDirectory()
  } catch {
    return false
  }
}
function stacksHere(dir: string): boolean {
  const here = names(dir)
  return here.some((n) => COMPOSE_FILE.test(n)) && (isDir(path.join(dir, "env")) || isDir(path.join(dir, "volumes")))
}
const keyHere = (dir: string): boolean =>
  names(dir).some((n) => KEY_NAMES.has(n) || (AGENT_MARKS[n] ?? []).some((m) => fs.existsSync(path.join(dir, n, m))))
function inStacks(real: string): boolean {
  const parts = real.split("/")
  for (let i = parts.length - 1; i >= 1; i--) {
    if (parts[i] !== "env" && parts[i] !== "volumes") continue
    if (stacksHere(parts.slice(0, i).join("/") || "/")) return true
  }
  return false
}
/** More folders than a project has two levels down; past it the look ends, so a start doesn't wait on a folder of photographs. */
const BELOW_MOST = 4000
/** Whether `dir`, or a real folder up to `depth` levels below it (links not followed), passes `test`. */
function holdsBelow(dir: string, depth: number, test: (d: string) => boolean): boolean {
  let level = [dir]
  let seen = 0
  for (let d = 0; d <= depth && level.length > 0; d++) {
    const next: string[] = []
    for (const f of level) {
      if (++seen > BELOW_MOST) return false
      if (test(f)) return true
      if (d < depth) for (const n of names(f)) if (n !== "node_modules" && n !== ".git" && isDir(path.join(f, n))) next.push(path.join(f, n))
    }
    level = next
  }
  return false
}
const unescapeMount = (s: string): string => s.replace(/\\([0-7]{3})/g, (_m, o: string) => String.fromCharCode(parseInt(o, 8)))
function onRemoteFs(real: string, mountinfo: string): boolean {
  let best = ""
  let type = ""
  for (const line of mountinfo.split("\n")) {
    const parts = line.split(" ")
    const dash = parts.indexOf("-")
    if (parts.length < 5 || dash < 0) continue
    const point = unescapeMount(parts[4]!)
    if (inside(real, point) && point.length >= best.length) {
      best = point
      type = parts[dash + 1] ?? ""
    }
  }
  return REMOTE_FS.test(type)
}

export function readMountinfo(): string {
  try {
    return fs.readFileSync("/proc/self/mountinfo", "utf8")
  } catch {
    return ""
  }
}
