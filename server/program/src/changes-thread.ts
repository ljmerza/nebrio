/** Where a thread that compares files begins, with the program's one cleaner. */
import { changesThread } from "../../files/src/index.ts"
import * as textGuard from "./text-guard.ts"

changesThread(textGuard)
