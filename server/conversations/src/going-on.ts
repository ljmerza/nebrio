/**
 * What the server writes to an agent whose answer was broken off, so that it finishes. The agent sees none of what happened, so it is told what to do,
 * that no person stopped it (it would wait for a new instruction), and what did. Of its last step nobody knows here whether it took place: a command may
 * have run though its result never came. So it isn't told that the step is done, nor to do it again, but to look. The texts are kept here since a
 * conversation that has one shows that it started again, and never that the person wrote it: hence they are told by being just these.
 */
const LOOK = "Your last step may have taken place wholly, in part or not at all: see which before you carry on, and repeat nothing that is done."
export const GO_ON_AFTER_LIMIT = `Carry on with the answer you were giving. Nobody stopped you: a usage limit or an outage cut you off, and it is over. ${LOOK}`
export const GO_ON_AFTER_PROVIDER = `Carry on with the answer you were giving. Nobody stopped you: your model's provider fell silent, and it answers again. ${LOOK}`
export const GO_ON_AFTER_SIGN_IN = `Carry on with the answer you were giving. Nobody stopped you: your sign-in ended, and a new one is in place. ${LOOK} Your sub-agents were ended with it: start again only those whose work is still missing.`

const OURS: readonly string[] = [GO_ON_AFTER_LIMIT, GO_ON_AFTER_PROVIDER, GO_ON_AFTER_SIGN_IN]
export const isGoingOn = (text: string): boolean => OURS.includes(text.trim())
/** What the conversation shows in its place. `limit`: the agent had said that a limit was reached; that text also goes after an outage, and which it was only the lines before it know. */
export const startedAgainSays = (text: string, limit: boolean): string | undefined => {
  switch (text.trim()) {
    case GO_ON_AFTER_LIMIT: return limit ? "The limit reset, and it continued" : undefined
    case GO_ON_AFTER_PROVIDER: return "Its provider answers again, and it continued"
    case GO_ON_AFTER_SIGN_IN: return "You are signed in again, and it continued"
    default: return undefined
  }
}
