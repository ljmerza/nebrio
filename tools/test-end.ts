/**
 * Loaded before every test file by `npm test`. Once a file's last test is over it has half a minute to end by itself: after that what is still
 * open is named and the file fails, so that no failed test holds the whole run up with what it left behind.
 */
import { after } from "node:test"

const END_MS = 30_000
/** What `npm test` loads before each file. */
export const TEST_END = import.meta.filename

// The program that runs the files loads this too, and has no tests of its own.
if (process.env.NODE_TEST_CONTEXT !== undefined) {
  after(() => {
    // It doesn't hold the file open itself.
    setTimeout(() => {
      const kinds = process.getActiveResourcesInfo()
      const counted = [...new Set(kinds)].map((k) => `${k} (${kinds.filter((x) => x === k).length})`)
      process.stderr.write(`This file's tests are over, and something they opened is still open: ${counted.join(", ")}\n`)
      process.exit(1)
    }, Number(process.env.NEBRIO_TEST_END_MS ?? END_MS)).unref()
  })
}
