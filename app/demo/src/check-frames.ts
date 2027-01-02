/**
 * node check-frames.ts <the contract> <a folder to work in> <a folder of the demo's frames>…
 *
 * Holds what the demo's made-up computers said, and what the apps asked them, to the contract: each frame becomes one more sample beside
 * the contract's own, in a copy, and the contract's own `check.ts` judges them all. Ends with its exit code.
 */
import { copyFileSync, cpSync, mkdirSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { spawnSync } from "node:child_process"

const [contract, copy, ...frames] = process.argv.slice(2)
rmSync(copy, { recursive: true, force: true })
mkdirSync(copy, { recursive: true })
// The whole of it, its documents too: `check.ts` holds the order of the words to PROTOCOL.md.
cpSync(contract, copy, { recursive: true })
let count = 0
for (const folder of frames)
  for (const file of readdirSync(folder)) {
    if (!/~demo-[a-z]+-\d+\.json$/.test(file)) throw new Error(`${file} isn't named as a frame of the demo's`)
    copyFileSync(join(folder, file), join(copy, "fixtures", file))
    count++
  }
if (count === 0) throw new Error("no frame of the demo's to look at")
const judged = spawnSync(process.execPath, [join(copy, "check.ts")], { stdio: "inherit" })
console.log(`${count} frames of the demo's were among them`)
process.exit(judged.status ?? 1)
