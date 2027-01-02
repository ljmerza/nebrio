/** The keys of the person's own that a session's provider may have, by the variables the agent reads them from. */

/** In the order in which the agent takes them. */
const KEY_NAMES = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"] as const
/** A subscription's sign-in, by its variable or by how it begins. It is never taken, whoever brings it. */
export const OF_A_SUBSCRIPTION = (name: string, value: string): boolean => name === "CLAUDE_CODE_OAUTH_TOKEN" || value.trim().startsWith("sk-ant-oat")
export const ownKeys = (env: Readonly<Record<string, string>>): { name: (typeof KEY_NAMES)[number]; value: string }[] =>
  KEY_NAMES.filter((n) => env[n] && !OF_A_SUBSCRIPTION(n, env[n]!)).map((name) => ({ name, value: env[name]! }))
