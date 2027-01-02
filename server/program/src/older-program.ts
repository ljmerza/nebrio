/**
 * The older Nebrio on this computer (DESIGN §10.11, SAFETY TS-33): finding what it put in, saying it, and taking its place. The only file that
 * knows its names, so that it can be dropped a release later.
 *
 * What is known of it was read from its own source and packaging, not measured on a real installation. So a thing counts as its own only when the
 * whole of it has the shape described there; what differs is the person's: it is left and named. Its data is looked at from outside only, never
 * opened. Nothing is written or deleted through a link. What is taken out is written down whole before it goes, and can be put back.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fromHome } from "../../codec/src/index.ts"
import type { OlderFound } from "../../../contract/ts/cli.ts"
import type { OlderProgramFile } from "../../../contract/ts/storage.ts"
import { editDocMany, isObj, parseDoc } from "../../upkeep/src/setup/doc.ts"
import { readSettingsFile, writeSettingsFile } from "../../upkeep/src/setup/files.ts"
import { changeNotes, readNotes, writeWhole } from "./installed.ts"
import { OLDER_FILE } from "./names.ts"
import type { PortRow } from "./port-row.ts"
import { safeLine } from "./safe-line.ts"
import type { ServiceRun } from "./service.ts"

const UNIT = "nebrio.service"
const LAUNCH_LABEL = "io.github.ljmerza.nebrio.daemon"
const COMMANDS = ["nebrio", "nb"]
const PORTS = [47321, 47322, 47323] as const
export const OLDER_PORTS: readonly number[] = PORTS
/** Its hooks go to the first, devices came in by the last. */
const [HOOKS_PORT, , DEVICES_PORT] = PORTS
const START_SCRIPT = "nebrio-session-start.sh"
const STATUS_SCRIPT = "statusline.sh"
const STATUS_THEN = "--then"
const SHELL_MARKS = ["# >>> nebrio shared terminals", "# <<< nebrio shared terminals"] as const
const SCRIPT_MARKS = ["# >>> nebrio", "# <<< nebrio"] as const
const SERVER_PACKAGE = { name: "nebrio-server", folder: "/usr/lib/nebrio-server" }
const DESKTOP_PACKAGE = { name: "nebrio-client", folder: "/opt/nebrio-client" }
const DESKTOP_MAC = "/Applications/Nebrio Client.app"
const CONTAINER_LABELS = { its: "iso=1", server: "iso.server" }

/** A start file, a settings file or a small script is far below this. */
const FILE_MOST = 1024 * 1024
/** What `systemctl`, `launchctl` or `docker` says of one name: a page at the most. */
const COMMAND_MOST = 64 * 1024

/** What this needs of the computer beside its files. Tests hand in a made-up one. */
export interface OlderHost {
  /** Runs one program with its words; `code` null: it isn't there. */
  run: ServiceRun
  /** Which of these ports something listens on now. */
  heldPorts(ports: number[]): Promise<number[]>
  /** Where the system's folders begin; `/` but in tests. */
  root?: string
}

export interface OlderInputs {
  home: string
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  /** Claude Code's settings file. */
  settingsFile: string
  older: OlderHost
}

/** One thing that will be taken out. */
type Piece =
  | { kind: "service"; path: string; bytes: Buffer; mode: number }
  | { kind: "hooks"; path: string; at: { event: string; index: number }[]; groups: { event: string; group: unknown }[] }
  | { kind: "status_line"; path: string; value: unknown; then: unknown }
  | { kind: "block"; path: string; from: number; to: number; text: string }
  | { kind: "command"; path: string; bytes: Buffer; mode: number }
  | { kind: "link"; path: string; to: string }
  | { kind: "container"; path: string }

export interface OlderLook {
  report: OlderFound
  pieces: Piece[]
  /** What stays, in words: changed by hand, reached through a link, or its data. */
  left: string[]
  /** What the person can do about its apps and packages. */
  apps: string[]
}

// ---- looking ----------------------------------------------------------------------------------------------------------------------------------

function lstat(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p)
  } catch {
    return null
  }
}

/** The first link on the way from `home` down to `p`, `p` itself too: whatever is written there would go through it. */
export function linkOnTheWay(home: string, p: string): string | null {
  const rel = path.relative(home, p)
  const [from, parts] = rel.startsWith("..") ? ["/", p.split("/")] : [home, rel.split("/")]
  let at = from
  for (const part of parts.filter(Boolean)) {
    at = path.join(at, part)
    if (lstat(at)?.isSymbolicLink()) return at
  }
  return null
}

function readPlain(file: string, most = FILE_MOST): { bytes: Buffer; text: string; mode: number } | null {
  try {
    const s = fs.statSync(file)
    if (!s.isFile() || s.size > most) return null
    const bytes = fs.readFileSync(file)
    const text = bytes.toString("utf8")
    return Buffer.from(text, "utf8").equals(bytes) ? { bytes, text, mode: s.mode & 0o777 } : null
  } catch {
    return null
  }
}

/** Its data and its logs. */
export function olderFolders(o: Pick<OlderInputs, "env" | "home" | "platform">): { data: string; logs: string } {
  if (o.platform === "darwin") return { data: path.join(o.home, "Library", "Application Support", "Nebrio"), logs: path.join(o.home, "Library", "Logs", "Nebrio") }
  const base = (v: string | undefined, usual: string): string => (v && path.isAbsolute(v) ? v : path.join(o.home, usual))
  return { data: path.join(base(o.env.XDG_DATA_HOME, ".local/share"), "nebrio"), logs: path.join(base(o.env.XDG_STATE_HOME, ".local/state"), "nebrio") }
}

/** Links beside a folder that lead to it or into it, and where the folder leads when it is one itself. Names alone; nothing in it is opened. */
function linksOf(folder: string): { aliases: string[]; leadsTo?: string } {
  const dir = path.dirname(folder)
  const real = (p: string): string | null => {
    try {
      return fs.realpathSync(p)
    } catch {
      return null
    }
  }
  const there = real(folder)
  if (there === null) return { aliases: [] }
  let names: string[] = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    /* not ours to read */
  }
  const aliases = names.map((n) => path.join(dir, n)).filter((p) => p !== folder && lstat(p)?.isSymbolicLink() && `${real(p) ?? ""}/`.startsWith(`${there}/`))
  return { aliases, ...(lstat(folder)?.isSymbolicLink() ? { leadsTo: there } : {}) }
}

/** The words of one plain command; null when it joins, redirects or runs something more, or isn't well quoted. */
function plainWords(command: string): string[] | null {
  if (/[;&|<>`\n\r\\]|\$\(/.test(command)) return null
  const out: string[] = []
  const re = /\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))(?=\s|$)/y
  let at = 0
  while (at < command.trimEnd().length) {
    re.lastIndex = at
    const m = re.exec(command)
    if (!m) return null
    out.push(m[1] ?? m[2] ?? m[3]!)
    at = re.lastIndex
  }
  return out.length > 0 ? out : null
}
const whole = (w: string, home: string): string => w.replace(/^(~|\$HOME|\$\{HOME\})(?=\/)/, home)

/** Its script in a `bin` folder of its data, run alone or by a shell; gives the words after it. */
function runsItsScript(command: unknown, script: string, o: OlderInputs, folders: string[]): string[] | null {
  if (typeof command !== "string") return null
  const words = plainWords(command)
  if (!words) return null
  const [first, ...rest] = /^(\/(usr\/)?bin\/)?(ba|z)?sh$/.test(words[0]!) ? words.slice(1) : words
  return first !== undefined && folders.some((f) => whole(first, o.home) === path.join(f, "bin", script)) ? rest : null
}
/** Whether a text names one of its folders at all. */
const speaksOfIt = (text: string, o: OlderInputs, folders: string[]): boolean =>
  folders.some((f) => [f, ...(f.startsWith(`${o.home}/`) ? ["~", "$HOME", "${HOME}"].map((h) => h + f.slice(o.home.length)) : [])].some((w) => text.includes(`${w}/`)))

/** The settings a hook of type `http` has (code.claude.com/docs/en/hooks, "HTTP hook fields", read 2026-12-24). */
const HTTP_FIELDS = new Set(["allowedEnvVars", "headers", "if", "once", "statusMessage", "timeout", "type", "url"])
const COMMAND_FIELDS = new Set(["command", "if", "once", "statusMessage", "timeout", "type"])
const only = (o: Record<string, unknown>, fields: ReadonlySet<string>): boolean => Object.keys(o).every((k) => fields.has(k))

/** `its`: written by it, whole. `changed`: it speaks of it, and isn't as it writes them. */
function hookIs(h: unknown, event: string, o: OlderInputs, folders: string[]): "changed" | "its" | null {
  if (!isObj(h)) return null
  if (typeof h.url === "string") {
    let u: URL
    try {
      u = new URL(h.url)
    } catch {
      return null
    }
    if (!["127.0.0.1", "localhost"].includes(u.hostname) || !(PORTS as readonly number[]).includes(Number(u.port))) return null
    return h.type === "http" && u.protocol === "http:" && u.hostname === "127.0.0.1" && Number(u.port) === HOOKS_PORT && only(h, HTTP_FIELDS) ? "its" : "changed"
  }
  if (typeof h.command !== "string") return null
  const rest = runsItsScript(h.command, START_SCRIPT, o, folders)
  if (rest && rest.length === 0 && h.type === "command" && event === "SessionStart" && only(h, COMMAND_FIELDS)) return "its"
  return speaksOfIt(h.command, o, folders) || h.command.includes(START_SCRIPT) ? "changed" : null
}

/** The start files of the shells that a block may be in. */
function startFiles(o: Pick<OlderInputs, "env" | "home">): string[] {
  const zsh = o.env.ZDOTDIR && path.isAbsolute(o.env.ZDOTDIR) ? o.env.ZDOTDIR : o.home
  return [...new Set([...[".bash_profile", ".bashrc", ".profile"].map((f) => path.join(o.home, f)), path.join(zsh, ".zprofile"), path.join(zsh, ".zshrc"), path.join(o.home, ".zshrc")])]
}

type Block = { state: "none" } | { state: "whole"; from: number; to: number } | { state: "odd" }

/** A block, marks and the line break after it included: whole only with each mark once, in order. */
function blockIn(text: string, [begin, end]: readonly [string, string]): Block {
  const lines: { at: number; text: string }[] = []
  let at = 0
  for (const l of text.split("\n")) {
    lines.push({ at, text: l })
    at += l.length + 1
  }
  // The mark, then nothing or a space: `# >>> nebrio-host` would be another program's.
  const marks = (m: string): number[] => lines.flatMap((l, i) => (l.text.startsWith(m) && /^(\s|$)/.test(l.text.slice(m.length)) ? [i] : []))
  const [b, e] = [marks(begin), marks(end)]
  if (b.length + e.length === 0) return { state: "none" }
  if (b.length !== 1 || e.length !== 1 || e[0]! < b[0]!) return { state: "odd" }
  return { state: "whole", from: lines[b[0]!]!.at, to: lines[e[0]! + 1]?.at ?? text.length }
}

/**
 * What `nb ls` shows as open. Nobody wrote down the form of its lines, so a line is a session if a folder of this computer is named in it;
 * anything else, nothing at all too, is null: not known, never "none".
 */
export function parseSessions(text: string, home: string): OlderFound["openSessions"] | null {
  const out: OlderFound["openSessions"] = []
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean)
  for (const [i, l] of lines.entries()) {
    const cells = l.split(/\t| {2,}/).map((c) => c.trim()).filter(Boolean)
    const folder = cells.findIndex((c) => c === "~" || c.startsWith("/") || c.startsWith("~/"))
    if (folder < 0 || cells.length < 2) {
      if (i === 0 && lines.length > 1) continue // what stands over the columns
      return null
    }
    const agent = cells.find((c) => /^(claude|claude code|claude_code|codex)$/i.test(c))
    const name = cells.find((c, k) => k !== folder && c !== agent) ?? cells[folder]!
    out.push({ name: safeLine(name).slice(0, 200), folder: cells[folder]!.replace(/^~/, home), agent: agent === undefined ? "unknown" : /codex/i.test(agent) ? "codex" : "claude_code" })
  }
  return out.length === 0 || out.length > 200 ? null : out
}

/** What isn't read of its data, and what to write down beforehand. How many there are would have to be read, so it isn't said. */
const NOT_READ: OlderFound["notRead"] = [
  { what: "pairings", writeDown: "Nothing: pair each device again." },
  { what: "accounts", writeDown: "The names you gave them, and sign in to each again." },
  { what: "schedules", writeDown: "When each goes and what it says." },
  { what: "settings", writeDown: "Which folder your new projects are made in, and what else you chose." },
]

const list = (words: string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`)

/** What it calls its containers' server: the first ten digits of its data folder's fingerprint. */
const containerMark = (folder: string): string => createHash("sha256").update(folder).digest("hex").slice(0, 10)

interface ServiceAt {
  file: string
  ask(...words: string[]): Promise<{ code: number | null; out: string }>
}
function serviceAt(o: OlderInputs): ServiceAt {
  const mac = o.platform === "darwin"
  const config = o.env.XDG_CONFIG_HOME && path.isAbsolute(o.env.XDG_CONFIG_HOME) ? o.env.XDG_CONFIG_HOME : path.join(o.home, ".config")
  return {
    file: mac ? path.join(o.home, "Library", "LaunchAgents", `${LAUNCH_LABEL}.plist`) : path.join(config, "systemd", "user", UNIT),
    ask: (...words) => (mac ? o.older.run("launchctl", words) : o.older.run("systemctl", ["--user", ...words])),
  }
}
const launchTarget = (): string => `gui/${process.getuid?.() ?? 0}`
async function serviceState(o: OlderInputs): Promise<{ running: boolean; enabled: boolean }> {
  const s = serviceAt(o)
  if (o.platform === "darwin") {
    const r = await s.ask("print", `${launchTarget()}/${LAUNCH_LABEL}`)
    return { running: /state = running/.test(r.out), enabled: r.code === 0 }
  }
  const [active, enabled] = [await s.ask("is-active", UNIT), await s.ask("is-enabled", UNIT)]
  return { running: /^(active|activating|reloading)$/m.test(active.out), enabled: /^enabled/m.test(enabled.out) }
}

/** Looks at everything and changes nothing. `quick`: neither its terminals nor its containers are asked for (`nebrio doctor`). */
export async function lookForOlder(o: OlderInputs, quick = false): Promise<OlderLook> {
  const pieces: Piece[] = []
  const left: string[] = []
  const apps: string[] = []
  const takesOut: OlderFound["takesOut"] = []
  let version: string | undefined
  let running: boolean | undefined
  const say = fromHome(o.home).read
  const byLink = (p: string, what: string): boolean => {
    const link = linkOnTheWay(o.home, p)
    if (link) left.push(`${what} in ${say(p)} is reached through the link ${say(link)}, so it stays: nothing is written through a link. Take it out yourself.`)
    return link !== null
  }

  // ---- its folders: from outside
  const { data, logs } = olderFolders(o)
  const links = linksOf(data)
  const folders = [data, ...links.aliases, ...(links.leadsTo ? [links.leadsTo] : [])]
  const dataThere = lstat(data) !== null
  for (const [f, l] of [[data, links], [logs, linksOf(logs)]] as const) {
    if (l.leadsTo) left.push(`${say(f)} is a link to ${say(l.leadsTo)}; both stay as they are.`)
    for (const a of l.aliases) left.push(`The link ${say(a)} leads into ${say(f)}; it stays as it is.`)
  }

  // ---- its service
  const service = serviceAt(o)
  if (lstat(service.file)) {
    const r = readPlain(service.file)
    const its = r && (o.platform === "darwin" ? r.text.includes(`<string>${LAUNCH_LABEL}</string>`) : /^\[Service\]$/m.test(r.text) && /^ExecStart=.*nebrio/m.test(r.text) && !/^ExecStart=.*nebrio-host/m.test(r.text))
    if (!its) left.push(`${say(service.file)} has the name of the older Nebrio's service and isn't one, so it stays.`)
    else if (!byLink(service.file, "The older Nebrio's service")) {
      pieces.push({ kind: "service", path: service.file, bytes: r.bytes, mode: r.mode })
      takesOut.push({ kind: "service", path: service.file, says: "The older program's service is stopped and taken out." })
      version = /[/ @-]v?(2\.\d+\.\d+)(?=[/\s"'<]|$)/m.exec(r.text)?.[1]
      running = (await serviceState(o)).running
    }
  }

  // ---- its hooks and its status line
  const s = await readSettingsFile(o.settingsFile, (t) => parseDoc("json", t) !== null)
  const settings = s.text === undefined ? null : parseDoc("json", s.text)
  const place = say(o.settingsFile)
  const unwritable = s.state === "read_only" ? "it can't be written" : s.state === "link" || linkOnTheWay(o.home, o.settingsFile) ? "it is reached through a link, and nothing is written through one" : null
  if (settings) {
    const at: { event: string; index: number }[] = []
    for (const [event, groups] of Object.entries(isObj(settings.hooks) ? settings.hooks : {})) {
      if (!Array.isArray(groups)) continue
      groups.forEach((group: unknown, index) => {
        const hooks = isObj(group) && Array.isArray(group.hooks) ? group.hooks : []
        const are = hooks.map((h) => hookIs(h, event, o, folders))
        if (are.every((x) => x === null)) return
        if (are.every((x) => x === "its") && only(group as Record<string, unknown>, new Set(["hooks", "matcher"]))) at.push({ event, index })
        else left.push(`A hook of the older Nebrio in ${place} (${safeLine(event).slice(0, 60)}) isn't as it writes them, so it stays. Take it out yourself.`)
      })
    }
    if (at.length > 0 && unwritable) left.push(`${at.length === 1 ? "A hook" : `${at.length} hooks`} of the older Nebrio in ${place} can't be taken out: ${unwritable}. Take ${at.length === 1 ? "it" : "them"} out yourself.`)
    else if (at.length > 0) {
      pieces.push({ kind: "hooks", path: o.settingsFile, at, groups: at.map((a) => ({ event: a.event, group: (settings.hooks as Record<string, unknown[]>)[a.event]![a.index] })) })
      takesOut.push({ kind: "hook", path: o.settingsFile, says: at.length === 1 ? "Its one hook is taken out; every other line stays." : `Its ${at.length} hooks are taken out; every other line stays.` })
    }

    const line = settings.statusLine
    const command = isObj(line) ? line.command : undefined
    const rest = runsItsScript(command, STATUS_SCRIPT, o, folders)
    if (rest || (typeof command === "string" && speaksOfIt(command, o, folders))) {
      const own = rest === null ? null : rest.length === 0 ? undefined : rest.length === 2 && rest[0] === STATUS_THEN ? textInBase64(rest[1]!) : null
      if (own === null || !only(line as Record<string, unknown>, new Set(["command", "padding", "refreshInterval", "type"]))) left.push(`The status line in ${place} names the older Nebrio and isn't as it writes it, so it stays. Take it out yourself.`)
      else if (unwritable) left.push(`The older Nebrio's status line in ${place} can't be taken out: ${unwritable}. Take it out yourself.`)
      else {
        pieces.push({ kind: "status_line", path: o.settingsFile, value: line, then: own === undefined ? undefined : { ...(line as object), command: own } })
        takesOut.push({ kind: "hook", path: o.settingsFile, says: own === undefined ? "Its status line is taken out." : "Its status line is taken out, and your own put back as it was." })
      }
    }
    // The person's own script for the status line may hold a block of its.
    const script = typeof command === "string" && !rest ? plainWords(command)?.map((w) => whole(w, o.home)).find((w) => path.isAbsolute(w) && !/\/(ba|z)?sh$/.test(w) && readPlain(w, COMMAND_MOST)) : undefined
    if (script) block(script, SCRIPT_MARKS)
  } else if (s.state !== "missing") left.push(`${place} can't be read as settings; if hooks of the older Nebrio are in it, they stay.`)

  // ---- its block in the shell's start files
  function block(file: string, marks: readonly [string, string]): void {
    const r = readPlain(file)
    const b: Block = r ? blockIn(r.text, marks) : { state: "none" }
    if (b.state === "odd") left.push(`The block of the older Nebrio in ${say(file)} isn't whole, so it stays. Take it out yourself, its marks included.`)
    if (b.state !== "whole" || byLink(file, "The older Nebrio's block")) return
    pieces.push({ kind: "block", path: file, from: b.from, to: b.to, text: r!.text.slice(b.from, b.to) })
    takesOut.push({ kind: "shell_line", path: file, says: "The lines between its two marks." })
  }
  for (const f of startFiles(o)) block(f, SHELL_MARKS)

  // ---- its commands, where this program's go. A script's words aren't recorded: it counts as its own only beside other signs of it.
  const at = (p: string): string => path.join(o.older.root ?? "/", p)
  const signs = pieces.length > 0 || dataThere || lstat(at(SERVER_PACKAGE.folder)) !== null
  let lister: string | undefined
  for (const name of COMMANDS) {
    const p = path.join(o.home, ".local", "bin", name)
    const st = lstat(p)
    if (!st) continue
    if (linkOnTheWay(o.home, path.dirname(p))) continue
    if (st.isSymbolicLink()) {
      const to = fs.readlinkSync(p)
      const leads = path.resolve(path.dirname(p), to)
      // Of a link only the link is taken; what it leads to isn't touched.
      if (![...folders, SERVER_PACKAGE.folder].some((f) => leads.startsWith(`${f}/`)) && !(COMMANDS.includes(path.basename(leads)) && path.dirname(leads) === path.dirname(p) && signs)) continue
      pieces.push({ kind: "link", path: p, to })
    } else {
      const r = readPlain(p, COMMAND_MOST)
      if (!signs || !r?.text.startsWith("#!")) continue
      pieces.push({ kind: "command", path: p, bytes: r.bytes, mode: r.mode })
    }
    lister = lister === undefined || name === "nb" ? p : lister
    takesOut.push({ kind: "command", path: p, says: "The older program's command. The new one takes its place; the old one is written down." })
  }

  // ---- its packages and apps: the system's to take away
  if (lstat(at(SERVER_PACKAGE.folder))) apps.push(`The package ${SERVER_PACKAGE.name} is installed; taking it away is yours: sudo apt remove ${SERVER_PACKAGE.name}`)
  const desktop = lstat(at(DESKTOP_PACKAGE.folder)) ? `sudo apt remove ${DESKTOP_PACKAGE.name}` : o.platform === "darwin" && lstat(at(DESKTOP_MAC)) ? `move ${DESKTOP_MAC} to the Trash` : null
  if (desktop) apps.push(`The older desktop app stays beside the new one until you remove it: ${desktop}`)

  const taking = pieces.length > 0
  const found = taking || dataThere || left.length > 0 || apps.length > 0

  // ---- its containers: those that run are stopped; copies and volumes are data
  if (!quick && found) {
    const mine = [...new Set(folders.map(containerMark))].map((m) => ["--filter", `label=${CONTAINER_LABELS.its}`, "--filter", `label=${CONTAINER_LABELS.server}=${m}`])
    const names = async (...words: string[]): Promise<string[]> => {
      const all = await Promise.all(mine.map((f) => o.older.run("docker", [...words, ...f])))
      return [...new Set(all.flatMap((r) => (r.code === 0 ? r.out.split("\n").map((l) => l.trim()).filter((n) => /^[\w.-]{1,200}$/.test(n)) : [])))]
    }
    for (const name of await names("ps", "--format", "{{.Names}}")) {
      pieces.push({ kind: "container", path: name })
      takesOut.push({ kind: "container", path: name, says: "A container of its own that still runs is stopped." })
    }
    const kept = await names("volume", "ls", "--format", "{{.Name}}")
    if (kept.length > 0) left.push(`${kept.length === 1 ? "A volume" : `${kept.length} volumes`} of its isolated sessions ${kept.length === 1 ? "stays" : "stay"}, as data: ${list(kept.slice(0, 10))}${kept.length > 10 ? ` and ${kept.length - 10} more` : ""}.`)
  }

  let openSessions: OlderFound["openSessions"] = []
  let openSessionsUnknown = false
  if (!quick && (taking || running)) {
    const said = lister === undefined ? null : await o.older.run(lister, ["ls"])
    const all = said?.code === 0 ? parseSessions(said.out, o.home) : null
    if (all) openSessions = all
    else openSessionsUnknown = true
  }
  return {
    report: {
      found,
      ...(version !== undefined ? { version } : {}),
      ...(running !== undefined ? { running } : {}),
      ports: running && !quick ? await o.older.heldPorts([...PORTS]) : [],
      takesOut,
      ...(dataThere ? { dataFolder: data } : {}),
      notRead: found && (taking || dataThere) ? NOT_READ : [],
      openSessions,
      openSessionsUnknown,
    },
    pieces,
    left,
    apps,
  }
}

function textInBase64(text: string): string | null {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) return null
  const bytes = Buffer.from(text, "base64")
  const said = bytes.toString("utf8")
  return said.trim() !== "" && Buffer.from(said, "utf8").equals(bytes) && !/[\u0000-\u0008\u000e-\u001f]/.test(said) ? said : null
}

/** Whether anything is to be taken out. */
export const toTakeOut = (l: OlderLook): boolean => l.pieces.length > 0
export const leavesSessions = (l: OlderLook): boolean => l.report.openSessions.length > 0 || l.report.openSessionsUnknown

/** The open sessions in one sentence, or that they couldn't be listed. */
export function sessionsWords(r: OlderFound): string {
  if (r.openSessionsUnknown) return "The sessions open in its terminals couldn't be listed; there may be some."
  const n = r.openSessions.length
  if (n === 0) return "No session is open in its terminals."
  const named = r.openSessions.slice(0, 6).map((s) => `"${s.name}" (${s.folder})`)
  return `${n === 1 ? "1 session is" : `${n} sessions are`} open in its terminals: ${list([...named, ...(n > 6 ? [`${n - 6} more`] : [])])}.`
}

/** What is there and what will be done, for people. `row`: the ports this program has, or will take. */
export function olderWords(l: OlderLook, o: Pick<OlderInputs, "home">, row: PortRow | null): string[] {
  const r = l.report
  if (!r.found) return ["No older Nebrio is on this computer."]
  const out: string[] = []
  if (toTakeOut(l)) {
    out.push(`An older Nebrio${r.version ? ` (${r.version})` : ""} is on this computer${r.running === undefined ? "" : r.running ? " and runs" : "; it doesn't run"}${r.ports.length > 0 ? `, on port ${list(r.ports.map(String))}` : ""}.`)
    out.push("Taken out, and kept whole in older-program.json:")
    for (const t of r.takesOut) out.push(`  ${fromHome(o.home).read(t.path)}: ${t.says}`)
    out.push("Every device pairs again. The agents' own conversations are all there.")
    out.push("On the phone, take the older app off before you install the new one: Android doesn't put it over the older one. Its settings and unsent messages go with it.")
    out.push(`This program has ports of its own${row ? `: let ${row.apps} (apps) and ${row.webLinks} (web links) through a firewall` : ""}; a rule for ${DEVICES_PORT} can go.`)
  } else out.push("Something of an older Nebrio is on this computer.")
  if (r.notRead.length > 0) {
    out.push(`${r.dataFolder ? `Its data stays in ${fromHome(o.home).read(r.dataFolder)} and isn't read.` : "What it knows isn't read."} Write down first:`)
    for (const n of r.notRead) out.push(`  ${n.what}: ${n.writeDown}`)
  }
  if (toTakeOut(l)) out.push(`${sessionsWords(r)}${leavesSessions(l) ? " They go on in the older one's terminals, and this program doesn't show them." : ""}`)
  return [...out, ...l.left, ...l.apps].map(safeLine)
}

// ---- taking its place ---------------------------------------------------------------------------------------------------------------------------

export const olderProgramPath = (state: string): string => path.join(state, OLDER_FILE)

function readKept(state: string): OlderProgramFile | null {
  try {
    const v = JSON.parse(fs.readFileSync(olderProgramPath(state), "utf8")) as OlderProgramFile
    return v?.format === 1 && Array.isArray(v.tookOut) && Array.isArray(v.leftBehind) ? v : null
  } catch {
    return null
  }
}

function keptOf(p: Piece): OlderProgramFile["tookOut"] {
  switch (p.kind) {
    case "service":
    case "command":
      return [{ kind: p.kind, path: p.path, text: p.bytes.toString("utf8") }]
    case "link":
      return [{ kind: "command", path: p.path, text: p.to }]
    case "hooks":
      return p.groups.map((g) => ({ kind: "hook", path: p.path, text: JSON.stringify({ hooks: { [g.event]: [g.group] } }, null, 2) }))
    case "status_line":
      return [{ kind: "hook", path: p.path, text: JSON.stringify({ statusLine: p.value }, null, 2) }]
    case "block":
      return [{ kind: "shell_line", path: p.path, text: p.text }]
    default:
      return [] // a container is only stopped
  }
}

export interface PutBack {
  /** Everything is as it was. */
  ok: boolean
  /** What couldn't be put back. */
  says: string[]
}
export type Taken = { ok: true; undo(): Promise<PutBack> } | { ok: false; says: string; back: PutBack }

class Stop extends Error {}

/**
 * Stops the older program and takes its pieces out, each written down before it goes. When one can't be, everything is put back at once; `undo` does
 * the same later, for a setup that fails after this.
 */
export async function takeOlderOut(o: OlderInputs, l: OlderLook, state: string, now: number): Promise<Taken> {
  const undos: (() => string | null | Promise<string | null>)[] = []
  let forgetKept = (): void => {}
  const undo = async (): Promise<PutBack> => {
    const says: string[] = []
    for (const u of undos.splice(0).reverse()) {
      const x = await Promise.resolve().then(u).catch(() => `Something of the older Nebrio couldn't be put back; ${OLDER_FILE} has it whole.`)
      if (x) says.push(x)
    }
    if (says.length === 0) forgetKept()
    return { ok: says.length === 0, says }
  }
  /** One file changed or gone, and how to have it back: as it was, unless somebody wrote there meanwhile. */
  const change = (file: string, was: { bytes: Buffer; mode: number }, after: Buffer | null, write: () => void): void => {
    if (linkOnTheWay(o.home, file)) throw new Stop(`${fromHome(o.home).read(file)} is reached through a link now`)
    write()
    undos.push(() => {
      const is = readPlain(file)
      if (linkOnTheWay(o.home, file) || (after === null ? lstat(file) !== null : !is?.bytes.equals(after))) return `${fromHome(o.home).read(file)} was changed meanwhile, so what was taken out isn't put back there; ${OLDER_FILE} has it whole.`
      writeBytes(file, was.bytes, was.mode)
      return null
    })
  }
  const still = (p: { path: string; bytes: Buffer }): void => {
    if (!readPlain(p.path)?.bytes.equals(p.bytes)) throw new Stop(`${fromHome(o.home).read(p.path)} changed meanwhile`)
  }

  try {
    // First what is known of it: nothing goes that isn't written down.
    const file = olderProgramPath(state)
    const before = readPlain(file)
    const kept = readKept(state)
    if (lstat(file) && !kept) fs.renameSync(file, `${file}.damaged-${now}`)
    const tookOut = [...(kept?.tookOut ?? [])]
    for (const t of l.pieces.flatMap(keptOf)) if (!tookOut.some((x) => x.kind === t.kind && x.path === t.path && x.text === t.text)) tookOut.push(t)
    const version = l.report.version ?? kept?.version
    const dataFolder = l.report.dataFolder ?? kept?.dataFolder
    writeWhole(file, `${JSON.stringify({
      format: 1, ...(version !== undefined ? { version } : {}), at: now, ...(dataFolder !== undefined ? { dataFolder } : {}),
      tookOut, leftBehind: [...(kept?.leftBehind ?? []), ...l.report.openSessions.map((s) => ({ name: s.name, folder: s.folder }))],
    } satisfies OlderProgramFile, null, 1)}\n`, 0o600)
    forgetKept = () => (kept && before ? writeWhole(file, before.text, 0o600) : fs.rmSync(file, { force: true }))
    const links = l.pieces.filter((p) => p.kind === "link")
    if (links.length > 0) {
      const was = readNotes(state).olderLinks
      changeNotes(state, (n) => void (n.olderLinks = [...n.olderLinks.filter((x) => !links.some((y) => y.path === x.path)), ...links.map((x) => ({ path: x.path, to: x.to }))]))
      undos.push(() => {
        changeNotes(state, (n) => void (n.olderLinks = was))
        return null
      })
    }

    const ofKind = <K extends Piece["kind"]>(k: K) => l.pieces.filter((p): p is Extract<Piece, { kind: K }> => p.kind === k)

    for (const p of ofKind("service")) {
      const s = serviceAt(o)
      const mac = o.platform === "darwin"
      const was = await serviceState(o)
      const tell = async (...words: string[]): Promise<void> => {
        const r = await s.ask(...words)
        if (r.code !== 0) throw new Stop(`${mac ? "launchctl" : "systemctl --user"} ${words.join(" ")} failed${r.out.trim() ? `: ${r.out.trim().split("\n").at(-1)}` : ""}`)
      }
      still(p)
      // Undone last to first: its file is back before it is started again.
      undos.push(async () => {
        if (mac) {
          if (was.enabled) await s.ask("bootstrap", launchTarget(), p.path)
        } else {
          await s.ask("daemon-reload")
          if (was.enabled) await s.ask("enable", UNIT)
          if (was.running) await s.ask("start", UNIT)
        }
        return !was.running || (await serviceState(o)).running ? null : `The older Nebrio didn't start again. Start it yourself: ${mac ? `launchctl kickstart ${launchTarget()}/${LAUNCH_LABEL}` : `systemctl --user start ${UNIT}`}`
      })
      if (mac) {
        if (was.enabled) await tell("bootout", `${launchTarget()}/${LAUNCH_LABEL}`)
      } else {
        if (was.running) await tell("stop", UNIT)
        if (was.enabled) await tell("disable", UNIT)
      }
      change(p.path, p, null, () => fs.rmSync(p.path))
      if (!mac) await tell("daemon-reload")
    }

    const inSettings = [...ofKind("hooks"), ...ofKind("status_line")]
    if (inSettings.length > 0) {
      const at = inSettings[0]!.path
      const was = readPlain(at)
      const s = await readSettingsFile(at, (t) => parseDoc("json", t) !== null)
      const doc = s.text === undefined ? null : parseDoc("json", s.text)
      const after = s.state === "ok" && doc && was && was.text === s.text ? without(s.text!, doc, inSettings) : null
      if (after === null) throw new Stop(`${fromHome(o.home).read(at)} changed meanwhile`)
      if (linkOnTheWay(o.home, at)) throw new Stop(`${fromHome(o.home).read(at)} is reached through a link now`)
      if ("refused" in (await writeSettingsFile(at, s.revision, after))) throw new Stop(`${fromHome(o.home).read(at)} couldn't be written`)
      change(at, was!, Buffer.from(after, "utf8"), () => {})
    }

    for (const p of ofKind("block")) {
      const was = readPlain(p.path)
      if (!was || was.text.slice(p.from, p.to) !== p.text) throw new Stop(`${fromHome(o.home).read(p.path)} changed meanwhile`)
      const after = Buffer.from(was.text.slice(0, p.from) + was.text.slice(p.to), "utf8")
      change(p.path, was, after, () => writeBytes(p.path, after, was.mode))
    }

    for (const p of ofKind("command")) {
      still(p)
      change(p.path, p, null, () => fs.rmSync(p.path))
    }
    for (const x of links) {
      if (!lstat(x.path)?.isSymbolicLink() || fs.readlinkSync(x.path) !== x.to) throw new Stop(`${fromHome(o.home).read(x.path)} changed meanwhile`)
      fs.rmSync(x.path)
      undos.push(() => {
        if (lstat(x.path)) return `${fromHome(o.home).read(x.path)} is something else now, so the older command isn't put back.`
        fs.symlinkSync(x.to, x.path)
        return null
      })
    }

    const containers = ofKind("container").map((p) => p.path)
    if (containers.length > 0) {
      undos.push(async () => ((await o.older.run("docker", ["start", ...containers])).code === 0 ? null : `The older Nebrio's containers didn't start again: docker start ${containers.join(" ")}`))
      if ((await o.older.run("docker", ["stop", ...containers])).code !== 0) throw new Stop("its containers couldn't be stopped")
    }
    return { ok: true, undo }
  } catch (e) {
    return { ok: false, says: safeLine(e instanceof Stop ? e.message : "one of its files couldn't be changed"), back: await undo() }
  }
}

/** The settings without these pieces; an event, or `hooks`, that holds nothing any more goes with them. Null: they aren't there as they were. */
function without(text: string, doc: Record<string, unknown>, pieces: Extract<Piece, { kind: "hooks" | "status_line" }>[]): string | null {
  const edits: { path: string[]; value: unknown }[] = []
  for (const p of pieces) {
    if (p.kind === "status_line") {
      if (JSON.stringify(doc.statusLine) !== JSON.stringify(p.value)) return null
      edits.push({ path: ["statusLine"], value: p.then })
      continue
    }
    const hooks = doc.hooks as Record<string, unknown[]> | undefined
    if (!p.at.every((a, i) => JSON.stringify(hooks?.[a.event]?.[a.index]) === JSON.stringify(p.groups[i]!.group))) return null
    const rest = [...new Set(p.at.map((a) => a.event))].map((event) => [event, hooks![event]!.filter((_g, i) => !p.at.some((a) => a.event === event && a.index === i))] as const)
    if (Object.keys(hooks!).length === rest.length && rest.every(([, l]) => l.length === 0)) edits.push({ path: ["hooks"], value: undefined })
    else for (const [event, l] of rest) edits.push({ path: ["hooks", event], value: l.length > 0 ? l : undefined })
  }
  return editDocMany("json", text, edits)
}

function writeBytes(file: string, bytes: Buffer, mode: number): void {
  // What is put back may have stood in a folder that went with it.
  fs.mkdirSync(path.dirname(file), { recursive: true })
  writeWhole(file, bytes, mode)
}
