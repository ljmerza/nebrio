/**
 * Stands in for the server's own commands with `--json` (PROTOCOL §10): prints samples of `cli.…`, one line each. Run as
 * `node commands.ts <sample>…`; it ends with the exit code that the last record with one names
 * (a refusal's, a session's end, `doctor`'s), as the command does, else with 0.
 */
import { writeMessage } from "../contract.ts"
import { Player } from "../fixtures/player.ts"

if (import.meta.main) {
  const player = new Player()
  for (const id of process.argv.slice(2)) {
    const sample = player.sample(id)
    if (sample.kind !== "cli") throw new Error("only the server's own commands print")
    const value = JSON.parse(sample.text)
    process.stdout.write((sample.unknown ? JSON.stringify(value) : writeMessage(sample.name, value)) + "\n")
    if (typeof value.exitCode === "number") process.exitCode = value.exitCode
  }
}
