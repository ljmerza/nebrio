/**
 * What the shell line runs: what the server gives every start is put to this process's own words and environment (`shell-start.ts`), and then the
 * terminals' client, which reads both as it is loaded, does the rest. Ending without a word on descriptor 3 makes the shell start the agent plainly.
 */
import { startWith } from "./shell-start.ts"

const r = await startWith(process.argv, process.env, (says) => void process.stderr.write(says)).catch(() => null)
if (r === null) process.exit(1)
process.argv = r.argv
for (const [name, value] of Object.entries(r.env)) if (value !== undefined && process.env[name] !== value) process.env[name] = value
await import("../../terminals/src/shell/hold-main.ts")
