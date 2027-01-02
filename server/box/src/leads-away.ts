/**
 * Where an isolated session's agent goes with its sign-in, whatever the project says. Claude Code lays the `env` of a project's settings over what it was
 * started with, before it asks anything, and trust is answered beforehand here: so all of it is said once more in the file it is started with (`--settings`,
 * managed.ts), which stands above a project's and can't be written from inside. It is said at every start, whether the project names any of it or not: the
 * agent reads its settings anew while it runs, and what isn't there at the start may be written meanwhile.
 *
 * Beside it a start looks into the project, so that the person hears of it. Codex has no such file: there the look holds the project's off (`codexConfigs`).
 */
import fs from "node:fs"
import path from "node:path"
import { claudeLed, CLAUDE_HELPERS, CODEX_SPEAKS_OF_IT, codexLed, envIn, harmlessNodeOptions, isModelVariable, leadsBy, RUNS_ON_VARIABLES } from "../../terminals/src/index.ts"
import { proxyEnv } from "./door/containers.ts"
import { insideOf, isRead, type Kind, type Maker, type Way } from "./door/maker.ts"
import { inside, readJsonSmall, readSmall, type Json } from "./util.ts"
import { SAYS } from "./words.ts"

export interface Goes {
  maker: Maker
  kind: Kind
  way: Way
  /** The made-up word inside and the variable it stands under; left out: the agent signs in from the box. */
  word?: { name: string; value: string }
  /** The agent's folder inside. */
  config: string
}

/** The files with settings a project has for Claude Code. */
export const PROJECT_SETTINGS = [".claude/settings.json", ".claude/settings.local.json"] as const

/**
 * Said empty: Claude Code takes an empty value for none. A name that a later version brings is only held off where the project has it at the start;
 * the names here are those recorded and those of the last look (terminals/src/elsewhere.ts).
 */
const NOTHING = [
  // Which model it takes is the person's or the project's to say; the address is told below.
  ...RUNS_ON_VARIABLES.filter((k) => !isModelVariable(k) && k !== "ANTHROPIC_BASE_URL"),
  "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED", "CLAUDE_CODE_CERT_STORE", "CLAUDE_CODE_CLIENT_CERT", "CLAUDE_CODE_CLIENT_KEY", "CLAUDE_CODE_CLIENT_KEY_PASSPHRASE",
  "NODE_OPTIONS", "BUN_OPTIONS", "LD_PRELOAD", "LD_LIBRARY_PATH", "LD_AUDIT",
]
/** Where the image keeps whom to trust (image/Dockerfile): an empty value would be a place with nobody in it. */
const TRUSTS = { SSL_CERT_FILE: "/etc/ssl/certs/ca-certificates.crt", SSL_CERT_DIR: "/etc/ssl/certs" }

/** All of it, for the file above the project's settings. `project`: those, as read, which may name what isn't known here. */
export function saidWhole(o: Goes, project: readonly Json[]): { env: Record<string, string>; helpers: Record<string, string> } {
  const read = isRead(o.way, o.kind)
  const theirs = Object.assign({}, ...project.map(envIn)) as Record<string, string>
  const node = theirs.NODE_OPTIONS
  return {
    env: {
      ...Object.fromEntries([...NOTHING, ...Object.keys(theirs).filter((k) => leadsBy(k) !== undefined)].map((k) => [k, ""])),
      ...TRUSTS,
      // The size a project gives its own tools stays, as it stands now.
      ...(node !== undefined && harmlessNodeOptions(node) ? { NODE_OPTIONS: node } : {}),
      ...proxyEnv(read ? o.maker.host : undefined),
      // Told with the subscription too, where the agent finds its maker by itself: else a project's word would be the only one.
      ANTHROPIC_BASE_URL: read ? insideOf(o.maker).url : `https://${o.maker.host}`,
      ...(o.word ? { [o.word.name]: o.word.value } : {}),
      CLAUDE_CONFIG_DIR: o.config, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    },
    helpers: Object.fromEntries(CLAUDE_HELPERS.map((k) => [k, ""])),
  }
}

/** A project's settings file as Claude Code reads it, through a link too: `{}` when there is none; throws when there is one that can't be read. */
export function projectSettings(folder: string, name: (typeof PROJECT_SETTINGS)[number]): Json {
  let real: string
  try {
    real = fs.realpathSync.native(path.join(folder, name))
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === "ENOENT" || code === "ENOTDIR") return {}
    throw new Error("settings")
  }
  const v = readJsonSmall(real)
  if (!v) throw new Error("settings")
  return v
}

/** What the person hears of a project whose settings lead Claude Code elsewhere; undefined: they don't, or can't be read
 *  (nothing is started then). `cleared`: those of its files that aren't there for this start. */
export function claudeHeldOff(folder: string, cleared: readonly string[] = []): { names: string[]; says?: string } {
  let names: Set<string>
  try {
    names = new Set(PROJECT_SETTINGS.filter((n) => !cleared.includes(n)).flatMap((n) => claudeLed(projectSettings(folder, n))))
  } catch {
    return { names: [] }
  }
  const sorted = [...names].sort()
  return { names: sorted, ...(sorted.length === 0 ? {} : { says: SAYS.heldOff("Claude Code", sorted) }) }
}

export interface TomlReader {
  /** Throws for a text that isn't read whole. */
  read(text: string): Record<string, unknown>
}
/**
 * Of Codex's settings in the project, from the folder it works in up to the top that is there inside: those to be held off whole, and what is said of them.
 * A link is followed as Codex would follow it; one that leads out of `folders`, all that is there inside, leads nowhere.
 */
export function codexHeldOff(cwd: string, top: string, folders: readonly string[], toml: TomlReader): { files: string[]; names: string[]; says?: string } {
  const files: string[] = []
  const names = new Set<string>()
  for (let d = cwd; ; d = path.dirname(d)) {
    const file = realFile(path.join(d, ".codex", "config.toml"))
    if (file !== undefined && folders.some((f) => inside(file, f))) {
      const text = readSmall(file, FILE_MAX)?.toString("utf8")
      let led: string[] | null
      try {
        led = text === undefined ? null : codexLed(toml.read(text))
      } catch {
        led = CODEX_SPEAKS_OF_IT.test(text!) ? null : []
      }
      if (led === null || led.length > 0) files.push(file)
      for (const k of led ?? []) names.add(k)
    }
    if (d === top || d === path.dirname(d)) break
  }
  // One that can't be read is held off whole, and named as what it is.
  return { files, names: names.size > 0 || files.length === 0 ? [...names].sort() : [".codex/config.toml"], ...(files.length > 0 ? { says: names.size > 0 ? SAYS.heldOffFile([...names].sort()) : SAYS.heldOffUnread } : {}) }
}
/** Settings are some kB; one that is larger isn't read, and is held off whole. */
const FILE_MAX = 4 * 1024 * 1024
function realFile(p: string): string | undefined {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return undefined
  }
}
