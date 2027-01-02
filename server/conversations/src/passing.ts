/**
 * One entry the contract's writer wouldn't take never keeps the others from the phone: a repository, an MCP server or the agent wrote what stands in it.
 * What doesn't pass goes, a field where the entry can be without it; else a line stands in its place that says so, so that the chat has no silent hole.
 */
import { WriteError, wholeText, writeEvent, type ChatEntry } from "../../codec/src/index.ts"

export const LEFT_OUT = "Something here couldn't be sent to your devices and was left out. At the computer you see it."

/** The field of the entry the writer complains of (null: none by name), or undefined when it takes the entry. */
function wrongField(e: ChatEntry): string | null | undefined {
  try {
    writeEvent({ type: "chat_update", seq: 1, conversation: { sessionId: "s" }, epoch: "e", revision: 1, upserts: [e], removed: [], appends: [] })
    return undefined
  } catch (x) {
    if (!(x instanceof WriteError)) throw x
    return /^\$\.upserts\[0\]\.([A-Za-z0-9_]+)/.exec(x.path)?.[1] ?? null
  }
}

/** A copy of the entry that passes, with the same id and in the same place. */
export function passingEntry(entry: ChatEntry): ChatEntry {
  let wrong = wrongField(entry)
  if (wrong === undefined) return structuredClone(entry)
  let e = wholeText(entry)
  const gone = new Set<string>()
  while ((wrong = wrongField(e)) !== undefined && wrong !== null && Object.hasOwn(e, wrong) && !gone.has(wrong)) {
    gone.add(wrong)
    const { [wrong as keyof ChatEntry]: _, ...rest } = e
    e = rest as ChatEntry
  }
  if (wrong === undefined) return structuredClone(e)
  return { id: entry.id, order: entry.order, ...(Number.isSafeInteger(entry.at) && entry.at! >= 0 ? { at: entry.at } : {}), kind: "event", what: "not_sent", says: LEFT_OUT }
}
