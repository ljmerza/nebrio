/**
 * `nebrio isolated` (PROTOCOL §11.10, DESIGN §10.30): what the small helper runs that stands in the place of a real one. One connection is held open
 * for as long as the command runs, so that the server sees it go; when somebody ends it, that is said before it goes; and it ends when the process
 * that started it is gone, so that no session runs on for nobody. The server decides everything, and ends each round by itself.
 */
import { writeCli } from "../../codec/src/index.ts"
import type { TurnedRecord } from "../../../contract/ts/turned.ts"
import type { Ctx } from "./cli-io.ts"
import { EXIT, END_MS, PARENT_LOOK_MS, WATCH_MS } from "./numbers.ts"
import { open } from "./owner-client.ts"
import type { RefusedCause } from "./refused.ts"

export async function runIsolated(c: Ctx): Promise<number> {
  const { io, said } = c
  const [doing, id, ...more] = said.words.slice(1)
  const ticket = said.value("--ticket")
  if (doing === "run" ? !ticket || id !== undefined : (doing !== "watch" && doing !== "report") || !id || more.length > 0 || ticket !== undefined) {
    // The table has no number for a slip of the hand here.
    return c.usage("nebrio isolated run --ticket <ticket>, or nebrio isolated watch <id>, or nebrio isolated report <id>")
  }
  const conv = await open(c.lies.commandSocket)
  if ("kind" in conv) return c.unreachable(conv)
  const parent = io.parentPid()
  const from = await c.from()
  let ended = false
  const stop = (): void => {
    if (ended) return
    ended = true
    conv.send({ cmd: "isolated_stopped" })
  }
  const off = io.onEnd(stop)
  // Its own parent changes when that one ends: then nobody is there to hand the record to.
  const look = setInterval(() => {
    if (io.parentPid() !== parent) stop()
  }, PARENT_LOOK_MS)
  try {
    conv.send({ cmd: "isolated", do: doing, what: doing === "run" ? ticket : id, ...from })
    // The server ends the round; a little later than that it is taken to hang.
    const a = await conv.next(WATCH_MS + END_MS)
    if (!a) return c.no(EXIT.noServer, "The server went away. Nothing more is known of this session here; `nebrio isolated watch` asks again once it runs.", "server_not_running")
    if (a.ok === false) return c.no(typeof a.exitCode === "number" ? a.exitCode : EXIT.noServer, a.says, a.cause as RefusedCause)
    const record = a.record as TurnedRecord
    io.out(c.json ? `${writeCli("cli.isolated.record", record).trimEnd()}\n` : `${record.says}\n`)
    return EXIT.ok
  } finally {
    clearInterval(look)
    off()
    conv.close()
  }
}
