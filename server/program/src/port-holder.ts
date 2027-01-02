/**
 * Who listens on a port of this computer, as far as the system tells this user (PROTOCOL §11.10, for `nebrio doctor`): Linux's own lists say the user
 * of every listening port, and which process it is for one's own; on a Mac `lsof` says one's own only.
 */
import fs from "node:fs"
import path from "node:path"
import type { ServiceRun } from "./service.ts"

export interface HolderLook {
  platform: NodeJS.Platform
  run: ServiceRun
  uid?: number
  /** Where Linux shows its processes and ports, and its users. */
  proc?: string
  passwd?: string
}

const LISTENS = "0A"

/** For "… uses it": a program with its number, or somebody's; null: the system doesn't say. */
export async function whoHolds(port: number, o: HolderLook): Promise<string | null> {
  if (o.platform === "darwin") {
    const r = await o.run("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"])
    const pid = /^p(\d+)$/m.exec(r.out)?.[1]
    const name = /^c(.+)$/m.exec(r.out)?.[1]
    return pid === undefined ? null : program(name ?? "a program", Number(pid))
  }
  if (o.platform !== "linux") return null
  const proc = o.proc ?? "/proc"
  const hit = ["tcp", "tcp6"].flatMap((f) => readOr(path.join(proc, "net", f)).split("\n").slice(1)).map((l) => l.trim().split(/\s+/)).find((c) => c[3] === LISTENS && Number.parseInt(c[1]?.split(":").at(-1) ?? "", 16) === port)
  if (!hit) return null
  const uid = Number(hit[7])
  if (uid !== (o.uid ?? process.getuid?.())) {
    const user = readOr(o.passwd ?? "/etc/passwd").split("\n").map((l) => l.split(":")).find((c) => Number(c[2]) === uid && c.length > 2)?.[0]
    return `a program of ${user ? `the user ${user}` : `another user (${uid})`}`
  }
  const socket = `socket:[${hit[9]}]`
  for (const pid of list(proc).filter((n) => /^\d+$/.test(n))) {
    if (list(path.join(proc, pid, "fd")).some((fd) => linkOr(path.join(proc, pid, "fd", fd)) === socket)) return program(readOr(path.join(proc, pid, "comm")).trim() || "a program", Number(pid))
  }
  return "a program of yours"
}

const program = (name: string, pid: number): string => `${name} (process ${pid})`

function readOr(file: string): string {
  try {
    return fs.readFileSync(file, "utf8")
  } catch {
    return ""
  }
}
function list(dir: string): string[] {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}
function linkOr(p: string): string {
  try {
    return fs.readlinkSync(p)
  } catch {
    return ""
  }
}
