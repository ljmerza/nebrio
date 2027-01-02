/**
 * A stand-in for `docker`, for `try-real-docker.sh` alone: the words that script uses and no other. An image is the program as the recipe lays it
 * out; a container is its real first process under `kit/container.ts`, with a folder for a volume. It shuts nothing in and builds nothing.
 *
 *   node docker.ts <folder> <words…>          every call is written to <folder>/calls.jsonl
 */
import { spawn } from "node:child_process"
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { below, Container, insideEnv, endContainer, layOut, toolsIn, until, type Inside } from "./container.ts"
import { read, readDockerfile } from "./recipe.ts"
import { tar } from "../../../test/releases/archive.ts"

const [at, ...words] = process.argv.slice(2) as [string, ...string[]]
const place = (...p: string[]): string => path.join(at, ...p)
if (words[0] !== "monitor") appendFileSync(place("calls.jsonl"), `${JSON.stringify(words)}\n`)
for (const d of ["containers", "images", "volumes"]) mkdirSync(place(d), { recursive: true })
// What `npm ci` brings in a real build lies above the images, where Node finds it on its way up. Two may begin at once.
try {
  symlinkSync(fileURLToPath(new URL("../../../node_modules", import.meta.url)), place("node_modules"))
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
}
/** What a test wants to go wrong: words that a call begins with. */
const breaks: string[] = existsSync(place("breaks.json")) ? JSON.parse(read(place("breaks.json"))) : []

interface Image { labels: string[]; words: Record<string, string>; program: string }
interface Kept { name: string; labels: string[]; image: Image; inside: Inside; ports: string[]; pid?: number; code?: number | null }
const json = <T>(f: string): T => JSON.parse(readFileSync(f, "utf8")) as T
const no = (says: string, code = 1): never => {
  console.error(`Error: ${says}`)
  process.exit(code)
}
const image = (n: string): Image => (existsSync(place("images", `${n}.json`)) ? json(place("images", `${n}.json`)) : no(`No such image: ${n}`))
const file = (n: string): string => place("containers", `${n}.json`)
const container = (n: string): Kept => (existsSync(file(n)) ? json(file(n)) : no(`No such container: ${n}`))
/** Written beside and then named: its monitor writes it while another call reads it. */
const keep = (k: Kept): void => {
  const beside = `${file(k.name)}.${process.pid}`
  writeFileSync(beside, JSON.stringify(k))
  renameSync(beside, file(k.name))
}
const all = (): Kept[] => readdirSync(place("containers")).filter((f) => f.endsWith(".json")).map((f) => json(place("containers", f)))

/** Options, each with what follows it where it takes something; the first word that is none ends them. */
function options(takes: string, alone: string, from: string[]): { get(n: string): string[]; rest: string[] } {
  const got = new Map<string, string[]>()
  let i = 0
  for (; from[i]?.startsWith("-"); i++) {
    const [n, v] = from[i]!.split(/=(.*)/s) as [string, string?]
    if (alone.split(" ").includes(n)) got.set(n, [])
    else if (takes.split(" ").includes(n)) got.set(n, [...(got.get(n) ?? []), v ?? from[++i]!])
    else no(`unknown flag: ${n}`, 125)
  }
  return { get: (n) => got.get(n) ?? [], rest: from.slice(i) }
}
/** Where a volume's files lie: in a place with a short name, since sockets lie in it. `volumes/<name>` holds that place. */
function volumeAt(name: string, make: boolean): string {
  const f = place("volumes", name)
  if (existsSync(f)) return read(f)
  if (!make) no(`no such volume: ${name}`)
  let n = 1
  while (existsSync(place("..", `v${n}`))) n++
  mkdirSync(place("..", `v${n}`), { mode: 0o700 })
  writeFileSync(f, path.resolve(place("..", `v${n}`)))
  return read(f)
}
/** A path in the container as the place here. */
const here = (k: Pick<Kept, "inside">, s: string): string => s.replaceAll("/opt/nebrio-host/program", k.inside.program).replace(/\/data(?=\/|"|'|$|\s)/g, k.inside.volume ?? "/nowhere")

function monitor(k: Kept): void {
  delete k.code
  delete k.pid
  keep(k)
  const log = openSync(place("containers", `${k.name}.log`), "a")
  spawn(process.execPath, [fileURLToPath(import.meta.url), at, "monitor", k.name], { detached: true, stdio: ["ignore", log, log] }).unref()
  closeSync(log)
}
const running = (k: Kept): boolean => k.pid !== undefined && k.code === undefined
async function begun(n: string): Promise<void> {
  await until(() => existsSync(file(n)) && (container(n).pid !== undefined), "the container to begin")
}
async function over(n: string): Promise<void> {
  await until(() => container(n).code !== undefined, "the container to end", 60_000)
}
async function end(n: string, how: "kill" | "stop"): Promise<void> {
  const k = container(n)
  if (!running(k)) return
  if (how === "kill") endContainer(k.pid!)
  else process.kill(k.pid!, "SIGTERM")
  await over(n)
}

if (breaks.some((b) => words.join(" ").startsWith(b))) no(`${words[0]} was made to fail`)
const [word, ...rest] = words
switch (word) {
  case "version": {
    console.log("a stand-in")
    break
  }
  case "monitor": {
    const k = container(rest[0]!)
    const c = new Container(k.inside)
    for (const s of [c.child.stdout!, c.child.stderr!]) s.on("data", (d) => process.stdout.write(d))
    keep({ ...k, pid: c.pid })
    const code = await c.ended
    keep({ ...k, pid: c.pid, code })
    break
  }
  case "build": {
    const context = rest.at(-1)!
    const o = options("--label -f -t --build-arg", "--pull", rest.slice(0, -1))
    const asked = Object.fromEntries(o.get("--build-arg").map((w) => w.split(/=(.*)/s).slice(0, 2) as [string, string]))
    const recipe = readDockerfile(read(o.get("-f")[0]!))
    const known = [...Object.keys(recipe.words), ...recipe.stages.flatMap((s) => s.steps).filter((s) => s.word === "ARG").map((s) => s.text.split("=")[0]!)]
    for (const w of Object.keys(asked)) if (!known.includes(w)) no(`the recipe has no ${w}`)
    if (!/^[1-9]\d*$/.test(asked.USER_ID ?? "1000")) no("USER_ID has to be a number above 0")
    const name = o.get("-t")[0]!
    const program = layOut(context, place("images", `${name}-${Date.now()}`))
    // As the recipe's last step leaves them: the server's part and what its owner asked for.
    writeFileSync(path.join(program, "NOTICES"), `Nebrio 1.0.0, the server in a container: a stand-in\n\nws 8.22.1\n${(asked.PACKAGES ?? "").split(" ").filter(Boolean).map((p) => `\n${p} 1\n`).join("")}`)
    writeFileSync(place("images", `${name}.json`), JSON.stringify({ labels: o.get("--label"), words: asked, program } satisfies Image))
    break
  }
  case "save": {
    image(rest[0]!)
    process.stdout.write(tar([{ path: "blobs/config", body: "{}" }, { path: "blobs/one", body: tar([{ path: "opt/nebrio-host/program/version.json", body: "{}" }]) }]))
    break
  }
  case "run": {
    const o = options("--name --label --hostname --stop-timeout --cap-drop --security-opt -v -e -p --user --entrypoint", "-d --rm", rest)
    const [from, ...inner] = o.rest
    const i = image(from!)
    let volume: string | null = null
    for (const v of o.get("-v")) {
      const [what, where] = v.split(":") as [string, string]
      if (where !== "/data") {
        const there = where.replace("/opt/nebrio-host/program", i.program)
        if (!existsSync(there)) symlinkSync(what, there)
        continue
      }
      volume = volumeAt(what, true)
    }
    const ports = o.get("-p")
    const env = Object.fromEntries(o.get("-e").map((e) => e.split(/=(.*)/s).slice(0, 2) as [string, string]))
    const name = o.get("--name")[0] ?? `run-${process.pid}`
    const user = o.get("--user")[0]
    const k: Kept = { name, labels: o.get("--label"), image: i, ports, inside: { program: i.program, bin: place("bin"), volume, host: o.get("--hostname")[0] ?? name, env, ...(user !== undefined ? { uid: Number(user) } : {}) } }
    if (!existsSync(place("bin"))) toolsIn(at)
    if (env.NEBRIO_CLAUDE) env.NEBRIO_CLAUDE = here(k, env.NEBRIO_CLAUDE)
    const entry = o.get("--entrypoint")[0]
    if (entry === "sh") process.exit(i.words.AGENTS === "none" ? 0 : 1)
    if (entry === "node") {
      const c = spawn(process.execPath, inner.map((w) => here(k, w)), { env: insideEnv(k.inside), stdio: "inherit" })
      process.exitCode = await new Promise((done) => c.once("close", done))
    } else if (o.get("--name").length > 0) {
      if (existsSync(file(name))) no(`the name ${name} is taken`)
      monitor(k)
      await begun(name)
      console.log(name)
    } else {
      const c = new Container(k.inside)
      const code = await c.ended
      process.stderr.write(c.log.replaceAll("/nowhere", "/data"))
      process.exitCode = code ?? 1
    }
    break
  }
  case "exec": {
    const k = container(rest[0]!)
    if (!running(k)) no(`Container ${k.name} is not running`)
    const w = rest.slice(1)
    const line = w.join(" ")
    if (line === "id -u") console.log("1000")
    // The command itself is the server's to test; `nebrio-here.ts` knows only those that need no look at the computer.
    else if (line === "nebrio licences") console.log(read(path.join(k.inside.program, "NOTICES")))
    else if (line === "ps -eo stat=") for (const p of below(k.pid!)) console.log(p.state)
    else if (w[0] === "tree") process.exitCode = k.image.words.PACKAGES === "tree" ? 0 : 127
    // Never a whole disk here: the mark that `inside.mjs` takes for a full one.
    else if (line.includes("/dev/zero")) writeFileSync(path.join(k.inside.volume!, "home/fill"), "")
    else if (line === "rm /data/home/fill") rmSync(path.join(k.inside.volume!, "home/fill"))
    else {
      const program = w[0] === "nebrio" ? path.join(k.inside.program, "nebrio") : ({ node: process.execPath, sh: "/bin/sh" } as Record<string, string>)[w[0]!] ?? no(`no ${w[0]} in there`, 127)
      const c = spawn(program, w.slice(1).map((x) => here(k, x)), { env: insideEnv(k.inside), stdio: ["ignore", "inherit", "inherit"] })
      process.once("SIGTERM", () => c.kill())
      process.exitCode = await new Promise((done) => c.once("close", (code) => done(code ?? 1)))
    }
    break
  }
  case "stop": await end(rest[0]!, "stop"); break
  case "kill": await end(rest[0]!, "kill"); break
  case "start": case "restart": {
    if (word === "restart") await end(rest[0]!, "stop")
    monitor(container(rest[0]!))
    await begun(rest[0]!)
    break
  }
  case "rm": {
    const o = options("", "-f", rest)
    const n = o.rest[0]!
    const k = container(n)
    if (running(k)) {
      if (!rest.includes("-f")) no("it runs")
      await end(n, "kill")
    }
    rmSync(file(n))
    break
  }
  case "port": for (const p of container(rest[0]!).ports) console.log(p); break
  case "logs": process.stdout.write(read(place("containers", `${rest[0]}.log`))); break
  case "inspect": console.log(container(rest[2]!).code); break
  case "ps": {
    const o = options("--filter", "-aq", rest)
    for (const k of all()) if (k.labels.includes(o.get("--filter")[0]!.replace("label=", ""))) console.log(k.name)
    break
  }
  case "volume": {
    const [verb, ...more] = rest
    if (verb === "create") {
      const n = more.find((w, i) => !w.startsWith("-") && !more[i - 1]?.startsWith("--"))
      if (!n) no("a volume without a name")
      volumeAt(n!, true)
    } else if (verb === "rm") {
      rmSync(volumeAt(more[0]!, false), { recursive: true })
      rmSync(place("volumes", more[0]!))
    }
    else for (const v of readdirSync(place("volumes"))) if (v.includes(more[2]!.replace("name=", ""))) console.log(v)
    break
  }
  case "image": {
    const [verb, ...more] = rest
    if (verb === "rm") {
      rmSync(image(more[0]!).program, { recursive: true })
      rmSync(place("images", `${more[0]}.json`))
    } else for (const f of readdirSync(place("images"))) if (f.endsWith(".json") && f.startsWith(more[1]!.replace("*", ""))) console.log(f)
    break
  }
  default: no(`unknown command: ${word}`, 125)
}
