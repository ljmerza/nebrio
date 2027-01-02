/**
 * The place the code is kept at, as `git`, `gh` and `glab` on this bed's computer: no git may run here, so each of the three is the tree's own stand-in
 * for it (`Forge`), started as a program by its path, as the server starts the real ones. What was pushed and opened stays in one file.
 *
 *   node forge.ts <its file> <git|gh|glab> <its words…>
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
const { Forge } = await import("../../../server/files/test/sealed/kit.ts")

const [file, tool, ...args] = process.argv.slice(2) as [string, string, ...string[]]
const forge: any = new Forge()
if (existsSync(file)) {
  const had = JSON.parse(readFileSync(file, "utf8"))
  for (const [k, v] of had.branches) forge.branches.set(k, v)
  forge.pulls.push(...had.pulls)
}
let input = ""
for await (const d of process.stdin) input += d
const r = await forge.run({ program: `/x/${tool}`, args, env: {}, folder: process.cwd(), input, ms: 0 })
writeFileSync(file, JSON.stringify({ branches: [...forge.branches], pulls: forge.pulls }))
process.stdout.write(r.out ?? "", () => process.stderr.write(r.err ?? "", () => process.exit(r.kind === "ended" ? r.code : 1)))
