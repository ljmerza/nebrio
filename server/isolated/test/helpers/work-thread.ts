/** Where a thread that works on copies begins in these tests, with the conversations' own cleaner as the server has it. */
import { clean, mask, shortText } from "../../../conversations/src/guard.ts"
import { workThread } from "../../../files/src/work/worker.ts"

workThread({ clean: (text, as) => clean(text, as === "line"), mask: (text) => mask(text).text, shortText })
