/**
 * Every screen recorded (test/facts-screens.ts), read at several widths, whole and cut at every row: each reads as the
 * record says it is, and a part of one is never read as anything but the whole or "can't tell".
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { FACT_SCREENS, draw, stretch } from "./facts-screens.ts"
import { allowedPart, summary } from "./summary.ts"
import { readScreen } from "../src/screen/read.ts"
import { cutAt } from "./drawn.ts"
import { toTerminalMenu } from "../src/menu.ts"
import { mask } from "./helpers.ts"
import { readTerminalMenu } from "../../../contract/ts/sessions.ts"
import { newContext } from "../../../contract/ts/read.ts"

const WIDTHS = [100, 120, 160]

/** What each screen reads as. Uncertain screens read unreadable; a dialog that can't be answered from here reads as a menu that waits. */
const PINNED: Record<string, string> = {
  "at rest (§2.1)": "box mode=auto",
  "a session name on the top rule (§2.3)": "box mode=default",
  "a status line of several rows below the box (§2.5)": "box mode=auto",
  "background agents below the mode line (§2.6)": "box mode=default",
  "a command list above the box (§3.4)": "box mode=auto words=\"/status\"",
  "working, with a command under way (§4.1)": "box working mode=default word=Ruminating",
  "a queued message and the placeholder (§4.4)": "box working mode=default word=Shenaniganing",
  "trusting a folder (§5.2)": "menu trust cursor=0 [No, exit|Yes, I trust this folder]",
  "trusting the home folder (§5.2)": "menu trust cursor=0 [No, exit|Yes, I trust this folder]",
  "trusting a folder inside a repository (§5.2)": "menu trust cursor=0 [No, exit|Yes, I trust this folder and its repository]",
  "new MCP servers in a project (§5.3)": "menu tool_servers cursor=0 multiple submit [alpha[x]|bravo[x]|charlie[x]]",
  "seven new MCP servers, scrolled to the end (§5.3)": "menu tool_servers cursor=submit multiple more submit [charlie[x]|delta[x]|echo[x]|foxtrot[x]|golf[x]]",
  "asking to run a command (§5.4)": "menu permission cursor=0 [Yes|No]",
  "a subagent asking, one of three (§5.4)": "menu permission cursor=0 [Yes|Yes, and don’t ask again for ls commands in /srv/work/quarry|No]",
  "questions to 2.1.337 (§5.6)": "menu question cursor=0 [Semver|Calendar]",
  "a question of several choices to 2.1.337 (§5.6)": "menu question cursor=0 multiple submit [Spell check[x]|Link check[ ]]",
  "the review to 2.1.337 (§5.6)": "menu question cursor=0 step=2/Versioning,Channel,Submit [Submit answers|Cancel]",
  "questions from 2.1.339 (§5.6)": "menu question cursor=0 step=1/Versioning,Channel,Submit [Beta|Everyone]",
  "one question of several choices from 2.1.339 (§5.6)": "menu question cursor=1 multiple submit [Spell check[ ]|Link check[x]]",
  "the review from 2.1.339 (§5.6)": "menu question cursor=0 step=2/Versioning,Channel,Submit [Submit answers|Cancel]",
  "choosing a model (§5.7)": "menu model cursor=0 [Default (recommended)*|Opus|Fable|Sonnet|Haiku]",
  "switch model? (§5.8)": "menu model cursor=0 [Yes, switch to Opus 5.5|No, go back]",
  "change effort level?, under a rule holding the effort (§5.8, §2.4)": "menu effort cursor=0 [Yes, switch to low|No, go back]",
  "/mcp to 2.1.326 (§5.9)": "menu tool_servers cursor=0 [tiny|broken|gate|notes]",
  "/mcp at 2.1.341 (§5.9)": "menu tool_servers cursor=0 [broken|gate|tiny]",
  "a server's page (§5.9)": "menu tool_servers cursor=0 [Reconnect|Disable in this project|Back]",
  "a server's tools (§5.9)": "menu tool_servers cursor=0 [echo|wipe]",
  "one tool (§5.9)": "menu tool_servers unreadable",
  "what to do at a limit (§5.10)": "menu limit cursor=0 [Stop and wait for limit to reset|Wait here, then continue automatically at 4:30pm (America/Toronto)|Upgrade your plan]",
  "a side question panel (§5.13)": "unreadable",
  "/status (§5.14)": "unreadable",
  "/login in a session (§5.14)": "menu sign_in unreadable",
  "a first run (§5.14)": "menu sign_in unreadable",
  "setup-token from 2.1.340 (§5.14)": "menu sign_in unreadable",
  "a trial that ended (§5.14)": "menu notice unreadable",
  "a window drawn for another size (§7)": "unreadable",
  "Codex's trust question (§12)": "unreadable",
}

describe("the recorded screens", () => {
  it("has a pinned reading for every screen drawn there", () => {
    assert.deepEqual(FACT_SCREENS.map((s) => s.name).sort(), Object.keys(PINNED).sort())
  })

  for (const s of FACT_SCREENS) {
    it(`reads ${s.name} at ${WIDTHS.join(", ")} columns, whole and cut at every row`, () => {
      for (const cols of WIDTHS) {
        const g = draw(s, cols)
        const whole = readScreen(s.agent, g)
        assert.equal(summary(whole), PINNED[s.name], `${s.name} at ${cols}`)
        for (let r = 0; r < g.rows; r++) {
          const part = readScreen(s.agent, cutAt(g, r))
          assert.ok(allowedPart(part, [whole]), `${s.name} at ${cols}, cut at ${r}: ${summary(part)}`)
        }
      }
    })
  }

  it("turns every readable menu among them into a TerminalMenu the contract accepts (VS-17)", () => {
    for (const s of FACT_SCREENS) {
      const r = readScreen(s.agent, draw(s, 100))
      if (!r.menu) continue
      const m = toTerminalMenu("show-facts", r.menu, mask)
      assert.equal(m.kind, r.menu.readable && r.menu.options.length > 0 ? "choices" : "unreadable", s.name)
      const ctx = newContext("write")
      const back = readTerminalMenu(JSON.parse(JSON.stringify(m)), "$", ctx)
      assert.deepEqual(back, m, s.name)
      assert.deepEqual([ctx.extras, ctx.unknownKinds, ctx.unknownWords], [[], [], []], s.name)
    }
  })

  it("keeps what is asked: the folder to trust, the command, the question, the model in use", () => {
    const read = (name: string) => readScreen("claude_code", draw(FACT_SCREENS.find((s) => s.name === name)!, 100)).menu!
    assert.match(read("trusting a folder (§5.2)").question, /\/srv\/work\/quarry/)
    assert.match(read("trusting a folder inside a repository (§5.2)").question, /part of the repository at: \/srv\/work/)
    const ask = read("asking to run a command (§5.4)")
    assert.match(ask.question, /^Bash command — Run the hue tests .*python -m pytest tests\/hues — Do you want to proceed\?$/)
    assert.doesNotMatch(ask.question, /Ask rule/, "the reason isn't part of what is asked")
    const sub = read("a subagent asking, one of three (§5.4)")
    assert.doesNotMatch(sub.question, /1 of 3/, "the count of waiting asks isn't part of the question")
    assert.match(sub.question, /ls \/srv\/work\/quarry\/tests/)
    assert.equal(read("questions from 2.1.339 (§5.6)").question, "Which channel should get it first?")
    assert.equal(read("questions from 2.1.339 (§5.6)").options[0]!.description, "People who asked for it")
    const model = read("choosing a model (§5.7)")
    assert.deepEqual(model.options.filter((o) => o.current).map((o) => o.label), ["Default (recommended)"])
    assert.equal(model.options[2]!.description, "Fable 5.2 · Most capable for your hardest and longest-running tasks · $8/$40 per Mtok")
    // Only the open step changes between two looks at the same form; the identity stays.
    assert.equal(read("the review to 2.1.337 (§5.6)").steps!.titles.join(","), "Versioning,Channel,Submit")
  })

  it("draws rules to the window's width and keeps right-aligned rows at the right", () => {
    assert.equal(stretch("─".repeat(100), 120), "─".repeat(120))
    assert.equal(stretch("─".repeat(88) + " hue chart ─", 120), "─".repeat(108) + " hue chart ─")
    assert.equal(stretch(" ".repeat(80) + "◐ medium · /effort", 120), " ".repeat(100) + "◐ medium · /effort")
    assert.equal(stretch("  ❯ 1. Yes", 120), "  ❯ 1. Yes")
  })

  it("never reads Codex's trust question without its footer: Enter there trusts", () => {
    const s = FACT_SCREENS.find((x) => x.agent === "codex")!
    assert.equal(readScreen("codex", draw(s, 100)).says.kind, "unreadable")
    const withFooter = { ...s, text: s.text + "\n\n Enter to confirm · Esc to cancel" }
    assert.equal(summary(readScreen("codex", draw(withFooter, 100))), "menu trust cursor=0 [Trust and continue|Quit]")
  })
})
