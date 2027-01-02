/**
 * The terminal channel: its size, its first screen and the earlier lines asked for (PROTOCOL.md §8, §11.9).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readTerminalFrame, writeTerminal, type TerminalServerFrame } from "../src/index.ts"
import { assertSameMeaning } from "../src/testing/index.ts"
import { sample, unsent } from "./helpers.ts"

test("a terminal is at least 26 by 7 and at most 400 by 200; beyond that the frame is dropped", () => {
  const kind = (cols: number, rows: number) => readTerminalFrame(JSON.stringify({ type: "terminal.resize", cols, rows })).kind
  for (const [cols, rows] of [[26, 7], [400, 200]]) assert.notEqual(kind(cols, rows), "dropped", `${cols} by ${rows}`)
  for (const [cols, rows] of [[25, 7], [26, 6], [401, 200], [400, 201]]) assert.equal(kind(cols, rows), "dropped", `${cols} by ${rows}`)
})

test("§11.9: the first screen says what the program in it has switched on, and carries the earlier lines asked for; none beside the other screen", () => {
  const f = sample("terminal.screen~modes")
  const screen = (otherScreen: boolean, before: string[]) => () => writeTerminal({ ...f, modes: { ...f.modes, otherScreen }, before } as TerminalServerFrame)
  assertSameMeaning(writeTerminal(f as TerminalServerFrame), f)
  assert.ok(screen(false, Array.from({ length: 500 }, () => "x"))())
  unsent(screen(false, Array.from({ length: 501 }, () => "x")), "$.before")
  assert.ok(screen(true, [])())
  unsent(screen(true, ["$ make"]), "$.before", "make")
})
