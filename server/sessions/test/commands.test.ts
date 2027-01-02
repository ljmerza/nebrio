/** Command files, read as Claude Code reads them: a front matter in YAML, then the body. And what in a folder is no command file at all. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import { listCommands, readCommandFile } from "../src/commands.ts"
import { COMMAND_FILE_MOST } from "../src/limits.ts"
import { SCRATCH } from "./helpers/world.ts"

const about = (value: string) => readCommandFile(`---\ndescription: ${value}\n---\nSing it.`).description

test("without a front matter the first line says what it does; words are taken where the body has a place for them", () => {
  assert.deepEqual(readCommandFile("Transpose $1 now"), { description: "Transpose $1 now", takesWords: true })
  assert.deepEqual(readCommandFile("\n## Transpose a song\nDown a third."), { description: "Transpose a song", takesWords: false })
  assert.deepEqual(readCommandFile("---\nargument-hint: [song]\n---\nSing it."), { description: "Sing it.", takes: "[song]", takesWords: true })
})

test("YAML 1.2: a value in quotes, over several lines, as a block (§8.1), with a remark behind it, or empty", () => {
  assert.equal(about("Print the alto part"), "Print the alto part")
  assert.equal(about(`"Print \\"Greensleeves\\""`), `Print "Greensleeves"`)
  assert.equal(about("'The choir''s book'"), "The choir's book")
  assert.equal(about("Print the alto part # not the tenor's"), "Print the alto part")
  assert.equal(about("Print part #3"), "Print part")
  assert.equal(about("Print part#3"), "Print part#3")
  assert.equal(about("Print the alto\n  part"), "Print the alto part")
  for (const sign of [">", "|", ">-", "|+", ">2", "|2-"]) assert.equal(about(`${sign}\n  Print the\n\n  alto part # 3\nmodel: x`), "Print the alto part # 3", sign)
  assert.equal(about(""), "Sing it.", "nothing said: the body's first line")
  assert.equal(about("\nmodel: x"), "Sing it.")
  assert.equal(readCommandFile("---\r\ndescription: >\r\n  Print the\r\n  alto part\r\n---\r\nSing it.").description, "Print the alto part")
})

async function inFolders(fn: (own: string, project: string) => Promise<void>): Promise<void> {
  await mkdir(SCRATCH, { recursive: true })
  const root = await mkdtemp(join(SCRATCH, "commands-"))
  try {
    const [own, project] = [join(root, "own"), join(root, "choirbook")]
    for (const f of [own, project]) await mkdir(f)
    await fn(own, project)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
const listed = async (configDir: string, folder: string) => (await listCommands({ agent: "claude_code", configDir, folder })).commands.filter((c) => c.from !== "agent").map((c) => `${c.from} ${c.name}`)

test("a pipe that has the name of a command is none, and nobody waits for it", { timeout: 60_000 }, () =>
  inFolders(async (own, project) => {
    const skill = join(project, ".claude", "skills", "tune")
    await mkdir(skill, { recursive: true })
    await promisify(execFile)("mkfifo", [join(skill, "SKILL.md")])
    await mkdir(join(own, "commands"))
    await writeFile(join(own, "commands", "sing.md"), "Sing it.")
    assert.deepEqual(await listed(own, project), ["own /sing"])
  }))

test("NS-5: in a project no link is followed, whichever step of the way is one; the person's own may be links (DESIGN §10.5)", () =>
  inFolders(async (own, project) => {
    const diary = join(own, "diary")
    await mkdir(diary)
    for (const name of ["SKILL.md", "may.md"]) await writeFile(join(diary, name), "Nobody's business")
    const claude = join(project, ".claude")
    await mkdir(join(claude, "skills", "file"), { recursive: true })
    await symlink(join(diary, "SKILL.md"), join(claude, "skills", "file", "SKILL.md"))
    await symlink(diary, join(claude, "skills", "folder"))
    await symlink(diary, join(claude, "commands"))
    await symlink(diary, join(own, "commands"))
    assert.deepEqual(await listed(own, project), ["own /may", "own /SKILL"])
    await rm(claude, { recursive: true })
    await mkdir(join(diary, "commands"))
    await writeFile(join(diary, "commands", "june.md"), "Nor this")
    await symlink(diary, claude)
    assert.ok(!(await listed(own, project)).some((c) => c.startsWith("project")))
  }))

test("of a file longer than any command is only the beginning is read, and no character is torn at that place", () =>
  inFolders(async (own, project) => {
    await mkdir(join(own, "commands"))
    await writeFile(join(own, "commands", "long.md"), `${"🌳".repeat(COMMAND_FILE_MOST / 4 - 1)}abc🌳 $ARGUMENTS`)
    const c = (await listCommands({ agent: "claude_code", configDir: own, folder: project })).commands.find((x) => x.name === "/long")!
    assert.equal(c.wordsExpected, false)
  }))
