/** `test` with a time limit of its own for every test. What a file leaves open afterwards is ended by `tools/test-end.ts`. */
import { test as nodeTest } from "node:test"

/** The longest one takes under half a minute by itself; a busy computer gets four times that. */
export const LIMIT_MS = 120_000

type Body = (t: import("node:test").TestContext) => void | Promise<void>
interface Options {
  timeout?: number
  skip?: boolean | string
}

export function test(name: string, a: Options | Body, b?: Body): void {
  const [o, body] = typeof a === "function" ? [{}, a] : [a, b!]
  void nodeTest(name, { timeout: LIMIT_MS, ...o }, body)
}
