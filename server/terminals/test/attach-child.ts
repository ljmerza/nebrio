/** `nebrio attach <id>` as the program does it, for the tests: node test/attach-child.ts <berths folder> <id> */
import { attachHeld } from "../src/index.ts"

const [dir, id] = process.argv.slice(2) as [string, string]
attachHeld(dir, id).then((code) => process.exit(code))
