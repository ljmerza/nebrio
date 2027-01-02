/** Where a thread that works on copies begins in the tests: with their stand-in of the cleaner. */
import { workThread } from "../../src/work/worker.ts"
import * as guard from "./guard.ts"

workThread(guard)
