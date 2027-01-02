/** What was said in a session, as a text for one that can't open the conversation itself. */
import { handover } from "../../conversations/src/index.ts"
import type { Agent, Known } from "./ports.ts"
import { SAYS } from "./says.ts"

/** An earlier conversation as a first message: Claude Code has no way to be given words without answering, so it is told what they are for. */
export const asFirstMessage = (from: string, words: string): { messageId: string; text: string; attachments: unknown[] } =>
  ({ messageId: `handover-${from}`.slice(0, 64), text: `${words}\n\n${SAYS.closing}`, attachments: [] })

/** All that fits, masked, with a word on what it is; null: it can't be read. */
export async function allThatWasSaid(at: NonNullable<Known["at"]>, agent: Agent): Promise<string | null> {
  const all = await handover(at)
  return all === null || all === "no_message" ? null : `${SAYS.background(agent)}\n\n${all.text}`
}
