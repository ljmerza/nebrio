/** What a program this part starts gets of the server's own environment. Names only are looked at; a value never leaves here. */
import { isInherited } from "../../terminals/src/names.ts"
import { isClaudeAddress, unsafe } from "./last-look.ts"

type Env = Record<string, string | undefined>

/**
 * What would carry another provider, or a key of the person's, into a start that is meant for their own sign-in (Claude Code's documentation of
 * its environment variables, recorded). By the alphabet.
 */
const PROVIDER_VARIABLES: ReadonlySet<string> = new Set([
  "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS", "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL",
])

/** A long-lived sign-in in the server's own environment: no agent is given it, and its value is never looked at (DESIGN §10.5). */
export const TOKEN_VARIABLE = "CLAUDE_CODE_OAUTH_TOKEN"

/** Without a sign-in of the server's own surroundings, and without what tells a child whose child it is (LISTS §14). Named as absent, so that a runner that lays this over its own environment leaves it out too. */
function without(env: NodeJS.ProcessEnv, gone: (name: string) => boolean): Env {
  const out: Env = { [TOKEN_VARIABLE]: undefined }
  for (const k of Object.keys(env)) if (k !== TOKEN_VARIABLE) out[k] = gone(k) || !isInherited(k) ? undefined : env[k]
  return out
}

/**
 * For what is asked of the person's own sign-in (its state, a hidden look-up, signing in): with an address in the environment that would get
 * that sign-in, none of the provider's variables. Else everything as it is.
 */
export function ownSignInEnv(env: NodeJS.ProcessEnv): Env {
  const out = without(env, () => false)
  return unsafe(out) ? without(env, (k) => PROVIDER_VARIABLES.has(k) || isClaudeAddress(k)) : out
}
