/** What `nebrio … --json` printed, each line checked by the contract's own writer for it: it throws for anything the contract doesn't have. */
import { writeCli } from "../../../codec/src/index.ts"

export function parseCliLine(line: string): any {
  const o = JSON.parse(line) as Record<string, unknown>
  writeCli("cause" in o ? "cli.refused" : "waitId" in o ? "cli.sealed.queued" : "kind" in o ? "cli.sealed.line" : "cli.sealed.started", o as never)
  return o
}
export const lines = (out: string): any[] => out.split("\n").filter(Boolean).map(parseCliLine)
