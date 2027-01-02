/**
 * What each feature word of `ServerFacts.features` stands for in messages (PROTOCOL.md §7): which requests, events and
 * fields need it. A server announces a word only when all of it is there (`featuresServed`); an app asks for nothing that
 * wasn't announced, and what comes all the same is answered `server_too_old` (`featuresNeeded`, used by the dispatcher).
 *
 * A request that no word names here is served by every server. Where a request has an answer of its own for "not on this
 * computer" or "switched off" (`machine_cannot`, `feature_off`), no word stands before it: that answer says more. So it is
 * with an agent that isn't in use, an isolated start, and "always" for isolated sessions.
 */
import { FEATURES, type ServerSettings } from "../../../contract/ts/connection.ts"
import type { SnapshotEvent } from "../../../contract/ts/frames.ts"
import type { AnyRequest, RequestType } from "./requests.ts"
import type { EventType } from "./messages.ts"

/** A feature word of this version. */
export type Feature = (typeof FEATURES)[number]

/** The feature a request needs whatever is in it. By the features, so that what belongs to one stands together. */
export const REQUEST_FEATURE = {
  "activity.report": "activity_report",
  "session.tool_server.switch": "agent_setup",
  "setup.change": "agent_setup",
  "setup.find_plugins": "agent_setup",
  "setup.read": "agent_setup",
  "setup.text": "agent_setup",
  "setup.undo": "agent_setup",
  "toolserver.details": "agent_setup",
  "toolserver.signin.cancel": "agent_setup",
  "toolserver.signin.finish": "agent_setup",
  "toolserver.signin.start": "agent_setup",
  "agent.update.check": "agent_update",
  "agent.update.output": "agent_update",
  "agent.update.start": "agent_update",
  "agent.update.own": "agent_upkeep",
  "agent.update.switch": "agent_upkeep",
  "queue.change": "edit_queued",
  "queue.hold": "edit_queued",
  "queue.release": "edit_queued",
  "session.go_back": "go_back",
  "session.go_back.preview": "go_back",
  "folders.allow": "allowed_folders",
  "folders.take_back": "allowed_folders",
  "health.read": "health",
  "isolated_choices.change": "isolated_choices",
  "sealed.more_time": "isolated_choices",
  "sealed.kept.discard": "isolated_kept",
  "sealed.kept.read": "isolated_kept",
  "sealed.work.proposal": "isolated_push",
  "sealed.work.push": "isolated_push",
  "isolated_room.read": "isolated_room",
  "isolated_room.set": "isolated_room",
  "sealed.more_room": "isolated_room",
  "session.move_agent": "move_agent",
  "session.move_provider": "move_provider",
  "provider.check": "providers",
  "provider.credit": "providers",
  "provider.remove": "providers",
  "provider.save": "providers",
  "refused.dismiss": "refused_calls",
  "refused.let_through": "refused_calls",
  "refused.list": "refused_calls",
  "runs_on.services": "runs_on",
  "runs_on.use": "runs_on",
  "session.move_to": "runs_on",
  "search.history": "search",
  "server_log.switch": "server_log",
  "session.side_question": "side_questions",
  "web.open": "web_pages",
} as const satisfies Partial<Record<RequestType, Feature>>

/** The feature an event belongs to: a server without it never sends it. */
export const EVENT_FEATURE = {
  companions_changed: "copilot",
  isolated_choices_changed: "isolated_choices",
  providers_changed: "providers",
  runs_on_changed: "runs_on",
  server_log_changed: "server_log",
  server_update_changed: "self_update",
  setup_files_changed: "agent_setup",
  side_answer: "side_questions",
  toolserver_signin_changed: "agent_setup",
} as const satisfies Partial<Record<EventType, Feature>>

/** The feature a switch of `settings.change` needs. The others are every server's. */
const SETTING_FEATURE: Partial<Record<string, Feature>> = {
  agents_no_internet: "sealed_less",
  with_codex: "codex",
  continue_after_signin: "continue_after_signin",
  isolated_internet: "isolated_internet",
  self_update: "self_update",
}

/** A feature that means nothing without another (PROTOCOL.md §11.17). */
export const STANDS_ON = {
  isolated_browser: "isolated_choices", isolated_by_itself: "sealed", isolated_choices: "sealed_less", isolated_internet: "sealed_less",
  isolated_kept: "sealed", isolated_push: "sealed", isolated_room: "sealed", sealed_less: "sealed",
} as const satisfies Partial<Record<Feature, Feature>>

/** What of the snapshot belongs to a feature: there exactly when it is announced (§11.17). The writer holds a snapshot to it. */
export const SNAPSHOT_PARTS = {
  copilot: ["companions"], isolated_choices: ["isolatedChoices"], providers: ["providers"], runs_on: ["runsOn"], scheduled_messages: ["schedules"],
  sealed: ["sealedStatus", "sealedLine"], self_update: ["serverUpdate"], server_log: ["serverLog"],
} as const satisfies Partial<Record<Feature, readonly (keyof SnapshotEvent)[]>>

/** The setting of a feature, likewise; `isolatedWorkflows` only while `isolatedNote` is `always` (§11.3). */
export const FEATURE_SETTING = {
  codex: "withCodex", continue_after_signin: "continueAfterSignIn", isolated_by_itself: "isolatedWorkflows", isolated_internet: "isolatedInternet",
  isolated_room: "isolatedRoom", sealed: "sealed", sealed_less: "agentsNoInternet",
} as const satisfies Partial<Record<Feature, keyof ServerSettings>>

/**
 * Every feature a request (as read) needs, each once: by its type, and by what is in it. A server that passed over a word it
 * doesn't serve would do another thing than was asked: send now what was meant for later, or start with more reach.
 * A preset that is only kept needs nothing of what it holds: the start made from it does.
 */
export function featuresNeeded(request: AnyRequest): Feature[] {
  const all = new Set<Feature>()
  const byType = (REQUEST_FEATURE as Partial<Record<RequestType, Feature>>)[request.type]
  if (byType !== undefined) all.add(byType)
  if (request.type === "settings.change") {
    const word = SETTING_FEATURE[request.setting]
    if (word !== undefined) all.add(word)
  }
  if (request.type === "message.send" && request.later !== undefined) all.add("scheduled_messages")
  if (request.type === "menu.choose" && request.press.kind === "allow") all.add("after_turn_prompts")
  if ("agent" in request && request.agent === "copilot") all.add("copilot")
  const sealed = startedSealed(request)
  if (sealed !== undefined) {
    if (sealed.network === "less") all.add("sealed_less")
    if (choosesMore(sealed)) all.add("isolated_choices")
    if (sealed.browser === true) all.add("isolated_browser")
    if (sealed.disk !== undefined) all.add("isolated_room")
  }
  // Passed over, it would come back with the internet it was to go on without.
  if (request.type === "session.pick_up" && request.noInternet === true) all.add("isolated_internet")
  // Passed over, it would start on another entry: with another sign-in, or for money (§11.21).
  if ("runsOn" in request && request.runsOn !== undefined) all.add("runs_on")
  if (request.type === "schedule.put" && request.what.kind === "start" && request.what.runsOn !== undefined) all.add("runs_on")
  if ((request.type === "provider.check" || request.type === "provider.save") && request.kind === "anthropic_key") all.add("runs_on")
  if (request.type === "provider.save" && request.serviceId !== undefined) all.add("runs_on")
  return [...all]
}

type StartedSealed = { network: string; less?: { network: string; tools?: unknown }; minutes?: unknown; finish?: unknown; browser?: boolean; presetId?: unknown; disk?: unknown }

/** The isolation a start asks for, now or later. */
function startedSealed(request: AnyRequest): StartedSealed | undefined {
  if (request.type === "session.start") return request.sealed
  return request.type === "schedule.put" && request.what.kind === "start" ? request.what.sealed : undefined
}

function choosesMore(sealed: StartedSealed): boolean {
  return sealed.less?.network === "places" || sealed.less?.tools !== undefined || sealed.minutes !== undefined || sealed.finish !== undefined || sealed.presetId !== undefined
}

/**
 * The features a server may announce, in the contract's order (PROTOCOL.md §11.17): every request of it has a handler, what
 * `can` says of the rest of it (the computer, its part of the snapshot, its setting), and the feature it stands on is there.
 */
export function featuresServed(table: { readonly [K in RequestType]?: unknown }, can: (feature: Feature) => boolean): Feature[] {
  const requestsOf = (feature: Feature) => (Object.keys(REQUEST_FEATURE) as (keyof typeof REQUEST_FEATURE)[]).filter((k) => REQUEST_FEATURE[k] === feature)
  const there = (feature: Feature): boolean => {
    const below = (STANDS_ON as Partial<Record<Feature, Feature>>)[feature]
    return can(feature) && requestsOf(feature).every((k) => typeof table[k] === "function") && (below === undefined || there(below))
  }
  return FEATURES.filter(there)
}
