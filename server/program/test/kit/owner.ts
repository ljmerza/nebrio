/** The server's two sockets, made up: a command alone against them, and what it said there. */
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { fakeIo, run, type FakeIo, type More, type Ran } from "./cli-io.ts"
import { runCli } from "../../src/cli.ts"
import { makeWorld, type World } from "./scratch.ts"
import { SAMPLES } from "../../../../test/contract.ts"

export type Cmd = Record<string, any>
/** What is answered: one object, several (each a line), or nothing yet; `null` closes without a word. */
export type Answers = (cmd: Cmd, more: (o: object) => void, close: () => void) => object | object[] | null | undefined

export interface OwnerWorld {
  w: World
  heard: Cmd[]
  answer: Answers
  run(args: string[], more?: More): Promise<Ran>
  begin(args: string[], more?: More): { io: FakeIo; done: Promise<number> }
}

export async function withOwner(answer: Answers, f: (x: OwnerWorld) => Promise<void>): Promise<void> {
  const w = makeWorld()
  fs.mkdirSync(w.runtime, { recursive: true, mode: 0o700 })
  const x: OwnerWorld = {
    w, heard: [], answer,
    run: (args, more) => run(w, args, more),
    begin(args, more) {
      const io = fakeIo(w, more)
      return { io, done: runCli(args, io.io) }
    },
  }
  const open = new Set<net.Socket>()
  const servers = ["owner.sock", "admin.sock"].map((name) => {
    const s = net.createServer((c) => {
      open.add(c)
      c.on("close", () => open.delete(c)).on("error", () => {})
      let buf = ""
      const say = (o: object): void => void c.write(`${JSON.stringify(o)}\n`)
      c.setEncoding("utf8").on("data", (d: string) => {
        buf += d
        for (let i: number; (i = buf.indexOf("\n")) >= 0; ) {
          const cmd = JSON.parse(buf.slice(0, i)) as Cmd
          buf = buf.slice(i + 1)
          x.heard.push({ at: name === "admin.sock" ? "way_in" : "owner", ...cmd })
          const a = x.answer({ at: name === "admin.sock" ? "way_in" : "owner", ...cmd }, say, () => c.end())
          if (a === null) c.end()
          else if (a !== undefined) for (const o of Array.isArray(a) ? a : [a]) say(o)
        }
      })
    })
    return new Promise<net.Server>((r) => s.listen(path.join(w.runtime, name), () => r(s)))
  })
  try {
    await Promise.all(servers)
    await f(x)
  } finally {
    for (const c of open) c.destroy()
    for (const s of await Promise.all(servers)) await new Promise((r) => s.close(r))
    w.done()
  }
}

export const sample = (name: string): any => JSON.parse(fs.readFileSync(`${SAMPLES}${name}.json`, "utf8"))
