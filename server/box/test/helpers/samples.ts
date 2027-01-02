/** The contract's own samples. */
import fs from "node:fs"
import { SAMPLES } from "../../../../test/contract.ts"

export function sample(name: string): any {
  return JSON.parse(fs.readFileSync(`${SAMPLES}${name}.json`, "utf8"))
}
