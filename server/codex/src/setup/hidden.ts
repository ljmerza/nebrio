/**
 * A terminal nobody sees, for an agent's own command that wants one. It is the terminals' own berth, in a folder apart from the sessions' ones, held as
 * a sign-in is: in no list and on no phone, nothing of it kept, and only who has its key is answered. The program starts only once we listen, so every
 * byte of it is heard; it ends with the attempt, and by itself soon after should the server die.
 */
import { randomBytes } from "node:crypto"
import { StringDecoder } from "node:string_decoder"
import { agentEnv, withoutSignIn } from "../../../terminals/src/index.ts"
import { socketPath } from "../../../terminals/src/folder.ts"
import { BerthClient } from "../../../terminals/src/berth/client.ts"
import { launchBerth } from "../../../terminals/src/berth/launch.ts"
import { allowedProgram } from "../codex/run.ts"
import { END_MS, HIDDEN_KEY_BYTES, HIDDEN_LIFE_MS, HIDDEN_SIZE } from "../numbers.ts"
import type { AgentName } from "../ports.ts"

export interface HiddenRequest {
  agent: AgentName
  program: string
  args: string[]
  env?: Record<string, string>
  folder: string
}

export interface HiddenHeard {
  /** What the program wrote, as it came, in whole characters. */
  text(t: string): void
  /** Told once. No code: it was ended by a signal, or isn't known. */
  ended(e: { exitCode?: number }): void
}

export interface HiddenTerminal {
  type(text: string): void
  end(): void
}

export interface HiddenTerminals {
  open(r: HiddenRequest, heard: HiddenHeard): Promise<HiddenTerminal>
}

/** `dir`: a folder of its own in the state folder, short enough for a socket's name; made as the owner's alone. */
export function hiddenTerminals(dir: string): HiddenTerminals {
  return {
    async open(r, heard) {
      if (r.agent === "codex") allowedProgram({ command: r.program, args: r.args })
      const key = randomBytes(HIDDEN_KEY_BYTES).toString("base64url")
      const held = await launchBerth(dir, {
        agent: r.agent, program: r.program, args: r.args, folder: r.folder, env: withoutSignIn(agentEnv(process.env, r.env)),
        ...HIDDEN_SIZE, killAfterMs: END_MS, signIn: { key, lifeMs: HIDDEN_LIFE_MS },
      })
      const c = await BerthClient.connect(socketPath(dir, held.id), { role: "server", who: "server", output: true, keep: true, key, bytes: true })
      const decoder = new StringDecoder("utf8")
      let over = false
      const end = (e: { exitCode?: number }): void => {
        if (over) return
        over = true
        const rest = decoder.end()
        if (rest) heard.text(rest)
        heard.ended(e)
        c.close()
      }
      c.bytesHandlers.push((b) => {
        const t = decoder.write(b)
        if (t && !over) heard.text(t)
      })
      c.endedHandlers.push((e) => end(e.exitCode === undefined ? {} : { exitCode: e.exitCode }))
      c.closeHandlers.push(() => end({}))
      // Told after `open` has given the terminal back, so the caller always has it when it hears something.
      setImmediate(() => {
        if (c.info.ended) end(c.info.ended.exitCode === undefined ? {} : { exitCode: c.info.ended.exitCode })
        else c.start()
      })
      return { type: (text) => c.input(text), end: () => c.end() }
    },
  }
}
