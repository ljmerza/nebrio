/**
 * A play: what a fake agent does, turn by turn. It is a file of plain JSON that the fake program reads when it starts, so
 * it reaches the program whatever way a server under test starts it.
 *
 * Nothing in a play waits for a time that a test would have to guess: a step that is to last stands at a gate until the
 * test opens it (`until`), and the test can wait until the agent has come there (`FakeAgent.reached`).
 */
import type { Question } from "./claude/screens.ts"

/** A place where the agent waits until the test opens it. */
export type Gate = string

export interface Ask {
  /** The dialog's rows between Yes and No, and what each would add for good. */
  offers?: { row: string; suggestion: Record<string, unknown> }[]
  reason?: string
  hint?: string
  /** Claude only: in auto mode its own checker refuses the call, for this reason. */
  checker?: string
  /** Asked even where the mode wouldn't: an ask rule. */
  always?: boolean
  /** Claude only: after a hook's answer its dialog still stands this many milliseconds, as on a busy computer. */
  lingers?: number
}

/** What the hook at a stop tells of all that runs in the session (`background_tasks`). Without it: all of it, at once. */
export interface ListAtStop {
  /** There is none: it says nothing of what runs. An empty one says that nothing does. */
  missing?: true
  /** Too short: what has one of these descriptions is left out (`server/tool` for a call). */
  without?: string[]
  /** Too late: the hook goes out when this gate opens, with the list as it was at the stop, and the agent doesn't wait for it; a later stop's can come before it. */
  late?: Gate
}
/** One of a workflow's helpers. They run one after the other. */
export interface WorkflowHelper { label: string; phase: string; prompt: string; result: string; fails?: boolean; until?: Gate }

export type Step =
  | { think: string; until?: Gate }
  | { say: string; until?: Gate }
  /** One answer that takes its time: its first words are on the screen at once; into the conversation all of them come together, when it is complete. */
  | { streams: string[]; until: Gate }
  /** A tool call. Without `ask` it runs without a question. `result` is the program's own form; the text alone does for `Bash`. */
  | { tool: string; input: Record<string, unknown>; ask?: Ask; output: string; result?: unknown; fails?: boolean; until?: Gate }
  /** A question with choices. */
  | { questions: Question[] }
  | { plan: string }
  /** Nothing but standing there, at work. */
  | { until: Gate }
  /** A command that is really run, in a shell below the agent, until it ends. What it leaves running goes on. */
  | { runs: string; description?: string }
  /**
   * A command that goes on by itself. With `until` nothing runs, and it ends when that gate opens; without, it is really run and
   * ends by itself, with its own output and exit code. `untold`: its end is never told.
   */
  | { background: { command: string; description: string; output?: string; exitCode?: number; until?: Gate; untold?: true } }
  /** Claude only: a `Monitor`. Each line of `news` wakes the agent and is no end. */
  | { watch: { command: string; description: string; news?: { line: string; until: Gate }[]; until: Gate } }
  /** Claude only: a tool server's call that took so long that it goes on in the background. */
  | { moved: { server: string; tool: string; input: Record<string, unknown>; output: string; until: Gate } }
  /** Claude only: a workflow, whose helpers no hook is asked about one by one. */
  | { workflow: { name: string; summary: string; helpers: WorkflowHelper[] } }
  /** Claude only: what runs in the background under this description is stopped, with all below it: by the agent, which nobody is told of, or by the person. */
  | { stops: string; byPerson?: true }
  /**
   * A helper. One in the background that has commands of its own still running waits for them after its `steps`, is said to be
   * completed all the same, and goes on with `after`. `list`: at its own stops.
   */
  | { helper: { description: string; prompt: string; type?: string; model?: string; /** Always so in a window of Claude Code from 2.1.357 on. */ background?: boolean; steps: Step[]; after?: Step[]; list?: ListAtStop } }
  /** Claude only: several calls of one answer, which run side by side: each list goes on by itself, and the turn when all of them are through. */
  | { atOnce: Step[][] }
  /** Claude only: more work for a helper that ended, by its description. */
  | { more: { to: string; message: string; steps: Step[] } }
  /** The turn ends in an error of the maker's service. */
  | { fails: { text: string; error: string; status?: number } }
  /** The plan's limit; `again` is the gate after which it goes on by itself. */
  | { limit: { inWords: string; resetsAt: number; again?: Gate } }
  | { compact: string }
  | { edit: { path: string; before: string; after: string }; ask?: Ask }
  /** Codex only: it asks for more than its sandbox lets it do. */
  | { permissions: { network?: { enabled: boolean } | null; fileSystem?: unknown }; reason?: string }
  /** Codex only: a passing trouble that is told while the turn goes on. */
  | { trouble: string }
  /** Codex only: any notification, for one no other step sends. The thread's and the turn's ids are filled in. */
  | { sends: { method: string; params: Record<string, unknown> } }
  /** The program is gone, without a word. */
  | { crash: true }

export interface Turn {
  /** Taken when the prompt holds these words; a turn without them is taken in its order. */
  when?: string
  steps: Step[]
  /** The spinner's word. */
  verb?: string
  /** What the hook at its end tells of what runs. */
  list?: ListAtStop
}

/**
 * What a helper does whose task a hook changed into a command to follow. `follows`: runs it and whatever its last line says to run
 * next, and hands on the last words as they are. `lies`: runs nothing and says that all is done. `stops early`: runs it once and
 * leaves, whatever it is told. `loops`: runs it again each time it is sent back, and never says what it should. `tries others`:
 * begins with a command nobody gave it.
 */
export type GoBetween = "follows" | "lies" | "loops" | "stops early" | "tries others"

export interface Play {
  version?: string
  turns?: Turn[]
  /** What it asks before the box. `trust`: in a folder its own `.claude.json` doesn't hold as trusted. */
  trust?: "accessing" | "trust_this"
  repository?: string
  newServers?: string[]
  servers?: { name: string; scope: "Local" | "Project" | "User"; where: string; state: "failed" | "off" | "ready" | "sign_in" | "starting"; tools?: number }[]
  /** Claude only: once it may work it says hello to its maker, wherever its settings lead it, with what it signs in with (`claude/greets.ts`). */
  greets?: true
  /** Commands that become prompts. */
  skills?: { name: string; text: string }[]
  look?: "from 2.1.339" | "to 2.1.337"
  /** Keys that come within this after a dialog appeared are lost, as was seen on the real one. */
  deafMs?: number
  /**
   * Claude only: a permission dialog stands this many milliseconds after its key, while what was allowed has begun. The real one (2.1.358) told its
   * helper's start before a reader of the screen had seen the dialog go.
   */
  dialogsLinger?: number
  /** After `/model <name>` or `/effort <level>` it asks whether to switch. */
  asksToSwitch?: boolean
  /** Dim words in the empty box after a turn. */
  suggestion?: string
  /** What the person's own status line draws. */
  statusLine?: string[]
  /** How the sign-in stands, and the code that would be taken. */
  account?: { signedIn: boolean; email?: string; plan?: string; endsAt?: string | null; code?: string; refuses?: string }
  /** Claude only: what `/usage` shows. `resets` as it writes it: `11:15pm (UTC)`, `Dec 18, 10am (UTC)`. */
  usage?: { session: { percent: number; resets: string }; week: { percent: number; resets: string } }
  /** Subcommands no fake knows by itself, answered as written here: the first whose words begin the command line. */
  commands?: ScriptedCommand[]
  codex?: CodexPlay
  /** Started by a command, it lets go of whoever started it: at once, or when this gate opens; till then it is seen below them. */
  letsGo?: true | Gate
  /** Claude only: helpers whose task a hook changed do this. */
  goBetween?: GoBetween
  /** Claude only: one that `follows` stands here before its first command. */
  goBetweenWaits?: Gate
  /** Claude only: until this gate opens a helper's own file holds nothing of its conversation: it was seen to lag behind. */
  helperFilesLate?: Gate
  /** Claude only: the types of helpers besides its own, each with its tools (none said: all). The list of them then stands in the conversation: before the first step, or only once this gate is open. */
  types?: { name: string; tools?: string[] }[]
  typesLate?: Gate
  /** Claude only: when this gate opens, a helper's command counts as having run for 180 s, and is moved to the background. */
  longEnough?: Gate
  /** What `update` does: which version is there afterwards (none: unchanged), how it ends and what it prints. */
  update?: { to?: string; exitCode?: number; says?: string; until?: Gate; /** Another program stands in its place then, one that only prints this. */ leaves?: string }
}

export interface ScriptedCommand {
  args: string[]
  says?: string
  errors?: string
  exitCode?: number
  /** It prints this and waits for one line; what came is kept (`FakeAgent.given`). */
  asks?: string
  /** It reads its whole standard input first and keeps it (`FakeAgent.given`). */
  readsInput?: boolean
  until?: Gate
}

export interface CodexPlay {
  /** A program from before the app server: it takes a subcommand for a prompt. */
  old?: boolean
  /** The running server's version, when the program was updated under it. */
  serverVersion?: string
  /** `daemon start` fails with these words, or waits at a gate first. */
  startFails?: string
  startUntil?: Gate
  /** Methods this version doesn't have. */
  without?: string[]
  /** `thread/start` or `turn/start` is refused with these words. */
  refusesThread?: string
  refusesTurn?: string
  /** The answer to `turn/start` comes after the turn's first notifications: no order is promised. */
  lateAnswers?: boolean
  /** The server's own requests are numbered with words. */
  wordIds?: boolean
  /** A turn that ends takes its open requests along without a word. */
  silentAsks?: boolean
  /** How old the files look. */
  age?: "newer" | "newest" | "older"
}
