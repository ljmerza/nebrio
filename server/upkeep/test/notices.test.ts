/** What the owner is told at the computer: whole sentences with nothing in them that somebody else could have written there. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { upkeepWords, type UpkeepNotice } from "../src/notices.ts"

const RETRY = Date.UTC(2026, 11, 24, 9)

test("each notice in its words", () => {
  const all: [UpkeepNotice, string][] = [
    [{ kind: "self_update_done", from: "1.0.0", to: "1.0.1" }, "Nebrio updated itself from 1.0.0 to 1.0.1."],
    [{ kind: "self_update_failed", release: "1.1.0", says: "It broke.", nextTryAt: RETRY }, "Nebrio couldn't update to 1.1.0: It broke. The next try is at 2026-12-24T09:00:00Z."],
    [{ kind: "self_update_failed", release: "1.1.0", says: "It broke.", nextTryAt: null }, "Nebrio gave up on 1.1.0: It broke. Turn self-update off and on to try it again."],
    [{ kind: "self_update_failed", says: "The address is wrong.", nextTryAt: RETRY }, "Nebrio couldn't look for a newer version of itself: The address is wrong. The next try is at 2026-12-24T09:00:00Z."],
    [{ kind: "self_update_failed", says: "The address is wrong.", nextTryAt: null }, "Nebrio still can't look for a newer version of itself: The address is wrong."],
    [{ kind: "app_offered", version: "1.1.0", source: "release" }, "Phones are now offered the Nebrio app 1.1.0 (from the project's releases)."],
    [{ kind: "app_file_refused", why: "not_newer" }, "The app file placed for phones isn't newer than the one on offer; it isn't offered."],
    [{ kind: "app_file_refused", why: "older_program" }, "The app file placed for phones is the older Nebrio's; it isn't offered."],
    [{ kind: "program_update_ended", program: "claude_code", from: "2.1.340", to: "2.1.342", result: "changed" }, "Claude Code was updated from 2.1.340 to 2.1.342."],
    [{ kind: "program_update_ended", program: "copilot", from: "1.0.130", to: "1.0.130", result: "unchanged" }, "Copilot's updater ended, and the version is still 1.0.130."],
    [{ kind: "program_update_ended", program: "codex", from: "1.0.0", to: "1.0.0", result: "failed", says: "It ended with 1.", switchedOff: true }, "Codex's update failed. It ended with 1. Nebrio doesn't keep Codex current any more until you turn that on again."],
    [{ kind: "program_update_waits", program: "claude_code", newest: "2.1.342" }, "Claude Code 2.1.342 has waited 3 days for a moment in which no session of it works. You can update it now from its page."],
    [{ kind: "setup_written", agent: "claude_code", path: "/x", summary: "theme" }, "Claude Code's settings were changed from a device (theme)."],
  ]
  for (const [n, words] of all) assert.equal(upkeepWords(n), words)
})

test("CS-60, CS-55: a device's name and a version can't bring anything else to the owner's screen", () => {
  const w = upkeepWords({ kind: "app_log_arrived", deviceName: "Pi\u202Exel\n\u001b[2J", size: 1234, savedAt: "/s/1.log" })
  assert.doesNotMatch(w, /[\u0000-\u001f\u202a-\u202e]/)
  assert.match(w, /sent its log \(1234 bytes\)\. It is at \/s\/1\.log\./)
  assert.doesNotMatch(upkeepWords({ kind: "app_offered", version: "3\u001b[2J\n", source: "release" }), /[\u0000-\u001f]/)
})
