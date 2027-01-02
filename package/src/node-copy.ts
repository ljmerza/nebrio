/**
 * The Node that a package brings: one version, named with its published fingerprints in `node.json`, so that a release holds exactly what somebody saw.
 *
 *   node src/node-copy.ts pin [<folder at nodejs.org/dist>]     writes node.json anew; without a word, the newest of Node 24
 *   node src/node-copy.ts fetch <linux-x64|…> --out <folder>    fetches the one named there and compares it
 */
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { EXIT, NODE_BYTES, NODE_FETCH_MS, NODE_LIST_BYTES, NODE_OLDEST } from "./numbers.ts"

export const NODE_FILE = fileURLToPath(new URL("../node.json", import.meta.url))
const MAKER = "https://nodejs.org/dist"
/** As Node's makers name them. */
export const SYSTEMS = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"] as const
export type NodeSystem = (typeof SYSTEMS)[number]

export interface NodeNamed { version: string; sums: Partial<Record<NodeSystem, string>> }

export const readNamed = (file = NODE_FILE): NodeNamed => JSON.parse(readFileSync(file, "utf8")) as NodeNamed
export const archiveName = (version: string, system: NodeSystem): string => `node-v${version}-${system}.tar.gz`
export const sumOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex")

async function get(address: string, most: number): Promise<Buffer> {
  const r = await fetch(address, { redirect: "error", signal: AbortSignal.timeout(NODE_FETCH_MS) })
  if (!r.ok || !r.body) throw new Error(`${address} answered ${r.status}`)
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of r.body) {
    size += part.length
    if (size > most) throw new Error(`${address} is larger than it can be`)
    parts.push(part)
  }
  return Buffer.concat(parts)
}

/** Reads the list of fingerprints that Node's makers publish beside a version. */
export function readList(text: string): NodeNamed {
  const lines = [...text.matchAll(/^([0-9a-f]{64}) {2}node-v(\d+\.\d+\.\d+)-([a-z]+-[a-z0-9]+)\.tar\.gz$/gm)]
  const version = lines[0]?.[2] ?? ""
  const sums = Object.fromEntries(SYSTEMS.map((s) => [s, lines.find((l) => l[3] === s && l[2] === version)?.[1]]))
  if (Object.values(sums).includes(undefined)) throw new Error("the list doesn't name an archive for each system")
  if (Number(version.split(".")[0]) !== NODE_OLDEST) throw new Error(`the list is of Node ${version}, and Nebrio brings ${NODE_OLDEST}`)
  return { version, sums }
}

export async function pin(folder = `latest-v${NODE_OLDEST}.x`, from = MAKER, file = NODE_FILE): Promise<NodeNamed> {
  const named = readList((await get(`${from}/${folder}/SHASUMS256.txt`, NODE_LIST_BYTES)).toString("utf8"))
  writeFileSync(file, `${JSON.stringify(named, null, 2)}\n`)
  return named
}

export async function fetchNode(system: NodeSystem, out: string, from = MAKER, named = readNamed()): Promise<string> {
  const sum = named.sums[system]
  if (!named.version || !sum) throw new Error("node.json names no Node yet; run: node src/node-copy.ts pin")
  const name = archiveName(named.version, system)
  const bytes = await get(`${from}/v${named.version}/${name}`, NODE_BYTES)
  if (sumOf(bytes) !== sum) throw new Error(`${name}: node.json names the fingerprint ${sum}, and the file that arrived has ${sumOf(bytes)}. Nothing of it was kept. What its makers name stands in ${from}/v${named.version}/SHASUMS256.txt`)
  mkdirSync(out, { recursive: true })
  const at = join(out, name)
  writeFileSync(`${at}.part`, bytes)
  renameSync(`${at}.part`, at)
  return at
}

async function main(args: string[]): Promise<number> {
  const { values, positionals: [task, what] } = parseArgs({ args, options: { out: { type: "string" } }, allowPositionals: true })
  if (task === "pin") console.log(`node.json names Node ${(await pin(what)).version} now. Look at the change before it goes in.`)
  else if (task === "fetch" && values.out && SYSTEMS.includes(what as NodeSystem)) console.log(await fetchNode(what as NodeSystem, values.out))
  else {
    console.error(`node src/node-copy.ts pin [<folder>] | fetch <${SYSTEMS.join("|")}> --out <folder>`)
    return EXIT.usage
  }
  return EXIT.well
}

if (import.meta.main)
  process.exitCode = await main(process.argv.slice(2)).catch((e: Error) => {
    console.error(e.message)
    return EXIT.wrong
  })
