/** Scripts that call `nebrio work`, as words for a shell: for a fake agent's `runs` or `background`, or for a test by itself. */
import type { Gates } from "./gates.ts"

export const quoted = (s: string): string => "'" + s.replaceAll("'", "'\\''") + "'"

/** Holds the script at a gate. */
export interface Held { gates: Gates; gate: string }
const hold = (h?: Held) => (h ? [h.gates.shell(h.gate)] : [])

/** As `nebrio work --help` shows it: it goes on whatever the command answers. `says`: its last words before the gate; `ends`: how it ended. */
export function announces(nebrio: string, o: { name: string; says?: string; done?: number; of?: number; ends?: "done" | "failed" | "stopped"; until?: Held }): string {
  const n = quoted(nebrio)
  return [
    `id=$(${n} work begin ${quoted(o.name)} || true)`,
    `${n} work say "$id" ${quoted(o.says ?? "half of it")} --done ${o.done ?? 1} --of ${o.of ?? 2} || true`,
    ...hold(o.until),
    `${n} work end "$id" ${o.ends ?? "done"} || true`,
    `echo "the script went on"`,
  ].join("\n")
}
/** Announces `times` pieces one after the other and ends none; prints how many were taken. */
export function announcesMany(nebrio: string, times: number, o: { until?: Held } = {}): string {
  return ["taken=0", `for i in $(seq ${times}); do`, `  if ${quoted(nebrio)} work begin "piece $i" > /dev/null 2>&1; then taken=$((taken + 1)); fi`, "done", ...hold(o.until), 'echo "taken: $taken"'].join("\n")
}
/** Pretends to be another session by its id, and speaks for a piece of work of that one. Prints each exit code. */
export function announcesForAnother(nebrio: string, other: { sessionId: string; workId: string }): string {
  const n = quoted(nebrio)
  return [
    `export CLAUDE_CODE_SESSION_ID=${quoted(other.sessionId)}`,
    `${n} work say ${quoted(other.workId)} "all done"; echo "say: $?"`,
    `${n} work end ${quoted(other.workId)}; echo "end: $?"`,
    `${n} work begin "under another"; echo "begin: $?"`,
  ].join("\n")
}
/** Announces a piece and is gone without a word. */
export function vanishes(nebrio: string, o: { name: string; until?: Held }): string {
  return [`${quoted(nebrio)} work begin ${quoted(o.name)}`, ...hold(o.until), "kill -9 $$"].join("\n")
}
/** Starts programs beside each other and waits for all of them: a dozen builders under one command. */
export function startsAll(commands: string[]): string {
  return [...commands.map((c) => `${c} &`), "wait"].join("\n")
}
/** Starts a program and leaves it running. */
export const leavesRunning = (command: string): string => `${command} > /dev/null 2>&1 &`
