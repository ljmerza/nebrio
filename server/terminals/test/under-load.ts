/**
 * The suite with the computer busy. Not a test file of its own (its name doesn't end in .test.ts).
 *
 *   node test/under-load.ts [runs=5] [busy=<cores>] [parallel=1] [files…]
 *
 * Keeps `busy` processes spinning on the processor, then runs `node --test` over the files (every test file by default) `runs` times,
 * `parallel` of them at once, each with a time limit, so a hang shows as a hang and not as a wait. It reports each run, the failing tests
 * by name (the whole output of a run that didn't pass goes in scratch/under-load/), and any berth or made-up agent left running afterwards. The exit code is 0 only when every run passed and nothing was left.
 */
import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORK = path.resolve(HERE, "..")
const LIMIT_MS = 6 * 60_000
/** The whole output of each run that didn't pass. */
const LOGS = path.join(WORK, "..", "..", "scratch", "under-load")

if (process.argv[2] === "--spin") {
  for (;;) Math.sqrt(Math.random())
}

const [runsArg, busyArg, parArg, ...files] = process.argv.slice(2)
const runs = Number(runsArg ?? 5)
const busy = Number(busyArg ?? os.availableParallelism())
const parallel = Math.max(1, Number(parArg ?? 1))
const targets = files.length ? files : ["test/**/*.test.ts"]

const spinners: ChildProcess[] = []
for (let i = 0; i < busy; i++) spinners.push(spawn(process.execPath, [fileURLToPath(import.meta.url), "--spin"], { stdio: "ignore" }))
const stopSpinners = (): void => {
  for (const s of spinners) s.kill("SIGKILL")
}
process.on("exit", stopSpinners)

function once(n: number): Promise<{ n: number; code: number | null; ms: number; failed: string[]; summary: string; out: string }> {
  const started = Date.now()
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT"))
  const child = spawn(process.execPath, ["--test", ...targets], { cwd: WORK, env, stdio: ["ignore", "pipe", "pipe"] })
  let out = ""
  child.stdout!.on("data", (d) => (out += d))
  child.stderr!.on("data", (d) => (out += d))
  return new Promise((resolve) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), LIMIT_MS)
    child.once("exit", (code) => {
      clearTimeout(timer)
      const tail = out.slice(out.lastIndexOf("✖ failing tests:"))
      const failed = out.includes("✖ failing tests:")
        ? [...tail.matchAll(/^✖ (.+?) \(\d[^\n]*\n\s*([^\n]*)/gm)].map((m) => `${m[1]!}\n    ${m[2]!.trim().slice(0, 200)}`)
        : []
      const summary = ["pass", "fail", "cancelled"].map((k) => new RegExp(`^ℹ ${k} (\\d+)`, "m").exec(out)?.[0] ?? "").join(", ")
      resolve({ n, code, ms: Date.now() - started, failed: [...new Set(failed)], summary, out })
    })
  })
}

/** Berths (process title `nebrio-berth`) and made-up agents still running. */
function leftRunning(): string[] {
  const left: string[] = []
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue
    try {
      const cmd = fs.readFileSync(`/proc/${name}/cmdline`, "utf8").replaceAll("\0", " ").trim()
      if (cmd === "nebrio-berth" || /fake-agent\.ts/.test(cmd)) left.push(`${name} ${cmd}`)
    } catch {
      /* gone */
    }
  }
  return left
}

let bad = 0
let next = 1
const lines: string[] = []
async function worker(): Promise<void> {
  while (next <= runs) {
    const r = await once(next++)
    const ok = r.code === 0
    if (!ok) {
      bad++
      fs.mkdirSync(LOGS, { recursive: true })
      fs.writeFileSync(path.join(LOGS, `run-${r.n}.log`), r.out)
    }
    const line = `run ${r.n}: ${r.code === null ? "HUNG (killed)" : ok ? "passed" : `failed (exit ${r.code})`} in ${Math.round(r.ms / 1000)} s; ${r.summary}${r.failed.length ? `\n  failing: ${r.failed.join("\n  failing: ")}` : ""}`
    lines.push(line)
    process.stdout.write(line + "\n")
  }
}
process.stdout.write(`${runs} runs of ${targets.join(" ")}, ${parallel} at a time, with ${busy} busy processes on ${os.availableParallelism()} cores\n`)
await Promise.all(Array.from({ length: parallel }, () => worker()))
stopSpinners()
await new Promise((r) => setTimeout(r, 2_000))
const left = leftRunning()
process.stdout.write(`${runs - bad}/${runs} passed; left running: ${left.length ? "\n  " + left.join("\n  ") : "nothing"}\n`)
process.exit(bad === 0 && left.length === 0 ? 0 : 1)
