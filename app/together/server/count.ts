/**
 * Counts what went over the wire in the last run of the bed: every message of the contract, in each direction it has, against `wire.ts`'s files.
 * Names what didn't pass, and ends with 1 if there is any that `CANT_PASS` doesn't give a reason for (or a reason that is no longer true).
 *
 *   node server/count.ts <the folder with the wire's files> [<file for the list>]
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { registry } from "../../../test/contract.ts"

/** What can't pass on this bed, and why. */
const CANT_PASS: Record<string, string> = {}

const folder = process.argv[2]!
const seen = new Map<string, Set<string>>()
const faults: string[] = []
for (const f of readdirSync(folder).filter((x) => x.endsWith(".jsonl"))) {
  for (const l of readFileSync(join(folder, f), "utf8").split("\n").filter(Boolean)) {
    const o = JSON.parse(l) as { way?: string; name?: string; fault?: string; says?: string }
    if (o.fault) faults.push(`${o.fault}: ${o.says}`)
    else (seen.get(o.name!) ?? seen.set(o.name!, new Set()).get(o.name!)!).add(o.way!)
  }
}
/** Each message with the direction it has to have gone. */
const wanted: [string, string][] = Object.entries(registry).flatMap(([name, e]): [string, string][] => {
  if (e.kind === "request") return [[`${name}.request`, "to_server"], [`${name}.answer`, "to_app"]]
  if (e.kind === "cli") return [[name, name === "release.manifest" ? "fetched" : "printed"]]
  if (e.kind === "http") return [[name, name.endsWith(".request") ? "to_server" : "to_app"]]
  if (e.kind === "event") return [[name, "to_app"]]
  if (name === "hello" || name === "tick") return [[name, "to_server"]]
  return [[name, "either"]]
})
// Bodies that are no JSON: files up and down, a private picture, the two sockets' own bytes.
for (const n of ["PUT /v1/uploads/…", "GET /v1/files/content", "GET /v1/app.apk", "GET /v1/view/…"]) wanted.push([n, "to_server"])
// Sound to the recogniser is the only thing that goes as bytes over a socket (PROTOCOL §11.6).
wanted.push(["bytes", "to_server"])

const passed = wanted.filter(([n, way]) => { const w = seen.get(n); return w && (way === "either" || w.has(way)) })
const missing = wanted.filter((x) => !passed.includes(x))
const named = (x: [string, string]): string => (x[1] === "either" ? x[0] : `${x[0]} (${x[1]})`)
const without = missing.filter(([n]) => !(n in CANT_PASS))
const stale = Object.keys(CANT_PASS).filter((n) => !missing.some(([m]) => m === n))
const refusals = [...seen.keys()].filter((n) => n.startsWith("refused ")).map((n) => n.slice(8)).sort()
const says = [
  `${passed.length} of the contract's ${wanted.length} messages, each in the direction it has, went over the wire.`,
  ...(missing.length ? ["Not passed:", ...missing.map((x) => `  ${named(x)}${CANT_PASS[x[0]] ? `: ${CANT_PASS[x[0]]}` : ""}`)] : []),
  ...(stale.length ? ["Said not to pass here, and did:", ...stale.map((n) => `  ${n}`)] : []),
  ...(faults.length ? ["Against the contract:", ...faults.map((f) => `  ${f}`)] : []),
  `Refused with: ${refusals.join(", ")}.`,
].join("\n")
console.log(says)
if (process.argv[3]) writeFileSync(process.argv[3], `${says}\n`)
process.exitCode = without.length || stale.length || faults.length ? 1 : 0
