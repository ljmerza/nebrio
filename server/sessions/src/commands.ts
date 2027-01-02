/**
 * `commands.list`: the slash commands a folder has (PROTOCOL §6.5). Claude Code's own commands, the person's own
 * (`<config>/commands/**.md`, `<config>/skills/<name>/SKILL.md`) and the project's (`<folder>/.claude/commands/**.md`,
 * `<folder>/.claude/skills/<name>/SKILL.md`). Only files are read: nothing is started, no MCP server asked (VS-30,
 * A-47). Codex: `supported: false`.
 *
 * The person's own are those of the account in question. What an added account shares is a link for each entry (DESIGN
 * §10.5), so there links are followed; in a project, whose files anybody may have written, none is, whichever step of the way it stands for.
 */
import { stat } from "node:fs/promises"
import { join } from "node:path"
import type { CommandOffer } from "../../codec/src/index.ts"
import { guardPlain } from "./guard.ts"
import { COMMAND_FILE_MOST, COMMAND_FOLDERS_DEEP, COMMANDS_MOST, LENGTHS } from "./limits.ts"
import type { AgentKind } from "./ports.ts"
import { OWN_COMMANDS } from "./says.ts"
import { beginningOf, listDir, realPlace } from "./agent-path.ts"
import { json } from "./agent-files.ts"

export interface CommandsInput {
  agent: AgentKind
  folder?: string
  configDir?: string
}

/** What a command file says of itself: what its front matter calls `description` and `argument-hint`, or else its first line; and whether it takes words. */
export function readCommandFile(text: string): { description?: string; takes?: string; takesWords: boolean } {
  const [whole, front] = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text) ?? ["", ""]
  const body = text.slice(whole.length)
  const firstLine = body.split(/\r?\n/).find((l) => l.trim() !== "")?.replace(/^#+\s*/, "").trim()
  const description = valueIn(front, "description") || firstLine
  const takes = valueIn(front, "argument-hint")
  return { ...(description ? { description } : {}), ...(takes ? { takes } : {}), takesWords: takes !== "" || /\$ARGUMENTS|\$[1-9]/.test(body) }
}

/**
 * One text of a front matter, on one line. As YAML 1.2 has it, it goes on over every line that is indented; `>` or `|` before it makes a block of
 * what follows (§8.1), quotes have their own signs for what can't stand in them (§7.3), and elsewhere ` #` begins a remark (§6.6).
 */
function valueIn(front: string, key: string): string {
  const lines = front.split(/\r?\n/)
  const from = lines.findIndex((l) => l.startsWith(`${key}:`))
  if (from < 0) return ""
  const end = lines.findIndex((l, i) => i > from && /^\S/.test(l))
  const first = lines[from].slice(key.length + 1).trim()
  const further = lines.slice(from + 1, end < 0 ? undefined : end).map((l) => l.trim())
  const joined = (parts: string[]) => parts.filter((l) => l !== "").join(" ")
  if (/^[>|][-+1-9]{0,2}(\s+#.*)?$/.test(first)) return joined(further)
  const value = joined([first, ...further])
  const double = /^"(?:[^"\\]|\\.)*"/.exec(value)?.[0]
  if (double !== undefined) return (json(double) as string | undefined) ?? double.slice(1, -1)
  const single = /^'((?:[^']|'')*)'/.exec(value)?.[1]
  if (single !== undefined) return single.replaceAll("''", "'")
  return joined([first, ...further].map((l) => l.replace(/(^|\s+)#.*$/, "")))
}

/** What a command takes, in the form `<…>` (PROTOCOL §11.17), however its file writes it: `[name]`, `name`, `<name>`. Several stay as they are written when each is marked already. */
export function takesOf(hint: string): string {
  const marked = /^(<[^<>]*>|\[[^[\]]*\])(\s+(<[^<>]*>|\[[^[\]]*\]))*$/.test(hint)
  const text = marked ? hint.replace(/\[([^[\]]*)\]/g, "<$1>") : `<${hint.replace(/[<>[\]]/g, "")}>`
  const cut = guardPlain(text, LENGTHS.commandTakes)
  return cut.endsWith("…") ? `${cut.slice(0, -2)}…>` : cut
}

/** Whose folder the files stand in: how they are told, and whether links in it are followed. */
interface Shelf {
  from: "own" | "project"
  folder: string
  links: boolean
}

/** Where an entry really is. Throws for one a shelf without links has only through one, whichever step of the way that is. */
async function placeOn(shelf: Shelf, path: string): Promise<string> {
  const real = await realPlace(path)
  if (!shelf.links && real !== path) throw new Error("a link")
  return real
}

/** What stands in a folder of the shelf, by the alphabet; nothing where it can't be read or was gone into before, by a link that leads round. */
async function* entriesOf(shelf: Shelf, folder: string, been: Set<string>): AsyncGenerator<{ name: string; path: string; is: "file" | "folder" }> {
  const real = await placeOn(shelf, folder).catch(() => undefined)
  if (real === undefined || been.has(real)) return
  been.add(real)
  for (const { name } of (await listDir(real).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
    const path = join(folder, name)
    const at = await placeOn(shelf, path).then(stat).catch(() => undefined)
    if (at?.isDirectory()) yield { name, path, is: "folder" }
    else if (at?.isFile()) yield { name, path, is: "file" }
  }
}

/** The command files of a shelf, each with the command's name: `commands/a/b.md` is `/a:b`, `skills/c/SKILL.md` is `/c`. */
async function* commandFiles(shelf: Shelf): AsyncGenerator<{ name: string; path: string }> {
  const been = new Set<string>()
  async function* under(folder: string, prefix: string, deep: number): AsyncGenerator<{ name: string; path: string }> {
    for await (const e of entriesOf(shelf, folder, been)) {
      if (e.is === "file" && e.name.endsWith(".md")) yield { name: `/${prefix}${e.name.slice(0, -".md".length)}`, path: e.path }
      if (e.is === "folder" && deep < COMMAND_FOLDERS_DEEP) yield* under(e.path, `${prefix}${e.name}:`, deep + 1)
    }
  }
  yield* under(join(shelf.folder, "commands"), "", 0)
  for await (const e of entriesOf(shelf, join(shelf.folder, "skills"), new Set())) if (e.is === "folder") yield { name: `/${e.name}`, path: join(e.path, "SKILL.md") }
}

/** The offer of one command file; none where it can't be read. */
async function offerOf(shelf: Shelf, name: string, path: string): Promise<CommandOffer | undefined> {
  let text = ""
  try {
    await placeOn(shelf, path)
    for await (const piece of beginningOf(path, COMMAND_FILE_MOST)) text += piece
  } catch {
    return undefined
  }
  const said = readCommandFile(text)
  const c: CommandOffer = { name: guardPlain(name, LENGTHS.commandName), wordsExpected: said.takesWords, from: shelf.from, terminalOnly: false, sweeping: false, signsOutAll: false }
  if (said.description) c.description = guardPlain(said.description, LENGTHS.commandDescription)
  if (said.takes) c.takes = takesOf(said.takes)
  return c
}

export async function listCommands(i: CommandsInput): Promise<{ supported: boolean; commands: CommandOffer[] }> {
  if (i.agent === "codex") return { supported: false, commands: [] }
  const out = new Map<string, CommandOffer>()
  for (const own of OWN_COMMANDS) {
    const c: CommandOffer = { name: own.name, description: own.does, wordsExpected: false, from: "agent", terminalOnly: own.terminalOnly === true, sweeping: own.sweeping === true, signsOutAll: own.signsOutAll === true }
    if (own.takes) c.takes = own.takes
    out.set(c.name, c)
  }
  const shelves: Shelf[] = []
  if (i.configDir) shelves.push({ from: "own", folder: i.configDir, links: true })
  // The way to the project itself is the person's own.
  const project = i.folder && (await realPlace(i.folder).catch(() => undefined))
  if (project) shelves.push({ from: "project", folder: join(project, ".claude"), links: false })
  // The project's stand before the person's of the same name, as these before the agent's.
  for (const shelf of shelves) {
    for await (const { name, path } of commandFiles(shelf)) {
      const c = await offerOf(shelf, name, path)
      if (c) out.set(c.name, c)
    }
  }
  return { supported: true, commands: [...out.values()].slice(0, COMMANDS_MOST) }
}
