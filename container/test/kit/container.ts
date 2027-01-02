/**
 * A stand-in container: the program laid out as the recipe lays it out, and its real first process, with the one thing a container gives it that a
 * program can have elsewhere too: children without parents come to it (prctl(2), PR_SET_CHILD_SUBREAPER). It shuts nothing in.
 */
import { spawn, type ChildProcess } from "node:child_process"
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { followed, read, readDockerfile, seenIn, sees, type Stage } from "./recipe.ts"

const KIT = path.dirname(fileURLToPath(import.meta.url))
/** Starts a program as the one that children without parents come to. 36 is PR_SET_CHILD_SUBREAPER; it outlasts exec(2). */
const FIRST = "import ctypes, os, sys\nassert ctypes.CDLL(None).prctl(36, 1, 0, 0, 0) == 0\nos.execv(sys.argv[1], sys.argv[1:])"

/** All that is on the PATH in there: what the scripts call, and no agent, whatever this computer has. */
export function toolsIn(folder: string): string {
  const bin = path.join(folder, "bin")
  mkdirSync(bin, { recursive: true })
  for (const n of ["cat", "dirname", "flock", "grep", "readlink", "rm", "sh", "sleep"]) symlinkSync(existsSync(`/usr/bin/${n}`) ? `/usr/bin/${n}` : `/bin/${n}`, path.join(bin, n))
  symlinkSync(process.execPath, path.join(bin, "node"))
  return bin
}

/** The program as the recipe puts it into the image, from a tree with this folder in it. Only `nebrio` is the tests' own (`nebrio-here.ts`). */
export function layOut(tree: string, to: string): string {
  const recipe = readDockerfile(read(path.join(tree, "container/Dockerfile")))
  const program = followed(recipe).stages.find((s: Stage) => s.name === "program")!
  if (!program.steps.some((s) => s.word === "COPY" && s.text === ". .")) throw new Error("the recipe copies otherwise than this knows")
  // The program of the notices is set aside before the image is filled.
  for (const f of seenIn(tree, sees(read(path.join(tree, "container/Dockerfile.dockerignore")))).filter((x) => !x.startsWith("notices/"))) {
    mkdirSync(path.dirname(path.join(to, f)), { recursive: true })
    cpSync(path.join(tree, f), path.join(to, f))
  }
  chmodSync(path.join(to, "container/first.sh"), 0o755)
  // Laid in beside the program's own files, so that what it imports is the laid-out program.
  mkdirSync(path.join(to, "container/test/kit"), { recursive: true })
  cpSync(path.join(KIT, "nebrio-here.ts"), path.join(to, "container/test/kit/nebrio-here.ts"))
  writeFileSync(path.join(to, "nebrio"), `#!/bin/sh\nexec node '${to}/container/test/kit/nebrio-here.ts' "$@"\n`)
  chmodSync(path.join(to, "nebrio"), 0o755)
  return to
}

export interface Inside {
  /** The laid-out program. */
  program: string
  bin: string
  /** The volume; null: none was given. */
  volume: string | null
  host: string
  uid?: number
  env?: Record<string, string>
}
/** All that a process in there gets of an environment. */
export const insideEnv = (i: Inside): Record<string, string> => ({
  PATH: i.bin, LANG: "C.UTF-8", SHELL: "/bin/sh", TERM: "xterm-256color", container: "oci",
  HOME: path.join(i.volume ?? "/nowhere", "home"), NEBRIO_STATE: path.join(i.volume ?? "/nowhere", "state"),
  NODE_OPTIONS: `--import=${KIT}/inside.mjs`, STANDIN_MOUNTS: i.volume ?? "", STANDIN_HOST: i.host,
  ...(i.uid !== undefined ? { STANDIN_UID: String(i.uid) } : {}), ...i.env,
})

export class Container {
  readonly child: ChildProcess
  readonly inside: Inside
  log = ""
  readonly ended: Promise<number | null>
  constructor(inside: Inside, words: string[] = [], first = path.join(inside.program, "container/first.sh")) {
    this.inside = inside
    this.child = spawn("/usr/bin/python3", ["-c", FIRST, first, ...words], { env: insideEnv(inside), stdio: ["ignore", "pipe", "pipe"], cwd: inside.volume ?? inside.program })
    for (const s of [this.child.stdout!, this.child.stderr!]) s.setEncoding("utf8").on("data", (d: string) => (this.log += d))
    this.ended = new Promise((done) => this.child.once("exit", (code) => done(code)))
  }
  get pid(): number {
    return this.child.pid!
  }
  /** A program run in it, as `docker exec` does. */
  exec(words: string[], ms = 60_000): Promise<{ code: number | null; out: string }> {
    return new Promise((done) => {
      const c = spawn(words[0] === "nebrio" ? path.join(this.inside.program, "nebrio") : words[0]!, words.slice(1), { env: insideEnv(this.inside), stdio: ["ignore", "pipe", "pipe"], timeout: ms })
      let out = ""
      for (const s of [c.stdout, c.stderr]) s.setEncoding("utf8").on("data", (d: string) => (out += d))
      c.once("close", (code) => done({ code, out }))
    })
  }
  healthy(): Promise<{ code: number | null; out: string }> {
    return this.exec([process.execPath, path.join(this.inside.program, "container/healthy.ts")])
  }
  /** As the kernel does when a container is killed: everybody at once, and nobody is asked. */
  async kill(): Promise<void> {
    endContainer(this.pid)
    await this.ended
  }
}

export interface Process { pid: number; parent: number; state: string; name: string }
export function processes(): Process[] {
  return readdirSync("/proc").filter((n) => /^\d+$/.test(n)).flatMap((n) => {
    try {
      const s = readFileSync(`/proc/${n}/stat`, "latin1")
      const [state, parent] = s.slice(s.lastIndexOf(")") + 2).split(" ")
      return [{ pid: Number(n), parent: Number(parent), state: state!, name: s.slice(s.indexOf("(") + 1, s.lastIndexOf(")")) }]
    } catch {
      return []
    }
  })
}
/** Everybody below a process. */
export function below(pid: number, all = processes()): Process[] {
  const found = new Set([pid])
  for (let had = 0; had !== found.size; ) {
    had = found.size
    for (const p of all) if (found.has(p.parent)) found.add(p.pid)
  }
  return all.filter((p) => p.pid !== pid && found.has(p.pid))
}
export function endContainer(pid: number): void {
  // The first one stands still meanwhile, so that nobody new is looked over.
  const send = (p: number, s: NodeJS.Signals): void => {
    try {
      process.kill(p, s)
    } catch {
      /* gone */
    }
  }
  send(pid, "SIGSTOP")
  for (const p of below(pid)) send(p.pid, "SIGKILL")
  send(pid, "SIGKILL")
}
export async function until<T>(look: () => T | Promise<T>, what: string, ms = 90_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; ; await new Promise((d) => setTimeout(d, 25))) {
    const got = await look()
    if (got) return got
    if (Date.now() > end) throw new Error(`waited in vain for ${what}`)
  }
}
