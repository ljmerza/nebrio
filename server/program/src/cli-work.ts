/**
 * `nebrio work` (PROTOCOL §11.18, DESIGN §10.31): for scripts that a session starts. It never breaks one: it gives up after two seconds, an empty id
 * is passed over, and what it can't do ends with a number that `|| true` swallows. Whose work it is, the server finds by the processes above the
 * caller or by the key of its terminal; there is no option to name a session.
 */
import { SESSION_KEY_VARIABLE } from "../../terminals/src/names.ts"
import { line, type Ctx } from "./cli-io.ts"
import { EXIT, WORK_WAIT_MS } from "./numbers.ts"
import { command } from "./owner-client.ts"
import type { RefusedCause } from "./refused.ts"

const HOW = ["done", "failed", "stopped"]
const number = (v: string | undefined): number | undefined => (v !== undefined && /^\d{1,9}$/.test(v) ? Number(v) : undefined)

export async function runWork(c: Ctx): Promise<number> {
  const { said } = c
  const [doing, first, ...rest] = said.words.slice(1)
  if (doing !== "begin" && doing !== "say" && doing !== "end") return c.usage("A piece of work begins, says how far it is, and ends: nebrio work begin|say|end. `nebrio work --help` has the lines for a script.")
  const [pid, done, of] = (["--pid", "--done", "--of"] as const).map((o) => number(said.value(o)))
  if ((said.has("--pid") && (doing !== "begin" || !pid)) || ((said.has("--done") || said.has("--of")) && (doing !== "say" || done === undefined || !of || done > of))) {
    return c.usage("--pid takes a process's number, with begin. --done and --of go together, with say, as whole numbers: --done 3 --of 12")
  }
  let what: Record<string, unknown>
  if (doing === "begin") {
    if (first === undefined || first.trim() === "") return c.usage("The work needs a name to be shown by: nebrio work begin <name>")
    // Without quotes a name of several words comes in pieces.
    what = { name: [first, ...rest].join(" "), ...(pid ? { of: pid } : {}) }
  } else {
    if (first === undefined) return c.usage(`The id that \`begin\` printed is missing: nebrio work ${doing} <id>`)
    // The script's `begin` failed: it goes on without.
    if (first.trim() === "") return EXIT.ok
    const how = doing === "end" && HOW.includes(rest[0] ?? "") ? rest.shift()! : "done"
    what = { id: first, ...(rest.length > 0 ? { words: rest.join(" ") } : {}), ...(doing === "end" ? { how } : {}), ...(done !== undefined ? { progress: { done, of } } : {}) }
  }
  const key = c.io.env[SESSION_KEY_VARIABLE]
  const r = await command(c.lies.commandSocket, { cmd: "work", do: doing, pid: c.io.parentPid(), ...(key ? { key } : {}), ...what }, WORK_WAIT_MS)
  if (r.kind === "broken") return c.no(EXIT.noServer, "The server didn't answer in time. The script can go on without it.")
  if (r.kind !== "answer") return c.unreachable(r)
  const a = r.answer
  if (a.ok === false) return c.no(typeof a.exitCode === "number" ? a.exitCode : EXIT.noServer, a.says, a.cause as RefusedCause | undefined)
  if (doing !== "begin") {
    if (c.json) c.value({ ok: true })
    return EXIT.ok
  }
  c.io.out(c.json ? line("cli.work.begun", { workId: a.workId, sessionId: a.sessionId, at: a.at }) : `${String(a.workId)}\n`)
  return EXIT.ok
}
