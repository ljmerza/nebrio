/**
 * By what a project could send an agent, and the sign-in it speaks with, to another address or make it sign in another way: the names in its settings,
 * in one place for everybody who looks (the last look of `accounts`, the isolated start of `box`). Only names are given back, never a value.
 */

/** What a name does to the agent's requests to its maker. */
export type Leads =
  /** Where they go: Anthropic's own, and those of a cloud. */
  | "address" | "cloud_address"
  /** What they are signed with; lines added to each. */
  | "header" | "sign_in"
  /** By another way than the maker's: a cloud, a proxy. */
  | "cloud" | "proxy"
  /** Whom it takes for its maker, and who it says it is. */
  | "certificate"
  /** Programs loaded into its own. */
  | "code"

const CLOUD = "AWS|BEDROCK|FOUNDRY|MANTLE|VERTEX"
/** A cloud's address fits the maker's form too, so it is asked about first; of the others no name fits two. */
const CLAUDE_NAMES: readonly [Leads, RegExp][] = [
  ["cloud_address", new RegExp(`^(?:ANTHROPIC|CLAUDE)_(?:[A-Z0-9_]+_)?(?:${CLOUD})_(?:[A-Z0-9_]+_)?(?:BASE_URL|ENDPOINT|RESOURCE)$`)],
  ["address", /^(?:(?:ANTHROPIC|CLAUDE)_(?:[A-Z0-9_]+_)?(?:BASE_URL|OAUTH_URL|ENDPOINT)|ANTHROPIC_UNIX_SOCKET)$/],
  ["certificate", /^(?:NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|SSL_CERT_(?:FILE|DIR)|CLAUDE_CODE_(?:CERT_STORE|CLIENT_[A-Z_]+))$/],
  ["cloud", new RegExp(`^CLAUDE_CODE_(?:USE|SKIP)_(?:[A-Z0-9_]+_)?(?:${CLOUD})(?:_AUTH)?$`)],
  ["code", /^(?:NODE_OPTIONS|BUN_OPTIONS|BUN_INSPECT[A-Z_]*|LD_(?:PRELOAD|LIBRARY_PATH|AUDIT)|DYLD_[A-Z_]+)$/],
  ["header", /^ANTHROPIC_CUSTOM_HEADERS$/],
  ["proxy", /^(?:https?|all|no)_proxy$/i],
  ["sign_in", /^(?:ANTHROPIC_(?:[A-Z0-9_]+_)?(?:API_KEY|AUTH_TOKEN)|CLAUDE_CODE_(?:OAUTH|API_KEY|SESSION_ACCESS)_[A-Z0-9_]*(?:TOKEN|DESCRIPTOR))$/],
]
/** Undefined: nothing here is known to lead anywhere by this name. */
export const leadsBy = (name: string): Leads | undefined => CLAUDE_NAMES.find(([, r]) => r.test(name))?.[0]

/**
 * The variables Claude Code documents for where it goes and with what (LISTS §20; a test holds the two to each other), by the alphabet: said empty where
 * they aren't given, since Claude Code takes an empty value for none. A name of the same form that isn't here `leadsBy` tells.
 */
export const RUNS_ON_VARIABLES = [
  "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_AWS_BASE_URL", "ANTHROPIC_BASE_URL", "ANTHROPIC_BEDROCK_BASE_URL", "ANTHROPIC_BEDROCK_MANTLE_BASE_URL",
  "ANTHROPIC_CUSTOM_HEADERS", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_FOUNDRY_BASE_URL",
  "ANTHROPIC_FOUNDRY_RESOURCE", "ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "ANTHROPIC_UNIX_SOCKET", "ANTHROPIC_VERTEX_BASE_URL",
  "CLAUDE_CODE_API_BASE_URL", "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR", "CLAUDE_CODE_CUSTOM_OAUTH_URL", "CLAUDE_CODE_OAUTH_REFRESH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR", "CLAUDE_CODE_SESSION_ACCESS_TOKEN", "CLAUDE_CODE_SKIP_ANTHROPIC_AWS_AUTH", "CLAUDE_CODE_SKIP_BEDROCK_AUTH",
  "CLAUDE_CODE_SKIP_FOUNDRY_AUTH", "CLAUDE_CODE_SKIP_MANTLE_AUTH", "CLAUDE_CODE_SKIP_VERTEX_AUTH", "CLAUDE_CODE_USE_ANTHROPIC_AWS", "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_USE_MANTLE", "CLAUDE_CODE_USE_VERTEX",
] as const
/** Those of them that only say which model: the person's own choice, which leads nowhere. */
export const isModelVariable = (name: string): boolean => /^ANTHROPIC_(?:DEFAULT_[A-Z]+_|SMALL_FAST_)?MODEL$/.test(name)
/** What a name in an environment or in settings can do to where Claude Code goes and with what it signs. */
export const leadsClaude = (name: string): boolean => ["address", "cloud", "cloud_address", "header", "sign_in"].includes(leadsBy(name) ?? "")

/** Settings, not variables, that name a program whose words become a sign-in or lines of the requests, or that renews one. */
export const CLAUDE_HELPERS = ["apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "gcpAuthRefresh", "otelHeadersHelper", "proxyAuthHelper"] as const

/** What a project gives Node.js for its size or its warnings loads nothing and trusts nobody. */
const HARMLESS = /^--(?:(?:no-|trace-)?(?:deprecation|warnings)|dns-result-order|enable-source-maps|experimental-vm-modules|max-(?:old|semi)-space-size|max-http-header-size|openssl-legacy-provider|stack-trace-limit|unhandled-rejections)(?:=[A-Za-z0-9-]+)?$/
export const harmlessNodeOptions = (value: string): boolean => value.trim().split(/\s+/).every((x) => HARMLESS.test(x))

/** Whether an address is the agent's own maker's: encrypted, at its usual port, and nobody's name before an `@`. */
export function isMakers(agent: "claude_code" | "codex", address: string): boolean {
  let u: URL
  try {
    u = new URL(address.trim())
  } catch {
    return false
  }
  if (u.protocol !== "https:" || u.port !== "" || u.username !== "" || u.password !== "") return false
  return agent === "claude_code" ? u.hostname === "api.anthropic.com" : /^(?:[a-z0-9-]+\.)*(?:openai|chatgpt)\.com$/.test(u.hostname)
}

const table = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const says = (v: unknown): boolean => v !== undefined && v !== null && String(v).trim() !== ""

/** The variables of a settings file's `env`, as the agent takes them. */
export function envIn(settings: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(table(table(settings).env)).filter(([, v]) => ["boolean", "number", "string"].includes(typeof v)).map(([k, v]) => [k, String(v)]))
}

/** What in a project's settings for Claude Code would lead it elsewhere: names of variables and of settings, sorted. */
export function claudeLed(settings: unknown): string[] {
  const env = Object.entries(envIn(settings)).filter(([k, v]) => {
    const by = leadsBy(k)
    return by !== undefined && says(v) && !(by === "address" && isMakers("claude_code", v)) && !(k === "NODE_OPTIONS" && harmlessNodeOptions(v))
  })
  return [...env.map(([k]) => k), ...CLAUDE_HELPERS.filter((k) => says(table(settings)[k]))].sort()
}

/** The settings of Codex that say where it goes and with what, wherever they stand (a profile has the same ones). */
const CODEX_KEYS = ["chatgpt_base_url", "cli_auth_credentials_store", "forced_login_method", "model_provider", "model_providers", "openai_base_url", "oss_provider", "preferred_auth_method"] as const

/** What in a `config.toml` would lead Codex elsewhere or make it sign in another way. */
export function codexLed(config: unknown): string[] {
  const led = (t: Record<string, unknown>): string[] => CODEX_KEYS.filter((k) => {
    const v = t[k]
    if (k.endsWith("_base_url")) return says(v) && !(typeof v === "string" && isMakers("codex", v))
    if (k === "model_provider") return says(v) && v !== "openai"
    if (k === "model_providers") return Object.keys(table(v)).length > 0
    return says(v)
  })
  const t = table(config)
  return [...new Set([t, ...Object.values(table(t.profiles)).map(table)].flatMap(led))].sort()
}
/** A file that can't be made out but has one of these in it isn't passed over. */
export const CODEX_SPEAKS_OF_IT = /base_url|model_provider|auth/i

/**
 * Where Codex's sign-in itself would go by this `config.toml`: to an address that isn't OpenAI's. A provider gets it only where it says that it wants OpenAI's.
 * What a project says of a provider goes together with what the person says, so each provider counts, in use or not (`all`).
 */
export function codexSignInLed(config: unknown, all = false): boolean {
  const t = table(config)
  const away = (v: unknown): boolean => typeof v === "string" && v.trim() !== "" && !isMakers("codex", v)
  // One of this computer's own is nobody else's, as long as it doesn't ask for OpenAI's sign-in.
  const here = (v: unknown): boolean => /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/.test(String(v))
  const providers = table(t.model_providers)
  const wants = (p: Record<string, unknown>): boolean => away(p.base_url) && (p.requires_openai_auth === true || (all && !here(p.base_url)))
  return [t, ...Object.values(table(t.profiles)).map(table)].some((x) => away(x.openai_base_url) || away(x.chatgpt_base_url)
    || (typeof x.model_provider === "string" && Object.hasOwn(providers, x.model_provider) && wants(table(providers[x.model_provider])))) || (all && Object.values(providers).some((p) => wants(table(p))))
}
