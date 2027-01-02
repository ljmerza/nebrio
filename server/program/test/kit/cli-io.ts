/** A made-up terminal and computer for `runCli`: collects what is printed; Ctrl+C and the answers to questions are the test's. */
import { runCli } from "../../src/cli.ts"
import type { CliIo } from "../../src/cli-io.ts"
import type { Host } from "../../src/host.ts"

export interface FakeIo {
  io: CliIo
  out(): string
  err(): string
  text(): string
  /** Ctrl+C, or SIGTERM: the same to a command. */
  end(): void
  asked: string[]
}
export type More = Partial<CliIo> & { /** Given to its questions in turn; with them the output is a terminal. */ answers?: boolean[]; /** Standard input. */ input?: string }

const nobody = (): never => {
  throw new Error("this computer was looked at")
}
/** A computer that nothing may be asked of. */
export const noHost = new Proxy({ programFolder: "/nowhere", version: "1.0.0", node: process.execPath }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : nobody) }) as unknown as Host

export function fakeIo(w: { env: NodeJS.ProcessEnv; home: string }, { answers, input, ...more }: More = {}): FakeIo {
  let out = ""
  let err = ""
  const ends = new Set<() => void>()
  const asked: string[] = []
  const io: CliIo = {
    out: (s) => void (out += s),
    err: (s) => void (err += s),
    tty: answers !== undefined,
    env: w.env,
    home: w.home,
    platform: "linux",
    host: noHost,
    cwd: () => w.home,
    now: Date.now,
    columns: () => undefined,
    parentPid: () => process.pid,
    parents: async () => [],
    readAll: async (max) => (input === undefined || [...input].length > max ? null : input.trim()),
    onEnd(fn) {
      ends.add(fn)
      return () => void ends.delete(fn)
    },
    run: async () => nobody(),
    ...(answers ? { ask: async (q: string) => {
      asked.push(q)
      if (asked.length > answers.length) throw new Error(`asked more than thought: ${q}`)
      return answers[asked.length - 1]!
    } } : {}),
    ...more,
  }
  return { io, out: () => out, err: () => err, text: () => out + err, end: () => [...ends].forEach((f) => f()), asked }
}

export interface Ran {
  code: number
  out: string
  err: string
  asked: string[]
}
/** Runs `nebrio <args>` to its end. */
export async function run(w: { env: NodeJS.ProcessEnv; home: string }, args: string[], more?: More): Promise<Ran> {
  const io = fakeIo(w, more)
  const code = await runCli(args, io.io)
  return { code, out: io.out(), err: io.err(), asked: io.asked }
}

/** The shell of an agent, with every variable that marks it unset. */
export const inAgent: More = { parents: async () => [{ pid: 9_400_002, argv: ["-bash"], marked: false }, { pid: 9_400_001, argv: ["/home/priya/.local/bin/claude", "--resume"], marked: false }] }
