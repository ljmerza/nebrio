/**
 * Claude Code asks once whether to use a key it finds in its environment, and keeps the answer by the key's last 20 characters in its own `.claude.json`
 * (`customApiKeyResponses`, measured on 2.1.358; should a version keep it elsewhere, the question stands in the session and a no uses nothing). In the folder of a key for Anthropic (DESIGN §10.37) that answer is given beforehand, since choosing
 * the entry was it; and its questions at a first start, of colours and of signing in, are passed over. Nothing else of the file is read or changed, and
 * no other folder's is.
 */
import fs from "node:fs/promises"
import { randomBytes } from "node:crypto"
import { agentPath } from "./paths.ts"

const END_OF_KEY = 20
type Obj = Record<string, unknown>
const table = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** Throws when it can't be written: without the answer the session would stand at a question nobody asked for. */
export async function answerKeyQuestion(folder: string, key: string): Promise<void> {
  const file = agentPath("claude_code", folder, ".claude.json", { for: "key_question" })
  const text = await fs.readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return "{}"
    throw e
  })
  const all = table(JSON.parse(text))
  const answers = table(all.customApiKeyResponses)
  const end = key.slice(-END_OF_KEY)
  // Most starts find it as it should be: then nothing is written beside a Claude Code that may be running there.
  if (all.hasCompletedOnboarding === true && list(answers.approved).includes(end) && !list(answers.rejected).includes(end)) return
  all.hasCompletedOnboarding = true
  all.customApiKeyResponses = { ...answers, approved: [...new Set([...list(answers.approved), end])], rejected: list(answers.rejected).filter((x) => x !== end) }
  const beside = `${file}.${randomBytes(6).toString("hex")}`
  await fs.writeFile(beside, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600, flag: "wx" })
  await fs.rename(beside, file).catch(async (e: unknown) => {
    await fs.rm(beside, { force: true })
    throw e
  })
}
