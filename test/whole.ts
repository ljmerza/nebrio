/** For the stand-ins, which run as programs of their own: nothing here looks at where a test makes its folders. */
import { renameSync, writeFileSync } from "node:fs"

/** Writes a file that another program may be reading: beside it first and then under its name, so that nobody finds half of it. */
export function writeWhole(path: string, text: string, mode?: number): void {
  const beside = `${path}.${process.pid}.new`
  writeFileSync(beside, text, mode === undefined ? {} : { mode })
  renameSync(beside, path)
}
