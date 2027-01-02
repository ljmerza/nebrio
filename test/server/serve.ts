/**
 * The fake server and the player as a program of its own, for tests that aren't in this language: the apps'. One command a
 * line on standard input, one answer a line on standard output, in the commands' order. The first line says where it is:
 *
 *     ready <host:port> <fingerprint>
 *
 * Then `ok`, `ok <json>` or `no <why>` for each command. What follows a sample's name on the line is JSON to the line's
 * end. It ends when its standard input does, so it never outlives the test that started it.
 */
import { createInterface } from "node:readline"
import { Player, readText, sameText, type Role } from "../fixtures/player.ts"
import { FakeServer, type Hold } from "./fake-server.ts"

export const COMMANDS: Record<string, (s: FakeServer, words: string[], rest: string) => unknown> = {
  /** `samples`: every sample as `[id, message, role, variant, kind, holds something unknown]`. */
  samples: (s) => s.player.all.map((x) => [x.id, x.name, x.role, x.variant, x.kind, x.unknown]),
  /** `sample <id>` */
  sample: (s, [id]) => s.player.value(id),
  /** `same <id> <json>`: whether what an app wrote is that sample again, and readable by the side that gets it. */
  same: (s, [id], rest) => {
    const { name, role, text } = s.player.sample(id)
    readText(name, role, rest, role === "request" ? "request" : "tolerant")
    return sameText(JSON.parse(rest)) === sameText(JSON.parse(text))
  },
  /** `reads <message> one|request|answer <json>`: refused with the reason when the contract doesn't take it. */
  reads: (_s, [name, role], rest) => void readText(name, role as Role, rest, role === "request" ? "request" : "tolerant"),
  show_code: (s) => s.showCode(),
  hide_code: (s) => s.hideCode(),
  /** A device paired already: its id, its certificate and key as PEM. */
  add_device: (s, [name]) => {
    const { deviceId, certificate } = s.addDevice(name)
    return { deviceId, certificate: certificate.pem, key: certificate.keyPem }
  },
  remove_device: (s, [id]) => s.removeDevice(id),
  spoil_certificate: (s, [id]) => s.spoilCertificate(id),
  /** `snapshot <sample>`: the first picture from now on. */
  snapshot: (s, [id]) => void (s.snapshot = s.player.sample(id).id),
  event: (s, [id]) => s.event(s.player.sample(id).id),
  /** `event_value <json>`: an event that is no sample. */
  event_value: (s, _w, rest) => s.event(JSON.parse(rest)),
  /** `notices <json>`: what the server found in its files, a list of `ServerNotice`: each device hears it once, at once when it is connected, else right after its next snapshot. */
  notices: (s, _w, rest) => s.finds(JSON.parse(rest)),
  /** `once <request> <sample>` */
  once: (s, [request, id]) => void s.once(request, s.player.sample(id).id),
  always: (s, [request, id]) => void s.always(request, s.player.sample(id).id),
  asks_first: (s, [request, id]) => void s.asksFirst(request, s.player.sample(id).id),
  /** `cut <request> before|after` */
  cut: (s, [request, when]) => {
    if (when !== "before" && when !== "after") throw new Error("before or after")
    s.cutAt(request, when)
  },
  /** `fail <path> <status>`, or `fail <path> <sample of http.refusal>` */
  fail: (s, [path, how]) => void s.fail(path, /^\d+$/.test(how) ? { status: Number(how) } : { refuse: s.player.sample(how).id }),
  /** `hold <request>`, then `arrived <request>` and `release <request>`. */
  hold: (s, [request]) => void holds.set(request, s.hold(request)),
  arrived: async (_s, [request]) => (await held(request).arrived).value,
  release: (_s, [request]) => {
    held(request).release()
    holds.delete(request)
  },
  /** `next <name>`: waits for the next thing of that name an app sends, and gives it. */
  next: async (s, [name]) => (await s.next(name)).value ?? null,
  received: (s) => s.received.map((r) => [r.how, r.name]),
  close_all: (s, [code]) => s.closeAll(Number(code)),
  restart: (s) => s.restart(),
  turn_off: (s) => s.turnOffWayIn(),
}
const holds = new Map<string, Hold>()
const held = (request: string): Hold => holds.get(request) ?? (() => { throw new Error(`"${request}" isn't held`) })()

if (import.meta.main) {
  const server = await FakeServer.start({ player: new Player() })
  process.stdout.write(`ready ${server.address} ${server.fingerprint}\n`)
  const one = async (line: string) => {
    const words = line.split(" ")
    // What follows the names is one text, spaces and all.
    const at = { same: 2, reads: 3, event_value: 1 }[words[0]] ?? 1
    try {
      const f = Object.hasOwn(COMMANDS, words[0]) ? COMMANDS[words[0]] : undefined
      if (!f) throw new Error(`no command "${words[0]}"`)
      const said = await f(server, words.slice(1), words.slice(at).join(" "))
      return said === undefined ? "ok" : `ok ${JSON.stringify(said)}`
    } catch (e) {
      return `no ${(e as Error).message.replaceAll("\n", " ")}`
    }
  }
  let last = Promise.resolve()
  createInterface({ input: process.stdin })
    .on("line", (l) => (last = last.then(async () => void process.stdout.write((await one(l)) + "\n"))))
    .on("close", () => process.exit(0))
}
