/** Where a thread that looks at changes begins in the tests: with their stand-in of the cleaner. */
import { changesThread } from "../../src/changes/worker.ts"
import * as guard from "./guard.ts"

changesThread(guard)
