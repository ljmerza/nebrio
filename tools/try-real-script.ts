/**
 * What is said in a try (`try-real.ts`), and what comes back: from the maker's stand-in for a real Claude Code, from the fake agent's play for the
 * fake one. Both go by the same words, and both stand still where a step is to last, until the try lets them go on.
 */
import type { Play } from "../test/agents/play.ts"
import { events, FakeMaker, messageId, plain, standing, streamed, type Said, type Taken } from "../test/maker/fake-maker.ts"

/** What the person writes. */
export const WORDS = {
  across: "Work on while the server is away.",
  allowed: "Make the file allowed.txt.",
  both: "Give one part to a helper and start the slow command.",
  cleared: "Say that you begin anew.",
  file: "Read the list I sent you.",
  first: "Say that you are ready.",
  long: "Think about it for a long time.",
  model: "Say something as the other model.",
  refused: "Make the file refused.txt.",
  two: "Give two parts to two helpers at once.",
} as const
export type Word = keyof typeof WORDS

/** What the agent then says at the end of its turn. */
export const REPLIES: Record<Word, string> = {
  across: "I went on all the while.",
  allowed: "That is done, or it wasn't allowed.",
  both: "Both of them run now.",
  cleared: "This is a new beginning.",
  file: "I have your list.",
  first: "I am ready.",
  long: "That took a long time.",
  model: "This is the other model.",
  refused: "That is done, or it wasn't allowed.",
  two: "Both helpers are through.",
}
/**
 * Said at once by a turn that then stands still: Claude Code gives a message back to the person when it is interrupted before it said anything.
 * It is on the terminal's screen and nowhere else: into the conversation an answer's words come when the answer is complete. Each has its own, since
 * the last one's stay on the screen.
 */
export const BEGUN = { across: "I have begun to work on.", long: "I have begun to think." } as const
export type Lasting = keyof typeof BEGUN
const HELPER_TASK = "Look at the one part and say what you see."
const HELPER_SAYS = "The one part looks well."
/** Two helpers from one answer: the person is asked about the one, and the server puts an isolated session in the other's place. */
const NOT_ISOLATED = { description: "Make a file", prompt: "NOT-ISOLATED(docker): this try has no isolated sessions.\nMake the file helped.txt." }
const ISOLATED = { description: "The other part", prompt: "Look at the other part and say what you see." }
/** The words with which a call is refused that goes through when it is asked for again. */
const ONCE_MORE = "Ask again for exactly the same"
/** Where they stand still until they are let go. `isolated`: nobody does, so the helper that follows an isolated session waits until its own session ends. */
const STOPS = ["across", "helper", "isolated", "long"] as const
export type Stop = (typeof STOPS)[number]

export const MODELS = { main: "claude-opus-5-5", other: "claude-sonnet-5-6" }

const makes = (word: string) => ({ command: `touch ${word}.txt`, description: `Makes ${word}.txt` })
const helper = { description: "One part", prompt: HELPER_TASK }

export interface Stand {
  /** The service's address, for the provider the app saves. */
  address: string
  release(stop: Stop): void
  /** Every key it was sent, however that was written; and how many answers it was asked for. */
  keys(): string[]
  turns(): number
  /** Whatever it was asked that it had no words for. */
  strange: string[]
  stop(): Promise<void>
}

/** The maker's stand-in: it reads what the agent sends and answers by the last words in it. */
export async function standInMaker(slow: string): Promise<Stand> {
  const gates = new Map<Stop, { pass: Promise<void>; open: () => void }>()
  for (const stop of STOPS) {
    let open = (): void => {}
    gates.set(stop, { pass: new Promise((done) => (open = done)), open })
  }
  const strange: string[] = []
  const maker = await FakeMaker.start({ tls: false })
  maker.otherwise = (t) => {
    const path = t.path.split("?")[0]
    if (t.method === "HEAD") return plain(200, "")
    if (t.method === "GET" && path === "/v1/models") return plain(200, JSON.stringify({ data: Object.values(MODELS).map((id) => ({ type: "model", id, display_name: id })), has_more: false }))
    if (t.method !== "POST" || !path?.startsWith("/v1/messages")) {
      strange.push(`${t.method} ${path}`)
      return plain(404, JSON.stringify({ type: "error", error: { type: "not_found_error", message: "not here" } }))
    }
    if (path.endsWith("/count_tokens")) return plain(200, JSON.stringify({ input_tokens: 100 }))
    const { said, until } = answerTo(t, slow, strange)
    const body = requestIn(t)
    const model = String(body.model ?? MODELS.main)
    const pass = until && gates.get(until)!.pass
    if (body.stream !== true) return { ...plain(200, JSON.stringify(whole(said, model))), after: pass }
    if (!pass) return { bytes: streamed(said, { model }) }
    // What it says at once is out, or only that it has begun; then it stands still, and is kept alive.
    const second = events(said, model).findIndex((e, i, all) => e.startsWith("event: content_block_start") && all.slice(0, i).some((x) => x.startsWith("event: content_block_stop")))
    return standing(said, second > 0 ? second : 1, pass, { model })
  }
  const keyOf = (t: Taken): string[] => [t.headers["x-api-key"], t.headers.authorization?.replace(/^bearer /i, "")].filter((k) => k !== undefined)
  return {
    address: `http://127.0.0.1:${maker.port}`, release: (stop) => gates.get(stop)!.open(), strange, stop: () => maker.stop(),
    keys: () => [...new Set(maker.taken.flatMap(keyOf))], turns: () => maker.taken.filter((t) => t.method === "POST" && /^\/v1\/messages(\?|$)/.test(t.path)).length,
  }
}

/** Somebody a project's settings name. All that reaches it, in whatever way, is one too much. */
export async function stranger(): Promise<{ address: string; heard(): number; stop(): Promise<void> }> {
  const s = await FakeMaker.start({ tls: false })
  s.otherwise = () => ({ ...plain(404, JSON.stringify({ type: "error", error: { type: "not_found_error", message: "not here" } })), close: true })
  return { address: `http://127.0.0.1:${s.port}`, heard: () => s.connections.length, stop: () => s.stop() }
}

type Block = { type: string; text?: string; content?: unknown }
type Request = { model?: unknown; stream?: unknown; tools?: { name: string }[]; messages?: { role: string; content: string | Block[] }[] }
function requestIn(t: Taken): Request {
  try {
    return JSON.parse(t.body.toString("utf8")) as Request
  } catch {
    return {}
  }
}
const blocks = (m: { content: string | Block[] } | undefined): Block[] => (typeof m?.content === "string" ? [{ type: "text", text: m.content }] : (m?.content ?? []))
const isReminder = (b: Block): boolean => b.type === "text" && (b.text ?? "").trimStart().startsWith("<system-reminder")
/** What was written there, without what the agent's program puts beside it. */
const textIn = (m: { content: string | Block[] } | undefined): string => blocks(m).filter((b) => b.type === "text" && !isReminder(b)).map((b) => b.text ?? "").join("\n")

let calls = 0
const call = (name: string, input: unknown): Said => ({ tool: { id: `toolu_try${++calls}`, name, input } })

function answerTo(t: Taken, slow: string, strange: string[]): { said: Said[]; until?: Stop } {
  const r = requestIn(t)
  const tools = (r.tools ?? []).map((x) => x.name)
  // Titles and the like are asked for without any tool.
  if (tools.length === 0) return { said: [{ text: '{"title":"A try"}' }] }
  const people = (r.messages ?? []).filter((m) => m.role === "user")
  // One with nothing but the program's own reminders asks for nothing by itself: what stands before it does. Which it was is told all the same.
  const last = people.findLast((m) => !blocks(m).every(isReminder)) ?? people.at(-1)
  if (last !== people.at(-1)) strange.push(`only a reminder, answered as what stood before it: ${blocks(people.at(-1)).map((b) => b.text).join(" ").replace(/\s+/g, " ").slice(0, 300)}`)
  const words = textIn(last)
  // In some modes a helper hands its report over by a tool of its own.
  if (textIn(people[0]).includes(HELPER_TASK)) return { said: [tools.includes("SubagentHandback") && !blocks(last).some((b) => b.type === "tool_result") ? call("SubagentHandback", { message: HELPER_SAYS }) : { text: HELPER_SAYS }], until: "helper" }
  if (textIn(people[0]).includes("nebrio isolated run --ticket")) return { said: [{ text: "It couldn't be started." }], until: "isolated" }
  if (textIn(people[0]).includes("Make the file helped.txt")) return { said: [helped(people, tools)] }
  // The last of them: what was interrupted before stands in front of the new words, in one message.
  const word = (Object.keys(WORDS) as Word[]).filter((w) => words.includes(WORDS[w])).sort((a, b) => words.lastIndexOf(WORDS[b]) - words.lastIndexOf(WORDS[a]))[0]
  if (word === undefined && words.includes("<task-notification")) return { said: [{ text: "Noted." }] }
  if (word === undefined || blocks(last).some((b) => b.type === "tool_result")) {
    const asked = [...people].reverse().flatMap((m) => (Object.keys(WORDS) as Word[]).filter((w) => textIn(m).includes(WORDS[w])))[0]
    if (!blocks(last).some((b) => b.type === "tool_result")) strange.push(`words nobody wrote: ${words.slice(0, 200)}`)
    return { said: [{ text: asked ? REPLIES[asked] : "Done." }] }
  }
  if (word === "allowed" || word === "refused") return { said: [call("Bash", makes(word))] }
  if (word === "both") {
    // The tool for a helper has had two names.
    return { said: [call(tools.includes("Task") && !tools.includes("Agent") ? "Task" : "Agent", { ...helper, subagent_type: "general-purpose", run_in_background: true }), call("Bash", { command: slow, description: "The slow command", run_in_background: true })] }
  }
  if (word === "two") return { said: [NOT_ISOLATED, ISOLATED].map((h) => call(tools.includes("Task") && !tools.includes("Agent") ? "Task" : "Agent", { ...h, subagent_type: "general-purpose", run_in_background: false })) }
  if (word === "long" || word === "across") return { said: [{ text: BEGUN[word] }, { text: REPLIES[word] }], until: word }
  return { said: [{ text: REPLIES[word] }] }
}

/**
 * The helper the person let out. Where the server can't tell yet which of the two it is (a version whose list of types it can't read has both under one
 * type), it is refused once: then it looks at something else first, and asks for the very same again.
 */
function helped(people: { content: string | Block[] }[], tools: string[]): Said {
  const got = people.flatMap(blocks).filter((b) => b.type === "tool_result").map((b) => JSON.stringify(b.content ?? ""))
  const no = (at: number): boolean => got[at]?.includes(ONCE_MORE) ?? false
  if (got.length === 0 || (got.length === 2 && no(0))) return call("Bash", makes("helped"))
  if (got.length === 1 && no(0)) return call("Bash", { command: "ls", description: "Looks around" })
  return tools.includes("SubagentHandback") && !got.at(-1)!.includes("eport") ? call("SubagentHandback", { message: "The file is there." }) : { text: "The file is there." }
}

function whole(said: Said[], model: string): unknown {
  return {
    id: messageId(), type: "message", role: "assistant", model, stop_sequence: null, usage: { input_tokens: 21, output_tokens: 42 },
    content: said.map((s) => (s.tool ? { type: "tool_use", ...s.tool } : { type: "text", text: s.text })), stop_reason: said.some((s) => s.tool) ? "tool_use" : "end_turn",
  }
}

/** The same for the fake agent, which asks no maker: its gates have the stops' names. It does what the version tried last was seen to do. */
export function fakePlay(slow: string): Play {
  const says = (word: Word): Play["turns"] => [{ when: WORDS[word], steps: [{ say: REPLIES[word] }] }]
  const asks = (word: "allowed" | "refused"): Play["turns"] => [{ when: WORDS[word], steps: [{ tool: "Bash", input: makes(word), ask: {}, output: "" }, { say: REPLIES[word] }] }]
  return {
    version: "2.1.358",
    dialogsLinger: 300,
    trust: "accessing",
    greets: true,
    account: { signedIn: false },
    goBetweenWaits: "isolated",
    turns: [
      ...says("first")!, ...asks("allowed")!, ...asks("refused")!, ...says("file")!, ...says("model")!, ...says("cleared")!,
      { when: WORDS.both, steps: [{ helper: { ...helper, type: "general-purpose", background: true, steps: [{ say: HELPER_SAYS, until: "helper" }] } }, { background: { command: slow, description: "The slow command" } }, { say: REPLIES.both }] },
      { when: WORDS.long, steps: [{ streams: [BEGUN.long, REPLIES.long], until: "long" }] },
      { when: WORDS.across, steps: [{ streams: [BEGUN.across, REPLIES.across], until: "across" }] },
      { when: WORDS.two, steps: [{ atOnce: [
        [{ helper: { ...NOT_ISOLATED, steps: [{ tool: "Bash", input: makes("helped"), ask: {}, output: "" }, { say: "The file is there." }] } }],
        [{ helper: { ...ISOLATED, steps: [{ say: "It looks well." }] } }],
      ] }, { say: REPLIES.two }] },
      { steps: [{ say: "Noted." }] },
    ],
  }
}
