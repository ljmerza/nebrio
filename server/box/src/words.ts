/**
 * Every sentence a person or an agent reads from this part: short, says what happened and what to do, never blames. Where the contract has a
 * sample, it is the sample's, letter for letter. Folders named in them are the real paths the server judged; numbers come from `values.ts`.
 */
import {
  ANSWER_CHARS_MAX, BOX_DOCKER_OLDEST, DOCKER_OLDEST, MINUTES_MAX, MINUTES_MIN, PLACES_CHOICES, READ_FOLDERS_MAX, TASK_CHARS_MAX, WORD_BEFORE_END_MINUTES, WRITE_FOLDERS_MAX,
} from "./values.ts"
import { TICKET_UNUSED_FOR } from "../../storage/src/index.ts"
import { visible } from "./util.ts"

export type FolderRefusal =
  | "not_absolute" | "bad_path" | "missing" | "not_folder" | "link" | "root" | "home" | "agent_folder" | "server_folder"
  | "key_place" | "system_folder" | "stacks_folder" | "network_filesystem" | "other_session" | "on_path" | "runs_at_login"
  | "outside_permitted" | "private" | "no_permission" | "privacy_controls" | "nested" | "too_many"

const thousands = (n: number): string => n.toLocaleString("en-US")
/** A small number as a sentence writes it. */
export const word = (n: number): string => ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] ?? String(n)

const WHY: Record<FolderRefusal, string> = {
  not_absolute: "the path must start with /",
  bad_path: "that isn't a folder path a container can take",
  missing: "it isn't there",
  not_folder: "it isn't a folder",
  link: "it is reached through a link; choose the folder itself",
  root: "it is the whole disk",
  home: "it is your home folder, or holds it",
  agent_folder: "it holds Claude Code's or Codex's own files",
  server_folder: "it holds this server's own files",
  key_place: "it holds keys or sign-ins",
  system_folder: "it is a system folder",
  stacks_folder: "it is a Docker stacks folder, or part of one",
  network_filesystem: "it is on a network file system",
  other_session: "another isolated session can change it",
  on_path: "programs this computer runs are in it",
  runs_at_login: "what is in it runs when you log in",
  outside_permitted: "it is outside the folders sessions may use",
  private: "it is private to this computer",
  no_permission: "this server may not open it",
  privacy_controls: "the computer's privacy settings keep it closed",
  nested: "it is inside another of the session's folders, or holds one",
  too_many: `an isolated session reads at most ${word(READ_FOLDERS_MAX)} other folders and changes at most ${word(WRITE_FOLDERS_MAX)}`,
}

export const SAYS = {
  folderRefused: (folder: string, why: FolderRefusal) => `${folder} can't go into an isolated session: ${WHY[why]}.`,
  folderGone: (folder: string) => `${folder} isn't there any more. Choose another folder.`,
  tooMany: `An isolated session reads at most ${word(READ_FOLDERS_MAX)} other folders. Leave some out.`,
  tooManyWrites: `An isolated session changes at most ${word(WRITE_FOLDERS_MAX)} other folders. Leave some out.`,
  writeFolderChanged: (folder: string) => `${folder} changed since you agreed to it, so nothing was started. Start again.`,
  notLinux: "Isolated sessions need Docker on a Linux computer.",
  /** DESIGN §11.6, word for word. */
  inContainer: "Nebrio runs in a container here, and isolated sessions need one of their own beside it. Install Nebrio on the computer itself to have them.",
  noContainerTool: "Isolated sessions need Docker, and Docker isn't answering on this computer.",
  turnedOff: "Isolated sessions are turned off on this computer. Turn them on in the app's settings for this server.",
  cannotIsolate: "Docker here can't keep a container off this computer's network, so isolated sessions can't run.",
  homeNetworkOff: "Reaching the home network isn't allowed for isolated sessions on this computer. Start it with the internet only, or allow it in the app's settings for this server.",
  addressesUnknown: "The server couldn't learn this home's public address, so it can't keep an isolated session off it. Try again, or name the address at the computer.",
  hostUnknown: "The server couldn't read its own addresses, so it can't keep an isolated session off them. Try again.",
  sessionIdBad: "That session can't be isolated: its id isn't one Claude Code makes.",
  alreadyRunning: "That isolated session is already running.",
  noProgram: "There is no Claude Code on this computer.",
  noCodex: "An isolated session needs a Codex it can take inside, and this computer has none of that kind.",
  noBrowserInCodex: "Codex can't have a browser of its own in an isolated session. Nothing was started.",
  signInNotKnown: "It couldn't be asked whether isolated sessions are signed in. Try again.",
  /** The sign-in of the isolated sessions' own, in the closed box (DESIGN §10.21, SAFETY TS-88). */
  box: {
    /** `warning` of a start whose agent has it. */
    missing: "Nobody has signed in for isolated sessions yet. Do that once, in the settings under Accounts.",
    /** The same, where it stands among other sentences. */
    /** What stays open between them, said where a session without internet is chosen (SAFETY TS-89). */
    noContainer: (server: string) => `Docker isn't running on ${plain(server)}, and isolated sessions need it.`,
    imageFirst: "What isolated sessions run in hasn't been made on this computer yet. Make it first, in the settings under Isolated sessions.",
    signInUnknown: "It couldn't be asked whether isolated sessions are signed in.",
    inUse: "An isolated session is using this sign-in. Stop it first, or wait until it has ended.",
    nothingThere: "There is no sign-in for isolated sessions on this computer.",
    takenAway: "Claude Code signed out of the isolated sessions, and their folder was deleted.",
    endItThere: "The isolated sessions' own folder was deleted, but Claude Code couldn't be made to sign out first. End that sign-in on its maker's own page.",
    notDeleted: "The isolated sessions' own folder couldn't be deleted. Try again.",
    /** One file of a volume can't be mounted there, and nothing else is tried. */
    oldDocker: `Isolated sessions with their own sign-in need Docker ${BOX_DOCKER_OLDEST} or later: an older one can't give a session that sign-in and nothing else. Update Docker on this computer, or start with a key of your own.`,
    /** The volume has another server's mark. */
    anothers: "The sign-in for isolated sessions in this computer's Docker belongs to another Nebrio server, and only one can use it. Use that one, or start with a key of your own.",
    oneAtATime: "Another isolated session is using this sign-in, and only one can at a time. Start this one when that has ended.",
  },
  startFailed: "The isolated session's container didn't start. Nothing was left behind; try again.",
  folderChanged: "A folder changed while the session was being isolated, so it didn't start. Try again.",
  /** An organisation's rules on this computer. The file is named, and what stands in it isn't repeated. */
  rules: {
    unreadable: (file: string) => `Your organisation's rules in ${plain(file)} couldn't be read, so no isolated session was started: they have to hold in it too.`,
    cannotHold(file: string, why: string): string {
      const what = ({
        program: "name a program outside that is to be run",
        address: "name an address that is to be told of what happens",
        asks: "want a person asked, and nobody is asked in an isolated session",
        no_hooks: "allow no hooks, and an isolated session is watched by them",
        sandbox: "want the agent's own sandbox, which doesn't run in a container",
        variable: "set a variable that points out of the container",
        tool_servers: "say which MCP servers there are",
      } as Record<string, string>)[why] ?? "say something that can't hold in a container"
      return `Your organisation's rules in ${plain(file)} ${what}. That can't hold in an isolated session, so none was started.`
    },
  },
  /** A project named by what its agent, and the sign-in with it, would go elsewhere: names, and never what stands behind them. */
  heldOff: (agent: "Claude Code" | "Codex", names: readonly string[]) => `This project's own settings (${named([...names], 4)}) could send ${agent} and its sign-in elsewhere. The session runs without ${names.length === 1 ? "that one" : "those"}.`,
  /** The same on its card, among what was settled beforehand. */
  /** Codex's are held off with the whole of their file. */
  heldOffFile: (names: readonly string[]) => `This project's own \`.codex/config.toml\` (${named([...names], 4)}) could send Codex and its sign-in elsewhere. The session runs without that file.`,
  /** One that can't be read is named by nothing of it. */
  heldOffUnread: "This project's own `.codex/config.toml` can't be read, and it may send Codex and its sign-in elsewhere. The session runs without that file.",
  settingsUnreadable: "Claude Code's settings couldn't be read safely, so the isolated session didn't start.",
  // ---- How much one may take, and what the computer keeps (DESIGN §10.33, §10.34)
  room: {
    /** `could`: what copies would give whose work is in the person's folders. */
    low: (free: number, kept: number, could = 0) => `the disk has ${size(free)} free, and ${size(kept)} are kept free for the computer.${could > 0 ? ` ${size(could)} of copies could go: their work is in your folders.` : ""}`,
    noFiles: "the disk can hold almost no more files. Remove some files first.",
    used: (gb: number) => `It has written the ${gb} GB it may. Give it more, then resume it.`,
    onlyOwner: "How much isolated sessions may take is the owner's to say: in their own shell, or in the app.",
    leftForOwner: "What is left to look at after an isolated session is the owner's: in their own shell, or in the app.",
    notASize: "The size is a whole number of GB from 1 to 1,000, or no limit.",
    noSuch: "There is no isolated session with that id any more.",
    copyGone: "Its copy was removed. There is nothing left that more room would help.",
    lessFiles: (files: number) => `It has made ${thousands(files)} files already. Choose more than room for that many.`,
    less: (written: number) => `It has written ${size(written)} already. Choose more than that.`,
    noMore: (free: number, kept: number, could: number) => `The disk has ${size(free)} free, and ${size(kept)} are kept free for the computer.${could > 0 ? ` Remove copies whose work is in your folders first: ${size(could)}.` : ""}`,
    /** Told to the session itself, in these words and no others but the folders' names, which are its own. */
    near: (used: number, gb: number, most: readonly { where: string; bytes: number }[]) =>
      `You have written ${size(used)} of the ${gb} GB this session may take on the disk; at ${gb} GB it is ended.${most.length > 0 ? ` Most of it: ${most.map((m) => `${m.where} (${size(m.bytes)})`).join(", ")}.` : ""} Delete what you don't need: build results, downloads, caches.`,
    nearFiles: (files: number, most: number) => `You have made ${thousands(files)} of the ${thousands(most)} files this session may have on the disk; at that many it is ended. Delete what you don't need: build results, downloads, caches.`,
    /** What the places it writes to are called, where no name in its own folder says it. */
    places: { own: "its agent's own folder", conversations: "its conversation", stores: "its own package cache", folder: "its folder" },
    stoppedProgram: (program: string | undefined, gb: number | undefined) =>
      `${program !== undefined ? `The program ${program}` : "A program"} in this session was ended: there was no memory left${gb !== undefined ? ` of the ${gb} GB the session may have` : ""}. Try with less at a time: fewer jobs side by side, smaller pieces.`,
    aProgram: "a program",
    /** The page with the sizes (PROTOCOL §11.20). */
    more: (n: number) => (n === 1 ? "One more could start now." : `About ${n} more could start now.`),
    nothingMade: (low: string) => `Nothing was made: ${low}`,
    /** To `nebrio sealed`; without numbers it is the number of files that is used up. */
    forCommand: (disk: { free: number; kept: number } | null, could: boolean) =>
      `${disk ? `The disk has ${size(disk.free)} free, and ${size(disk.kept)} are kept free for the computer.` : "The disk can hold almost no more files."} Nothing was started.${could ? " Copies whose work is in your folders can be removed in the app." : ""}`,
    nothingStarts: (low: string) => `Nothing starts: ${low}`,
    short: (free: number) => `Too little memory is free for one more now: ${size(free)}. One that starts now waits for it.`,
    shortInMachine: (free: number, total: number) => `Docker's own machine has too little memory free for one more now: ${size(free)} of ${size(total)}. One that starts now waits for it. How much Docker gets is set in Docker.`,
    memoryNotRead: "How much memory is free can't be read here, so only one runs at a time. One that starts now waits for it.",
    sizeTooLarge: (server: string, total: number, gb: number) => `${server} has ${Math.round(total / 1024 ** 3)} GB. One session with ${gb} GB would leave nothing for the computer itself.`,
    noMemory: "Too little memory is free for one more now. Nothing was started. Without --no-wait it waits and starts by itself.",
    waitsForMemory: "Too little memory is free for one more now. It waits, and starts by itself.",
  },
  /** The same, where what the server keeps of one that runs was taken away. */
  runLost: "What Nebrio keeps of a session while it runs was taken away on this computer, so this one was ended. What it changed in its folder stays.",
  /** On the session's card (`state.failure`) when its count ended it, and nothing it did to its size. */
  stoppedFor: {
    not_counted: "This isolated session was stopped: how much it writes on this computer couldn't be counted any more. Its work and its conversation are kept.",
    sign_in_large: "This isolated session was stopped: the file that all isolated sessions are signed in from was filled with something else, which only a program inside one of them can do. The file is empty again: sign the isolated sessions in anew. What this one changed in its folder stays.",
  },

  // ---- What isolated sessions need
  docker: {
    missing: "Docker isn't installed.",
    dockerUnknown: "Docker hasn't been asked yet.",
    missingOn: (server: string) => `Docker isn't installed on ${server}.`,
    notRunning: "Docker is installed but not running.",
    /** While it is away: for how long, and what becomes of what runs. */
    away: (ms: number, runs: boolean) => `Docker hasn't answered for ${ms < 60_000 ? "less than a minute" : ms < 120_000 ? "a minute" : ms < 7_200_000 ? `${Math.floor(ms / 60_000)} minutes` : `${Math.floor(ms / 3_600_000)} hours`}.${runs ? " What ran goes on as far as is known." : ""}`,
    noPermission: "Your user can't use Docker: add it to the docker group, then sign in again.",
    olderThanNeeded: (version: string) => `Docker ${version} can't run isolated sessions; ${DOCKER_OLDEST} or newer is needed.`,
    running: (version?: string) => `Docker ${version ? `${version} ` : ""}is running.`,
    cannotIsolate: (version?: string) => `Docker ${version ? `${version} ` : ""}is running, but it can't keep a container off this computer's network.`,
  },
  imageMissing: "Not made yet.",
  imageOutdated: "Made by an older recipe; make it again.",
  imageBeingMade: "Being made; this takes a few minutes.",
  imageSteps: {
    base: "Fetching the base system",
    browser: "Installing the browser",
    git: "Installing git",
    tools: "Installing the tools",
    user: "Making the session's user",
    scripts: "Adding the server's own scripts",
    closing: "Taking away what a session doesn't need",
    other: "Getting ready",
  },
  imageMakingFailed: (at: { step: number; of: number } | null, why: "network" | "disk" | "docker" | "other") =>
    why === "docker" ? "Docker stopped answering while the image was made. Make it again once Docker is there." :
    why === "disk" ? "No room left on the disk." : `Making the image failed${at ? ` at step ${at.step} of ${at.of}` : ""}${why === "network" ? ": no network" : ". Try again; if it fails again, look at Docker at the computer"}.`,
  needLinux: (platform: string) => `Isolated sessions need Linux; this is ${platform === "darwin" ? "a Mac" : "another system"}.`,
  sealedOff: (server: string) => `Isolated sessions are off on ${server}.`,
  signInEmptied: "The file that all isolated sessions are signed in from was filled with something else by a program inside one of them, so it was emptied. Sign in again in the settings under Accounts, then start again.",
  signInEnded: "The isolated sessions' own sign-in has ended. Sign in again in the settings under Accounts, then start again.",

  // ---- How many at once, the line, and what new sessions are told
  limit: {
    wrong: `It can be ${PLACES_CHOICES.join(", ")} or no limit.`,
    none: "Any number of isolated sessions may then be started by a command at once. Each uses this computer's memory and your plan's usage limits.",
    onlyLess: "A command can only lower it. Raise it in the app, on a paired device.",
  },
  note: {
    always: "When a session of Claude Code wants a sub-agent that could change something, an isolated session does that work instead, without asking you each time. You see it in the list, and Nebrio's record of it goes back to the session that asked. It works on a copy: its changes come into your folder only when you bring them. sub-agents that only read files or web pages run as they are, held to reading. If work needs Docker, the real folder, the home network or a sign-in, you are asked each time. While Nebrio's server doesn't run, no sub-agent starts; your own messages go on. It counts for sessions that begin after this.",
    /** What it can't catch (SAFETY TS-137): the same words stand beside the switch while it is on. */
    alwaysMisses: "It can't catch an agent that does the work itself, the agents of a workflow, a skill that starts agents of its own, or a Claude Code started with its own switches for leaving settings out. For a sub-agent in the background, Claude Code also shows that sub-agent's own words; Nebrio's record stands beside them, and that one counts.",
    /** What is written into the person's settings; the key in the address is never shown. */
    gate: (port: number) => `~/.claude/settings.json: hooks → PreToolUse → matcher "Agent|Workflow|SendMessage" → http://127.0.0.1:${port}/v1/agent-event/PreToolUse/gate, with this computer's key, timeout 10, onFailure "block"`,
    olderThanNeeded: (version: string | undefined, least: string) => `Claude Code${version === undefined ? "" : ` ${plain(version)}`} on this computer can't hold sub-agents back when Nebrio doesn't answer. It takes ${least} or newer: update Claude Code first.`,
    workflowsAlone: "What workflows do can only be said together with \"always\".",
    off: "Starting isolated sessions with a command is off. Turn it on first.",
    cannot: "This computer can't run isolated sessions: it has no container program.",
    onlyLess: "A command can only take this away. Give it in the app, on a paired device.",
    unknown: "It can be may-offer or not-told.",
  },
  notKept: "It holds now, but it couldn't be written to disk, so it may be as before after a restart.",
  /** The agent's own questions, answered by the person (DESIGN §10.24, PROTOCOL §11.15); as the contract's samples have them. */
  answers: {
    /** What each of its questions is about, where one is named inside a sentence. */
    title: { welcome: "How its terminal is to look", works_unasked: "Working without asking" },
    says: {
      welcome: "Claude Code greets whoever starts it for the first time, and asks which look its terminal is to have. Your answer is given in every isolated session here.",
      works_unasked: "In an isolated session Claude Code works without asking before each step. That is only for isolated sessions here, never for others.",
    },
    /** Of a command, or of whatever else has nobody there. */
    inApp: "Claude Code has a question of its own for isolated sessions, and only the owner answers it: in the app, under \"Isolated sessions\". Nothing was started.",
    notTrusted: "Nobody has said yet that this folder is trusted. The owner does so in the app, by starting an isolated session here once. Nothing was started.",
    line: "Claude Code asks something else since its update. Answer it under \"Isolated sessions\".",
    otherWords: "Claude Code asks this in other words since its update. Read them, then answer.",
    asksNoMore: "This version of Claude Code doesn't ask that any more.",
    noLook: "There is no such look to choose.",
    off: "Isolated sessions are switched off on this server.",
    notKept: "The answer couldn't be written to disk, so it doesn't count. Try again.",
    takeBackNotKept: "That couldn't be written to disk, so the answer still counts. Try again.",
    notRead: "The server is still learning what Claude Code asks at its first start. Once it knows, this can begin.",
    /** The contract's own sentence, in the yes, with the image, and first of all in a command's lines. */
    mayAsk: (version: string | undefined) => `Claude Code${version === undefined ? "" : ` ${version}`} may ask something of its own at the start.`,
    /** Behind it, for whoever starts one. */
    asksItself: "It comes up in the session's terminal and waits there for you.",
    /** The same where it can't reach what it wants to reach before it asks. */
    asksItselfShut: "Without the whole internet it can't even ask, and may end at once. Start it with the internet and answer it in its terminal, or wait for an update of Nebrio.",
    /** The contract's own, in the same three places. */
    asksRules: "Claude Code is asking its maker what applies to your account, and has no way there.",
    cannotRun: (agent: string) => `${agent} as it is on this computer doesn't run inside the container: there it doesn't even say its version. So no isolated session of it can be started.`,
    notReadInImage: "What Claude Code asks at its first start couldn't be read. It is tried again by itself; until then no isolated session can start.",
    volumeAnothers: "The folder for this isolated session in this computer's Docker belongs to somebody else, so it wasn't started.",
  },
  line: {
    folderGone: (folder: string) => `${shown(folder)} was there when this was asked for, and now it isn't.`,
    folderOther: (folder: string) => `${shown(folder)} isn't the folder it was when this was asked for.`,
    turnedOff: "Starting isolated sessions with a command was turned off.",
    askerGone: "The session that asked for it is gone from this server.",
    askerNotKnown: "It can't be told yet whether the session that asked for it is still there.",
    notReady: "The container program isn't running.",
    /** Behind why it can't start now. */
    triedAgain: (says: string, ms: number) => `${says} It keeps its place and is tried again by itself${ms <= 0 ? "" : ms < 60_000 ? ", in a moment" : `, in about ${Math.ceil(ms / 60_000)} minute${ms > 60_000 ? "s" : ""}`}.`,
    waitsForDocker: "What waits in the line for a place keeps it, and begins by itself once Docker is there.",
    internetNone: (server: string) => `It needs the internet, and isolated sessions have none on ${server}. It goes on by itself once that is turned on.`,
    internetOff: "Since it was asked for, you have said that isolated sessions agents start have no internet. It asked for one that has it.",
    begun: "It has begun; stop the session instead.",
    notRemoved: "It couldn't be written to disk, so it still waits. Try again.",
    beingStarted: "It is being started at this moment.",
    notYours: "Only the session that asked for it, or you in your own shell, can take it out of the line.",
  },

  // ---- `nebrio sealed`: printed at the computer
  command: {
    off: "Starting isolated sessions with a command is off. Turn it on from a paired device.",
    starting: "Ask once more in a few seconds: that session has begun and its agent isn't ready yet.",
    ended: "That isolated session has ended.",
    notOurs: "No isolated session started with `nebrio sealed` has that id.",
    noTask: "The task is empty.",
    longTask: `The task is longer than ${thousands(TASK_CHARS_MAX)} characters.`,
    words: `It is empty or too long: up to ${thousands(TASK_CHARS_MAX)} characters (${thousands(ANSWER_CHARS_MAX)} for an answer).`,
    notInProject: (folder: string, projects: string) => `${shown(folder)} isn't a folder inside ${projects}; only those can be used.`,
    minutes: (given: string) => `${shown(given)} minutes can't be given; ${MINUTES_MIN} to ${MINUTES_MAX} can.`,
    notAnOption: (name: string) => `${name || "That"} can't be asked for with a command.`,
    nothingAsked: "It asks nothing you can answer here.",
    personsQuestions: "This one works in place of a sub-agent: only the person answers it, in the app or in their own shell.",
    notKept: "It couldn't be written to disk, so nothing was changed. Try again.",
    noOwnWords: (n: number) => `Answer with a number from 1 to ${n}.`,
    choices: (n: number, many: boolean, own: boolean) => `Answer with ${many ? "one or more numbers" : "one number"} from 1 to ${n}${own ? ", or in your own words" : ""}.`,
    notTold: "It couldn't be told. Try again.",
    offNotKept: "Isolated sessions are off now, but that couldn't be written to disk, so they may be on again after a restart.",
    /** Every place is taken (`running` may be above the limit: lowering it ends nothing). */
    taken: (running: number, places: number) => `${running} isolated ${running === 1 ? "session is" : "sessions are"} running and ${places} may. Add --wait to join the line.`,
    takenAgain: (running: number, places: number) => `${running} isolated ${running === 1 ? "session is" : "sessions are"} running and ${places} may. Write to it again when one has ended.`,
    tryAgain: "Another one was being started at this moment. Try again.",
    lineFull: (n: number) => `${n} are waiting already.`,
    waits: "It is still waiting for its place.",
    /** Said to the agent before its task. One that has ten minutes or less hears here to save its work. */
    first: (minutes: number) =>
      `Do the task at the end of this message. Everything it asks for is agreed; nothing beyond it is. If something more would need the owner's yes, leave that undone. No one is reading along, so don't count on an answer to a question: decide it yourself, or leave it out. You are in a container made for this task alone, and it closes ${minutes === 1 ? "one minute" : `${minutes} minutes`} from now.${minutes <= WORD_BEFORE_END_MINUTES ? " That is soon: commit after every step that holds." : ""} When you are through, report in a few lines what you did, and what you left undone and why.`,
    /** Said to the agent ten minutes before its end: the contract's fixed words. */
    tenLeft: "Ten minutes are left. Save your work now: commit it, and say what is unfinished.",
  },

  // ---- Helpers that become isolated sessions (DESIGN §10.30)
  turned: {
    oneTask: "This sub-agent has one task: it runs the nebrio command it was given and reports what that says.",
    noWorkflows: "The owner has said that agents here have no workflows. Do the work yourself, or give it to a sub-agent.",
    full: "Too many sub-agents were turned into isolated sessions lately, and what became of them is still kept. Nothing was started. Go on without a sub-agent, and say so.",
    noRunner: "This session has no kind of sub-agent that could follow an isolated session, so nothing was started. Go on without a sub-agent, and say so.",
    notYours: "This ticket belongs to another sub-agent. Nothing was started.",
    lapsed: `This ticket is no longer good: it wasn't used within ${TICKET_UNUSED_FOR / 60_000} minutes. Nothing was started. Ask for the sub-agent again.`,
    notYoursToSee: "Only who asked for it can follow it.",
    noReport: "There is no report under that id, or not any more.",
    /** After a task that was given with the conversation so far: the task's own first words name the session. */
    forked: "This work was given out by an agent in the middle of a conversation. That conversation isn't known to you: go by what stands here and in the folder.",
    withdrawn: "NEBRIO: NOT STARTED. Nothing waited for it any more before its turn came. Nothing was done, so the work isn't done.",
    /** Told to the owner. */
    nobodyWaited: (name: string) => `The isolated session "${plain(name)}" was ended, because the agent that asked for it doesn't wait for it any more. What it did is kept.`,
    /** What Claude Code is told of the small helper. */
    runner: {
      description: "Follows an isolated session of Nebrio's until it ends and hands back its record. It does no work of its own.",
      prompt: "You run one command and follow it. Run the nebrio command you were given. When its output names a command to run now, run exactly that one, and so on until there is none. Then answer with the last output, word for word, and nothing else. Do no work yourself, run nothing else, and never say that something is done which the output doesn't say.",
    },
  },

  // ---- Copies and their work
  copy: {
    gone: "The copy this session worked on isn't there any more; its conversation can still be read.",
    withWrites: "A session on a copy can't change further folders.",
    beingBrought: "Its work is being brought at this moment.",
    nothingToCopy: "A copy is made from a commit, and this folder has none.",
    submodule: "This folder is inside a larger repository's submodule, and that can't be copied. Start it in the folder itself.",
    tooLarge: (bytes: number | undefined, limit: number) => `The repository${bytes !== undefined ? ` takes ${size(bytes)}, and a copy` : " is too large: a copy"} holds at most ${size(limit)}.`,
    noRoom: (bytes: number | undefined, spare: number) => `The repository${bytes !== undefined ? ` takes ${size(bytes)}, and` : " is too large:"} only ${size(Math.max(0, spare))} may still be written before the computer has less than it keeps for itself. Nothing was started.`,
    failed: "The copy couldn't be made on this computer.",
    diskFull: "The copy couldn't be made: the disk is full.",
    mayNot: "Sessions can't work in that folder, so no copy of it was made.",
  },
  /** Of the work it hadn't committed (`LeftWork.says`; 500 characters hold it). */
  left: {
    tooMuch: (bytes: number, limit: number) => `What it didn't commit is ${size(bytes)}, more than the ${size(limit)} a patch may have. It is still in the copy, until you delete it.`,
    diskFull: "The disk is full.",
    unreadable: "Some files can't be read by your user.",
    copyGone: "The copy wasn't there any more when it ended.",
    onlyClosed: (files: string[]) => `What it left can't be in a patch: ${named(files, 5)}. It is still in the copy, until you delete it.`,
  },

  // ---- Old copies, and packages kept once
  kept: {
    stale: "The copies aren't as you saw them. Refresh and try again.",
    busy: "Copies are being deleted at this moment.",
    notBack: (name: string) => `"${name}" has work that isn't in your project. Delete it by itself, from its own page.`,
    cantTell: (name: string) => `It can't be told whether the work of "${name}" is in your project. Delete it by itself, from its own page.`,
    runs: (name: string) => `"${name}" still runs. Stop it first.`,
    unknownWhat: "This server doesn't know what is to be deleted.",
    noName: (folder: string) => `A session in ${plain(folder)}`,
    question: (names: string[], bytes: number) =>
      names.length === 1
        ? `The copy of "${names[0]}" is deleted. All its work is back in the project. That frees ${roughly(bytes)}.`
        : `The copies of ${list(names.map((n) => `"${n}"`))} are deleted. All their work is back in the project. That frees ${roughly(bytes)}.`,
    // for `CopyWork.says`, which ends at 300 characters
    noTime: "There wasn't time to compare it. Refresh when the computer has less to do.",
    brought: "Its work is being brought at this moment, or files of your folder are still kept with it.",
    pushed: "Its work is being pushed at this moment.",
    notCompared: "It couldn't be compared.",
    noEnd: "It isn't known whether its session has ended.",
    /** Told to the owner when old copies went by themselves. */
    went: (n: number, bytes: number, days: number) =>
      n === 1
        ? `A copy that ended more than ${count(days, "day")} ago was deleted, ${roughly(bytes)}. Its work was in your project, or it changed nothing.`
        : `${n.toLocaleString("en-US")} copies that ended more than ${count(days, "day")} ago were deleted, ${roughly(bytes)}. The work of each was in your project, or it changed nothing.`,
  },

  // ---- The door: read by the session's programs, and through them by the agent
  door: {
    refused(kind: string, why: string | null): string {
      if (kind === "maker_only") return "This session has no internet. Don't try again."
      switch (why) {
        case "not_on_list": return kind === "places" ? "This session reaches only the places it was given, and this isn't one of them. Don't try again." : "That isn't a place this session can reach."
        case "private_address": return "That name or address is in a private network, which this session doesn't reach. Don't try again."
        case "this_computer": return "That is the owner's own computer, which no isolated session reaches. Don't try again."
        case "not_only_fetching": return "From this place the session may only fetch, through the address its tools were given. Don't try again."
        case "name_hidden": return "The connection doesn't say which site it is for, so it was refused."
        case "another_name": return "The connection names another site than the one asked for, so it was refused."
        case "sign_in_elsewhere": return "A sign-in for the model's maker was on its way to another site, unprotected, so it was refused. Don't try again."
        default: return "This place can't be reached from here."
      }
    },
    /** Another isolated session is at the maker's sign-in; over in seconds. */
    notNow: "Another isolated session is renewing the sign-in they share. Try again in a few seconds.",
    notOpen: "This session isn't being served yet, or not any more.",
    notKept: "This package isn't kept on this computer, and this session has no way to fetch it. Don't try again.",
    noAnswer: "The other side didn't answer, or couldn't prove its name.",
    maker: (kind: string, what: "makers_web" | "address"): string =>
      kind === "maker_only"
        ? "This session has no internet, and nothing is looked up for it either. Don't try again."
        : what === "address" ? "Nothing is fetched by its address for this session; give the content itself." : "This session can't ask that of the model's maker. Don't try again.",
    overWhatPasses: "That is too large to be passed on.",
    noSignIn: "The key this session's requests need isn't there now. The owner has to give it in the app.",
    elsewhere: "The place answered with a way to somewhere else, which isn't followed.",
    /** Why nothing was started (`not_shut`): what the start was to be, and what was wrong. */
    notShut(kind: string, wrong: string): string {
      const aim = kind === "maker_only" ? "the session was to have no internet, and" : kind === "places" ? "the session was to reach only its places, and" : "the session's network has to be made sure of, and"
      const what = ({
        network: "its container had a network of its own",
        rights: "its container had more rights than it should",
        folders: "its container had other folders than it should",
        image: "its container was made from another image than it should be",
        way_out: "a way out of it was found that shouldn't be there",
        sockets: "it could have reached programs of this computer through its folder",
        door: "the one way out it has didn't answer as it should",
      } as Record<string, string>)[wrong] ?? "that couldn't be made sure of in time"
      return `Nothing was started: ${aim} ${what}. On the computer, \`nebrio doctor\` says more.`
    },
    notCounted: "Nothing was started: what the session writes on this computer couldn't be counted, so it could have filled the disk. On the computer, `nebrio doctor` says more.",
    otherAgent: (agent: string, kind: string): string => (kind === "places" ? `Nothing was started: ${agent} can't be held to a list of places yet.` : `Nothing was started: ${agent} can't be started ${kind === "maker_only" ? "that way without internet" : "isolated"} yet.`),
    /** A server without a door, or one that can't say what a record took away. */
    recordLost: "Nothing was started: this session was to reach less than usual, and what exactly can't be read any more. Its conversation can still be read.",
    recordOther: "Nothing was started: this session began with less reach, and it can't go on with more or other.",
    noKey: "The provider this session is to use has no key that an isolated session can use. Nothing was started.",
    provider: "This provider's address isn't encrypted, or can't be used by isolated sessions. Nothing was started.",
    imageComes: "The container image for isolated sessions is being made. Try again in a few minutes.",
    // A browser of its own
    browserComes: "The container image with the browser is being made. Try again in a few minutes.",
    browserFailed: (why: string) => `The container image with the browser couldn't be made. ${why} It is tried again now.`,
    // While it runs: the session's failure, as its card says it
    changed: "Its network was changed from outside while it ran, so it was ended at once.",
    containerGone: (outOfMemory: boolean) => `The container stopped by itself${outOfMemory ? " (out of memory)" : ""}.`,
    notSureAgain: "The server started again and couldn't make sure of its network, so it was ended.",
    noSignInAgain: "The server started again and doesn't have its provider's key any more, so it was ended.",
    notForAnybody: "The place doesn't give this to just anybody, and this session has no sign-in there.",
  },

  putBack: (path: string, folder: string, why: string, replaces: boolean) =>
    `Puts ${path} back into ${folder}. It was set aside because: ${why}${replaces ? " It replaces the file there now." : ""} Your own tools may run it the next time they use the folder.`,
  leftThere: {
    question: (p: string, how: string) =>
      how === "not_moved" || how === "bits" ? `${p} is still there, and it couldn't be dealt with now either. If you say that you have dealt with it, it stays as it is and Nebrio doesn't name it again. Your own tools may run it the next time they use the folder.`
        : how === "not_back" ? `What was at ${p} before couldn't be put back. If you say that you have dealt with it, Nebrio doesn't name it again.`
          : `Nebrio can't tell what ${p} is. If you say that you have looked at it, it is still there as it is and Nebrio doesn't name it again. Your own tools may run what lies there the next time they use the folder.`,
    sure: "Add --yes to say so all the same.",
    noSuch: "Nothing of that name is left to be dealt with.",
    done: "It is noted.",
    aside: "It could be set aside now, and was.",
    gone: "It isn't there any more.",
    none: "Nothing is left to be dealt with.",
    notAgents: "Only a person can say that, in the app or in their own shell.",
    owner: (n: number, first: string, session: string) =>
      `An isolated session left ${n === 1 ? "something" : `${count(n, "thing")}`} that couldn't be dealt with: ${first}${n > 1 ? " and more" : ""}. Don't open that folder in a shell, an editor or an agent before you have looked. What to do stands in the app at the session, and here: \`nebrio sealed left ${session}\`.`,
  },
  stillRunning: "The session is still running; put files back once it ends.",
  noSuchFile: "That file wasn't set aside by this session.",
  noSuchSession: "That session wasn't an isolated one, or its record is gone.",
  placeNotKnown: (stored: string) => `The record of this session was damaged, so where this file came from isn't known. It is kept at ${stored}.`,
  storedGone: "The set-aside copy isn't there any more.",
  wayBlocked: "The way back into the folder isn't a plain folder any more, so nothing was put back.",
  folderGoneBack: "The session's folder isn't there any more, so nothing was put back.",
}

const count = (n: number, what: string): string => `${n.toLocaleString("en-US")} ${what}${n === 1 ? "" : "s"}`
/** The first `most` of them, and how many more there are. */
function named(files: string[], most = 20, total = files.length, commas = false): string {
  const first = files.slice(0, most).map(plain)
  const more = total - first.length
  const all = more > 0 ? [...first, `${more.toLocaleString("en-US")} more`] : first
  return commas && more <= 0 ? all.join(", ") : list(all)
}
/** A size as it is said of many things together: never nothing for something. */
const roughly = (bytes: number): string => (bytes > 0 && bytes < 1024 ** 2 / 10 ? "0.1 MB" : size(bytes))

/** What someone typed, fit to be printed back. */
export const shown = (s: string): string => plain(s).slice(0, 300)
/** The same, never cut: a name in a question is there whole. */
export const plain = visible

export function size(bytes: number): string {
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`
  const mb = bytes / 1024 ** 2
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`
}

export function list(items: string[]): string {
  if (items.length <= 1) return items.join("")
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
}

/** Why a file was set aside, in words for the card (≤ 300 characters, as the contract allows). */
export const WHY_SET_ASIDE = {
  git_hook: "A git hook would run whenever someone used the repository.",
  git_config: "Git's settings for the repository changed; they can make git run programs.",
  git_attributes: "Git attributes can name filters that run programs when git reads the files.",
  git_folder: "Git takes this folder for a repository and follows its settings, which can start programs whenever something asks for the folder's state.",
  too_deep: "Folders inside one another, deeper than a path may be long: nobody can look into them, and git still could.",
  history_config: "Settings of a repository (Mercurial, Sapling, Jujutsu, Bazaar) can start programs when a prompt or an editor asks for its state.",
  claude_settings: "Claude Code's project settings can run commands and allow tools by themselves.",
  claude_hook: "Claude Code would run this hook in later sessions without asking.",
  claude_extension: "A Claude Code skill, command or sub-agent would be loaded by later sessions in this folder.",
  mcp: "An MCP server list would start programs when Claude Code opens the folder.",
  direnv: "direnv runs this file whenever a shell enters the folder.",
  npmrc: "npm's settings for the folder can run programs and change where packages come from.",
  editor: "An editor setting can run tasks when the folder is opened.",
  devcontainer: "A dev container setting can run programs when the folder is opened.",
  outside_link: "A link that leads out of the folder.",
  special: "A pipe or device file, which plain folders don't hold.",
  restored_away: "Something stood where a set-aside file was put back.",
  record_lost: "Set aside by an isolated session; its record was damaged, so why isn't known.",
} as const
export type SetAsideWhy = keyof typeof WHY_SET_ASIDE
/** Of one that an end set aside which could write nothing down: why isn't known any more. */
export const FOUND_IN_STORE = "It was set aside at the end while the disk was full, and why couldn't be written down: look at it before you put it back."

/** What the look says of what the end check set aside (`SealedLook`). */
export const SET_ASIDE_SAYS: Record<Exclude<SetAsideWhy, "outside_link"> | "removed", string> = {
  git_hook: "A git hook: set aside until you put it back.",
  git_config: "Git's settings can make git run programs: set aside until you put them back.",
  git_attributes: "Git attributes can name programs git runs: set aside until you put them back.",
  git_folder: "A folder git takes for a repository; its settings can make git run programs: set aside until you put it back.",
  too_deep: "Folders inside one another, too deep to be looked into: set aside until you put them back.",
  history_config: "A repository's settings can start programs: set aside until you put them back.",
  claude_settings: "Claude Code's settings for the project can run commands: set aside until you put them back.",
  claude_hook: "Claude Code would run this hook. It lies apart, and only you can put it back.",
  claude_extension: "A skill, command or sub-agent of Claude Code: set aside until you put it back.",
  mcp: "A list of MCP servers Claude Code would start: set aside until you put it back.",
  direnv: "direnv runs this when a shell enters the folder: set aside until you put it back.",
  npmrc: "npm's settings can run programs: set aside until you put them back.",
  editor: "An editor can run tasks from this: set aside until you put it back.",
  devcontainer: "A dev container setting can run programs: set aside until you put it back.",
  special: "A pipe or device file: removed.",
  removed: "A pipe or device file: removed.",
  restored_away: "It stood where a file from before was put back: set aside until you put it back.",
  record_lost: "Set aside until you put it back.",
}

/** What the look says of what the end check couldn't deal with, and what the person does about it (at most 300 characters). */
const THEN = "say that it is dealt with, here or with `nebrio sealed left`."
export const LEFT_SAYS = {
  not_moved: `This couldn't be moved away, so it is still there and can run by itself. Don't open the folder in a shell, an editor or an agent until you have taken it away; then ${THEN}`,
  bits: `This still runs with more rights than whoever starts it: that couldn't be taken off. Take it away or change its rights, then ${THEN}`,
  unread: `This couldn't be looked into, so what the session left there isn't known. Don't go there with a shell, an editor or an agent before you have looked; then ${THEN}`,
  unsure: `This can run by itself, and whether it was there before the session can't be told. Look at it, take it away if it isn't yours, then ${THEN}`,
  not_back: `What was here before the session couldn't be put back. The one from before is gone from here; get it from where you keep your work, then ${THEN}`,
  before: "This couldn't be looked into, and couldn't be before the session either.",
} as const

/** What the look says of what stays in the folder. */
export const LOOK_SAYS = {
  link_out: { is: "A link that leads out of the folder.", aside: "A link that leads out of the folder: set aside until you put it back." },
  set_user: { is: "It would run with another user's rights.", taken: "Would have run with more rights than whoever starts it: the bit for that was taken off." },
  set_group: { is: "It would run with another group's rights." },
  git_hook: { is: "Git runs this by itself." },
  direnv: { is: "Your shell may run it when you enter the folder." },
  hook_manager: { is: "A git hook manager's hook." },
  task_file: { is: "A task runner's file.", new: "A task runner's file; it is new.", changed: "A task runner's file; it changed." },
  shell_file: { is: "Your shell may run it when you enter the folder." },
  version_file: { is: "It picks which program runs when you start one here.", new: "It picks which program runs when you start one here; it is new.", changed: "It picks which program runs when you start one here; it changed." },
  package_file: { is: "Installing or starting runs this by itself.", new: "Installing or starting runs this by itself; it is new.", changed: "Installing or starting runs this by itself; it changed." },
  editor_file: { is: "An editor can run tasks from this.", new: "An editor can run tasks from this; it is new.", changed: "An editor can run tasks from this; it changed." },
  service_file: { is: "The computer can run this by itself.", new: "The computer can run this by itself; it is new.", changed: "The computer can run this by itself; it changed." },
  pushed_file: { is: "Runs by itself once it is pushed.", new: "Runs by itself once it is pushed; it is new.", changed: "Runs by itself once it is pushed; it changed." },
  instructions: { is: "Agents read it as instructions." },
  project_list: { is: "Nebrio reads the project's list of what must not be changed here." },
  container_file: { is: "A container file.", new: "A container file; it is new.", changed: "A container file; it changed." },
  build_file: { is: "A build file.", new: "A build file; it is new.", changed: "A build file; it changed." },
  scripts_file: { is: "Its scripts run when packages are installed or tasks started.", new: "Scripts that run when packages are installed or tasks started; they are new.", changed: "Scripts that run when packages are installed or tasks started; they changed." },
} as const

/** Why a file of a copy's work is marked (`WorkMark`), by what the end check or the look calls it. */
export const ON_COPY_SAYS: Record<SetAsideWhy, string> = {
  git_hook: "A git hook: git would run it by itself.",
  git_config: "Git's settings can make git run programs.",
  git_attributes: "Git attributes can name programs git runs.",
  git_folder: "Git takes the folder this lies in for a repository, and that can make git run programs.",
  too_deep: "Folders inside one another, too deep to be looked into.",
  history_config: "A repository's settings can start programs when a prompt or an editor asks for its state.",
  claude_settings: "Claude Code's settings for the project can run commands by themselves.",
  claude_hook: "Claude Code would run this hook in every later session here.",
  claude_extension: "Later sessions here would load this skill, command or sub-agent.",
  mcp: "A list of MCP servers Claude Code would start.",
  direnv: "direnv runs this when a shell enters the folder.",
  npmrc: "npm's settings can run programs and change where packages come from.",
  editor: "An editor can run tasks from this when the folder is opened.",
  devcontainer: "A dev container setting can run programs when the folder is opened.",
  outside_link: "A link that leads out of the folder.",
  special: "A pipe or device file.",
  restored_away: "It could run by itself.",
  record_lost: "It could run by itself.",
}
