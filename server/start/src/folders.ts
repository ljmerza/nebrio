/**
 * Which folder a session may start in, and which folder's trust question may be answered from the app (VS-12, PROTOCOL §6.3). What is closed is the
 * files' judge's to say; here stands only what a start adds to it.
 */
import fs from "node:fs/promises"
import path from "node:path"
import type { StartFolders } from "./ports.ts"
import type { WontOpen } from "../../codec/src/index.ts"
import { wordFor } from "../../files/src/index.ts"

/** `inner` is `outer` or lies in it, by path. Without case: what is the same on one disk is taken for the same on all. */
export function within(inner: string, outer: string): boolean {
  const a = path.resolve(inner).toLowerCase()
  const b = path.resolve(outer).toLowerCase()
  return a === b || a.startsWith(b.endsWith("/") ? b : `${b}/`)
}

const real = (p: string): Promise<string> => fs.realpath(p).catch(() => path.resolve(p))

export type StartFolder = { ok: true; folder: string } | { ok: false; why: "gone" | "not_full" } | { ok: false; why: "closed"; file: WontOpen }

/** Whether a session may start in `folder`; `folder`: where it really leads. */
export async function judgeStartFolder(folder: string, judge: StartFolders): Promise<StartFolder> {
  if (!path.isAbsolute(folder) || folder.includes("\0")) return { ok: false, why: "not_full" }
  const v = await judge.verdict(folder, "session_folder")
  if (!v.open) return v.why === "gone" ? { ok: false, why: "gone" } : { ok: false, why: "closed", file: { why: wordFor(v.why), ...(v.allowIn ? { allowIn: v.allowIn } : {}) } }
  const is = await fs.stat(v.real).catch(() => null)
  if (!is) return { ok: false, why: "gone" }
  if (!is.isDirectory()) return { ok: false, why: "closed", file: { why: wordFor("not_folder") } }
  const may = await fs.access(v.real, fs.constants.R_OK | fs.constants.X_OK).then(() => true, () => false)
  return may ? { ok: true, folder: v.real } : { ok: false, why: "closed", file: { why: wordFor("no_permission") } }
}

/** `reaches`: its yes would reach over a whole repository around the folder, so it is shown in the app and given at the computer. */
export type TrustNo = "home" | "keys" | "reaches"

/** Why the agent's question about `folder` isn't answered from the app; null: it may be. `whole`: the repository the agent itself names. */
export async function trustRefused(folder: string, home: string, judge: StartFolders, whole?: string): Promise<TrustNo | null> {
  const where = await real(folder)
  if (within(await real(home), where)) return "home"
  for (const c of judge.closedPlaces()) if (within(where, c)) return "keys"
  if (await holdsKeys(where, judge)) return "keys"
  const larger = (await largerRepository(where)) !== undefined || (whole !== undefined && (await real(whole)) !== where)
  return larger ? "reaches" : null
}

/**
 * Whether private keys lie right in the folder. A project with an `.env` is an ordinary project, so not every secret name counts: of the names on
 * the judge's list only a private key stays closed as a sample too, and that is how the two are told apart.
 */
export async function holdsKeys(folder: string, judge: StartFolders): Promise<boolean> {
  const names = await fs.readdir(folder).catch(() => [])
  return names.some((n) => {
    const itself = judge.judgeReal(path.join(folder, n), "view")
    if (itself.open) return false
    if (itself.why === "private_place") return true
    const asSample = judge.judgeReal(path.join(folder, `${n}.sample`), "view")
    return itself.why === "telling_name" && !asSample.open && asSample.why === "telling_name"
  })
}

/** The top of a repository that begins above this folder; undefined: it is a repository's own top, or in none. */
export async function largerRepository(folder: string): Promise<string | undefined> {
  const has = (dir: string): Promise<boolean> => fs.lstat(path.join(dir, ".git")).then(() => true, () => false)
  if (await has(folder)) return undefined
  for (let dir = path.dirname(folder); ; dir = path.dirname(dir)) {
    if (await has(dir)) return dir
    if (path.dirname(dir) === dir) return undefined
  }
}
