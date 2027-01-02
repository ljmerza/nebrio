/**
 * How much memory there is, and what a session's programs take (DESIGN §10.34). Read from the kernel's own files; where Docker has a machine of its
 * own those aren't this computer's, and what counts is what the counter beside a session reads in there. Nothing is guessed: what can't be read is null.
 */
import fs from "node:fs"
import path from "node:path"

export interface MemoryHere {
  totalBytes: number
  /** What a new program could have without swapping. */
  freeBytes: number
}
export function memoryHere(file = "/proc/meminfo"): MemoryHere | null {
  try {
    const text = fs.readFileSync(file, "utf8")
    const kb = (name: string): number => Number(new RegExp(`^${name}:\\s+(\\d+) kB$`, "m").exec(text)![1])
    return { totalBytes: kb("MemTotal") * 1024, freeBytes: kb("MemAvailable") * 1024 }
  } catch {
    return null
  }
}

/** One of a session's programs: its name as the kernel has it, and what it holds in memory. */
export interface Program {
  pid: number
  name: string
  bytes: number
}
/** What the kernel's group of a container says. */
export interface GroupMemory {
  /** Without what is only kept because nobody else needs the room. */
  usedBytes: number
  /** How many of its programs were ended for want of memory. */
  stopped: number
  programs: Program[]
}
/** Far more than a session has programs. */
const PROGRAMS_MOST = 2000

/** The group a container's first program is in. Null: there is none here, or it can't be read (Docker's own machine; the older groups of the kernel). */
export function groupMemory(pid: number, root = { proc: "/proc", groups: "/sys/fs/cgroup" }): GroupMemory | null {
  try {
    const own = /^0::(\/.*)$/m.exec(fs.readFileSync(path.join(root.proc, String(pid), "cgroup"), "utf8"))?.[1]
    if (own === undefined || own === "/" || own.split("/").includes("..")) return null
    const at = path.join(root.groups, own)
    const field = (file: string, name: string): number => Number(new RegExp(`^${name} (\\d+)$`, "m").exec(fs.readFileSync(path.join(at, file), "utf8"))![1])
    const current = Number(fs.readFileSync(path.join(at, "memory.current"), "utf8"))
    const programs = fs.readFileSync(path.join(at, "cgroup.procs"), "utf8").split("\n").filter(Boolean).slice(0, PROGRAMS_MOST).flatMap((p): Program[] => {
      try {
        const name = fs.readFileSync(path.join(root.proc, p, "comm"), "utf8").trimEnd()
        // In kB, not in pages: a page is 4 kB on most computers, and 16 or 64 kB on some with an ARM processor.
        const kb = /^VmRSS:\s+(\d+) kB$/m.exec(fs.readFileSync(path.join(root.proc, p, "status"), "utf8"))?.[1]
        return kb === undefined ? [] : [{ pid: Number(p), name, bytes: Number(kb) * 1024 }]
      } catch {
        return []
      }
    })
    return { usedBytes: Math.max(0, current - field("memory.stat", "inactive_file")), stopped: field("memory.events", "oom_kill"), programs }
  } catch {
    return null
  }
}

export interface Stops {
  times: number
  /** The last one's name; undefined: which it was isn't known. */
  program: string | undefined
}
/** What one session's group said before, so that a program that was ended for want of memory gets its name: the kernel's count has none. */
export class MemoryOf {
  #was: GroupMemory | null = null
  used: number | undefined

  /** The programs stopped since the last look; null: none. */
  look(now: GroupMemory | null): Stops | null {
    if (!now) return null
    const was = this.#was
    this.#was = now
    this.used = now.usedBytes
    if (!was || now.stopped <= was.stopped) return null
    const there = new Set(now.programs.map((p) => p.pid))
    // The kernel takes the one that holds the most.
    const gone = was.programs.filter((p) => !there.has(p.pid)).sort((a, b) => b.bytes - a.bytes)[0]
    return { times: now.stopped - was.stopped, program: gone?.name }
  }
}

/** Beside its name Docker's number says whether it runs in a machine of its own: that has another memory than this computer, by more than a kernel keeps for itself. */
const OWN_MACHINE_SHARE = 0.9
export function isOwnMachine(docker: { memTotal: number | undefined; system: string | undefined }, here: number): boolean {
  if (docker.system !== undefined && /Docker Desktop/i.test(docker.system)) return true
  return docker.memTotal !== undefined && docker.memTotal > 0 && (docker.memTotal < here * OWN_MACHINE_SHARE || docker.memTotal * OWN_MACHINE_SHARE > here)
}
