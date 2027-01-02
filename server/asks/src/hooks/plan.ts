/**
 * The plan Claude Code wants approved, when its `PermissionRequest` came without one (its `tool_input` is then `{}`):
 * the newest `ExitPlanMode` call in the conversation file, else a plan repeated after a compaction, else the plan file the
 * conversation names. Reads only the file's tail.
 */
import { open, readFile } from "node:fs/promises"
import { PLAN_MAX, PLAN_TAIL_BYTES } from "../numbers.ts"

export async function readPlan(transcriptPath: string | undefined): Promise<string | undefined> {
  if (!transcriptPath) return undefined
  let text: string
  try {
    const fh = await open(transcriptPath, "r")
    try {
      const size = (await fh.stat()).size
      const start = Math.max(0, size - PLAN_TAIL_BYTES)
      const buf = Buffer.alloc(size - start)
      await fh.read(buf, 0, buf.length, start)
      text = buf.toString("utf8")
    } finally {
      await fh.close()
    }
  } catch {
    return undefined
  }
  const lines = text.split("\n")
  let planFile: string | undefined
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    if (!line.includes("ExitPlanMode") && !line.includes("plan_")) continue
    let o: any
    try {
      o = JSON.parse(line)
    } catch {
      continue
    }
    const content = o?.message?.content
    if (Array.isArray(content)) {
      for (const c of content) {
        if (c?.type === "tool_use" && c.name === "ExitPlanMode" && typeof c.input?.plan === "string" && c.input.plan.trim()) return c.input.plan
      }
    }
    const att = o?.attachment
    if (att?.type === "plan_file_reference" && typeof att.planContent === "string" && att.planContent.trim()) return att.planContent
    if (!planFile && (att?.type === "plan_mode" || att?.type === "plan_mode_exit") && typeof att.planFilePath === "string") planFile = att.planFilePath
  }
  if (!planFile) return undefined
  try {
    const plan = await readFile(planFile, "utf8")
    return plan.trim() ? plan.slice(0, PLAN_MAX) : undefined
  } catch {
    return undefined
  }
}
