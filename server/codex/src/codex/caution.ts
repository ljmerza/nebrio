/**
 * The contract's cautions (`Caution`) in Codex's own words: a sandbox, an approval policy and a reviewer. And the check that what Codex says it took
 * lets it do no more than what the person chose. What each pair of sandbox and policy asks about was recorded.
 */
import type { Caution } from "../../../codec/src/index.ts"
import { isObject } from "./rpc.ts"

export type SandboxWord = "danger-full-access" | "read-only" | "workspace-write"
export type ApprovalWord = "never" | "on-request"
export type ReviewerWord = "auto_review" | "user"

export interface CodexCaution {
  /** How careful the thread is to be, as `thread/start`, `thread/resume` and `thread/fork` want it said. */
  sandbox: SandboxWord
  /** The object for `turn/start` and `thread/settings/update`. */
  sandboxPolicy: Record<string, unknown>
  approvalPolicy: ApprovalWord
  approvalsReviewer: ReviewerWord
  /** Codex's plan mode, for `plan_first`: sent with `turn/start` as `collaborationMode` when the model is known. */
  plan: boolean
}

const POLICY: Record<SandboxWord, Record<string, unknown>> = {
  "danger-full-access": { type: "dangerFullAccess" },
  "read-only": { type: "readOnly", networkAccess: false },
  "workspace-write": { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
}

type InCodex = Pick<CodexCaution, "sandbox"> & Partial<Pick<CodexCaution, "approvalPolicy" | "approvalsReviewer" | "plan">>

/** In read-only Codex asks before any write, before the network and before all else that its sandbox stops. */
const ASKS: InCodex = { sandbox: "read-only" }

/** What isn't said here is `on-request` and `user`: Codex asks, and it asks the person. */
const IN_CODEX: Readonly<Record<Caution, InCodex>> = {
  // It writes in its folder without asking, and asks for the rest.
  accept_edits: { sandbox: "workspace-write" },
  ask: ASKS,
  // The one caution with another reviewer than the person: it is their choice of Codex's own judgement.
  own_judgement: { sandbox: "workspace-write", approvalsReviewer: "auto_review" },
  // Nothing can be written until the person changes the caution, whatever the plan says.
  plan_first: { sandbox: "read-only", plan: true },
  // Codex has nothing that only looks and still works: this is as near as it comes.
  read_only: ASKS,
  refuse_unasked: { sandbox: "read-only", approvalPolicy: "never" },
  skip_asking: { sandbox: "danger-full-access", approvalPolicy: "never" },
}

/** A caution this server doesn't know yet is taken for the narrowest that still asks. */
export function toCodex(caution: Caution): CodexCaution {
  const { sandbox, approvalPolicy = "on-request", approvalsReviewer = "user", plan = false } = Object.hasOwn(IN_CODEX, caution) ? IN_CODEX[caution] : ASKS
  return { sandbox, sandboxPolicy: structuredClone(POLICY[sandbox]), approvalPolicy, approvalsReviewer, plan }
}

/** What a sandbox lets through without asking. Two things apart, as less of one doesn't make up for more of the other. */
interface Reach {
  writes: "everything" | "its_folder" | "nothing"
  /** The network, or folders beside its own. */
  beyond: boolean
}

/** Of a sandbox as Codex says it, by its word or whole. Undefined: a shape nobody here knows. */
function reachOf(sandbox: unknown): Reach | undefined {
  const s = isObject(sandbox) ? sandbox : {}
  // Anything but a plain no counts as the network.
  const network = s.networkAccess !== undefined && s.networkAccess !== null && s.networkAccess !== false
  switch (isObject(sandbox) ? sandbox.type : sandbox) {
    case "dangerFullAccess":
    case "danger-full-access":
      return { writes: "everything", beyond: true }
    case "readOnly":
    case "read-only":
      return { writes: "nothing", beyond: network }
    case "workspaceWrite":
    case "workspace-write":
      return { writes: "its_folder", beyond: network || (Array.isArray(s.writableRoots) && s.writableRoots.length > 0) }
    default:
      return undefined
  }
}

const furtherThan = (got: Reach, chosen: Reach): boolean =>
  (got.beyond && !chosen.beyond) || (got.writes !== chosen.writes && (got.writes === "everything" || chosen.writes === "nothing"))

/** The policies that ask, today's and those of older ones; `on-failure` and `untrusted` are never sent, as newer ones refuse them. */
const ASKING = new Set<unknown>(["on-failure", "on-request", "untrusted"])

/**
 * Whether what Codex answered to a start, a pick-up or a copy (`sandbox`, `approvalPolicy`, `approvalsReviewer`) lets it do more than was chosen. A field
 * it left out is as it was asked for. One it words in a way not known here counts as more.
 */
export function widerThanChosen(chosen: CodexCaution, answer: Record<string, unknown>): boolean {
  const { sandbox, approvalPolicy, approvalsReviewer } = answer
  const got = reachOf(sandbox ?? chosen.sandbox)
  if (!got || furtherThan(got, reachOf(chosen.sandbox)!)) return true
  if (approvalPolicy === "never") {
    // It does what its sandbox lets through and is refused the rest. Only where that is nothing but looking is it no more than asking.
    if (chosen.approvalPolicy !== "never" && (got.beyond || got.writes !== "nothing")) return true
  } else if (isObject(approvalPolicy)) {
    // Its switches turn questions into refusals, and never into a yes.
    if (!isObject(approvalPolicy.granular)) return true
  } else if (approvalPolicy !== undefined && approvalPolicy !== null && !ASKING.has(approvalPolicy)) return true
  return typeof approvalsReviewer === "string" && approvalsReviewer !== "user" && chosen.approvalsReviewer === "user"
}
