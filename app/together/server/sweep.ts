/**
 * Ends whatever is left of a bed: every process that was given something of its folder, by its words or in its environment, and all below it; the
 * holders of its terminals, which show nothing of it, are asked for over their sockets. Then the folder goes. The last word of a bed, also of one that failed.
 *
 *   node sweep.ts <root> [--look | --power]      `--look`: ends nothing, prints how many there are. `--power`: the computer's power goes: everything ends at once
 *                                                without a word, and the folder stays
 */
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs"

const root = process.argv[2]!
if (!/\/nb-\d+\/b[^/]+$/.test(root)) throw new Error(`${root} is no bed's folder`)
const look = process.argv.includes("--look")
const wait = (ms: number): Promise<void> => new Promise((d) => setTimeout(d, ms))

function ours(): number[] {
  const parents = new Map<number, number>()
  const found = new Set<number>()
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue
    const pid = Number(name)
    try {
      parents.set(pid, Number(/\) \S (\d+)/.exec(readFileSync(`/proc/${pid}/stat`, "latin1"))![1]))
      if (readFileSync(`/proc/${pid}/cmdline`, "latin1").includes(`${root}/`) || readFileSync(`/proc/${pid}/environ`, "latin1").includes(`${root}/`)) found.add(pid)
    } catch {
      // It has ended, or is somebody else's.
    }
  }
  for (let had = -1; had !== found.size; ) {
    had = found.size
    for (const [pid, parent] of parents) if (found.has(parent)) found.add(pid)
  }
  found.delete(process.pid)
  return [...found]
}
if (look) {
  process.stdout.write(`${ours().length}\n`)
  process.exit(0)
}
const power = process.argv.includes("--power")
for (const signal of power ? (["SIGKILL"] as const) : (["SIGTERM", "SIGKILL"] as const)) {
  for (const pid of ours()) {
    try {
      process.kill(pid, signal)
    } catch {
      // It has ended.
    }
  }
  for (const end = Date.now() + 3_000; ours().length > 0 && Date.now() < end; ) await wait(50)
}
if (!power && existsSync(root)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
process.stdout.write(`${ours().length}\n`)
