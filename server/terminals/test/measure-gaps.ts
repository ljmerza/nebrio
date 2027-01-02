/**
 * How long a key takes to show, on the made-up agent in a real berth, for the waits in `src/numbers.ts`. No test: run by hand, prints a table.
 *
 *   node test/measure-gaps.ts [times=100]
 *
 * It says what the berth, the emulator and the reader cost, with a program that draws at once. What a real agent adds isn't in it (not tried with a real one yet).
 */
import os from "node:os"
import { createTerminals } from "../src/terminals.ts"
import type { Reading } from "../src/screen/reading.ts"
import { endBerths, removeDir, sleep, startFake, tempDir, until, mask } from "./helpers.ts"

const times = Number(process.argv[2] ?? 100)
const dir = tempDir("gaps")
const t = createTerminals({ mask, dir, rescanMs: 200 })
await t.ready()

const starts: number[] = []
for (let i = 0; i < 10; i++) {
  const from = performance.now()
  const { fake } = await startFake(dir, { waitReady: false })
  starts.push(performance.now() - from)
  fake.close()
}
await endBerths()

const { hello, fake } = await startFake(dir)
await t.rescan()
await until(() => t.get(hello.id)?.screen.kind === "box", 30_000, "the box")
const tr = t.tracker(hello.id)!

/** From the key's going in to the first look that shows its effect; looked at after every piece of output. */
async function took(keys: string, sees: (r: Reading) => boolean): Promise<number> {
  const from = performance.now()
  tr.client.input(keys)
  while (!sees(await tr.lookNow())) {
    if (performance.now() - from > 10_000) throw new Error("not seen")
    await tr.outputOrTimeout(1)
  }
  return performance.now() - from
}
const box = (words: string | undefined) => (r: Reading): boolean => r.says.kind === "box" && r.box?.words === words
const pasted = (words: string): string => `\x1b[200~${words}\x1b[201~`

const key: number[] = [], paste: number[] = [], enter: number[] = [], empty: number[] = [], arrow: number[] = []
const long = "a word of ten ".repeat(107).slice(0, 1_500).trim()
for (let i = 0; i < times; i++) {
  key.push(await took("a", box("a")))
  empty.push(await took("\x15", box(undefined)))
  paste.push(await took(pasted(long), (r) => r.box?.words !== undefined))
  enter.push(await took("\r", box(undefined)))
  await sleep(5)
}
fake.send({ do: "menu", menu: { kind: "permission" } })
await until(() => t.get(hello.id)?.screen.kind === "menu", 30_000, "the menu")
for (let i = 0; i < times; i++) {
  arrow.push(await took(i % 2 ? "\x1b[A" : "\x1b[B", (r) => r.menu?.cursor === (i % 2 ? 0 : 1)))
}
t.stop()
fake.close()
await endBerths()
removeDir(dir)

const row = (name: string, v: number[]): void => {
  const s = [...v].sort((a, b) => a - b)
  const at = (q: number): string => s[Math.min(s.length - 1, Math.floor(q * s.length))]!.toFixed(0).padStart(6)
  process.stdout.write(`${name.padEnd(34)}${at(0)}${at(0.5)}${at(0.95)}${at(1)}   (${v.length})\n`)
}
process.stdout.write(`load ${os.loadavg()[0]!.toFixed(1)} on ${os.availableParallelism()} cores; ms: least, middle, 95th of 100, most\n`)
row("a letter", key)
row("the box emptied (Ctrl+U)", empty)
row("a paste of 1,500 characters", paste)
row("Enter", enter)
row("an arrow in a menu", arrow)
row("a berth from start to answer", starts)
process.exit(0)
