/**
 * Where the package tools of a session keep what they fetch: a folder of the session's own on this computer's
 * disk, beside its other files there. It counts for the same limit (watch.ts) and is gone with the session. The home
 * wouldn't do: it lies in memory and holds 512 MB, which a larger project fills. Nothing of the server's ever reads what is in it.
 */
import { remove } from "../../files/src/work/remove.ts"

/** Its name in the prepared home, and where it is inside. */
export const STORES = "stores"
export const storesIn = (home: string): string => `${home}/.stores`

/**
 * The tools' own variables for it. Yarn: the first one looks in the usual place for such things, the later ones under their own
 * folder; `YARN_CACHE_FOLDER` would also turn the later ones away from packages a project brings along.
 */
export function storesEnv(home: string): Record<string, string> {
  const at = storesIn(home)
  return {
    XDG_CACHE_HOME: `${at}/cache`, PIP_CACHE_DIR: `${at}/cache/pip`, UV_CACHE_DIR: `${at}/cache/uv`, CARGO_HOME: `${at}/cargo`,
    GOPATH: `${at}/go`, GOMODCACHE: `${at}/go/pkg/mod`, GOCACHE: `${at}/cache/go-build`, PNPM_HOME: `${at}/pnpm`, YARN_GLOBAL_FOLDER: `${at}/yarn`,
  }
}

/** Takes a run's folder away whatever its programs did to the rights, the names and the depth in it: Go, for one, makes folders nobody may write to. */
export function removeAll(dir: string): void {
  const r = remove(dir)
  if (r.r === "left") throw new Error("a folder couldn't be taken away")
}
