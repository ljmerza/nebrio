/** What a person is told, in this part's own words. Numbers come from `limits.ts`; an agent's or a provider's own words are never in here. */
import {
  ACCOUNTS_MOST, ACCOUNT_NAME_LONGEST, KEY_LONGEST, NAME_LONGEST, SECOND, SIGN_IN_PAGE_WAIT,
} from "./limits.ts"

const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]
/** A small number as a word, a larger one in figures. */
const inWords = (n: number): string => NUMBERS[n] ?? String(n)
/** `1 session`, `3 sessions`. */
export const count = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`
/** With thousands apart, as an English sentence has them. */
const figures = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, ",")

// ---- An agent
export const notInstalled = (agent: string, computer: string): string => `${agent} isn't installed on ${computer}.`
export const codexTurnedOff = (computer: string): string => `Codex isn't used on ${computer}: it is switched off in the settings.`
export const notSignedIn = (agent: string): string => `Nobody is signed in to ${agent}.`
export const didntAnswer = (agent: string): string => `${agent} didn't answer.`
export const olderThanDriven = (agent: string, version: string): string => `${agent} ${version} is too old to be used from here. Update it on the computer.`
export const updateNotKnown = (agent: string): string => `It isn't known how ${agent} is updated here.`
export const NOT_KNOWN_YET = "Claude Code hasn't been looked at yet."
export const USES_A_CLOUD = "Claude Code here uses a cloud's account, and that has no sign-in of its own."

// ---- Signing in
export const noSuchSignIn = (agent: string): string => `${agent} has no sign-in of this kind.`
export const SOMEBODY_ADDS = "Somebody is adding an account on another device."
export const replacesAccount = (whose: string | undefined, computer: string): string => `Signing in replaces the account ${whose ? `${whose} ` : ""}on ${computer}, for every session there.`
export const CODE_BEING_CHECKED = "A code is being checked already."
export const PAGE_NOT_READY = "The sign-in's page isn't there yet."
export const ENDED_BEFORE = "The agent's program ended before it was signed in."
export const NO_PAGE = `Claude Code showed no page to open within ${SIGN_IN_PAGE_WAIT / SECOND} seconds.`
export const CODE_UNANSWERED = "Claude Code didn't say whether the code worked."
export const TRUST_NOT_OURS = "Claude Code asked whether to trust a folder that the sign-in can't answer for. Sign in at the computer instead."
export const KEYCHAIN_LOCKED = "The computer's keychain is locked, so Claude Code can't keep a sign-in. Unlock it at the computer first."
export const noWindow = (computer: string): string => `${computer} has no screen it could open a window on.`
export const signsOutAll = (agent: string, computer: string): string => `${agent} signs out on ${computer}. Every session there stops working until somebody signs in again.`
export const didntSignOut = (agent: string): string => `${agent} didn't sign out.`
export const CODEX_SIGNS_OUT_THERE = "Codex signs out at the computer: codex logout."
export const SIGN_IN_FIRST = "A sign-in is in progress. Usage is read after it."

// ---- Going on: the conversations have the words, since they show such a message as what it is.
export { GO_ON_AFTER_LIMIT, GO_ON_AFTER_PROVIDER, GO_ON_AFTER_SIGN_IN } from "../../conversations/src/index.ts"

export const STOPPED_WITH_AN_ERROR = "The agent stopped with an error and said nothing about it."
export const NOT_TAKEN = "See to it in the session's own terminal: nothing could be arranged from here."
export const ONLY_WATCHED = "This session can only be watched."
export const TYPE_CONTINUE = "In its terminal, type: continue"
export const NOT_STOPPED = "This session isn't stopped."
export const NOT_CLEAR = "What stopped it isn't over, so nothing was sent."
export const CLEAR_ALREADY = "The way is clear. Say that it shall go on now."
export const NOT_KEPT = "It couldn't be written down on the computer, so nothing was arranged."
export const ANSWER_FIRST = "Answer what it asks, and it can go on."
/** Why a session whose way is clear waits for the person (`WhatNext` `ready`, LISTS §19.3), and what to look at first. */
export const OFFERED = {
  box_taken: "A line somebody began is still in its terminal, and resuming would run into it. Finish or clear that line there.",
  circling: "It was stopped three times within an hour. Look at what stops it before you resume it.",
  cleared: "Nothing is in its way any more.",
}
/** Why no start is planned while the way is still shut (`if_arranged`): an end too far off, one nobody knows, or a person who switched it off. They can do one thing about each. */
export const UNARRANGED = "It won't continue by itself unless you turn that on here. Then it does, as soon as nothing stands in its way."
export const SESSION_MOVED = "This one was left for a newer session. Start that."
export const SESSION_GONE = "This session isn't there any more."
/** Why the word alone doesn't send it on. */
export const FIRST: Record<string, string> = {
  answer: ANSWER_FIRST,
  sign_in: "The sign-in was turned down. Sign in first.",
  pay: "It needs money or credit first.",
  key: "The provider refused its key. Correct that first.",
  address: "On the provider's own site, find the address it gives for this agent, and enter that one.",
  hold: "Write to the agent's maker about this account: it was closed at their end, and nothing done here opens it.",
  provider: "Add its provider again, or pick another for it: the old one was removed here.",
}

// ---- Providers
export const nameTaken = (name: string): string => `"${name}" is in the list already. Choose another name.`
/** What stood at an address that isn't such a service's. */
export const foundThere = (status: number, type: string | undefined): string =>
  /html/i.test(type ?? "") ? "A web page is at this address, not a service for Claude Code." : `Something else is at this address: it answered with ${status}.`
export const NAME_LENGTH = `A provider's name has 1 to ${NAME_LONGEST} characters.`
export const KEY_LINE_BREAK = "The key has a line break in it. Copy it again without one."
export const KEY_ODD = "Keys are plain letters, digits and signs, and something else is in this one. Take it from the provider's page once more."
export const KEY_LENGTH = `The key is longer than ${figures(KEY_LONGEST)} characters. Copy the key alone.`
export const KEY_MISSING = "There is no key. Enter one, or say that this provider needs none."
export const ANOTHER_HOST = "A stored key stays with the address it was saved for. This one is at another host, so enter the key you have for it."
export const PLAIN_ADDRESS = "Change http to https, so that nobody between here and the provider can copy your key."
export const ADDRESS_WITH_NAME = "Only the place goes here, without what stands before the @. What lets you in goes into the key's field."
export const ADDRESS_UNREAD = "Look for a slip in the address: a blank, a missing part, or something after a ? or #. A whole one looks like https://quaver.example/v1."
export const CHANGED_SINCE = "Somebody changed this provider since you opened it."
/** Over a list of models that isn't what there is now (`gap`). */
export const MODELS_GAP = {
  before: "Claude Code can't be asked just now. These are the models it offered when it last was.",
  known: "Claude Code can't be asked which models it offers. These are the ones there usually are.",
  codex: "Codex can't be asked which models it offers. It starts with its default.",
  provider: (name: string): string => `${name.slice(0, 80)} can't be asked for its whole list just now. The models you named for it can be used.`,
}
export const PROVIDER_TAKEN_OUT = "Add this provider again to see its models: it was removed here."
export const PROVIDER_GONE = "This provider isn't there any more."
export const NO_CREDIT_KNOWN = "This provider doesn't say what is left."
export const CREDIT_UNREAD = "The provider didn't say what is left."
export const NOT_STORED = "It couldn't be written down on the computer."
export const SUBSCRIPTION_STAYS = "The subscription can't be removed."
export const KEY_NEEDED = "Enter the key: Anthropic lets nobody in without one."
export const ANTHROPIC_ADDRESS = "A key for Anthropic goes to Anthropic alone, so there is no address to enter."
export const forNewStays = (name: string): string => `New sessions start on ${name}. Choose another one for them first.`
/** What the person decides is when: now, or once its sessions have another provider. So that comes first, and what can't be had back last. */
export const removesProvider = (name: string, sessions: number): string =>
  (sessions === 0 ? "Nothing here waits for it. "
    : `Open ${sessions === 1 ? "the 1 session" : `the ${count(sessions, "session")}`} with ${name} first and choose another provider there, if ${sessions === 1 ? "it is" : "they are"} to go on without a stop. ` +
      `Otherwise ${sessions === 1 ? "it waits" : "each waits"} for you to choose: Nebrio takes none for you, not even the subscription. `) +
  "The key is deleted here, and to add this provider again you will need it."

// ---- What Claude Code runs on
export const PAID_BY_SUBSCRIPTION = "Paid by your Claude subscription."
export const PAID_AS_SET_UP = "You pay whoever you set Claude Code up with."
export const SEEN_AS_SET_UP = "Whoever you set Claude Code up with sees what you and Claude Code write."
export const SET_UP_BY_THEM = "Claude Code is set up here for a key or a cloud of your own."
const hostOf = (address: string | undefined): string => {
  try {
    return new URL(address ?? "").host
  } catch {
    return "that address"
  }
}
export const paidAt = (address: string | undefined): string => `You pay whoever runs ${hostOf(address)}.`
export const seenAt = (address: string | undefined): string => `Whoever runs ${hostOf(address)} sees what you and Claude Code write.`
/** For a line of the list, where neither the agent nor the service said a sentence of its own. */
export const ACCOUNT_TROUBLE = { held: "It was closed at Anthropic's end.", pay: "It is used up until somebody pays.", wait: "It is used up for now." } as const
export const PROVIDER_TROUBLE = {
  address_wrong: "Nothing for Claude Code answers at its address.", cap_reached: "The key's own limit is reached.", empty: "Its credit is used up.", key_refused: "It turned the key down.",
  paused: "It asked for a pause.", silent: "It doesn't answer.",
} as const
export const NOT_SIGNED_IN_TO_IT = "Claude Code isn't signed in to it."
export const NOT_TRIED_YET = "It hasn't been tried yet."
export const ISOLATED_OWN_SIGN_IN = "Isolated sessions have a sign-in of their own."
export const ISOLATED_NEEDS_HTTPS = "An isolated session needs an address that begins with https."
export const entryGone = (name: string | undefined): string => (name === undefined ? "This isn't in the list any more." : `"${name}" was removed.`)
export const LIST_CHANGED_SINCE = "The list has changed since. Refresh and try again."
export const startsOnFromNow = (name: string, others: number): string =>
  `New sessions start on "${name}" from now on.${others > 0 ? ` ${count(others, "session")} ${others === 1 ? "runs on another and stays" : "run on others and stay"} there.` : ""}`

// ---- Several accounts
export const beingSignedIn = (agent: string): string => `${agent} is being signed in to already.`
export const finishOrStop = (agent: string): string => `${beingSignedIn(agent)} Finish that, or stop it.`
export const ORGANISATION_DECIDES = (agent: string): string => `Your organisation decides which account ${agent} uses here.`
export const MAC_KEYCHAIN = "On a Mac, Claude Code keeps its sign-in in the keychain, and it isn't known yet whether it keeps one for each folder."
export const accountNameTaken = (name: string): string => `There is an account called "${name}" already.`
export const ACCOUNT_NAME_LENGTH = `An account's name has 1 to ${ACCOUNT_NAME_LONGEST} characters on one line.`
export const tooManyAccounts = (agent: string): string => `There are ${inWords(ACCOUNTS_MOST)} accounts for ${agent}, and more aren't kept.`
export const ACCOUNT_GONE = "This account isn't there any more."
export const ACCOUNT_REMOVED = "That account was removed."
/** A slip of this program's own: said rather than started with whatever is at hand. */
export const NOT_GIVEN = "Not started: Nebrio doesn't know what this session should run on, so it could use the wrong sign-in. This is a fault in Nebrio."
export const keyFolderUnmade = (name: string): string => `The folder that sessions on ${name} run in couldn't be made on the computer.`
export const SIGN_IN_OVER = "Begin another sign-in: this one is closed."
export const signsInAgain = (name: string, whose: string | undefined, sessions: number): string =>
  `"${name}" is signed in${whose ? ` as ${whose}` : ""} already${sessions > 0 ? `, and ${count(sessions, "session")} ${sessions === 1 ? "runs" : "run"} with it` : ""}. Signing in again replaces that.`
/** `others`: the names of those that sessions still run with. */
export const usesFromNow = (name: string, others: string[], running: number): string =>
  `New sessions start with "${name}" from now on, in its own folder.${running > 0 ? ` ${count(running, "session")} ${running === 1 ? "runs" : "run"} with ${others.map((o) => `"${o}"`).join(" and ")}; ${running === 1 ? "it stays" : "they stay"} there until ${running === 1 ? "it is" : "they are"} restarted.` : ""}`
export const setOutside = (variable: string): string => `The server was started with ${variable} set, so a choice here wouldn't count.`
export const notSignedInTo = (agent: string, name: string): string => `${agent} isn't signed in to "${name}". Sign in first.`
export const ACCOUNTS_CHANGED_SINCE = "The accounts have changed since. Refresh and try again."
export const removesAccount = (agent: string, name: string, conversations: number): string =>
  `${agent} signs out of "${name}" on this computer, and it leaves the list. The account itself stays${conversations > 0 ? `, and so ${conversations === 1 ? "does its 1 conversation" : `do its ${conversations} conversations`} here` : ""}.`
export const accountInUse = (name: string): string => `"${name}" is in use, or a session runs with it. Use another first.`
export const usualFolder = (agent: string): string => `This is the folder ${agent} uses by itself. Sign out of it instead.`
export const didntSignOutOf = (agent: string, name: string): string => `${agent} couldn't sign out of "${name}", so it stays on the list.`
export const CLOSED_EARLY = "The sign-in was closed before it was done."
export const noTerminal = (computer: string): string => `${computer} couldn't open a terminal for it.`
export const didntAnswerWithin = (agent: string, ms: number): string => `${agent} didn't answer within ${Math.round(ms / SECOND)} seconds.`
export const askLater = (agent: string, name: string): string => `${agent} was asked whether "${name}" is signed in and didn't say. Everything is as it was.`
export const standsUnknown = (name: string): string => `Nobody could say yet whether "${name}" is signed in. Should it be, a new sign-in takes the old one's place.`
export const usualSignedOutToo = (agent: string, name: string): string => `${agent} signed out here too when it signed out of "${name}".`
export const NOT_ASKED_YET = "The agent hasn't been asked yet."
export const SETUP_UNREAD = "Your own setup can't be read, so nothing was copied from it. Add the account without MCP servers and settings."
export const containersNotAsked = (computer: string): string => `The program for containers on ${computer} didn't answer.`
export const noVolume = (computer: string): string => `${computer} couldn't make the place where the isolated sessions keep their sign-in.`
export const isolatedUnknown = (agent: string, why: string): string => `Whether isolated sessions have a sign-in of ${agent} couldn't be looked up. ${why}`
export const isolatedEnded = (agent: string): string => `${agent}'s sign-in for isolated sessions has ended. Sign in for them again.`
export const isolatedNotSignedIn = (agent: string): string => `${agent} isn't signed in for isolated sessions. Do that once, for all of them.`
export const FOLDER_UNREAD = "Its folder can't be read."
export const answerUnread = (agent: string): string => `${agent}'s answer couldn't be read.`
export const notInstalledHere = (agent: string): string => `${agent} isn't installed here.`
export const tooOldToSay = (agent: string): string => `This ${agent} can't say whose account it uses. Update it first.`
export const signsInIsolated = (agent: string, computer: string): string => `The isolated sessions on ${computer} are signed in once, for all of them, by ${agent} itself.`
export const INSIDE_CAN_USE_IT = "What runs inside can use this sign-in, read it, and sign all isolated sessions out: one that was led astray could act with it as you. With the whole internet it could also send it away; without internet the door stops that, and with chosen places it can go only there."
export const noIsolated = (computer: string): string => `${computer} has no isolated sessions with this agent.`
