/**
 * The core's numbers and close codes, each in one place. The contract has them all but three, which are the core's own:
 * `ORDER_HOLD_MS`, `SIGN_IN_OVER_MS` and `TIME_ZONE_CHECK_MS`, reckoned where they stand.
 */
import { it } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { limits, REQUEST_TYPES } from "../../codec/src/index.ts"
import { closeCodes } from "../../../contract/ts/server-model.ts"
import * as core from "../src/limits.ts"

const src = join(import.meta.dirname, "..", "src")

it("the values", () => {
  const { CLOSE, handlerDeadlineMs, ...values } = core
  assert.deepEqual(values, {
    HELLO_DEADLINE_MS: 12_000, BEAT_MS: 40_000, SILENCE_MS: 90_000, TICK_ANSWER_MS: 1_000, BACKLOG_MAX_BYTES: 6 * 1024 * 1024,
    SHOWN_IN_SECONDS_MS: 1_000, SHOWN_IN_MINUTES_MS: 60_000, REPO_FACTS_MS: 30_000, AGENT_SECONDS_MS: 60_000, CHANGES_VIEW_MS: 2_000, CHANGES_FOLLOWED_MAX: 4, NOTICES_MAX: 10,
    ORDER_HOLD_MS: 60_000, TIME_ZONE_CHECK_MS: 60_000, SIGN_IN_OVER_MS: 3_600_000,
  })
  assert.deepEqual([limits.PROTOCOL_VERSION, limits.REMEMBERED_MS, limits.YES_LIFE_MS, limits.APP_FRAME_MAX_BYTES, limits.SERVER_FRAME_MAX_BYTES], [1, 8 * 24 * 3_600_000, 300_000, 1024 * 1024, 4 * 1024 * 1024])
  assert.deepEqual([...new Set(REQUEST_TYPES.map(handlerDeadlineMs))].sort((a, b) => a - b), [9_000, 38_000, 100_000])
  assert.ok(core.SILENCE_MS > 2 * core.BEAT_MS, "two beats may be missed")
})

it("the close codes: 41xx where the app comes again by itself, 43xx where the person must act; every one the contract's", () => {
  assert.deepEqual(core.CLOSE, { stopping: 4110, tooFarBehind: 4120, silent: 4130, versions: 4320, moreThanAFrame: 1009, broke: 1011 })
  for (const code of Object.values(core.CLOSE)) assert.ok((closeCodes as readonly number[]).includes(code), String(code))
})

it("no other file of the core has a time, a size or a close code of its own", () => {
  for (const file of readdirSync(src).filter((f) => f !== "limits.ts")) {
    const code = readFileSync(join(src, file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
    const numbers = [...code.matchAll(/(?<![\w.$"`{\\,])\d[\d_]{2,}(?![\w"`}])/g)].map((m) => m[0])
    assert.deepEqual(numbers, [], file)
  }
})
