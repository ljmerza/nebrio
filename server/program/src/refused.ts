/**
 * `cli.refused` (PROTOCOL §11.10): what a command with `--json` prints when it refuses, on one line: why, a sentence with what can be done, and the
 * exit code it ends with. The one place that makes it, so it always reads as one clean line and always goes through the contract's own writer.
 *
 * The contract gives most causes one exit code. Where a command's own row in the tables gives it another, the cause is `other`: the code is always the
 * one the command ends with, and `says` tells the rest.
 */
import { writeCli } from "../../codec/src/index.ts"
import type { RefusedLine } from "../../../contract/ts/cli.ts"
import { safeLine } from "./safe-line.ts"
import { EXIT } from "./numbers.ts"

export type RefusedCause = RefusedLine["cause"]

/** The contract's longest sentence of a refusal (`ts/cli.ts`). */
const SAYS_MAX = 500

/** PROTOCOL §11.10: the one exit code of each cause that has one. */
const CODE: Partial<Record<string, number>> = {
  answer_in_app: EXIT.off, from_an_agent: EXIT.notYours, internet_off: EXIT.off, line_full: EXIT.busy, needs_yes: EXIT.usage, no_memory: EXIT.busy,
  no_room: EXIT.busy, no_session: EXIT.notYours, not_shut: EXIT.notShut, not_your_ticket: EXIT.notYours, not_yours_to_choose: EXIT.off,
  places_taken: EXIT.busy, server_not_running: EXIT.noServer, ticket_lapsed: EXIT.busy, too_many: EXIT.busy, try_again: EXIT.busy,
  turned_off: EXIT.off, usage: EXIT.usage,
}

export function refusedLine(cause: RefusedCause | undefined, says: unknown, exitCode: number): string {
  const text = safeLine(typeof says === "string" && says.trim() !== "" ? says.trim() : "The server said no.")
  const o: RefusedLine = { cause: cause !== undefined && (CODE[cause] ?? exitCode) === exitCode ? cause : "other", says: text.length > SAYS_MAX ? `${text.slice(0, SAYS_MAX - 1)}…` : text, exitCode }
  return `${writeCli("cli.refused", o).trimEnd()}\n`
}
