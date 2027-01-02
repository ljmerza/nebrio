/** The program behind `FakeNebrio`. */
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Gates } from "../agents/gates.ts"
import { leaveMark } from "../marks.ts"
import * as N from "../numbers.ts"
import type { Books, NebrioPlay, NebrioSettings, Refusals, Work } from "./nebrio.ts"

const settings: NebrioSettings = JSON.parse(process.argv[2])
const argv = process.argv.slice(3)
const play: NebrioPlay = JSON.parse(readFileSync(join(settings.folder, "play.json"), "utf8"))
const json = argv.includes("--json")
const out = (text: string) => process.stdout.write(text + "\n")
const refuse = (cause: keyof Refusals): never => {
  const r = settings.refusals[cause]
  if (json) out(JSON.stringify(r))
  else process.stderr.write(r.says + "\n")
  process.exit(r.exitCode)
}
const usage = (text: string): never => {
  process.stderr.write(text + "\n")
  process.exit(64)
}
// It ends with the test that made it: its folder is gone then.
setInterval(() => existsSync(settings.folder) || process.exit(0), 250).unref()
leaveMark(settings.folder, "nebrio", argv)

/** Changes the books with no other call between. */
function change<T>(f: (b: Books) => T): T {
  const lock = join(settings.folder, "lock")
  for (;;) {
    try {
      mkdirSync(lock)
      break
    } catch {
      if (!existsSync(settings.folder)) process.exit(0)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3)
    }
  }
  const release = () => rmSync(lock, { recursive: true, force: true })
  process.on("exit", release) // a refusal ends the process in the middle of a change
  const at = join(settings.folder, "books.json")
  const books: Books = existsSync(at) ? JSON.parse(readFileSync(at, "utf8")) : { work: [], told: {} }
  const got = f(books)
  writeFileSync(`${at}.new`, JSON.stringify(books))
  renameSync(`${at}.new`, at)
  release()
  process.off("exit", release)
  return got
}

const HELP = `Announces work that can't be seen from outside, under the session this is called from.

  id=$(nebrio work begin "Build the site" || true)
  nebrio work say "$id" "half of it" --done 1 --of 2 || true
  nebrio work end "$id" failed "no space left" || true
  nebrio work end "$id" || true`

function work(verb: string | undefined, rest: string[]): void {
  if (verb === "--help" || rest.includes("--help")) return void out(HELP)
  const options: Record<string, string> = {}
  const words: string[] = []
  const known = { begin: ["--pid"], say: ["--done", "--of"], end: [] as string[] }[verb ?? ""] ?? usage("nebrio work begin|say|end")
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--json") continue
    if (known.includes(rest[i])) options[rest[i]] = /^\d+$/.test(rest[i + 1] ?? "") ? rest[++i] : usage(`${rest[i]} takes a number`)
    else if (rest[i].startsWith("--")) usage(`unknown option ${rest[i]}`)
    else words.push(rest[i])
  }
  const [first, ...more] = words
  if (first === undefined) usage(verb === "begin" ? "a name is needed" : "an id is needed")
  // Its `begin` failed, and the script goes on.
  if (verb !== "begin" && first === "") return
  if (play.down) refuse("server_not_running")
  const sessionId = play.sessions?.[process.env.NEBRIO_SESSION_KEY ?? ""]
  if (verb === "begin" && first.trim() === "") usage("a name is needed")
  if (!sessionId) return refuse(verb === "begin" ? "no_session" : "not_found")
  const now = Date.now()
  if (verb === "begin") {
    const made = change((b) => {
      const mine = b.work.filter((w) => w.sessionId === sessionId)
      if (mine.filter((w) => !w.ended).length >= N.WORK_RUNNING || mine.filter((w) => w.at > now - N.HOUR_MS).length >= N.WORK_BEGUN_PER_HOUR) refuse("too_many")
      const one: Work = { workId: `w-${randomBytes(4).toString("hex")}`, sessionId, name: first.slice(0, N.WORK_NAME_CHARS), pid: Number(options["--pid"] ?? process.ppid), at: now, passedOver: 0 }
      b.work.push(one)
      return one
    })
    return void out(json ? JSON.stringify({ workId: made.workId, sessionId, at: made.at }) : made.workId)
  }
  change((b) => {
    const one = b.work.find((w) => w.workId === first && w.sessionId === sessionId) ?? refuse("not_found")
    if (one.ended) return // what ended stays as it ended
    if (verb === "say") {
      if (one.said && now - one.said.at < N.WORK_SAID_EVERY_MS) return void one.passedOver++
      one.said = { ...(more.length ? { words: more.join(" ").slice(0, N.WORK_WORDS_CHARS) } : {}), ...(options["--done"] ? { done: Number(options["--done"]) } : {}), ...(options["--of"] ? { of: Number(options["--of"]) } : {}), at: now }
      return
    }
    const how = (["done", "failed", "stopped"] as const).find((h) => h === more[0])
    const last = (how ? more.slice(1) : more).join(" ").slice(0, N.WORK_WORDS_CHARS)
    one.ended = { how: how ?? "done", ...(last ? { words: last } : {}), at: now }
  })
}

async function isolated(args: string[]): Promise<void> {
  if (play.down) refuse("server_not_running")
  const key = args.join(" ")
  const mine = (play.isolated ?? []).filter((x) => x.args.join(" ") === key)
  if (!mine.length) usage(`the play says nothing for: nebrio isolated ${key}`)
  const nth = change((b) => (b.told[key] = (b.told[key] ?? 0) + 1))
  const it = mine[Math.min(nth, mine.length) - 1]
  if (it.until) await new Gates(join(settings.folder, "gates")).pass(it.until)
  out(it.says)
  process.exit(it.exitCode ?? 0)
}

if (argv[0] === "work") work(argv[1], argv.slice(2))
else if (argv[0] === "isolated") await isolated(argv.slice(1))
else usage("this stand-in knows `work` and `isolated` only")
