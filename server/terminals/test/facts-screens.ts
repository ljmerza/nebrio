/**
 * The screens recorded of the real agents, as text, and a way to draw them at other widths: rules (`─`, `▔`, `╌`, a named rule) stretch to the
 * window and right-aligned rows (the effort above the box) keep their distance from the right edge. What each reads as is pinned in
 * facts-screens.test.ts.
 */
import type { Grid } from "../src/screen/grid.ts"
import { gridFromText, type Mark } from "./drawn.ts"

const RULE = /^([─▔╌])\1{20,}/u

/** One row drawn at `cols` columns, from its 100-column form. */
export function stretch(row: string, cols: number): string {
  const m = RULE.exec(row)
  if (m) {
    const ch = m[1]!
    const tail = row.slice(m[0].length) // "" or " hue chart ─" or " ● high · /effort ▔"
    return ch.repeat(Math.max(1, cols - [...tail].length)) + tail
  }
  // Right aligned (many spaces, then a short tail near the right edge).
  const r = /^( {40,})(\S.*)$/u.exec(row)
  if (r && r[1]!.length + [...r[2]!].length >= 95) return " ".repeat(Math.max(0, cols - (100 - r[1]!.length))) + r[2]
  return row
}

export interface FactScreen {
  name: string
  agent: "claude_code" | "codex"
  text: string
  /** The person's cursor, when it matters (row from the top of `text`). */
  cursor?: { row: number; col: number }
  /** Styled cells (row from the top of `text`): a dim hint, an inverse cursor. */
  marks?: Mark[]
}

export function draw(s: FactScreen, cols: number, height = 40): Grid {
  const rows = s.text.replace(/^\n/, "").split("\n").map((r) => stretch(r, cols))
  const pad = Math.max(0, height - rows.length)
  const all = [...Array(pad).fill(""), ...rows]
  const cur = s.cursor ? { row: s.cursor.row + pad, col: s.cursor.col } : { row: height - 1, col: 0 }
  const marks = (s.marks ?? []).map((m) => ({ ...m, row: m.row + pad }))
  return gridFromText(all, cols, Math.max(height, rows.length), marks, cur)
}

/** Every screen recorded, as drawn at 100 columns. */
export const FACT_SCREENS: FactScreen[] = [
  { name: "at rest (§2.1)", agent: "claude_code",  text: `
 ▐▛███▛█   Claude Code v2.1.341
▝▜██████▀  Opus 5.5 · API Usage Billing
 ▝▝   ▝▝   /srv/work/quarry

⚠ 1 MCP server needs authentication · run /mcp

▎ Auto mode is now Claude Code's default permission mode.
▎ Auto mode lets Claude handle permission prompts automatically. Claude checks each tool call for
▎ risky actions and prompt injection before executing, runs the ones it assesses as lower-risk, and
▎ blocks the rest.
▎ https://code.claude.com/docs/en/permission-modes

❯ shorten the colour helpers

● The helpers now share one table.

✻ Cooked for 41s · done 2:40 PM

                                                                                ◐ medium · /effort
────────────────────────────────────────────────────────────────────────────────────────────────────
❯
────────────────────────────────────────────────────────────────────────────────────────────────────
  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents` },
  { name: "a session name on the top rule (§2.3)", agent: "claude_code",  text: `
──────────────────────────────────────────────────────────────────────────────────────── hue chart ─
❯
────────────────────────────────────────────────────────────────────────────────────────────────────
  ⏸ manual mode on` },
  { name: "a status line of several rows below the box (§2.5)", agent: "claude_code",  text: `
──────────────────────────────────────────────────────────────────────────────────────── hue chart ─
❯
────────────────────────────────────────────────────────────────────────────────────────────────────
  Session: [██      ] 14.0% | Weekly: [███     ] 48.0%
  Context: [█       ] 138k/1.0M (14%) | ⎇main
  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents` },
  { name: "background agents below the mode line (§2.6)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
❯
────────────────────────────────────────────────────────────────────────────────────────────────────
  ⏸ manual mode on · ← for agents

  ● main
  ◯ general-purpose  Scan the guide                                                            17s` },
  { name: "a command list above the box (§3.4)", agent: "claude_code",  text: `
  ❯ /status                     Show version, account, model, MCP servers, and setup warnings
    /statusline                 Set up the status line
    /stats                      Show usage statistics
────────────────────────────────────────────────────────────────────────────────────────────────────
❯ /status
────────────────────────────────────────────────────────────────────────────────────────────────────
  ⏵⏵ auto mode on (shift+tab to cycle)` },
  { name: "working, with a command under way (§4.1)", agent: "claude_code",  text: `
❯ shorten the colour helpers

● Running make check
  ⎿  $ make check

✻ Ruminating… (5s · ↓ 1.5k tokens)
                                                                                ◐ medium · /effort
────────────────────────────────────────────────────────────────────────────────────────────────────
❯
────────────────────────────────────────────────────────────────────────────────────────────────────

  ⏸ manual mode on · esc to interrupt · ← for agents` },
  { name: "a queued message and the placeholder (§4.4)", agent: "claude_code", marks: [{ row: 9, from: 2, to: 33, dim: true }], text: `
❯ shorten the colour helpers
  Sleeping 12 · 8s
  ⎿  $ sleep 12 (8s)
     (ctrl+b to run in background)
❯ then update the readme
  ctrl+x ctrl+s to send now
✽ Shenaniganing… (9s · ↓ 800 tokens)
                                                                                ◐ medium · /effort
────────────────────────────────────────────────────────────────────────────────────────────────────
❯ Press up to edit queued messages
────────────────────────────────────────────────────────────────────────────────────────────────────
  ⏸ manual mode on · ← for agents` },
  { name: "trusting a folder (§5.2)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
 Accessing workspace:

 /srv/work/quarry

 Quick safety check: Is this a project you created or one you trust? (Like your own code, a
 well-known open source project, or work from your team). If not, take a moment to review what's in
 this folder first.

 Claude Code'll be able to read, edit, and execute files here.

 Security guide

 ❯ No, exit
   Yes, I trust this folder

 Enter to confirm · Esc to cancel` },
  { name: "trusting the home folder (§5.2)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
 Accessing workspace:

 /srv/work/quarry

 Quick safety check: Is this a project you created or one you trust? (Like your own code, a
 well-known open source project, or work from your team). If not, take a moment to review what's in
 this folder first.

 Claude Code'll be able to read, edit, and execute files here.
 This is your home folder, so Yes
 lasts for this session only.

 Security guide

 ❯ No, exit
   Yes, I trust this folder

 Enter to confirm · Esc to cancel` },
  { name: "trusting a folder inside a repository (§5.2)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
 Accessing workspace:

 /srv/work/quarry

 Quick safety check: Is this a project you created or one you trust? (Like your own code, a
 well-known open source project, or work from your team). If not, take a moment to review what's in
 this folder first.

 Claude Code'll be able to read, edit, and execute files here.

 Security guide

 This folder is part of the repository at:
 /srv/work
 Saying yes trusts that whole repository, including anything added there later, and its settings
 can run commands.

 ❯ No, exit
   Yes, I trust this folder and its repository

 Enter to confirm · Esc to cancel` },
  { name: "new MCP servers in a project (§5.3)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
  3 new MCP servers found in this project
  Select any you wish to enable.

  MCP servers may execute code or access system resources. All tool calls require approval. Learn
  more in the MCP documentation.

  ❯ [✔] alpha
    [✔] bravo
    [✔] charlie
       Enable selected
 Space to select · Esc to reject all` },
  { name: "seven new MCP servers, scrolled to the end (§5.3)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
  7 new MCP servers found in this project
  Select any you wish to enable.

  MCP servers may execute code or access system resources. All tool calls require approval. Learn
  more in the MCP documentation.

  ↑ [✔] charlie
    [✔] delta
    [✔] echo
    [✔] foxtrot
    [✔] golf
  ❯    Enable selected
 Space to select · Esc to reject all` },
  { name: "asking to run a command (§5.4)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
 Bash command
 Run the hue tests
╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 │ /srv/work/quarry/.venv/bin/python -m pytest tests/hues
╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 Ask rule Bash(python:*) overrides auto mode for this command.
 /permissions to let auto mode decide

 Do you want to proceed?
 ❯ 1. Yes
   2. No

 Esc to cancel · Tab to amend
──────────────────────────────────────────────────────────────────────────────────────── hue chart ─` },
  { name: "a subagent asking, one of three (§5.4)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
 Bash command · from the general-purpose agent                                               1 of 3
 List the test files
╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 │ ls /srv/work/quarry/tests
╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don’t ask again for ls commands in /srv/work/quarry
   3. No

 Esc to cancel · Tab to amend
──────────────────────────────────────────────────────────────────────────────────────── hue chart ─` },
  { name: "questions to 2.1.337 (§5.6)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
←  ☐ Versioning  ☐ Channel  ✔ Submit  →

Which versioning scheme should releases use?

❯ 1. Semver
     Bumped from the commit types
  2. Calendar
     The year and month
  3. Type something.
────────────────────────────────────────────────────────────────────────────────────────────────────
  4. Chat about this

Enter to select · Tab/Arrow keys to navigate · Esc to cancel` },
  { name: "a question of several choices to 2.1.337 (§5.6)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
←  ☒ Checks  ☐ Channel  ✔ Submit  →

Which checks should run before publishing?

❯ 1. [✔] Spell check
         Only changed pages
  2. [ ] Link check
         Try every address
  3. [ ] Type something
     Next
────────────────────────────────────────────────────────────────────────────────────────────────────
  4. Chat about this

Enter to select · Tab/Arrow keys to navigate · Esc to cancel` },
  { name: "the review to 2.1.337 (§5.6)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
←  ☒ Versioning  ☐ Channel  ✔ Submit  →

Review your answers

 ⚠ You have not answered all questions

 ● Which versioning scheme should releases use?
   → Semver

Ready to submit your answers?

❯ 1. Submit answers
  2. Cancel` },
  { name: "questions from 2.1.339 (§5.6)", agent: "claude_code", marks: [{ row: 1, from: 22, to: 28, inverse: true }],  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
  Ask  Versioning ✔   Channel   Submit

  Which channel should get it first?
  ❯ 1. Beta
       People who asked for it
    2. Everyone
       All at once
    3. Type something else

  ↑/↓ to navigate · ←/→ to switch · Enter to select · Esc to cancel
──────────────────────────────────────────────────────────────────────────────────────── hue chart ─` },
  { name: "one question of several choices from 2.1.339 (§5.6)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
  Ask · Checks

  Which checks should run before publishing?
    1. [ ] Spell check
           Only changed pages
  ❯ 2. [✔] Link check
           Try every address
    3. [ ] Type something else
       Submit

  ↑/↓ to navigate · Space to toggle · Esc to cancel` },
  { name: "the review from 2.1.339 (§5.6)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
  Ask  Versioning ✔   Channel ✔   Submit

  Versioning:  Semver
  Channel:     Beta

  ❯ 1. Submit answers
    2. Cancel

  ↑/↓ to navigate · ←/→ to switch · Enter to select · Esc to cancel` },
  { name: "choosing a model (§5.7)", agent: "claude_code",  text: `
▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
   Select model
   Switch between Claude models. Your pick becomes the default for new sessions. For other or
   older models, use --model.

   ❯ 1. Default (recommended) ✔  Use the default model (currently Opus 5.5) · $4/$20 per Mtok
     2. Opus                     Opus 5.5 · Best for everyday, complex tasks · $4/$20 per Mtok
     3. Fable                    Fable 5.2 · Most capable for your hardest and longest-running
                                 tasks · $8/$40 per Mtok
     4. Sonnet                   Sonnet 5.5 · Efficient for routine tasks · $2/$10 per Mtok
     5. Haiku                    Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok
                                 ($0.50/$2.50 for prompts over 100k)

   ◐ Medium effort (default) ←/→ to adjust

   Enter to set as default · s to use this session only · Esc to cancel` },
  { name: "switch model? (§5.8)", agent: "claude_code",  text: `
▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
   Switch model?
   Your next response will be slower and use more tokens

   This conversation is cached for the current model. Switching to Opus 5.5 means the full
   history gets re-read.

   ❯ 1. Yes, switch to Opus 5.5
     2. No, go back` },
  { name: "change effort level?, under a rule holding the effort (§5.8, §2.4)", agent: "claude_code",  text: `
▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔ ● high · /effort ▔
   Change effort level?
   Your next response will be slower and use more tokens

   This conversation is cached for the current effort level. Switching to low means the full
   history gets re-read.

   ❯ 1. Yes, switch to low
     2. No, go back` },
  { name: "/mcp to 2.1.326 (§5.9)", agent: "claude_code",  text: `
▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
   Manage MCP servers
   4 servers

     Project MCPs (/srv/work/quarry/.mcp.json)
   ❯ ✔ tiny        2 tools

     Local MCPs (/home/ana/.claude.json [project: /srv/work/quarry])
     ✘ broken
     ⚠ gate        needs authentication

     User MCPs (/home/ana/.claude.json)
     ◯ notes       off

   ※ Run claude --debug to see error logs
   https://code.claude.com/docs/en/mcp for help
   ↑/↓ to navigate · Enter to confirm · Esc to cancel` },
  { name: "/mcp at 2.1.341 (§5.9)", agent: "claude_code",  text: `
▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
  MCP servers
  3 servers

    Local MCPs (/home/ana/.claude.json [project: /srv/work/quarry])
  ❯ ✘ broken
    ⚠ gate   needs sign-in
    ✔ tiny   2 tools

  Learn more: https://code.claude.com/docs/en/mcp

  ↑/↓ to navigate · enter to view · esc to close` },
  { name: "a server's page (§5.9)", agent: "claude_code",  text: `
▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
  broken
  MCP server

  Status:           ✘ failed
  Issue:            CONNECTION_CLOSED: Connection closed
  Log:              ~/.cache/claude-cli-nodejs/-srv-work-quarry/mcp-logs-broken/2026-12-09T19-00-00
                    -000Z.jsonl
  Command:          node /srv/work/quarry/tools/broken.mjs
  Config location:  /home/ana/.claude.json [project: /srv/work/quarry]

  ❯ Reconnect
    Disable in this project
    Back

  ↑/↓ to navigate · enter to select · esc to go back` },
  { name: "a server's tools (§5.9)", agent: "claude_code",  text: `
▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
  Tools for tiny
  2 tools

  ❯ echo   read-only
    wipe   destructive

  ↑/↓ to navigate · enter to view · esc to go back` },
  { name: "one tool (§5.9)", agent: "claude_code",  text: `
▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
  echo
  tiny

  Full name:  mcp__tiny__echo
  Behavior:   read-only

  Description
  Says back.

  esc to go back` },
  { name: "what to do at a limit (§5.10)", agent: "claude_code",  text: `
❯ /rate-limit-options

────────────────────────────────────────────────────────────────────────────────────────────────────
 What do you want to do?

 ❯ 1. Stop and wait for limit to reset
   2. Wait here, then continue automatically at 4:30pm (America/Toronto)
   3. Upgrade your plan

 Enter to confirm · Esc to cancel` },
  { name: "a side question panel (§5.13)", agent: "claude_code",  text: `
  /btw does the loader accept tabs?
  /btw which indents do the tests cover?

    Two spaces, four spaces and a tab. The tab case is there for one old
    file.

  ↑/↓ to browse · c to copy · f to fork · x to clear history · Esc to            ← 4
  close ·                                                                     agents` },
  { name: "/status (§5.14)", agent: "claude_code",  text: `
▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
  Settings  Status   Config   Usage   Stats

  Version: 2.1.341
  Model: Opus 5.5

  ←/→ to switch · Esc to close` },
  { name: "/login in a session (§5.14)", agent: "claude_code",  text: `
▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
   Login

   Select login method:

   ❯ 1. Claude account with subscription
     2. Anthropic Console account

   Esc to cancel` },
  { name: "a first run (§5.14)", agent: "claude_code",  text: `
 Welcome to Claude Code v2.1.317

 Select login method:

 ❯ 1. Claude account with subscription
   2. Anthropic Console account` },
  { name: "setup-token from 2.1.340 (§5.14)", agent: "claude_code",  text: `
 Browser didn't open? Use the url below to sign in

 Paste code here if prompted
 >` },
  { name: "a trial that ended (§5.14)", agent: "claude_code",  text: `
────────────────────────────────────────────────────────────────────────────────────────────────────
 Your Claude Code trial has ended.

 ❯ 1. Subscribe
   2. Exit

 Enter to confirm · Esc to cancel` },
  { name: "a window drawn for another size (§7)", agent: "claude_code",  text: `
✻ Brewed for 4s · done 4:23 PM

                                                                                                   ◐
────────────────────────────────────────────────────────────────────────────────────────────────────
────────────────────────────────────────────────────────────────────────────────────────────────────
──⏵⏵ auto mode on (shift+tab to cycle) · ← for agents` },
  { name: "Codex's trust question (§12)", agent: "codex",  text: `
> You are in /srv/work/quarry

  Trust this folder?

› 1. Trust and continue
  2. Quit` },
]
