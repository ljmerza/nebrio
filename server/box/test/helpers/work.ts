/** This part's folder. What a test writes goes where `test/place.ts` says, and is taken away again. */
import path from "node:path"
import { PLACE as SCRATCH } from "../../../../test/place.ts"

export const WORK = path.resolve(import.meta.dirname, "..", "..")
export { SCRATCH }
