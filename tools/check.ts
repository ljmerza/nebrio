/**
 * npm run check              the imports, the manifest, the lockfile, the version, the line ends, the reasons that are given (sources.ts), then the types
 * npm run check -- --whole   the same for a tree that should be finished: what isn't there yet counts as wrong too
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { judge } from "./rules.ts"
import { judgeSources } from "./sources.ts"
import { ignores, readTree, ROOT, serverTree } from "./tree.ts"

const { values } = parseArgs({ options: { whole: { type: "boolean", default: false } } })

const { problems, open: missing } = judge(serverTree())
// Reasons are given in the app, too: this one looks at everything.
const ignored = [".gitignore", "app/.gitignore"].map((f) => join(ROOT, f)).filter((f) => existsSync(f)).map((f) => readFileSync(f, "utf8"))
const { wrong: baseless, open: undocumented } = judgeSources(ROOT, readTree(ROOT, ignores(ignored.join("\n"))).files)
const open = [...missing, ...undocumented]
const wrong = [...problems, ...(values.whole ? open : []), ...baseless]
if (!values.whole) for (const line of open) console.log(`not yet: ${line}`)
for (const line of wrong) console.log(`wrong: ${line}`)

const tsc = join(ROOT, "node_modules", "typescript", "bin", "tsc")
let types = false
if (!existsSync(tsc)) console.log("wrong: the types weren't checked, since nothing is installed; run npm ci first")
else types = spawnSync(process.execPath, [tsc, "-p", ROOT], { stdio: "inherit" }).status === 0

const good = !wrong.length && types
console.log(good ? "The tree holds." : `The tree doesn't hold: ${wrong.length} of its rules broken, types ${types ? "right" : "wrong or not checked"}.`)
process.exitCode = good ? 0 : 1
