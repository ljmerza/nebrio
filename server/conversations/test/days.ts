/**
 * Two made-up conversations of an ordinary day, one per agent, held at the agent's own terminal: refusals, answers,
 * a plan, something left running, a stop. In the shapes recorded of both.
 */
import { Claude, Codex } from "./work-lines.ts"

export const NOTES = "/w/orchard/notes.txt"

export function claudeDay(): unknown[] {
  const c = new Claude("day")
  c.person("hello", 0).say("Hello.", 1, "end_turn").end(1, 1000)
  // Refused at the terminal after a wait of seven seconds.
  c.person("throw the notes away", 10).call("d1", "Bash", { command: "rm notes.txt && echo gone" }, 11)
  c.result("d1", 18, "The user doesn't want to proceed with this tool use. The tool use was rejected.", "User rejected tool use", { error: true }).interrupted(18)
  c.person("write the trees down", 30).call("d2", "Write", { file_path: NOTES, content: "apple\n" }, 31)
  c.result("d2", 32, `File created successfully at: ${NOTES}`, { type: "create", filePath: NOTES, content: "apple\n", structuredPatch: [], originalFile: null })
  c.bash("d3", "cat notes.txt", 33, 34).say("Written.", 35, "end_turn").end(35, 5000)
  c.raw({ type: "custom-title", customTitle: "Orchard notes", sessionId: "s" })
  c.person("leave it running", 40).call("d4", "Bash", { command: "sleep 600", run_in_background: true }, 41)
  c.result("d4", 41, "Command running in background with ID: bday1.", { stdout: "", stderr: "", interrupted: false, backgroundTaskId: "bday1" }).say("It runs.", 42, "end_turn").end(42, 2000)
  c.person("make a plan", 50).call("d5", "ExitPlanMode", { plan: "# Plant the orchard\n1. Dig" }, 51)
  c.result("d5", 60, "User has approved exiting plan mode. You can now start coding.", { plan: "# Plant the orchard\n1. Dig", isAgent: false }).say("I begin.", 61, "end_turn").end(61, 2000)
  return c.lines
}

export function dayWithCodex(): unknown[] {
  const x = new Codex().meta()
  const words = (id: string, text: string, s: number) => x.item(s, { type: "UserMessage", id, content: [{ type: "text", text }] }).ev(s, { type: "user_message", message: text, images: [], local_images: [] })
  const reply = (id: string, s: number) => x.item(s, { type: "AgentMessage", id, content: [{ type: "Text", text: "All done." }] }).ev(s, { type: "agent_message", message: "All done." })
  x.start(0)
  words("w1", "tidy the shed", 0)
  // A command that needs more rights: allowed after five seconds, then run for one.
  x.exec("k1", { cmd: "mv rake shed/", sandbox_permissions: "require_escalated" }, 1)
  x.item(7, { type: "CommandExecution", id: "k1", command: ["/bin/bash", "-lc", "mv rake shed/"], status: "completed", aggregated_output: "", exit_code: 0, duration: { secs: 1, nanos: 0 } })
  x.out("k1", "Process exited with code 0\nOutput:\n", 7)
  reply("r1", 8).end(8, 8000)
  x.start(20)
  words("w2", "which colour", 20)
  // A question answered after nine seconds, in a turn of eleven.
  x.fn("k2", "request_user_input", { questions: [{ id: "q", header: "Paint", question: "Which colour?", options: [{ label: "Green" }] }] }, 21)
  x.out("k2", JSON.stringify({ answers: { q: { answers: ["Green"] } } }), 30)
  x.patch("k3", "*** Update File: shed.txt\n@@\n-red\n+green", 30).patchOut("k3", "Exit code: 0\nOutput:\nSuccess.", 30)
  reply("r2", 31).end(31, 11_000)
  x.start(40)
  words("w3", "wait a while", 40)
  x.exec("k4", { cmd: "sleep 90" }, 41).out("k4", "Wall time: 5.0 seconds\naborted by user", 46).ev(46, { type: "turn_aborted", reason: "interrupted", turn_id: "t40" })
  return x.lines
}
