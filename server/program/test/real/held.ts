/**
 * Which berths of terminals run for a state folder, for `tools/try-real.ts`: their process numbers as one line of JSON. Each is asked over its own
 * socket, so it needs no server. By nothing else can one be told: it shows neither its folder nor its terminal among the processes.
 *
 * Its one argument is the state folder; it has to get the environment the server had, since that says where the sockets lie.
 */
import { berthsFolder, listHeld } from "../../../terminals/src/index.ts"

process.stdout.write(`${JSON.stringify((await listHeld(berthsFolder(process.argv[2]!))).map((h) => h.berthPid))}\n`)
