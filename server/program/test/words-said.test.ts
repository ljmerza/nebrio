/** Where a message's words stand in the agent's own file: said, still in its queue, or in neither (`session.stop`). */
import assert from "node:assert/strict"
import { test } from "node:test"
import { ClaudeConversation } from "../../../test/agents/claude/conversation.ts"
import { folder } from "../../../test/folder.ts"
import { PersonWords } from "../src/words-said.ts"

test("words given to the agent stand in its conversation, in its queue, or nowhere once a stop emptied it", async (t) => {
  const home = folder(t)
  let now = 1_800_000_000_000
  const c = new ClaudeConversation({ config: home, cwd: home, clock: { now: () => now } as never })
  const at = { agent: "claude_code" as const, sessionId: c.sessionId, path: c.file }
  const words = new PersonWords()
  assert.equal(await words.where(at, "Now the plums too", now), "neither", "no file yet")
  c.prompt("Now the plums too")
  assert.equal(await words.where(at, "Now the  plums too", now), "said")
  const later = (now += 60_000)
  assert.equal(await words.where(at, "Now the plums too", later), "neither", "the same words of a minute ago are another message")
  c.enqueue("Now the plums too")
  assert.equal(await words.where(at, "Now the plums too", later), "queued")
  c.popAll(["Now the plums too"])
  assert.equal(await words.where(at, "Now the plums too", later), "neither")
  c.enqueue("look at @/home/priya/blossom.png")
  c.dequeue()
  c.prompt("look at @/home/priya/blossom.png")
  assert.equal(await words.where(at, "look at", later), "said", "a file's path follows them")
})
