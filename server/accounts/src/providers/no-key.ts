/**
 * What the agent is given as its key for a provider without one (AS-3). Claude Code takes an empty key for none and then signs with the
 * person's own sign-in, to whatever address it was told. So it always gets a word: this one, which says what it is, begins like nobody's key,
 * and is no secret. It is made where it is needed and kept nowhere; the provider stays one without a key wherever it is shown.
 */
export const NO_KEY = "keyless.provider/sent.by/nebrio"

/** The key that goes along: the provider's own, or the word. An empty or blank one is none. */
export function keyToSend(key: string | undefined): string {
  return key !== undefined && key.trim() !== "" ? key : NO_KEY
}
