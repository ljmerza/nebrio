/** Every sentence of this part's that the contract has a sample of, letter for letter; and the parts of the command's guide. */
import assert from "node:assert/strict"
import fs from "node:fs"
import { test } from "node:test"
import { contractDocument, SAMPLES } from "../../../test/contract.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import { GUIDE_LESS_REACH, GUIDE_PLACES } from "../src/index.ts"
import { HOLDS_BACK_FROM } from "../src/turned.ts"
import { BOX_DOCKER_OLDEST, DOCKER_OLDEST, LINE_MAX, PRESETS_MAX } from "../../box/src/values.ts"
import { SAYS } from "../../box/src/words.ts"

/** The samples whose sentences are written here. */
const OURS = /^(sealed\.(status|image\.build|limit\.set|line\.remove|more_time|kept\.discard|put_back)\.answer|sealed_line_changed|isolated_answers_changed|isolated_(answers\.(give|take_back)|choices\.change|note\.set)\.answer|session\.start\.answer~(not-shut|home)|cli\.refused~(answer-in-app|folder-not-trusted|internet-off|line-full|not-shut|not-your-ticket|not-yours|ticket-lapsed|try-again|turned-off)$)/

/** Said by the whole server, which knows the person's settings file (`program/test`). */
const WHOLE = ["isolated_note.set.answer~settings-file"]

const { answers, command, copy, docker, kept, limit, line, note, turned } = SAYS
const SAID: string[] = [
  answers.inApp, answers.notTrusted, answers.asksNoMore, answers.off, answers.noLook, answers.otherWords, answers.says.welcome, answers.says.works_unasked, answers.line,
  CHOICE_SAYS.internetOff, command.lineFull(LINE_MAX), CHOICE_SAYS.notShut("maker_only"), turned.notYours, turned.lapsed, CHOICE_SAYS.notOnList("docs.python.org"), command.tryAgain, command.off,
  CHOICE_SAYS.stale, CHOICE_SAYS.homeForAgents, CHOICE_SAYS.needsYes, CHOICE_SAYS.oldCopies(14, 2, 5), CHOICE_SAYS.ofAnybody("*.github.io"), CHOICE_SAYS.presetsFull(PRESETS_MAX),
  CHOICE_SAYS.wider.list(["docs.python.org", "*.readthedocs.example.org"], ["Choirbook fix"]), CHOICE_SAYS.anybody(["readthedocs.example.org"]), CHOICE_SAYS.atHome("nas.example.org"),
  note.olderThanNeeded("2.1.260", HOLDS_BACK_FROM), note.cannot, note.always, note.alwaysMisses, note.gate(6329), note.off, limit.wrong, limit.none,
  SAYS.sealedOff("attic-box"), docker.missingOn("attic-box"), docker.missing, docker.noPermission, docker.notRunning, docker.away(4 * 60_000, true), docker.running("27.3.1"), docker.olderThanNeeded("19.03"), SAYS.needLinux("darwin"), SAYS.imageMissing, SAYS.imageOutdated,
  SAYS.imageMakingFailed({ step: 4, of: 7 }, "network"),
  kept.busy, kept.stale, kept.notBack("Recordings at a glance"), kept.question(["Read MusicXML files", "Retire the old scripts", "Check the transposition"], 3.1 * 1024 ** 3),
  line.beingStarted, line.begun, line.askerGone, line.notReady, line.internetOff, line.turnedOff, line.folderGone("/home/priya/code/organ"), copy.diskFull,
  CHOICE_SAYS.gone.listTaken("Packages"), CHOICE_SAYS.lineNotShut("maker_only"), CHOICE_SAYS.moreTime.ended, CHOICE_SAYS.moreTime.noEnd, CHOICE_SAYS.moreTime.most, CHOICE_SAYS.moreTime.stale(new Date(2026, 11, 14, 11, 25).getTime()),
  SAYS.stillRunning, SAYS.door.notShut("maker_only", "network"), SAYS.door.otherAgent("Codex", "places"),
]

test("each sentence the contract has a sample of is said letter for letter, and there is none that nobody says", () => {
  const wants = new Map<string, string>()
  const walk = (v: unknown, name: string): void => {
    if (Array.isArray(v)) for (const x of v) walk(x, name)
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
      if (typeof x === "string" && ["says", "warning", "command"].includes(k)) wants.set(x, name)
      else walk(x, name)
    }
  }
  for (const f of fs.readdirSync(SAMPLES)) if (OURS.test(f.slice(0, -5)) && !f.includes("unknown") && !WHOLE.includes(f.slice(0, -5))) walk(JSON.parse(fs.readFileSync(SAMPLES + f, "utf8")), f)
  assert.ok(wants.size > 50, String(wants.size))
  assert.deepEqual([...wants].filter(([says]) => !SAID.includes(says)), [])
  assert.deepEqual(SAID.filter((s) => !wants.has(s)), [])
})

test("the parts of the guide are the contract's", () => {
  // The contract breaks its lines where they are full; a new line of the guide begins where one of its own does.
  const flat = (s: string): string => s.replace(/\s+/g, " ").trim()
  const quoted = contractDocument("DESIGN.md").split(/\n(?!>)/).map((b) => flat(b.split("\n").filter((l) => l.startsWith(">")).map((l) => l.slice(1)).join(" ")))
  for (const part of [GUIDE_LESS_REACH, GUIDE_PLACES]) assert.ok(quoted.includes(flat(part)), part)
})

test("a number in a sentence is the one that holds", () => {
  assert.ok(docker.olderThanNeeded("1").includes(` ${DOCKER_OLDEST} or newer`) && SAYS.box.oldDocker.includes(`Docker ${BOX_DOCKER_OLDEST} or later`))
})
