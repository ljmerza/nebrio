/** What every command is given, how its words are read, and the few ways in which one ends. */
import { writeCli } from "../../codec/src/index.ts"
import type { Ancestor } from "./from-agent.ts"
import { typedIn, type TypedIn } from "./from-agent.ts"
import type { SignInRun } from "./cli-accounts.ts"
import type { Host } from "./host.ts"
import { lockIsHeld } from "./lock.ts"
import { EXIT } from "./numbers.ts"
import { command, type Answer, type Reach } from "./owner-client.ts"
import type { Whereabouts } from "./whereabouts.ts"
import { refusedLine, type RefusedCause } from "./refused.ts"
import { ours, safeText } from "./safe-line.ts"

/** An answer that came over the socket, as the line for `--json`: nothing is known of it here, and the contract's own writer takes only what is right. */
export const line = (kind: Parameters<typeof writeCli>[0], said: unknown): string => `${writeCli(kind, said as Parameters<typeof writeCli>[1]).trimEnd()}\n`

export interface CliIo {
  out(s: string): void
  err(s: string): void
  /** Standard output is a terminal. */
  tty: boolean
  env: NodeJS.ProcessEnv
  home: string
  platform: NodeJS.Platform
  host: Host
  cwd(): string
  now(): number
  columns(): number | undefined
  /** The process this command was started by. */
  parentPid(): number
  /** The processes it came from, the nearest first (SAFETY TS-3, TS-16). */
  parents(): Promise<Ancestor[]>
  /** Asks the person yes or no; absent where standard input is no terminal. */
  ask?(question: string): Promise<boolean>
  /** Asks for something nobody is to read over the shoulder: what is typed isn't shown. Null: they ended it. Absent like `ask`. */
  askHidden?(question: string): Promise<string | null>
  /** Runs a program in this very terminal: an agent's own sign-in. */
  runHere?(r: SignInRun): { ended: Promise<void>; end(): void }
  /** Puts a held session on this screen; its exit code. */
  attach?(folder: string, id: string): Promise<number>
  /** All of standard input, at most so many characters; null when there is more. */
  readAll(max: number): Promise<string | null>
  /** Calls `fn` once when the person ends the command (Ctrl+C) or somebody else does (SIGTERM); returns how to stop listening. */
  onEnd(fn: () => void): () => void
  /** `nebrio run`. */
  run(state: string): Promise<number>
}

/** Every option, whether a value follows, and the commands that have it (none named: all). */
const OPTIONS = {
  "--address": { value: true, of: ["accounts"] },
  "--agent": { value: true, of: ["accounts"] },
  "--as": { value: true, of: ["accounts"] },
  "--beside": {},
  "--browser": { of: ["sealed"] },
  "--clean": { of: ["sealed"] },
  "--clear": { of: ["way-in", "notices"] },
  "--copy": { of: ["sealed"] },
  "--dark": { of: ["pair"] },
  "--device": { value: true, of: ["logs"] },
  "--disk": { value: true, of: ["sealed"] },
  "--done": { value: true, of: ["work"] },
  "--finish": { value: true, of: ["sealed"] },
  "--folder": { value: true, of: ["sealed"] },
  "--follow": { of: ["sealed", "logs"] },
  "--forget-everything": { of: ["uninstall"] },
  "--help": {},
  "--image": { value: true, of: ["sealed"] },
  "--internet": { of: ["sealed"] },
  "--isolated": { of: ["accounts"] },
  "--json": {},
  "--key": { of: ["accounts"] },
  "--key-from-stdin": { of: ["accounts"] },
  "--leave-older-sessions": { of: ["setup"] },
  "--light": { of: ["pair"] },
  "--lines": { value: true, of: ["logs"] },
  "--look": { of: ["setup"] },
  "--minutes": { value: true, of: ["sealed"] },
  "--model": { value: true, of: ["accounts"] },
  "--no-follow": { of: ["sealed"] },
  "--no-input": {},
  "--no-internet": { of: ["sealed"] },
  "--no-wait": { of: ["sealed"] },
  "--of": { value: true, of: ["work"] },
  "--on": { value: true, of: ["sealed"] },
  "--pid": { value: true, of: ["work"] },
  "--port": { value: true, of: ["setup"] },
  "--preset": { value: true, of: ["sealed"] },
  "--reach": { value: true, of: ["sealed"] },
  "--read": { value: true, of: ["sealed"] },
  "--share": { value: true, of: ["accounts"] },
  "--since": { value: true, of: ["logs"] },
  "--site": { value: true, of: ["sealed"] },
  "--small-model": { value: true, of: ["accounts"] },
  "--state": { value: true },
  "--ticket": { value: true, of: ["isolated"] },
  "--tools": { value: true, of: ["sealed"] },
  "--wait": { of: ["sealed"] },
  "--yes": {},
} as const satisfies Record<string, { value?: true; of?: readonly string[] }>
type Option = keyof typeof OPTIONS
/** The words `--clean` may have behind a `=`. */
const CLEAN = "--clean="

export interface Said {
  words: string[]
  /** Where in the words `--` stood. Nothing behind it is a switch, even if it looks like one. */
  dashesAt?: number
  has(o: Option): boolean
  /** The last one said. */
  value(o: Option): string | undefined
  values(o: Option): string[]
}

export function parse(argv: readonly string[]): Said | { bad: string; command?: string } {
  const words: string[] = []
  const got = new Map<Option, string[]>()
  let dashesAt: number | undefined
  const bad = (says: string): { bad: string; command?: string } => ({ bad: says, ...(words[0] !== undefined ? { command: words[0] } : {}) })
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (dashesAt !== undefined || a === "-" || !/^-/.test(a)) words.push(a)
    else if (a === "--") dashesAt = words.length
    else {
      const name = (a === "-h" ? "--help" : a === "-y" ? "--yes" : a.startsWith(CLEAN) ? "--clean" : a) as Option
      const o: { value?: true; of?: readonly string[] } | undefined = Object.hasOwn(OPTIONS, name) ? OPTIONS[name] : undefined
      if (!o || (o.of && !o.of.includes(words[0] ?? ""))) return bad(`${a} isn't an option${words[0] ? ` of \`nebrio ${words[0]}\`` : ""}.`)
      let v = a.startsWith(CLEAN) ? a.slice(CLEAN.length) : ""
      if (a === CLEAN) return bad("--clean stands alone, or: --clean=project-too.")
      if (o.value) {
        const next = argv[++i]
        // Another option there: a value was forgotten, and that option must not be taken for it.
        if (!next || next.startsWith("--")) return bad(`${a} needs a value.`)
        v = next
      }
      got.set(name, [...(got.get(name) ?? []), v])
    }
  }
  return { words, ...(dashesAt !== undefined ? { dashesAt } : {}), has: (o) => got.has(o), value: (o) => got.get(o)?.at(-1), values: (o) => got.get(o) ?? [] }
}

/** Where the server isn't: the one sentence of the contract, and for people how it is started. */
export const NOT_RUNNING = "The server isn't running."
const START_IT = "Start it with `nebrio setup`. In a container it is the main process: `nebrio run`."
/** Its lock is held and nothing answers yet. */
export const STILL_STARTING = "Ask once more in a few seconds: the server has begun and doesn't answer yet."
const BROKEN = "The server broke while doing this; see `nebrio logs`."

/** One command being run. */
export class Ctx {
  readonly io: CliIo
  readonly said: Said
  readonly lies: Whereabouts
  readonly json: boolean

  constructor(io: CliIo, said: Said, lies: Whereabouts) {
    this.io = io
    this.said = said
    this.lies = lies
    this.json = said.has("--json")
  }

  /** Somebody is there to answer: a terminal at both ends, and nobody said that none is to be asked (SAFETY NS-27). */
  get ask(): ((question: string) => Promise<boolean>) | undefined {
    const { ask, tty } = this.io
    return ask && tty && !this.json && !this.said.has("--yes") && !this.said.has("--no-input") ? (q) => ask(safeLines(q)) : undefined
  }
  get yes(): boolean {
    return this.said.has("--yes")
  }

  /** One value for a script. */
  value(o: unknown): void {
    this.io.out(`${JSON.stringify(o)}\n`)
  }
  /** Done: the value for a script, the command's own line for a person. */
  done(o: unknown, says: string): number {
    if (this.json) this.value(o)
    else for (const l of says.split("\n")) this.io.out(ours(l))
    return EXIT.ok
  }
  /** Refused: why, what can be done, and the number it ends with. `more`: for people alone. */
  no(exitCode: number, says: unknown, cause: RefusedCause = "other", more?: string): number {
    if (this.json) this.io.out(refusedLine(cause, says, exitCode))
    else {
      this.io.err(ours(safeText(String(says ?? "The server said no."))))
      if (more) this.io.err(ours(more))
    }
    return exitCode
  }
  usage(says: string, exitCode: number = EXIT.usage): number {
    return this.no(exitCode, says, "usage")
  }

  /** The server isn't there, or doesn't answer. `noServer`: this command's own number for it. */
  unreachable(r: Exclude<Reach, { kind: "answer" }>, noServer: number = EXIT.noServer): number {
    return r.kind === "broken" ? this.no(EXIT.failed, BROKEN, "other") : lockIsHeld(this.lies.state, this.io.now) ? this.no(noServer, STILL_STARTING, "server_not_running") : this.no(noServer, NOT_RUNNING, "server_not_running", START_IT)
  }
  /** One command to one socket; a number: it was refused or couldn't be reached, and that has been said. */
  async tell(socket: string, c: Record<string, unknown>, o: { ms?: number; noServer?: number; code?: (n: number) => number; back?: (a: Answer) => boolean; quiet?: true } = {}): Promise<Answer | number> {
    const r = await command(socket, c, o.ms)
    // The caller does it without the server, or says it.
    if (o.quiet && r.kind === "not_running") return o.noServer!
    if (r.kind !== "answer") return this.unreachable(r, o.noServer)
    if (r.answer.ok !== false || o.back?.(r.answer)) return r.answer
    const code = typeof r.answer.exitCode === "number" ? r.answer.exitCode : EXIT.failed
    return this.no(o.code ? o.code(code) : code, r.answer.says, r.answer.cause as RefusedCause | undefined)
  }
  owner(c: Record<string, unknown>, o?: Parameters<Ctx["tell"]>[2]): Promise<Answer | number> {
    return this.tell(this.lies.commandSocket, c, o)
  }
  wayIn(c: Record<string, unknown>): Promise<Answer | number> {
    return this.tell(this.lies.wayInSocket, c)
  }

  /** Refused inside an agent's session: what only the person at the computer gives (SAFETY NS-8). Null: it is the owner's own shell. */
  async ownShellOnly(what: string): Promise<number | null> {
    return (await this.from()).agent === undefined ? null : this.no(EXIT.notYours, `${what} from inside an agent's session. Do it in a shell of your own.`, "from_an_agent")
  }

  /** Whose shell this is: for the server, which knows the sessions. */
  async from(): Promise<TypedIn> {
    return typedIn(this.io.env, await this.io.parents().catch(() => []))
  }
}

/** A question may have several lines; each is made safe by itself. */
const safeLines = (q: string): string => q.split("\n").map(safeText).join("\n")
