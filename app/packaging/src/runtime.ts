/**
 * The AppImage runtime: one version with its fingerprints, in `runtime.json`.
 *
 *     node src/runtime.ts pin <version>                  asks its makers' releases and writes version and fingerprints down; look at the change
 *     node src/runtime.ts fetch <processor> <folder>     fetches it and checks it; prints where it lies
 *
 * Needs a network. Its licence text goes to the notices: `by-hand/appimage-runtime.json` there says what is wanted.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Processor } from "./elf.ts"
import { sumOf } from "./files.ts"
import { EXIT, RUNTIME_BYTES, RUNTIME_FETCH_MS } from "./numbers.ts"

export interface RuntimeNamed { version: string; sums: Partial<Record<Processor, string>> }

const FILE = fileURLToPath(new URL("../runtime.json", import.meta.url))
const FROM = "https://github.com/AppImage/type2-runtime/releases/download"
/** Its makers' words for the processors. */
const THEIRS = { arm64: "aarch64", x86_64: "x86_64" } as const

export const readRuntime = (): RuntimeNamed => JSON.parse(readFileSync(FILE, "utf8")) as RuntimeNamed
export const runtimeName = (processor: Processor): string => `runtime-${THEIRS[processor]}`

export async function get(version: string, processor: Processor, from = FROM): Promise<Buffer> {
  // "continuous" is another file every week, and a release is made of the same things twice.
  if (!/^\d[\w.-]*$/.test(version)) throw new Error(`"${version}" is no version that stays the same`)
  const address = `${from}/${version}/${runtimeName(processor)}`
  const answer = await fetch(address, { signal: AbortSignal.timeout(RUNTIME_FETCH_MS) })
  if (!answer.ok) throw new Error(`${address}: ${answer.status}`)
  const bytes = Buffer.from(await answer.arrayBuffer())
  if (bytes.length > RUNTIME_BYTES || bytes.toString("latin1", 8, 11) !== "AI\x02") throw new Error(`${address} isn't an AppImage runtime`)
  return bytes
}

export async function pin(version: string, from = FROM, file = FILE): Promise<RuntimeNamed> {
  const named: RuntimeNamed = { version, sums: {} }
  for (const p of ["arm64", "x86_64"] as const) named.sums[p] = sumOf(await get(version, p, from))
  writeFileSync(file, `${JSON.stringify(named, null, 2)}\n`)
  return named
}

export async function fetchRuntime(processor: Processor, folder: string, from = FROM, named = readRuntime()): Promise<string> {
  if (named.version === "") throw new Error("runtime.json names no version yet: node src/runtime.ts pin <version>")
  const bytes = await get(named.version, processor, from)
  if (sumOf(bytes) !== named.sums[processor]) throw new Error(`${runtimeName(processor)} isn't the file that runtime.json names. Nothing was kept.`)
  mkdirSync(folder, { recursive: true })
  const at = join(folder, runtimeName(processor))
  if (existsSync(at)) throw new Error(`${at} is there already`)
  writeFileSync(at, bytes, { mode: 0o755 })
  return at
}

if (import.meta.main) {
  const [task, first = "", second = ""] = process.argv.slice(2)
  try {
    if (task === "pin" && first) console.log(JSON.stringify(await pin(first)))
    else if (task === "fetch" && (first === "arm64" || first === "x86_64") && second) console.log(await fetchRuntime(first, second))
    else {
      console.error("node src/runtime.ts pin <version> | fetch arm64|x86_64 <folder>")
      process.exitCode = EXIT.usage
    }
  } catch (e) {
    console.error((e as Error).message)
    process.exitCode = EXIT.wrong
  }
}
