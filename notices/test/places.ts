/** Where the things lie that these tests look at: in the tree around this folder. */
import { join } from "node:path"
import { WORK } from "./rig.ts"

export const TREE = join(WORK, "..")
export const APP = join(TREE, "app")
export const CONTRACT = join(TREE, "contract")

/** The apps as Gradle built them, in the app's own folder: `test.sh` builds them first and says so. It takes minutes, so `npm test` alone does without. */
export const built = { timeout: 180_000, skip: process.env.NEBRIO_BUILT ? false : "the apps aren't built; sh notices/test.sh builds them" }
