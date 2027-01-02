/** Everything known about one session, listed or not. The parts of this part work on the same record, each on its own fields. */
import type { FileEntry, Head, JobFile, ProcessFile } from "./agent-files.ts"
import type { AgentProcess } from "./computer.ts"
import type { Claim, Decided } from "./decide.ts"
import type { AgentKind, ConversationAt, HeldTerminal, Said, SessionTimes } from "./ports.ts"
import type { Known, Parts } from "./sessions.ts"
import type { CallSet, Running } from "./tool-calls.ts"
import type { Wait } from "./worked.ts"
import type { Held } from "./waiting.ts"
import type { WorkflowHelpers } from "./workflow-helpers.ts"

/** What the agent itself told of a session. */
export interface News {
  claim?: Claim
  lastAt: number
  folder?: string
  path?: string
  left?: number
  /** Codex began it for this server, as a new one: until its first turn it has no file, no process and no terminal, and is there all the same. */
  heldNew?: true
  doing?: { text: string; at: number }
  /** Of each helper: when it was last heard of, when it was said to have stopped, what it did last. */
  heard: Map<string, number>
  ended: Map<string, number>
  did: Map<string, { text: string; at: number }>
}

export interface Dossier {
  /** What the messages call it. */
  id: string
  /** The agent's own id. */
  own: string
  /** The account whose folder it runs with; `NO_ACCOUNT`: in no account's; undefined: not known. */
  acct?: string
  /** Another account has a conversation with the same id. */
  twin?: boolean
  agent: AgentKind
  /** Made for a part before anything else was known of it: its agent is a guess until evidence comes. */
  agentGuessed?: boolean
  firstSeenAt: number
  /** How many asks were open when it was last looked at, and when the last of them went. */
  asksOpen?: number
  asksWentAt?: number
  /** Since when it stands still for the person, while it does (`since.ts`). */
  waitsSince?: number
  // ---- its conversation
  file?: FileEntry
  fileGone?: boolean
  /** The file it had last, and the one that is watched. */
  lastPath?: string
  watching?: string
  head?: Head
  headPending?: Promise<void>
  /** Its first lines and words have been read once since it came up (not again each round). */
  headTried?: boolean
  said?: Said
  saidClaim?: Claim
  saidKey?: string
  unwatch?: () => void
  // ---- what others say of it
  news?: News
  parts: Partial<Parts>
  runByServer?: boolean
  /** Why it isn't a person's session, if it isn't. */
  notPerson?: string
  // ---- what carries it, worked out each round
  carrier: { terminal?: HeldTerminal; pids: number[]; job?: JobFile; procFile?: ProcessFile; agentProcess?: AgentProcess }
  procClaim?: Claim
  procKey?: string
  jobClaim?: Claim
  jobKey?: string
  alive: boolean | undefined
  lastAliveAt?: number
  folder?: string
  // ---- what was decided and published
  known?: Known
  knownText?: string
  activityText?: string
  listed: boolean
  decided?: Decided
  /** Listed, and by itself at work or waiting for the person; and `works`: that, or one it started does. */
  busy?: boolean
  works?: boolean
  /** To be decided again then, though nothing new comes. */
  again?: number
  waits: { turnStartedAt?: number; accum: number; since?: number }
  word?: { turnStartedAt?: number; word: string }
  /** What of it was last written down as open. */
  notedUse?: number
  /** What carried it and when it was last used, as it was taken off (to see it used again). */
  offBase?: { off: number; act: number; news: number; carriers: string[] }
  // ---- how long its agent worked
  times?: SessionTimes
  unwatchTimes?: () => void
  /** Waits for the person seen in the turn that the file has open. */
  waitSpans: Wait[]
  /** The agent's time as last put on the card. */
  worked?: { seconds: number | undefined; at: number; of: string }
  // ---- its isolated part
  /** As made from its sources, until one of them changes. */
  sealed?: { of: unknown[]; is: Parts["sealed"] | undefined; bad: string[] }
  /** The fields of its card something was left out of, each said to the person once. */
  leftOut?: Set<string>
  /** What the card last said of what it reached and tried. */
  counted?: { at: number; open: boolean; ended: boolean; reached?: Parts["sealed"]["reached"]; tried?: Parts["sealed"]["tried"] }
  // ---- its calls to MCP servers
  calls?: CallSet
  unwatchCalls?: () => void
  /** The process that runs them. */
  callsProc?: { pid: number; start: string }
  /** The conversations before a clear are being read for theirs. */
  callsPending?: boolean
  callsNow?: Running
  /** Since when nothing carries it. */
  deadSince?: number
  // ---- what it set going and waits for
  waiting?: Held
  // ---- the helpers of its workflows, by their journals; what was looked for last, and when
  flows?: WorkflowHelpers
  flowsKey?: string
  flowsAt?: number
  flowsBusy?: boolean
}

export function newDossier(id: string, own: string, acct: string | undefined, agent: AgentKind, now: number): Dossier {
  const r: Dossier = { id, own, agent, parts: {}, firstSeenAt: now, carrier: { pids: [] }, alive: undefined, listed: false, waits: { accum: 0 }, waitSpans: [] }
  if (acct !== undefined) r.acct = acct
  return r
}

/** Its conversation, by its file or by where the agent said it is. */
export function atOf(r: Dossier): ConversationAt | null {
  const path = r.file?.path ?? r.news?.path
  return path === undefined ? null : { agent: r.agent, sessionId: r.own, path }
}

export function lastActivityOf(r: Dossier): number {
  let at = r.said?.stirredAt ?? r.file?.mtimeMs ?? r.firstSeenAt
  if (r.news && Number.isFinite(r.news.lastAt)) at = Math.max(at, r.news.lastAt)
  if (r.procClaim) at = Math.max(at, r.procClaim.at)
  if (r.carrier.terminal) at = Math.max(at, r.carrier.terminal.startedAt)
  return at
}

