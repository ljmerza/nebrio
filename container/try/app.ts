/**
 * The app's side of `try-real-docker.sh`: the tests' app of the server's tree, in steps that outlive a container.
 *
 *   node app.ts pair <file> <command…>     runs the command (it ends in `nebrio pair --json`), pairs by its link, keeps the pairing in <file>
 *   node app.ts facts <file>               connects with it and prints what the server says of itself
 *   node app.ts session <file> <folder>    starts a session there and waits for the agent's answer
 *
 * It ends with 0, or with 1 and why. The pairing is a made-up device's; the file is the script's own and goes with the rest.
 */
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { FakeApp } from "../../test/app/fake-app.ts"

/** For each thing that is waited for. A container's first session starts a terminal, a program and its hooks: seconds, on a small computer ten times that. */
const WAIT_MS = 60_000
const LOOK_MS = 200

const [step, file, ...rest] = process.argv.slice(2)
if (!step || !file) throw new Error("say the step and the file")

async function until<T>(look: () => T | undefined | false | null | Promise<T | undefined | false | null>, what: string): Promise<T> {
  for (const end = Date.now() + WAIT_MS; ; await new Promise((d) => setTimeout(d, LOOK_MS))) {
    const got = await look()
    if (got) return got
    if (Date.now() > end) throw new Error(`waited in vain for ${what}`)
  }
}

async function pair(): Promise<void> {
  const shows = spawn(rest[0]!, rest.slice(1), { stdio: ["ignore", "pipe", "inherit"] })
  try {
    const lines: Record<string, any>[] = []
    let ended = false
    shows.once("close", () => (ended = true))
    createInterface({ input: shows.stdout }).on("line", (l) => void lines.push(JSON.parse(l)))
    const next = (what: string) => until(() => lines.shift() ?? (ended && { says: "the command has ended" }), what)
    const code = await next("the code")
    if (typeof code.link !== "string") throw new Error(`no code: ${JSON.stringify(code)}`)
    const app = await FakeApp.pair(code.link)
    const last = await next("the server to say that it is paired")
    if (last.kind !== "paired") throw new Error(`not paired: ${JSON.stringify(last)}`)
    writeFileSync(file!, JSON.stringify({ way: app.way, credential: app.credential, appMark: app.appMark, link: code.link }), { mode: 0o600 })
    console.log(JSON.stringify({ addresses: new URL(code.link).hash.slice(1).split("&").filter((p) => /^(at|paired)=/.test(p)) }))
  } finally {
    shows.kill()
  }
}

async function connected(): Promise<any> {
  const kept = JSON.parse(readFileSync(file!, "utf8"))
  const app = new FakeApp(kept.way, kept.credential)
  app.appMark = kept.appMark
  return app.connect()
}

async function facts(): Promise<void> {
  const live = await connected()
  const s = live.snapshot
  const sealed = await live.ask({ type: "sealed.status", refresh: false })
  const update = (s.agents as any[]).map((a) => ({ agent: a.agent, why: a.update?.switch?.why }))
  console.log(JSON.stringify({ serverId: s.server.serverId, name: s.server.name, machine: s.server.machine, addresses: s.server.addresses, statedAddress: s.server.statedAddress, projectsFolder: s.server.projectsFolder, serverUpdate: s.serverUpdate?.switch, agentUpdates: update, sealed: sealed.refused?.cause ?? "answered", canSealed: s.server.can.sealed, complaints: live.complaints }))
}

async function session(): Promise<void> {
  const live = await connected()
  let more: Record<string, unknown> = {}
  const text = "Say hello from the container"
  let id = ""
  while (!id) {
    const o = await live.ask({ type: "session.start", folder: rest[0], agent: "claude_code", caution: "ask", firstMessage: { messageId: `m-${randomBytes(6).toString("hex")}`, text, attachments: [] }, ...more }, { within: WAIT_MS })
    const r = o.refused
    if (o.ok) id = o.ok.sessionId
    else if (r?.cause === "needs_trust" && !more.trust) more = { ...more, trust: { questionId: r.trust.id, digest: r.trust.digest } }
    else throw new Error(`the session doesn't start: ${JSON.stringify(o)}`)
  }
  const reply = await until(async () => {
    const o = await live.ask({ type: "chat.page", conversation: { sessionId: id }, before: 1_000_000_000, limit: 60 })
    return o.ok?.entries.find((e: any) => e.kind === "reply" && e.markdown)
  }, "the agent's answer")
  console.log(JSON.stringify({ sessionId: id, reply: String(reply.markdown).slice(0, 200) }))
}

const steps: Record<string, () => Promise<void>> = { pair, facts, session }
try {
  await (steps[step] ?? (() => Promise.reject(new Error(`no step ${step}`))))()
  process.exit(0)
} catch (e) {
  console.error((e as Error).message)
  process.exit(1)
}
