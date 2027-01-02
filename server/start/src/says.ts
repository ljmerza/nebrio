/**
 * Every sentence this part says to the person: what is so, and what can be done next. Where a sample of the contract has the sentence, it stands
 * here letter for letter and `test/samples.test.ts` holds it to that. A number in a sentence comes from `values.ts`.
 */
import type { Agent, IsolatedFacts, SealedFinish } from "./ports.ts"
import { SCHEDULES_MOST } from "./values.ts"

export const agentName = (a: Agent): string => (a === "codex" ? "Codex" : "Claude Code")
export const listed = (l: readonly string[]): string => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`)
const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"]
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
const inWords = (n: number): string => NUMBERS[n] ?? String(n)
const small = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1)

/** What a session waits for, so many of each kind, in the contract's words and order (`SessionSummary.awaited`). */
export type Counted = readonly { kind: string; count: number }[]
const KINDS: Record<string, [one: string, many: string]> = {
  helper: ["sub-agent", "sub-agents"], workflow: ["workflow", "workflows"], isolated: ["isolated session", "isolated sessions"], agent_program: ["agent", "agents"],
  announced: ["piece of work", "pieces of work"], command: ["command", "commands"], tool_call: ["tool call", "tool calls"], watch: ["watch", "watches"],
}
const each = (l: Counted): string => listed(l.map(({ kind, count: n }) => `${small(inWords(n))} ${(KINDS[kind] ?? ["other thing", "other things"])[n === 1 ? 0 : 1]}`))
const total = (l: Counted): number => l.reduce((n, x) => n + x.count, 0)
const big = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
/** An isolated session runs in its container, whatever becomes of the one that began it. */
const ends = (l: Counted): Counted => l.filter((x) => x.kind !== "isolated")
const staying = (l: Counted): Counted => l.filter((x) => x.kind === "isolated")
const areAt = (l: Counted): string => `${total(l) === 1 ? "is" : "are"} ${l.every((x) => x.kind === "helper") ? "working" : "running"}`
/** What ending its program stops; nothing known by name: its turn. Undefined: nothing but its waiting. */
const stopped = (l: Counted): string | undefined => (ends(l).length ? `${each(ends(l))} that ${areAt(ends(l))}` : staying(l).length ? undefined : "what it has begun")
const goesOn = (l: Counted): string => (staying(l).length ? ` ${big(each(staying(l)))} it started ${total(staying(l)) === 1 ? "goes" : "go"} on.` : "")
const stopsShort = (l: Counted, doing: string): string => {
  const e = ends(l)
  if (e.length) return `${big(each(e))} ${areAt(e)}; ${doing} stops ${total(e) === 1 && e[0]!.kind !== "helper" ? "it" : "them"}.`
  return staying(l).length ? `It waits for ${each(l)}. ${total(l) === 1 ? "It goes" : "They go"} on.` : `It is at work; ${doing} stops that.`
}
const withStops = (l: Counted, before: string): string => `${before}${stopped(l) === undefined ? "" : ` and stops ${stopped(l)}`}.`

/** Short, beside a question whose own words say it all. */
export const NEEDS_YES = "This needs your approval."
const MISTAKES = "Nothing will be asked. Mistakes have no second chance outside the container."

export const SAYS = {
  needsYes: NEEDS_YES,
  // ---- where a session is
  sessionGone: "That session can't be found.",
  watched: "This session can only be watched.",
  notRunning: "The session isn't running. Resume it first.",
  conversationUnreadable: "The agent's record of this session couldn't be read, so nothing was begun.",
  nothingSaid: "Nothing has been said in this session yet, so there is nothing to go on from.",

  // ---- its terminal
  terminalGone: "The session's terminal has ended. Resume the session to continue.",
  anotherChangeGoing: "Nebrio is still at work in this session's terminal for an earlier tap. Once the terminal is quiet again, it can take this one.",
  otherSessionThere: "The terminal shows another session now, so nothing was typed.",
  unreadable: "The terminal shows something the server can't read. Look at it at the computer.",
  wordsInBox: "A line somebody began is still in the session's terminal, and this would land behind it. Finish or clear that line there.",
  answerFirst: "Answer what this session asks: until then it takes nothing else.",
  stopFirst: "Stop the session or wait for the end of its turn: at work it can't do this.",
  notSeen: "It couldn't be seen whether that worked. Look at the session before you try again.",

  // ---- starting
  folderAway: (computer: string): string => `That folder no longer exists on ${computer}.`,
  sessionFolderGone: (folder: string): string => `The folder ${folder} is gone, so this session can't come back. It can still be read.`,
  folderNotFull: "Name the folder by its whole path.",
  folderClosed: "No session can start in that folder.",
  cautionUnknown: (a: Agent): string => `${agentName(a)} has no such way of working. Choose another.`,
  codexNotUsedHere: "Codex isn't in use on this computer.",
  notInstalled: (a: Agent): string => `The server finds no ${agentName(a)} on this computer.`,
  noTerminal: "No terminal could be opened for the session. Try again.",
  folderNotOpened: "The server may not open that folder.",
  stillStarting: "The start isn't through yet. Refresh in a few seconds; asking twice doesn't start two.",
  notWanted: "It isn't wanted any more.",
  diedAtStart: (a: Agent): string => `${agentName(a)} ended as it started. If it does so again, start it at the computer to see why.`,
  neverThere: (a: Agent): string => `${agentName(a)} didn't get ready, so it was ended. Try again.`,
  signIn: "Claude Code asks you to sign in. Do that at the computer, or in the settings under Accounts.",
  startBroke: "Starting it went wrong on the server. Try again.",
  codexDidnt: "Codex was called and didn't come up, so nothing was begun. Start it once more.",
  noProvider: "No provider by that name is saved here. Save it in the settings first, or take another.",
  providerNotThere: (computer: string, provider: string): string => `${computer} has no key for ${provider} now. Add the provider again, or choose another for this.`,
  providerGone: "Add its provider again, or pick another for it: the old one was removed here.",
  neverUnread: "Your \"never\" rules couldn't be read, so nothing was started without them.",

  // ---- going on without asking
  root: "The agent would have full rights over this computer, so it can't be let go without asking.",
  wontAsk: "This session won't ask before acting.",
  skipAsking: (folder: string): string => `The session works in ${folder}. It will not ask before it runs commands, changes files or uses tools.`,
  skipAskingWarning: "Nothing will be asked. Mistakes happen at full speed, and some can't be undone.",

  // ---- trust
  trust: "Claude Code asks whether to trust this folder.",
  trustWithAccount: "Claude Code asks whether to trust this folder with this account.",
  trustIsolated: "Claude Code asks whether to trust this folder. Your yes counts for isolated sessions of this project only.",
  trustWent: "The question had gone before your answer came. Start again.",
  trustChanged: "The question changed before your answer came, so nothing was answered. Start again.",
  trustHome: "Trust in this folder would reach over everything in your home folder. Choose a project's own folder.",
  trustKeys: "This folder holds keys or somebody's settings, so nothing is let run in it from here.",
  trustReaches: (words: string): string => `This folder lies inside a larger repository, so approving would reach beyond it. Answer at the computer.\n${words}`,
  trustAt: (command: string, folder: string): string => `Run ${command} in ${folder} on the computer and answer there.`,
  trustAtRestart: "Claude Code asks whether to trust the folder before it goes on. Restart the session to see the question and answer it.",
  trustBeforeMove: (a: Agent, folder: string): string => `${agentName(a)} wants to know first whether it may trust ${folder}. Start a session of ${agentName(a)} there once and answer it; then this one can move.`,

  // ---- other accounts
  accountRemoved: "That account was removed.",
  accountUnread: "Which account is in use couldn't be read, so nothing was started.",
  atLimit: "This session waits for its account's limit to end, and then starts again with that account. Another account can't take it over.",
  otherAccount: (a: Agent, to: string, own: string): string =>
    `${agentName(a)} goes on with this conversation under "${to}": all of it is read by that account, and it goes on as a new session. The one under "${own}" ends and stays as it is.`,
  otherAccountByText: (a: Agent, to: string, own: string): string =>
    `${agentName(a)} can't open this conversation under "${to}", so the conversation is handed over as text: all of it is read by that account, and it goes on as a new session. The one under "${own}" ends and stays as it is.`,
  isolatedHasNoAccount: "An isolated session uses none of your accounts, so it can't go on with one.",
  providerHasNoAccount: "This session is paid by its provider and uses none of your accounts, so it can't go on with one.",
  runsAlready: "The session is running. Restart it to go on with another account.",

  // ---- what it runs on (PROTOCOL §11.21)
  isolatedSignIn: "the isolated sessions' own sign-in",
  onlyIsolated: "Only an isolated session uses the isolated sessions' own sign-in.",
  onlyClaudeRunsOn: "Codex has accounts of its own. What Claude Code runs on isn't for it.",
  entryGone: (name: string | undefined): string => (name === undefined ? "What was chosen isn't in the list any more." : `"${name}" was removed.`),
  entrySignedOut: (name: string): string => `Claude Code isn't signed in to "${name}". Sign in first.`,
  runsOnThis: (name: string): string => `This session runs on "${name}" already.`,
  otherAtLimit: "This session waits for its own subscription's limit. It can't go on with another subscription.",
  moveToShort: (l: Counted): string => stopsShort(l, "moving"),
  moveToSays: (l: Counted): string => withStops(l, "Moving replaces the program running this session") + goesOn(l),
  /** `how`: it stays the session it is; or it goes on as a new one, from the conversation or from a text of what was said. */
  otherEntry: (from: string, to: string, how: "as_text" | "new" | "same"): string => {
    const moves = `The session moves from ${from.startsWith("the ") ? from : `"${from}"`} to ${to.startsWith("the ") ? to : `"${to}"`}.`
    if (how === "same") return `${moves} Claude Code starts again and reads the whole conversation again there. It stays the same session.`
    const old = `goes on as a new session; the one on ${from.startsWith("the ") ? from : `"${from}"`} ends and stays as it is.`
    return how === "new" ? `${moves} Claude Code reads the whole conversation again there and ${old}` : `${moves} Claude Code can't open this conversation there, so what was said goes along as text, without its files and tools. It ${old}`
  },
  isolatedSees: "Anthropic sees what you and Claude Code write.",
  isolatedPaid: "Paid by the subscription the isolated sessions are signed in to.",
  anotherFolder: "That one keeps its sessions in a folder of their own. Update the app to move this session there.",
  otherBroke: "What it was to run on couldn't be written down, so nothing was started.",
  notSignedIn: (name: string): string => `Nobody is signed in under "${name}". Sign in there first, in the settings under Accounts.`,

  // ---- restarting, ending
  restartShort: (l: Counted): string => stopsShort(l, "restarting"),
  restartSays: (l: Counted): string => withStops(l, "Restarting replaces the program running this session") + goesOn(l),
  restartStopsAnyShort: "Restarting stops its background tasks.",
  restartStopsAny: "Restarting replaces the program running this session and stops its background tasks. Which those are can't be told at the moment.",
  endShort: "Ending stops what it is doing.",
  endSays: (a: Agent, l: Counted): string => `${withStops(l, `${agentName(a)} ends this session`)} The conversation stays, and you can resume it.${goesOn(l)}`,
  beganToWork: "It began to work just now. Try again, and see first what that stops.",
  codexIsolatedClear: "An isolated Codex session can't be cleared. Start a new one instead.",
  jobNotStopped: "Claude Code didn't stop the job.",
  behindShort: "Restarting stops what they are doing.",
  behindSays: (n: number): string => `${count(n, "background job")} ${n === 1 ? "runs" : "run"} an older Claude Code. Restarting ${n === 1 ? "it" : "them"} stops what ${n === 1 ? "it is" : "they are"} doing now; the conversations go on.`,

  // ---- going back
  codexCantGoBack: "Codex can't rewind to an earlier message.",
  noSuchMessage: "The conversation has no such message of yours now.",
  firstMessage: "Start a new session with this message. Claude Code's record wouldn't show that you went back to the first one, and the old talk would count again.",
  whatStops: "the running turn",
  helpers: (n: number): string => count(n, "sub-agent"),
  goBackShort: "Kept: the files. Forgotten: the talk from here on.",
  /** One word for each thing the person would otherwise wonder about. How many messages go is no reason for or against it, so it isn't said. */
  goBackSays: (stops: readonly string[]): string =>
    `Kept: all changes in files. Forgotten: the talk from this message on.${stops.length ? ` Stopped: ${listed(stops)}.` : ""} Back in the message box: this message.`,
  goBackChanged: "The terminal changed before it went back, so nothing was done.",

  // ---- model, effort, how freely
  sayWhich: "Nothing was changed: no model was chosen, and no effort.",
  notOffered: (computer: string): string => `The session keeps its model: the one you chose isn't on the list of Claude Code on ${computer}. A newer Claude Code may have it.`,
  noSuchEffort: "Claude Code has no such effort.",
  codexNotTaken: "Pick another model: Codex won't run this session on that one.",
  paidModelShort: (provider: string): string => `This model is charged by ${provider}.`,
  paidModel: (model: string, price: { in: number; out: number }, provider: string): string =>
    `${model} costs $${price.in.toFixed(2)} in and $${price.out.toFixed(2)} out per million tokens on ${provider}, beyond your subscription.`,
  paidProviderShort: (provider: string): string => `${provider} charges for this session.`,
  paidProvider: (provider: string): string => `${provider} charges for what this session uses, beyond your subscription.`,
  rereadShort: "Claude Code asks first.",
  switchWent: "Claude Code's question had gone before your answer came. Nothing changed.",
  isolatedNeverAsks: "An isolated session never asks: what it may do is held by its container. To change that, start a new one.",

  // ---- moving
  atWorkMove: "Stop it or wait for the end of its turn: a turn is paid to the end by whoever it began with.",
  watchedAtWork: "Stop it in the terminal it runs in, then move it: Nebrio can only watch it there.",
  moveShort: (l: Counted): string => stopsShort(l, "moving"),
  moveSays: (to: Agent, l: Counted): string => withStops(l, `Moving to ${agentName(to)} ends the program running this session`) + goesOn(l),
  tellsShort: (to: Agent): string => `What was said here goes to ${agentName(to)}.`,
  /** Who gets to read what of the conversation; `atWork`: more may be said before it stops. */
  tells: (to: Agent, h: { begins: { text: string }; messages: number; text: string; leftOutChars: number }, atWork: boolean): string =>
    `${agentName(to)}, and the service whose models it uses, get to read what was said here from “${h.begins.text}” on: ${count(h.messages, "message")}, ${h.text.length.toLocaleString("en-GB")} characters. ` +
    (h.leftOutChars > 0 ? "What was said before that is too long to go along. " : "") + (atWork ? "What is still said until this one stops goes too. " : "") +
    "Keys and passwords the server recognises are covered in it.",
  nothingToTell: (to: Agent): string => `Nothing has been said here yet, so ${agentName(to)} begins with nothing.`,
  moveNotEnded: "The session didn't stop, so it wasn't moved. Look at it before you try again.",
  providerShort: (l: Counted): string => stopsShort(l, "changing the provider"),
  providerSays: (l: Counted): string => withStops(l, "Another provider means starting the program running this session again. That ends it") + goesOn(l),
  isolatedStays: "An isolated session stays with its agent: the other one would have to be let into the same container. Start a new one instead.",
  lessStays: "This session was given less to reach, and the other agent would reach more. Start a new one instead.",
  lessNoProvider: "This session has no internet, and another provider would be one more place it reaches. Start a new one instead.",
  placesNoProvider: "This session reaches only the places it was given, and another provider would be one more. Start a new one instead.",
  isolatedKeepsProvider: "An isolated session keeps the provider it was started with. Start a new one instead.",
  onlyClaudeProviders: "Codex uses its own maker's models only, so it can't move to another provider.",
  closing: "That was all of it. Leave the folder as it is for now: the person will write what is wanted next. Reply with one short line saying that you have read this, and use no tools.",
  background: (a: Agent): string => `What stands below was said earlier in this conversation. It comes as text because ${agentName(a)} couldn't open it.`,

  // ---- side questions, MCP servers
  sideEmpty: "The question is empty.",
  sideCodex: "Codex has no side questions.",
  sideOne: "It is still at your last side question. Ask the next one when that is answered.",
  serversWatched: "This session is only watched, so its MCP servers can't be read from here.",
  serversRest: "It is working. Its MCP servers can be read once it is done.",
  serversAtWork: "It is working. Its MCP servers can be connected again once it is done.",
  serversSwitchRest: "It is working. An MCP server can be turned on or off once it is done.",
  serverOffElsewhere: (name: string): string => `Another session turned ${name} off; it still works in this one and is off from its next start on.`,
  serverSwitchUnseen: (name: string): string => `Claude Code didn't say whether it switched ${name}. Refresh its MCP servers.`,
  serversNotHere: "Its MCP servers can only be read while it runs in a terminal of the server's.",
  serversUnread: "The list of its MCP servers couldn't be read. Try again.",
  notAServerName: "That can't be an MCP server's name.",
  noSuchServer: (name: string): string => `This session has no MCP server called ${name}.`,
  reconnecting: "It is still being connected. Open the MCP servers again once its start is through.",
  notReconnected: (name: string): string => `Claude Code couldn't connect to ${name}.`,
  serverNeedsYou: (name: string): string => `${name} needs you at the computer.`,

  // ---- isolated sessions
  onlyWords: "An isolated session can't be given files that lie outside. Send words only, or put the files in its folder.",
  reachUnclear: "What this session is to reach isn't said in a way this server understands, so nothing was started.",
  lessWithProvider: (provider: string): string => `Without internet a session reaches only Claude Code's own maker, so it can't use ${provider}.`,
  ownQuestion: (title: string): string => `Claude Code has a question of its own for isolated sessions, "${title}". Answer it in the app first, then start again.`,
  /** An isolated one that asks for the folder's trust all the same, though its answers were written down for it: nobody can answer in there. */
  askedAgain: "Claude Code had its answer about trusting the folder and asked once more. This isolated session was ended before it did anything; start it anew.",
  questionsUnread: "The server is still learning what Claude Code asks at its first start. Once it knows, this can begin.",
  recordFailed: "What this session may reach couldn't be written down, so nothing was started.",
  recordLost: "What this session was allowed to reach can't be read any more, so it isn't started again. Its conversation can still be read.",
  copyGone: "The copy this session worked on is gone, so it can't come back. It can still be read.",
  notApart: "The copy isn't apart from the real folder, so nothing was started.",
  homeNetwork: "It can reach every computer in your home network.",
  folderSwapped: "One of the folders is another by now than the one you approved. Look at them again.",
  writeFolderShort: "The isolated session would also be able to change a second folder.",
  writeFolder: (folder: string): string => `It will be able to change, add and delete anything in ${folder}.`,
  sealedStart: (f: IsolatedFacts): string => [
    `The session runs in a container ${f.onCopy ? `on a copy of ${f.folder}` : `that can change ${f.folder}`}${f.readFolders.length ? ` and read ${listed(f.readFolders)}` : ""}.`,
    "It will not ask before acting.", reaches(f), ...beside(f),
  ].join(" "),
  sealedWarning: (f: IsolatedFacts): string => `${f.signIn === "box" ? `${signInInside(f)} ` : ""}${MISTAKES}`,
  places: (names: readonly string[]): string => `${listed(names)} ${names.length === 1 ? "is" : "are"} on none of your lists. This session, and only this one, may reach ${names.length === 1 ? "it" : "them"}.`,
  placesWarning: "What the session can read it can send there. The server can't see what is sent.",

  // ---- schedules
  scheduleGone: "Removed on another device.",
  noDay: "On which days? Pick one or more.",
  notATime: "That isn't a time of day.",
  timePast: "That moment is over already. Choose a later one.",
  timeFar: "That moment is more than a year away. Choose an earlier one.",
  tooManySchedules: `There are ${SCHEDULES_MOST} schedules, the most this computer keeps. Remove one that you no longer need.`,
  scheduleStale: "Changed on another device since you opened it.",
  scheduleNoSession: "That session isn't there any more.",
  scheduleNoFolder: "That folder isn't there any more.",
  scheduleAsks: "What starts by itself may not work without asking, unless it is isolated.",
  scheduleTrust: (a: Agent): string => `${agentName(a)} would ask whether to trust this folder. Start a session there once from the app, then set the schedule.`,
  schedulePays: (name: string, when: string): string => `${when} a session starts on "${name}" and you pay for it, without being asked again.`,
  ranPays: (name: string): string => `"${name}" charges for a session, and you haven't agreed to that for this schedule. Open it and save it again.`,
  scheduleQuestion: (title: string, when: string): string => `Claude Code has a question of its own for isolated sessions, "${title}", and nobody would be there ${when}. Answer it in the app first.`,
  scheduleFiles: (names: readonly string[]): string => `This schedule sends ${listed(names)} along, and the server has lost ${names.length === 1 ? "that file" : "those files"} since. Choose anew in the schedule what goes with it.`,
  codexNotLess: "Codex can't be held to a list of places here, so it isn't started that way.",
  againNoFolder: (folder: string): string => `${folder} is gone, so the schedule can't run any more.`,
  againTrust: (a: Agent): string => `${agentName(a)} would ask whether to trust this folder. Start a session there once from the app, then start the schedule again.`,
  againAsks: "No start may skip asking with nobody there. Set the schedule anew with another way of asking.",
  scheduleSaves: "The schedule couldn't be written down on the server. Try again.",
  scheduleStart: (when: string, folder: string, f: IsolatedFacts): string =>
    `${when} an isolated session starts ${f.onCopy ? `on a copy of ${folder}` : `in ${folder}`}, without asking you again. It may change ${f.onCopy ? "its copy" : "that folder"}, read ${f.readFolders.length ? listed(f.readFolders) : "nothing else of yours"}, and ${reachWords(f)}.${beside(f).map((s) => ` ${s}`).join("")}`,
  /** Empty: nothing to warn of beside what the question says. */
  scheduleWarning: (f: IsolatedFacts): string => (f.signIn === "box" ? signInInside(f, true) : ""),
  runNowWaits: "Its last message still waits, so nothing was sent twice.",
  runNowQueued: "The session is busy, so the message stands in its line and is typed when its turn comes.",
  runNowPaused: "The schedule has stopped. Start it again first.",
  // ---- what a schedule's last time came to
  ranOwnQuestion: "Claude Code asked a question of its own and nobody was there.",
  ranTrust: "Claude Code asked whether to trust the folder and nobody was there.",
  ranServers: "Claude Code asked which of the project's MCP servers to allow and nobody was there.",
  ranWaits: "Passed over: the time before was still waiting.",
  ranMissed: "Missed: the computer was off or asleep, and too long for this still to be wanted.",
  ranFailures: (n: number): string => `Paused after ${n} runs that came to nothing. Find out why, and then let it go on.`,
  ranUnknown: "The server ended while it was starting, so it isn't known whether it began.",
  ranBroke: "A fault in the server stopped this, so nothing was sent or started.",
  ranGone: "Its session isn't there any more, so it has ended.",
  ranFolderGone: "Its folder isn't there any more, so it has ended.",
  ranDone: "It went, as it was set to.",
  ranPaused: "Its time went by while it was stopped.",
  ranTakenOut: "Somebody took the message back before it was typed.",
  ranReturned: "Its message came back without going.",
  ranChanged: "What it would reach isn't what you approved when you set it. Open the schedule and set it again.",
  ranTrustOpen: "The session asks whether to trust its folder. Answer that in the app first.",
  /** Where nothing can wait for it. */
  noMemory: "Too little memory is free for one more isolated session now. Nothing was started.",
  scheduleNoInternet: (server: string) => `Isolated sessions have no internet on ${server}, so this would never run. Nothing was saved.`,
  againNoInternet: (server: string) => `It needs the internet, and isolated sessions have none on ${server}. It is set again as soon as that is turned on.`,
  scheduleGoing: "Its last run isn't over yet. After that, this can be done.",
  scheduleLimit: "The agent's limit is reached. It can start when that lifts.",
  scheduleNewer: "Update Nebrio on the computer first: schedules of this kind came later than it.",
  scheduleLimitAgent: "It can only wait for the limit of the agent it starts.",
} as const

/** What it reaches, whole: the person says yes to this. */
function reaches(f: IsolatedFacts): string {
  switch (f.less?.network ?? f.network) {
    case "maker_only": return `It has no internet: it reaches nothing but ${f.agent === "codex" ? "OpenAI." : "Anthropic, for the model's answers."}`
    case "places": return `It reaches only ${listed(f.mayReach ?? [])}, and ${f.agent === "codex" ? "OpenAI" : "Anthropic"} for the model's answers.`
    case "home_network": return "It can reach your home network."
    default: return "It can reach the internet, but not your home network."
  }
}
/** What the person is to know of the one sign-in that lies inside (TS-88), by how far this one reaches (DESIGN §10.16). */
function signInInside(f: IsolatedFacts, everyTime = false): string {
  const reach = f.less?.network ?? f.network
  // Nobody here can read what this one says to its maker (SAFETY TS-157).
  if (reach === "maker_only" && f.agent === "codex") return "Codex with a ChatGPT plan: Nebrio holds it to OpenAI's addresses, but can't read what it says there. Its own web search is off. What runs inside can use the isolated sessions' sign-in."
  if (everyTime && reach === "internet_only") return "What runs inside can use the isolated sessions' own sign-in and read it; with the whole internet it could send it away."
  return `What runs inside can use the isolated sessions' own sign-in, read it, and sign all of them out. ${
    reach === "maker_only" ? "The door keeps it from being sent away." : reach === "places" ? "It can be sent only to the places it may reach." : `With the ${reach === "home_network" ? "home network" : "whole internet"} it could send it away.`}`
}
function reachWords(f: IsolatedFacts): string {
  switch (f.less?.network ?? f.network) {
    case "maker_only": return "reach nothing but the model"
    case "places": return `reach only ${listed(f.mayReach ?? [])}`
    case "home_network": return "reach the internet and your home network"
    default: return "reach the internet"
  }
}
function beside(f: IsolatedFacts): string[] {
  const out: string[] = []
  if (f.less?.clean === "own_left_out") out.push("It starts without your own instructions, memory and tools.")
  if (f.less?.clean === "project_left_out_too") out.push("It starts without your own instructions, memory and tools, and without the project's instructions.")
  if (f.less?.clean === "no" && f.less.tools) out.push(f.less.tools.length === 0 ? "It gets none of your connected tools." : `Of your connected tools it gets only ${listed(f.less.tools)}.`)
  if (f.minutes !== undefined) out.push(`It is stopped after ${count(f.minutes, "minute")}, whatever it is doing.`)
  if (keepsOn(f.finish)) out.push("It doesn't end by itself when it is done.")
  if (f.browser) out.push("It has a browser of its own inside.")
  if (f.image === "small") out.push("Little stands ready inside: the agent and git.")
  return out
}
const keepsOn = (f: SealedFinish | undefined): boolean => f?.kind === "never"
