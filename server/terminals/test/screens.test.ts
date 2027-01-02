/** Reading single screens drawn as they were recorded: the box, its mode, the sign of work, menus at several widths. `facts-screens.test.ts` has the whole ones. */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { summary } from "./summary.ts"
import { readScreen } from "../src/screen/read.ts"
import type { Grid } from "../src/screen/grid.ts"
import { scanList } from "../src/screen/lists.ts"
import { gridFromText } from "./drawn.ts"
import { toTerminalMenu } from "../src/menu.ts"
import { SIZE_START } from "../src/numbers.ts"
import { mask } from "./helpers.ts"
import { rewindConfirm } from "../../../test/agents/claude/screens.ts"

describe("words of a menu, made fit to be told", () => {
  it("masks a secret in a menu before cutting it (VS-17)", () => {
    const secret = "sk-ant-api03-" + "a".repeat(80)
    const text = [
      "─".repeat(100),
      " Bash command",
      ` curl -H "Authorization: Bearer ${secret}" https://example.com`,
      "",
      " Do you want to proceed?",
      " ❯ 1. Yes",
      `   2. Yes, and don't ask again for curl with ${secret}`,
      "   3. No",
      "",
      " esc to cancel",
    ]
    const g = gridFromText(["", ...text], 100, 12)
    const r = readScreen("claude_code", g)
    assert.equal(r.menu?.which, "permission")
    const m = toTerminalMenu("show-x", r.menu!, mask)
    assert.equal(m.kind, "choices")
    if (m.kind !== "choices") return
    assert.ok(!JSON.stringify(m).includes("a".repeat(30)), "no secret survives")
    assert.equal(m.question.covered, true)
    assert.equal(m.options[1]!.label.covered, true)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// The recorded screens, built from their text.

function screen(rows: string[], cols = 100, height: number = SIZE_START.rows, marks: Parameters<typeof gridFromText>[3] = [], cursor = { row: 0, col: 0 }): Grid {
  const pad = Array(Math.max(0, height - rows.length)).fill("")
  const all = [...pad, ...rows]
  const shift = pad.length
  return gridFromText(all, cols, height, marks.map((m) => ({ ...m, row: m.row + shift })), { row: cursor.row + shift, col: cursor.col })
}

/** A footer wrapped at words to the window's width, two columns in. */
function footerRows(text: string, cols: number): string[] {
  const out: string[] = []
  let cur = ""
  for (const word of text.split(" ")) {
    if (cur && 2 + cur.length + 1 + word.length > cols) {
      out.push("  " + cur)
      cur = ""
    }
    cur += (cur ? " " : "") + word
  }
  out.push("  " + cur)
  return out
}

describe("reading the recorded screens", () => {
  const rule = "─".repeat(100)
  const heavy = "▔".repeat(100)

  it("tells words from a hint in the box (dim is a hint; the cursor over a hint's first letter is not words)", () => {
    const hint = screen([rule, '❯ Try "fix lint errors"', rule, "  ⏸ manual mode on · ? for shortcuts"], 100, SIZE_START.rows, [{ row: 1, from: 2, to: 2, inverse: true }, { row: 1, from: 3, to: 22, dim: true }])
    const r = readScreen("claude_code", hint)
    assert.deepEqual(r.says, { kind: "box", working: false, mode: "default" })
    const words = screen([rule, "❯ oil the hinges", rule, "  ⏸ manual mode on"])
    assert.equal((readScreen("claude_code", words).says as { words?: string }).words, "oil the hinges")
  })

  it("reads each mode line", () => {
    const modes: [string, string][] = [
      ["  ⏸ manual mode on", "default"], ["  ⏵⏵ accept edits on", "acceptEdits"], ["  ⏸ plan mode on", "plan"],
      ["  ⏵⏵ auto mode on", "auto"], ["  ⏵⏵ bypass permissions on", "bypassPermissions"],
    ]
    for (const [line, mode] of modes) {
      const r = readScreen("claude_code", screen([rule, "❯ ", rule, line]))
      assert.equal((r.says as { mode?: string }).mode, mode, line)
    }
  })

  it("reads working from the spinner and from esc to interrupt", () => {
    for (const sp of ["*", "·", "✢", "✶", "✻", "✽"]) {
      const r = readScreen("claude_code", screen([`${sp} Pondering… (3s · ↓ 1.2k tokens)`, "", rule, "❯ ", rule, "  ⏸ manual mode on"]))
      assert.deepEqual(r.says, { kind: "box", working: true, mode: "default", workingWord: "Pondering" })
    }
    const done = readScreen("claude_code", screen(["✻ Churned for 3s", "", rule, "❯ ", rule, "  ⏸ manual mode on"]))
    assert.equal((done.says as { working: boolean }).working, false)
    // Its own turn is over; what it set going runs on, and typing looks at the turn alone (PROTOCOL §11.18; recorded).
    const waits = readScreen("claude_code", screen(["✻ Waiting for 1 background agent to finish", "", rule, "❯ ", rule, "  ⏸ manual mode on"]))
    assert.deepEqual(waits.says, { kind: "box", working: false, mode: "default" })
    const esc = readScreen("claude_code", screen([rule, "❯ ", rule, "  ⏸ manual mode on · esc to interrupt"]))
    assert.equal((esc.says as { working: boolean }).working, true)
  })

  it("reads the switch confirmation, which has no footer, only when both its choices are there", () => {
    const rows = [heavy, "  Switch model?", "", "  Switching to Haiku 5.5 will re-read the whole conversation.", "", "  ❯ 1. Yes, switch to Haiku 5.5", "    2. No, go back"]
    const r = readScreen("claude_code", screen(rows))
    assert.equal(summary(r), "menu model cursor=0 [Yes, switch to Haiku 5.5|No, go back]")
    // Only the first choice drawn yet: not read.
    assert.notEqual(readScreen("claude_code", screen(rows.slice(0, -1))).says.kind, "menu")
  })

  it("reads Codex's trust question, whose first choice trusts", () => {
    const r = readScreen("codex", screen(["> You are in /srv/work/quarry", "", "  Trust this folder?", "", "› 1. Trust and continue", "  2. Quit", "", " Enter to confirm · Esc to cancel"]))
    assert.equal(summary(r), "menu trust cursor=0 [Trust and continue|Quit]")
  })

  it("reads wide characters and wrapped labels at several widths", () => {
    for (const cols of [40, 60, 100, 160]) {
      const r1 = "─".repeat(cols)
      const label = "緑の門 Green gate, the one by the old orchard wall that faces the lane"
      // Wrapped at words, as Claude Code wraps, under the label's column; 緑の門 take two columns each.
      const wrapAt = cols - 7
      const rows: string[] = []
      let cur = ""
      let w = 0
      for (const word of label.split(" ")) {
        const ww = [...word].reduce((n, ch) => n + (/[緑の門]/.test(ch) ? 2 : 1), 0)
        if (cur && w + 1 + ww > wrapAt) {
          rows.push(cur)
          cur = ""
          w = 0
        }
        cur += (cur ? " " : "") + word
        w += (w ? 1 : 0) + ww
      }
      rows.push(cur)
      const lines = [r1, "  Ask · Colour", "", "  Which colour should the gate be?", `  ❯ 1. ${rows[0]}`, ...rows.slice(1).map((x) => `       ${x}`), "    2. Red", "    3. Type something else", "", ...footerRows("↑/↓ to navigate · enter to select · esc to cancel", cols)]
      const r = readScreen("claude_code", screen(lines, cols))
      assert.equal(r.menu?.which, "question", `at ${cols}`)
      assert.equal(r.menu!.options[0]!.label, label, `at ${cols}`)
      assert.equal(r.menu!.options[1]!.label, "Red")
    }
  })

  it("knows that a list goes on by the two signs recorded, and by nothing like them", () => {
    const read = (...rows: string[]) => {
      const ls = rows.map((text) => ({ text, cells: [] })) as unknown as Parameters<typeof scanList>[0]
      const s = scanList(ls, 0, ls.length - 1)
      return s && { more: s.more, labels: s.rows.map((r) => r.label) }
    }
    const settings = ["  ❯ Auto-compact    true", "    Show tips       false", "    Theme           dark"]
    const labels = settings.map((r) => r.slice(4))
    assert.deepEqual(read(...settings), { more: false, labels })
    assert.deepEqual(read(...settings, "    ↓ 21 more"), { more: true, labels })
    assert.deepEqual(read(settings[0]!, settings[1]!, settings[2]!.replace("    ", "  ↓ ")), { more: true, labels })
    assert.deepEqual(read("  ↑ Verbose         false", ...settings), { more: true, labels: ["Verbose         false", ...labels] })
    for (const never of ["      … +3 problems", "      ↓"]) assert.equal(read(...settings, never)?.more, false, never)
  })

  it("knows the list of `/rewind` by the words over it, whatever stands under it, and its chooser when it is whole", () => {
    const rows = ["prune the pear", "tie the beans", "(current)"]
    for (const footer of ["Enter to continue · Esc to exit", "↑/↓ to navigate · Enter to continue · Esc to cancel"]) {
      const lines = ["▔".repeat(100), "   Rewind", "   Restore the code and/or conversation to the point before…", "", ...rows.map((r, i) => `   ${i === 2 ? "❯" : " "} ${r}`), "", `   ${footer}`]
      const r = readScreen("claude_code", screen(lines, 100))
      assert.deepEqual([r.says.kind, r.menu?.which], ["menu", "go_back"], footer)
    }
    const chooser = readScreen("claude_code", screen(rewindConfirm({ message: "the second", on: 0 }, 100), 100))
    assert.deepEqual(chooser.menu?.options.map((o) => o.label), ["Restore conversation", "Summarize from here", "Summarize up to here", "Never mind"])
  })
})
