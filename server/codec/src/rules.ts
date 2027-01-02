/**
 * Rules on a request that read, decided from the request alone, before any handler sees it. They hold what
 * SAFETY.md keeps in what comes in and the contract's types can't say:
 *
 * - NS-11, CS-33: an answer from a notification or the widget (`ask.answer` `via: notification|widget`) is
 *   only `allow_once`, `refuse`, `approve_plan`, `keep_planning` without a note, or one choice of at most three in one
 *   question without own words; anything else is `forbidden`. A note on `refuse` is forbidden too: a notification has
 *   no box for one, so a note there is words for the agent nobody typed in the app. What this can't see (that the
 *   question really is a single choice of at most three, that the digest is the open ask's) is the asks part's.
 * - NS-13: a Reply from a notification or widget (`message.send` `via: notification|widget`) must carry `ifStill`, so
 *   it can't answer what the person never saw; without it, `invalid` with `field: "ifStill"`.
 * - §10.2: a schedule's time is a time of day (`HH:MM`, 00:00–23:59); chosen days are at least one, each once.
 * - TS-1: `sealed.limit.set` takes the slider's stops or no limit, no other number (`invalid`, `limit.count`).
 * - TS-8: a start on a copy (`onCopy`), now or later, has no write folders (`invalid`, `…sealed.onCopy`).
 * - §11.12: a start without internet, now or later, names no other provider (`forbidden`, `…providerId`). That `less` is
 *   said in one way only, and takes something away, is the contract's reader's (`contract/reach.ts`: `invalid`, `…sealed.less`).
 * - §11.2: a new branch's name is one git takes, with nothing hidden in it (`invalid`, `how.name`). Whether it exists
 *   already is for whoever has the repository.
 * - §11.5: an account's name is one line with something to see in it (`invalid`, `name`); what it shares is said once each
 *   (`invalid`, `shares`).
 * - §11.13, TS-62: a preset with the home network isn't for agents (`forbidden`, `change.agentsMay`); a preset's or list's
 *   name is one line (`invalid`, `change.name`). That places are names and not numbers (TS-60, TS-61) is the contract's reader's.
 * - §11.13, TS-73 to TS-75: work is pushed as a branch whose name is only that, and not as the one its pull request goes into
 *   (`invalid`, `branch`, `pull.base`); a title is one line (`title`); commits as they are leave nothing out (`leaveOut`).
 * - §11.3: what an agent's own workflows do is said only beside "always" (`invalid`, `workflows`).
 * - §11.17: no browser beside less reach (`forbidden`, `…sealed.browser`).
 * - §11.21: what a session runs on is said in one field (`invalid`, `…runsOn`); without internet it is the isolated sessions' own
 *   sign-in (`forbidden`, `…runsOn`).
 * - AS-10: a cover stands for a value that was shown covered. Where nothing is ever shown (a variable's value, the form of a new
 *   MCP server, a provider's key) it was put by mistake, and saving it would lose the real one (`invalid`, the value's field).
 *
 * A refusal here holds only fixed sentences and the field's path, never what was sent.
 */
import type { Refusal } from "../../../contract/ts/common.ts"
import { ISOLATED_SIGN_IN } from "../../../contract/ts/runs-on.ts"
import { NOTIFICATION_CHOICES_MAX, SEALED_PLACES } from "./limits.ts"
import { isAccountName, isBranchName, isOneLine, isPushBranch } from "./names.ts"
import { forbidden, invalid, SAYS } from "./refusals.ts"
import type { AnyRequest } from "./requests.ts"

/** A request that breaks a rule: the refusal, and the reader's path of the field (for the server's own log). */
export interface RuleBroken {
  refusal: Refusal
  at: string
}

const TIME_OF_DAY = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/

const no = (at: string): RuleBroken => ({ refusal: forbidden(at), at })
const bad = (at: string): RuleBroken => ({ refusal: invalid(at), at })

/** The rules above, for one request. `undefined`: none is broken. */
export function checkRequestRules(request: AnyRequest): RuleBroken | undefined {
  switch (request.type) {
    case "ask.answer":
      if (request.via === "notification" || request.via === "widget") return notificationAnswer(request.reply)
      return undefined
    case "message.send":
      if ((request.via === "notification" || request.via === "widget") && request.ifStill === undefined) return bad("$.ifStill")
      return undefined
    case "schedule.put":
      return scheduleWhen(request.when) ?? (request.what.kind === "start" ? twoEntries(request.what.providerId, request.what.runsOn, "$.what") ?? sealedStart(request.what, "$.what") : undefined)
    case "session.start":
      return twoEntries(request.providerId, request.runsOn, "$") ?? sealedStart(request, "$")
    case "session.pick_up":
    case "session.restart":
      return twoEntries(request.accountId, request.runsOn, "$")
    case "sealed.limit.set": {
      const limit = request.limit
      return limit.kind === "up_to" && !(SEALED_PLACES as readonly number[]).includes(limit.count) ? { refusal: invalid("$.limit.count", SAYS.notAStop), at: "$.limit.count" } : undefined
    }
    case "sealed.work.bring":
      return request.how.kind === "branch" && !isBranchName(request.how.name) ? bad("$.how.name") : undefined
    case "accounts.add":
      if (!isAccountName(request.name)) return bad("$.name")
      return new Set(request.shares).size !== request.shares.length ? bad("$.shares") : undefined
    case "accounts.rename":
      return isAccountName(request.name) ? undefined : bad("$.name")
    case "isolated_choices.change":
      return choicesChange(request.change)
    case "sealed.work.push":
      return push(request)
    case "isolated_note.set":
      return request.workflows !== undefined && request.note !== "always" ? bad("$.workflows") : undefined
    case "setup.change":
      return coverOutOfPlace(request.change)
    case "provider.check":
    case "provider.save":
      return request.key.kind === "set" && hasCover(request.key.key) ? bad("$.key") : undefined
    default:
      return undefined
  }
}

/** What a session runs on is said once: beside the older field, one of the two would be passed over (§11.21). */
const twoEntries = (older: string | undefined, runsOn: string | undefined, at: string): RuleBroken | undefined => (older !== undefined && runsOn !== undefined ? bad(`${at}.runsOn`) : undefined)

/** What holds for an isolated start, now and later. `subscription` is the fixed id of the agent's own maker (`ProviderId`). */
function sealedStart(start: { providerId?: string; runsOn?: string; sealed?: { onCopy?: boolean; writeFolders?: string[]; browser?: boolean; less?: { network: string } } }, at: string): RuleBroken | undefined {
  const copy = copyWithoutWriting(start.sealed, `${at}.sealed`)
  if (copy) return copy
  if (start.sealed?.less?.network === "maker_only" && start.providerId !== undefined && start.providerId !== "subscription") {
    return { refusal: forbidden(`${at}.providerId`, SAYS.onlyTheMaker), at: `${at}.providerId` }
  }
  if (start.sealed?.less?.network === "maker_only" && start.runsOn !== undefined && start.runsOn !== ISOLATED_SIGN_IN) {
    return { refusal: forbidden(`${at}.runsOn`, SAYS.onlyTheMaker), at: `${at}.runsOn` }
  }
  if (start.sealed?.browser === true && start.sealed.less !== undefined) {
    return { refusal: forbidden(`${at}.sealed.browser`, SAYS.noBrowserWithLess), at: `${at}.sealed.browser` }
  }
  return undefined
}

/** What stands where a value was covered (`contract/setup.ts`). */
const COVER = /⟦hidden:[0-9]+⟧/
const hasCover = (text: string): boolean => COVER.test(text)

/**
 * A cover where nothing was ever covered for the person: a variable's value is only written, and a new MCP server's form begins
 * empty. A whole file as text and an MCP server's definition may carry covers, which the setup's owner puts back in their places.
 */
function coverOutOfPlace(change: Extract<AnyRequest, { type: "setup.change" }>["change"]): RuleBroken | undefined {
  if (change.kind === "set_env") return change.value !== undefined && hasCover(change.value) ? bad("$.change.value") : undefined
  if (change.kind !== "tool_server_add") return undefined
  const form = change.form
  const [list, values] = form.kind === "address" ? ["headers", form.headers] as const : ["env", form.env] as const
  const i = values.findIndex((v) => hasCover(v.value))
  return i < 0 ? undefined : bad(`$.change.form.${list}[${i}].value`)
}

/** A session on a copy can't reach a real folder: no list of write folders with anything in it. */
function copyWithoutWriting(sealed: { onCopy?: boolean; writeFolders?: string[] } | undefined, at: string): RuleBroken | undefined {
  return sealed?.onCopy === true && (sealed.writeFolders?.length ?? 0) > 0 ? bad(`${at}.onCopy`) : undefined
}

/** One change to what the person keeps. What agents would get more by it is asked (`isolated_wider`); the home network never. */
function choicesChange(change: Extract<AnyRequest, { type: "isolated_choices.change" }>["change"]): RuleBroken | undefined {
  if (change.kind !== "put_preset" && change.kind !== "put_list") return undefined
  if (!isOneLine(change.name)) return bad("$.change.name")
  if (change.kind === "put_preset" && change.agentsMay && (change.what.network === "home_network" || change.what.less?.network === "home_network")) {
    return { refusal: forbidden("$.change.agentsMay", SAYS.homeNetworkNotForAgents), at: "$.change.agentsMay" }
  }
  return undefined
}

/** What holds for a push whatever the work is. The title is sent as it came; it only has to be one. */
function push(request: Extract<AnyRequest, { type: "sealed.work.push" }>): RuleBroken | undefined {
  if (!isPushBranch(request.branch)) return bad("$.branch")
  if (request.pull && !isBranchName(request.pull.base)) return bad("$.pull.base")
  if (request.pull?.base === request.branch) return bad("$.branch")
  if (request.title.trim() === "" || /[\u0000\n\r\u2028\u2029]/.test(request.title)) return bad("$.title")
  if (request.commits === "as_they_are" && request.leaveOut.length > 0) return bad("$.leaveOut")
  return undefined
}

function notificationAnswer(reply: Extract<AnyRequest, { type: "ask.answer" }>["reply"]): RuleBroken | undefined {
  switch (reply.kind) {
    case "allow_once":
    case "approve_plan":
      return undefined
    case "answer": {
      if (reply.answers.length !== 1) return no("$.reply.answers")
      const a = reply.answers[0]
      if (a.freeWords !== undefined) return no("$.reply.answers[0].freeWords")
      if (a.chosen.length !== 1 || a.chosen[0] >= NOTIFICATION_CHOICES_MAX) return no("$.reply.answers[0].chosen")
      return undefined
    }
    case "keep_planning":
    case "refuse":
      return reply.note !== undefined ? no("$.reply.note") : undefined
    default:
      // allow_always, allow_lookups, decline: never from a notification.
      return no("$.reply.kind")
  }
}

function scheduleWhen(when: Extract<AnyRequest, { type: "schedule.put" }>["when"]): RuleBroken | undefined {
  switch (when.kind) {
    case "daily":
    case "weekdays":
      return TIME_OF_DAY.test(when.time) ? undefined : bad("$.when.time")
    case "days":
      if (when.days.length === 0 || new Set(when.days).size !== when.days.length) return bad("$.when.days")
      return TIME_OF_DAY.test(when.time) ? undefined : bad("$.when.time")
    default:
      return undefined
  }
}
