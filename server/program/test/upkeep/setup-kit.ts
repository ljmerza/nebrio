/** The kit of `server/upkeep` with the real writers of `server/codex` joined on, as the server has them. */
import { setupWriting } from "../../src/setup-writing.ts"
import { setupFor as bare, type MakeWith } from "../../../upkeep/test/setup-kit.ts"

export * from "../../../upkeep/test/setup-kit.ts"

export const realWriters: MakeWith = (codex, hidden) => setupWriting({ codex, ...(hidden !== undefined ? { hidden } : {}) })
export const setupFor: typeof bare = (t, o = {}) => bare(t, { make: realWriters, ...o })
