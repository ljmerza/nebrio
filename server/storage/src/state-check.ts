/**
 * Looking at the state folder itself at the start of the server (STORAGE §1 "Permissions").
 *
 * The server refuses to start when the state folder:
 * - is a link (it is never followed), or not a folder;
 * - belongs to another user, or can be written by the group or others;
 * - lies, or really leads, into a place that belongs to an older program (the host says which: `notIn`);
 * and when a file or folder of ours inside it belongs to another user, or a folder of ours in it can be written by others
 * (someone else could have changed what it holds).
 *
 * A missing state folder is made (and missing folders above it) 0700. Wider rights are put right, and the owner told: the
 * folders of ours to 0700, the private files to 0600.
 */
import { posix as path } from "node:path"
import { type Disk, type DiskStat, errnoOf } from "./disk.ts"
import type { OwnerNotice } from "./notices.ts"
import { folderMode } from "./state-folder.ts"

export type StateCheck =
  | { ok: true; notices: OwnerNotice[]; created: boolean }
  | { ok: false; why: StateRefusal; path: string; says: string }
export type StateRefusal = "cannot_create" | "cannot_read" | "link" | "not_a_folder" | "not_absolute" | "not_owner" | "older_program" | "writable_by_others"

/** Folders of ours inside the state folder, by the alphabet. In `agent-folders` each agent's and each account's folder is looked at too. */
export const OUR_FOLDERS = [
  "activity", "agent-folders", "app", "app-logs", "attachments", "berths", "changes", "copies", "identity",
  "less-reach", "log", "outgoing", "packages", "release-notes", "sealed", "sealed/.runs", "setup-history", "speech",
]

/** Files anybody may read: STORAGE names no rights for them, or says 0644. Nothing in them is private. */
const PUBLIC_FILES = new Set(["identity/next.crt", "identity/server-id", "identity/server.crt"])

/** Folders in which each file directly in them is private. */
const PRIVATE_IN = ["", "agent-folders", "identity", "log", "packages", "sealed", "setup-history"]

function says(why: StateRefusal, p: string): string {
  switch (why) {
    case "not_absolute":
      return "The state folder must be given as a full path."
    case "link":
      return `${p} is a link. Nebrio doesn't follow links for its state folder; use a real folder.`
    case "not_a_folder":
      return `${p} isn't a folder.`
    case "older_program":
      return `${p} belongs to an older version of Nebrio. This one keeps its own files somewhere else.`
    case "not_owner":
      return `${p} belongs to another user. Nebrio won't use it.`
    case "writable_by_others":
      return `${p} can be changed by other users. Make it private (chmod 700) and start again.`
    case "cannot_create":
      return `${p} couldn't be made.`
    case "cannot_read":
      return `${p} couldn't be read.`
  }
}

class Refused extends Error {
  readonly why: StateRefusal
  readonly path: string
  constructor(why: StateRefusal, p: string) {
    super(why)
    this.why = why
    this.path = p
  }
}

async function look(disk: Disk, p: string): Promise<DiskStat | null> {
  try {
    return await disk.lstat(p)
  } catch (e) {
    if (errnoOf(e) === "ENOENT") return null
    throw new Refused("cannot_read", p)
  }
}

const isIn = (p: string, folder: string): boolean => p === folder || p.startsWith(folder.endsWith("/") ? folder : `${folder}/`)

/** Where `p` really lies: the deepest folder above it that is there, every link followed, and the rest as it is said. */
async function reallyAt(disk: Disk, p: string): Promise<string> {
  let cur = p
  const rest: string[] = []
  for (;;) {
    try {
      return path.join(await disk.realpath(cur), ...rest)
    } catch (e) {
      const up = path.dirname(cur)
      if (errnoOf(e) !== "ENOENT" || up === cur) throw new Refused("cannot_read", cur)
      rest.unshift(path.basename(cur))
      cur = up
    }
  }
}

async function makeWithParents(disk: Disk, root: string): Promise<void> {
  const missing: string[] = []
  let cur = root
  for (;;) {
    const st = await look(disk, cur)
    // Above the state folder a link is the person's own arrangement; where it leads is looked at by `notIn`.
    if (st && !st.isDirectory() && !st.isSymbolicLink()) throw new Refused("not_a_folder", cur)
    if (st || path.dirname(cur) === cur) break
    missing.unshift(cur)
    cur = path.dirname(cur)
  }
  for (const m of missing) {
    try {
      await disk.mkdir(m, 0o700)
      await disk.chmod(m, 0o700)
      await disk.syncDir(path.dirname(m))
    } catch (e) {
      if (errnoOf(e) !== "EEXIST") throw new Refused("cannot_create", m)
    }
  }
}

/** The folders of ours that are there, relative, those of the accounts among them. A link or a file in the place of one is refused when it is used. */
async function* foldersThere(disk: Disk, root: string): AsyncGenerator<[string, DiskStat]> {
  const queue = [...OUR_FOLDERS]
  for (let rel = queue.shift(); rel !== undefined; rel = queue.shift()) {
    const st = await look(disk, path.join(root, rel))
    if (!st?.isDirectory()) continue
    yield [rel, st]
    // agent-folders/<agent>/<account>: below that everything is the agent's.
    if (rel === "agent-folders" || (rel.startsWith("agent-folders/") && rel.split("/").length === 2)) {
      for (const n of (await disk.readdir(path.join(root, rel)).catch(() => [] as string[])).sort()) queue.push(`${rel}/${n}`)
    }
  }
}

async function* privateFilesThere(disk: Disk, root: string): AsyncGenerator<[string, DiskStat]> {
  for (const dir of PRIVATE_IN) {
    const at = path.join(root, dir)
    const d = await look(disk, at)
    if (!d?.isDirectory()) continue
    let names: string[]
    try {
      names = (await disk.readdir(at)).sort()
    } catch {
      throw new Refused("cannot_read", at)
    }
    for (const n of names) {
      const rel = dir ? `${dir}/${n}` : n
      const st = await look(disk, path.join(root, rel))
      if (st?.isFile() && !PUBLIC_FILES.has(rel)) yield [rel, st]
    }
  }
}

/** `notIn`: folders of an older program, in none of which the state folder may lie. The one piece that knows them hands them in. */
export async function checkStateFolder(root: string, disk: Disk, notIn: readonly string[] = []): Promise<StateCheck> {
  const notices: OwnerNotice[] = []
  const uid = disk.uid()
  const tighten = async (rel: string, st: DiskStat, to: number): Promise<void> => {
    try {
      await disk.chmod(path.join(root, rel), to)
    } catch {
      throw new Refused("cannot_read", path.join(root, rel))
    }
    notices.push({ kind: "permissions_tightened", file: rel || "(state folder)", from: st.mode & 0o777, to })
  }
  try {
    if (!path.isAbsolute(root)) throw new Refused("not_absolute", root)
    root = path.normalize(root)
    let s = await look(disk, root)
    if (s?.isSymbolicLink()) throw new Refused("link", root)
    if (notIn.length > 0) {
      const real = await reallyAt(disk, root)
      for (const old of notIn) if (isIn(root, old) || isIn(real, await reallyAt(disk, old))) throw new Refused("older_program", root)
    }
    const created = s === null
    if (!s) {
      await makeWithParents(disk, root)
      s = await look(disk, root)
      if (!s) throw new Refused("cannot_create", root)
    }
    if (s.isSymbolicLink()) throw new Refused("link", root)
    if (!s.isDirectory()) throw new Refused("not_a_folder", root)
    if (s.uid !== uid) throw new Refused("not_owner", root)
    if (s.mode & 0o022) throw new Refused("writable_by_others", root)
    if ((s.mode & 0o777) !== 0o700) await tighten("", s, 0o700)

    for await (const [rel, st] of foldersThere(disk, root)) {
      if (st.uid !== uid) throw new Refused("not_owner", path.join(root, rel))
      const isAccount = rel.startsWith("agent-folders/") && rel.split("/").length === 3
      // An account's folder is the agent's to fill: wider rights are put right and said (STORAGE §2.9), not refused.
      if (st.mode & 0o022 && !isAccount) throw new Refused("writable_by_others", path.join(root, rel))
      if (st.mode & 0o077 & ~folderMode(rel)) await tighten(rel, st, folderMode(rel))
    }
    for await (const [rel, st] of privateFilesThere(disk, root)) {
      if (st.uid !== uid) throw new Refused("not_owner", path.join(root, rel))
      if (st.mode & 0o077) await tighten(rel, st, 0o600)
    }
    return { ok: true, notices, created }
  } catch (e) {
    if (!(e instanceof Refused)) throw e
    return { ok: false, why: e.why, path: e.path, says: says(e.why, e.path) }
  }
}

