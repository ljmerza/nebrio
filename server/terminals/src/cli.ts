/** What `nebrio agents` and `nebrio attach <id>` do (PROTOCOL §10.7), for the program that has the command line; it hands in the berths' folder. */
import fs from "node:fs"
import { LEAVE_SAYS } from "./attach.ts"
import { idFromSocketName, socketPath } from "./folder.ts"
import { clean } from "./guard.ts"
import { BerthClient } from "./berth/client.ts"
import type { BerthHello } from "./berth/protocol.ts"
import { AGENTS_COMMAND, ATTACH_COMMAND, COMMAND_SAYS } from "./names.ts"
import { BERTH_ANSWERS_MS } from "./numbers.ts"

/** Every berth in `dir` that answers, asked directly, so that it works without a server too. By when it was started. */
export async function listHeld(dir: string): Promise<BerthHello[]> {
  let names: string[] = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    /* no folder: none */
  }
  const asked = names.map(idFromSocketName).filter((x) => x !== null).map(async (id) => {
    try {
      const c = await BerthClient.connect(socketPath(dir, id), { role: "server", who: "server", output: false }, BERTH_ANSWERS_MS)
      c.close()
      return c.info
    } catch {
      return null // not answering: not listed
    }
  })
  return (await Promise.all(asked)).filter((i) => i !== null).sort((a, b) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1))
}

const AGENT_NAMES = { claude_code: "Claude Code", codex: "Codex" } as const

/** For the command's help. */
export const AGENTS_HELP = [
  `${AGENTS_COMMAND}  lists the agent sessions held for your shell.`,
  `${ATTACH_COMMAND} <id>  shows one on this screen, as many screens at once as you like. ${LEAVE_SAYS}.`,
]

/** `nebrio agents`: what is held for the owner's shell. The exit code. */
export async function sayAgents(dir: string, out: { write(s: string): unknown } = process.stdout): Promise<number> {
  const say = (s: string): unknown => out.write(`${COMMAND_SAYS}${s}\n`)
  const held = (await listHeld(dir)).filter((h) => h.origin === "owner_shell")
  if (held.length === 0) {
    say("no agent session is held for your shell now.")
    return 0
  }
  for (const h of held) {
    const state = h.ended ? "ended" : h.watching > 0 ? `on ${h.watching} ${h.watching === 1 ? "screen" : "screens"}` : "running"
    // A folder's name is anybody's text.
    say(`${h.id}  ${AGENT_NAMES[h.agent]}  ${state}  ${clean(h.folder).text}`)
  }
  say(`\`${ATTACH_COMMAND} <id>\` shows one here. ${LEAVE_SAYS}.`)
  return 0
}
