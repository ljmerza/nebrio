import { wholeFor as bare } from "../../../upkeep/test/whole-kit.ts"
import { realWriters } from "./setup-kit.ts"

export * from "../../../upkeep/test/whole-kit.ts"

export const wholeFor: typeof bare = (t, o = {}) => bare(t, { make: realWriters, ...o })
