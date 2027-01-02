/** What the shell's line does with words, without starting anything: which calls are held (LISTS §3), the block between its marks, and an agent's lines (NS-22). */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { AgentLines } from "../src/shell/agent-lines.ts"
import { BLOCK_BEGINS, BLOCK_ENDS, blockStands, linesForShell, withBlock, withoutBlock } from "../src/shell/block.ts"
import { shellFile } from "../src/shell/file.ts"
import { CLAUDE_NOT_HELD, CODEX_NOT_HELD, quoted } from "../src/shell/words.ts"
import { isInherited, NOT_INHERITED } from "../src/names.ts"
import { agentEnv } from "../src/berth/launch.ts"
import { removeDir, tempDir } from "./helpers.ts"

describe("which calls of an agent's program are held (LISTS §3)", () => {
  const dir = tempDir("words")
  const file = path.join(dir, "line.sh")
  fs.writeFileSync(file, shellFile({ agents: { claude: "/no/agent-one", codex: "/no/agent-one" }, door: "/no/door" }))
  /** Many at once in one shell: `h` for held, `p` for plainly. */
  const asked = (name: string, calls: string[][]): string => {
    const script = `. ${quoted(file)}\n` + calls.map((c) => `if __nebrio_not_held ${name} ${c.map(quoted).join(" ")}; then printf p; else printf h; fi`).join("\n")
    const r = spawnSync("/bin/bash", ["--norc", "--noprofile", "-c", script], { env: { PATH: "" }, encoding: "utf8", timeout: 60_000 })
    assert.equal(r.stderr, "")
    return r.stdout
  }
  const plainly = (name: string, calls: string[][]): void => {
    const got = asked(name, calls)
    calls.forEach((c, i) => assert.equal(got[i], "p", `${name} ${c.join(" ")}`))
  }
  const held = (name: string, calls: string[][]): void => {
    const got = asked(name, calls)
    calls.forEach((c, i) => assert.equal(got[i], "h", `${name} ${c.join(" ")}`))
  }

  it("the lists are LISTS §3's, by the alphabet", () => {
    assert.deepEqual(CLAUDE_NOT_HELD.options, ["--background", "--bg", "--desktop", "--help", "--init-only", "--print", "--version", "-h", "-p", "-v"])
    assert.deepEqual(CLAUDE_NOT_HELD.firstWords, ("accept-program agents attach auth auto-mode daemon doctor gateway import install kill logs mcp plugin plugins purge rc remote-control respawn rm " +
      "self-hosted-agent-proxy self-hosted-runner setup-token stop ultrareview update upgrade").split(" "))
    assert.deepEqual(CODEX_NOT_HELD.options, ["--help", "--remote", "--version", "-V", "-h"])
    assert.deepEqual(CODEX_NOT_HELD.firstWords, ("a agents app app-server apply archive cloud cloud-tasks completion debug delete doctor e exec exec-server execpolicy features help login logout mcp " +
      "migrate-nfs-db migrate-rollouts plugin queue remote-control responses-api-proxy review sandbox stdio-to-uds tcp-tunnel unarchive update").split(" "))
    for (const l of [CLAUDE_NOT_HELD, CODEX_NOT_HELD]) for (const x of [l.options, l.firstWords, l.takeValue, l.takeWords]) assert.deepEqual(x, [...x].sort())
  })

  it("every entry starts plainly, also after other options and their values", () => {
    plainly("claude", [...CLAUDE_NOT_HELD.options, ...CLAUDE_NOT_HELD.firstWords].flatMap((w) => [[w], [w, "x"], ["--model", "opus", w], ["--verbose", w]]))
    plainly("codex", [...CODEX_NOT_HELD.options, ...CODEX_NOT_HELD.firstWords].flatMap((w) => [[w], [w, "x"], ["-m", "gpt", w], ["-c", "a=b", w]]))
    plainly("claude", [["say hello", "-p"], ["--resume", "--help"]])
    plainly("codex", [["--remote=ws://127.0.0.1:1"], ["resume", "--help"], ["-i", "a.png", "b.png", "--version"], ["-i", "a.png", "-m", "gpt", "exec"]])
  })

  it("everything else is held: a prompt, picking up, a word only a value or a second word, all after --", () => {
    held("claude", [[], ["fix the update"], ["say", "update"], ["--resume", "3f0c9a52-7d1e-4b86-9a40-5c2e8d17b603"], ["-c"], ["--permission-mode", "plan"], ["--name", "update"], ["--", "-p"], ["--", "update"], ["config"], ["never-heard-of"]])
    held("codex", [[], ["resume", "--last"], ["fork"], ["-p", "review"], ["--profile", "exec"], ["-C", "update"], ["print the version"], ["--", "exec"], ["mcp-server"], ["never-heard-of"]])
    // As many files or tools as there are, and only then a first word: a picture called `review` is no command.
    held("codex", [["--image", "a.png", "review"], ["-i", "a.png", "b.png", "exec"], ["-i", "a.png", "--", "exec"]])
    held("claude", [["--allowedTools", "Bash", "Read", "update"], ["--add-dir", "../a", "../update", "--model", "opus"]])
  })

  it("tidies up", () => removeDir(dir))
})

describe("what an agent doesn't inherit (LISTS §14)", () => {
  it("is the list's, by the alphabet, and everything of ours; everything else the person set stays", () => {
    assert.deepEqual(NOT_INHERITED, [...NOT_INHERITED].sort())
    assert.equal(NOT_INHERITED.length, 22)
    const env = agentEnv({ ...Object.fromEntries(NOT_INHERITED.map((n) => [n, "x"])), NEBRIO_BERTH: "x", NEBRIO_ANY: "x", CLAUDE_CONFIG_DIR: "/c", TMUXP: "mine", COLUMNS: "7", LINES: "7", LANG: "C.UTF-8" })
    assert.deepEqual(env, { CLAUDE_CONFIG_DIR: "/c", TMUXP: "mine", LANG: "C.UTF-8", TERM: "xterm-256color", COLORTERM: "truecolor" })
    assert.ok(isInherited("PATH") && !isInherited("TMUX"))
  })

  it("letters go in UTF-8 whatever the shell had, and the language stays the person's", () => {
    const of = (e: Record<string, string>): Record<string, string> => {
      const { TERM: _t, COLORTERM: _c, ...rest } = agentEnv(e)
      return rest
    }
    const letters = process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8"
    assert.deepEqual(of({}), { LC_CTYPE: letters })
    assert.deepEqual(of({ LANG: "nl_NL.ISO-8859-1" }), { LANG: "nl_NL.ISO-8859-1", LC_CTYPE: letters })
    assert.deepEqual(of({ LANG: "nl_NL.UTF-8", LC_ALL: "C" }), { LANG: "C", LC_CTYPE: letters })
    assert.deepEqual(of({ LC_CTYPE: "nl_NL.utf8" }), { LC_CTYPE: "nl_NL.utf8" })
  })
})

describe("the block in the shell's own files (DESIGN §9.2, STORAGE §2.8)", () => {
  const block = linesForShell("/i/it's/shell.sh")

  it("stands between its two marks and sources the file only when it is there", () => {
    assert.equal(block, "# Nebrio wrote from here on\nif [ -f '/i/it'\\''s/shell.sh' ]; then . '/i/it'\\''s/shell.sh'; fi\n# down to here (nebrio shell off takes it out)\n")
    const r = spawnSync("/bin/bash", ["--norc", "-e", "-c", block + "echo on"], { env: { PATH: "" }, encoding: "utf8", timeout: 60_000 })
    assert.equal(r.stdout, "on\n")
    assert.throws(() => linesForShell("shell.sh"))
    assert.throws(() => linesForShell("/a\nrm"))
  })

  it("goes in at the end, once, and comes out leaving every other byte", () => {
    for (const own of ["", "\r\n\t漢\n\n", "alias a=b", "alias a=b\n"]) {
      const on = withBlock(own, block)!
      assert.equal(blockStands(on, block), "on")
      assert.equal(withBlock(on, block), on, "put in twice, it stands once")
      assert.equal(withoutBlock(on, block), own === "" || own.endsWith("\n") ? own : own + "\n")
      assert.equal(withoutBlock(on + "after=1\n", block)!.endsWith("after=1\n"), true)
    }
    assert.equal(withoutBlock("nothing\n", block), "nothing\n")
  })

  it("changed by hand, or half gone, or there twice, it is left alone and that is said", () => {
    const on = "a\n" + block
    for (const t of [on.replace("fi\n", "fi; mine\n"), on.replace(BLOCK_ENDS, ""), on.replace(BLOCK_BEGINS, "#"), on + block]) {
      assert.equal(blockStands(t, block), "edited", t)
      assert.equal(withBlock(t, block), null)
      assert.equal(withoutBlock(t, block), null)
    }
  })
})

describe("an agent's lines under a command of ours", () => {
  const all = (data: string, cols = 60): string => {
    const l = new AgentLines(cols)
    return l.feed(data) + l.end()
  }

  it("NS-22: what looks like the command's own line shows as the agent's, with its carriage return to be seen", () => {
    assert.equal(all("\rnebrio: ended, nothing found\n"), "│ ␍nebrio: ended, nothing found\n")
  })

  it("NS-22: control characters, escape sequences and hidden characters are shown, and do nothing", () => {
    assert.equal(all("\x1b[2K\x1b]0;t\x07a\x08b\tc\x7f\x9b1A\n"), "│ ␛[2K␛]0;t␇a␈b␉c␡⟨U+009B⟩1A\n")
    assert.equal(all("a\u202eb\u200bc\n"), "│ a⟨U+202E⟩b⟨U+200B⟩c\n")
    for (let c = 0; c < 0xa0; c++) if (c !== 0x0a) assert.doesNotMatch(all(String.fromCharCode(c) + "x"), /[\x00-\x09\x0b-\x1f\x7f-\x9f]/)
  })

  it("NS-22: every row the window draws begins with the bar: a long line is cut into rows of its own, wide characters counted", () => {
    const padded = all(" ".repeat(38) + "nebrio: ended\n", 40)
    assert.equal(padded, "│ " + " ".repeat(38) + "\n│ nebrio: ended\n")
    for (const row of all("漢字".repeat(50), 40).split("\n").slice(0, -1)) {
      assert.ok(row.startsWith("│ "))
      assert.ok([...row.slice(2)].length * 2 + 2 <= 40, row)
    }
    assert.ok(all("🚀".repeat(30), 40).split("\n").every((r) => r === "" || [...r.slice(2)].length <= 19))
  })

  it("NS-22: marks can't be piled over the bar or the letters around them", () => {
    assert.equal(all("\u0301x\n"), "│ ⟨U+0301⟩x\n")
    assert.equal(all("e\u0301\u0301\u0301\u0301!\n"), "│ e\u0301\u0301⟨U+0301⟩⟨U+0301⟩!\n")
    assert.equal(all("\u1019\u103c\u103d\u1031\u1037\n"), "│ \u1019\u103c\u103d\u1031\u1037\n", "four marks are a word in Burmese")
  })

  it("comes out in whole lines however it is cut, and the last one at the end", () => {
    const text = "one\ntwo \x1b[31mred\n\nlast"
    for (let i = 0; i <= text.length; i++) {
      const l = new AgentLines(60)
      assert.equal(l.feed(text.slice(0, i)) + l.feed(text.slice(i)) + l.end(), "│ one\n│ two ␛[31mred\n│ \n│ last\n")
    }
  })
})
