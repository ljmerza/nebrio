/**
 * Only what the person and the agent said, read straight from a file without keeping the rest: for
 * search. Tool output, files, thinking and the agents' own notes are never among them (C-48).
 */
import type { ConversationAt } from "./said.ts"
import { lineReaderFor, parseLine } from "./reader.ts"
import { isGoingOn } from "./going-on.ts"
import { eachLine } from "./tail.ts"

export interface Said1 {
  speaker: "agent" | "person"
  text: string
  at?: number
  line: number
}

export type WordEvent = { k: "words"; w: Said1 } | { k: "rewind"; toLine: number }

/**
 * Streams the words of a conversation, and where somebody went back in it. Every line is parsed: going back shows only
 * to a reader that has seen the lines before.
 */
export async function eachWord(
  at: ConversationAt,
  fn: (e: WordEvent) => boolean | void,
  o: { until?: () => boolean; maxLineBytes?: number } = {},
): Promise<"done" | "missing" | "stopped"> {
  const lr = lineReaderFor(at.agent)
  let replySoFar: { msgKey: string; w: Said1 } | null = null
  const flushReply = (): boolean | void => {
    if (!replySoFar) return
    const w = replySoFar.w
    replySoFar = null
    return fn({ k: "words", w })
  }
  const res = await eachLine(
    at.path,
    (l) => {
      if (l.tooLong) return
      const obj = parseLine(l.text)
      if (!obj || typeof obj !== "object") return
      let read
      try {
        read = lr.read(obj, l.no)
      } catch {
        return
      }
      for (const h of read.happenings) {
        if (h.k === "reply") {
          if (replySoFar && replySoFar.msgKey === h.msgKey) {
            replySoFar.w.text += "\n\n" + h.text
            continue
          }
          if (flushReply() === false) return false
          replySoFar = { msgKey: h.msgKey, w: { speaker: "agent", text: h.text, at: h.at ?? read.at, line: l.no } }
          continue
        }
        if (h.k === "person") {
          if (flushReply() === false) return false
          // The server's own word to go on is nobody's.
          if (isGoingOn(h.text)) continue
          if (fn({ k: "words", w: { speaker: "person", text: h.text, at: h.at ?? read.at, line: l.no } }) === false) return false
          continue
        }
        if (h.k === "rewind") {
          if (flushReply() === false) return false
          if (fn({ k: "rewind", toLine: h.toLine }) === false) return false
          continue
        }
        if (h.k === "call" || h.k === "turn_end" || h.k === "interrupted") {
          if (flushReply() === false) return false
        }
      }
    },
    { until: o.until, maxLineBytes: o.maxLineBytes },
  )
  if (res !== "stopped") flushReply()
  return res
}
