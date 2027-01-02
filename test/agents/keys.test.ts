import assert from "node:assert/strict"
import { test } from "node:test"
import { Keys, type Key } from "./keys.ts"

const taken = (...writes: string[]): Key[] => {
  const got: Key[] = []
  const keys = new Keys((k) => got.push(k))
  for (const w of writes) keys.take(w)
  return got
}

test("a paste is one key, however its writes are cut; Enter right behind it belongs to it", () => {
  assert.deepEqual(taken("\u001b[200~plum\rfig\u001b[201~\r"), [{ key: "paste", text: "plum\nfig\n" }])
  assert.deepEqual(taken("\u001b[200~plum", " fig\u001b[20", "1~x"), [{ key: "paste", text: "plum fig" }, { key: "text", text: "x" }])
  assert.deepEqual(taken("\u001b[200~one\u001b[201~", "\r"), [{ key: "paste", text: "one" }, { key: "enter" }])
})

test("words, keys and answers of the terminal in one write are told apart", () => {
  assert.deepEqual(taken("hé\u001b[A\u001b[Z\r\u0003\u001b[?1;2c\u001b[<65;1;1M"), [{ key: "text", text: "hé" }, { key: "up" }, { key: "shift-tab" }, { key: "enter" }, { key: "ctrl-c" }, { key: "answer", text: "\u001b[?1;2c" }, { key: "wheel-down" }])
})

test("Esc is a key by itself only when nothing follows it", { timeout: 2000 }, async () => {
  assert.deepEqual(taken("\u001b", "[B"), [{ key: "down" }])
  const got = await new Promise<Key>((d) => new Keys(d).take("\u001b"))
  assert.deepEqual(got, { key: "escape" })
})
