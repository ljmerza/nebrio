/**
 * Linux under Windows (WSL), and Windows' drives as they lie in it. A program found there is Windows', which this server can't drive, so whoever goes
 * through the search path passes these folders over. On every other computer `/mnt` is a folder like any: somebody's disk with somebody's programs.
 */
import { readFileSync } from "node:fs"

export function isUnderWindows(m: { platform: string; env: NodeJS.ProcessEnv; read(file: string): string | null }): boolean {
  if (m.platform !== "linux") return false
  return Boolean(m.env.WSL_DISTRO_NAME || m.env.WSL_INTEROP) || /microsoft|wsl/i.test(m.read("/proc/version") ?? "")
}

/** Of the computer this runs on. */
export function thisIsUnderWindows(): boolean {
  return isUnderWindows({
    platform: process.platform,
    env: process.env,
    read: (file) => {
      try {
        return readFileSync(file, "latin1")
      } catch {
        return null
      }
    },
  })
}

/** A drive is mounted under its letter (`/mnt/c`; Microsoft, "Advanced settings configuration in WSL", `automount`). Another name there is a disk of Linux'. */
export const liesOnDriveOfWindows = (folder: string): boolean => /^\/+mnt\/+[a-z](\/|$)/i.test(folder)
