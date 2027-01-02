/** Loaded before a fake agent's program: its clock goes with the server's, however far the bed puts that on. */
import { readFileSync } from "node:fs"

const file = process.env.NEBRIO_BED_AHEAD
const real = Date.now
const ahead = (): number => {
  try {
    return Number(readFileSync(file!, "utf8")) || 0
  } catch {
    return 0
  }
}
if (file) {
  const Plain = Date
  const now = (): number => real() + ahead()
  globalThis.Date = new Proxy(Plain, {
    construct: (_t, args, as) => Reflect.construct(Plain, args.length === 0 ? [now()] : args, as === globalThis.Date ? Plain : as),
    apply: () => new Plain(now()).toString(),
    get: (t, k) => (k === "now" ? now : Reflect.get(t, k)),
  })
}
