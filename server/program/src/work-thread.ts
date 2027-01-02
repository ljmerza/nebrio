/** Where a thread that works on copies and repositories begins, with the program's one cleaner. */
import { workThread } from "../../files/src/index.ts"
import * as textGuard from "./text-guard.ts"

workThread(textGuard)
