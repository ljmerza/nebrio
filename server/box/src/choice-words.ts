/**
 * What a person or an agent reads about how far isolated sessions reach, about presets, lists and more time. The guide's parts are the
 * contract's own words (DESIGN §10.13, §10.15).
 */
import { hhmm } from "./util.ts"
import { list, plain, shown } from "./words.ts"
import { FINISH_MINUTES, MINUTES_MAX, MINUTES_MIN, MORE_TIME_MOST_MINUTES, NAME_CHARS_MAX, PLACES_REACHED_MAX } from "./values.ts"

/** A place as a sentence names it: `*.example.org` stands for more than one. */
export const placeSaid = (name: string): string => (name.startsWith("*.") ? `everything ending in ${name.slice(2)}` : name)
const quoted = (name: string): string => `"${plain(name)}"`
const minutes = (n: number): string => `${n} ${n === 1 ? "minute" : "minutes"}`

/** A number as the guide writes it. */
const numberWord = (n: number): string => ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] ?? String(n)

const NOTHING = "so nothing was started"
export const CHOICE_SAYS = {
  // ---- Who may what
  internetOff: "The owner has said that isolated sessions an agent starts have no internet. Nothing was started. Add --no-internet, or do this work without one.",
  /** The switch (DESIGN §10.32): the same words each time, whoever asks and how often. */
  internetOffHere: "Isolated sessions have no internet on this computer; only a person can turn that on. Nothing was started. Add --no-internet, or do without; asking again changes nothing.",
  internetOffShell: "Isolated sessions have no internet on this computer. Nothing was started. Turn it on with `nebrio sealed internet on`, or add --no-internet.",
  internetOffOn: (server: string) => `Isolated sessions have no internet on ${server}. Nothing was started.`,
  hadInternet: (server: string) => `It had the internet, and isolated sessions have none on ${server} now. It can go on without.`,
  /** SAFETY TS-164. */
  moreDisk: (gb: number) => `An agent may ask for less disk than ${gb} GB, not for more. Nothing was started.`,
  notOnList: (place: string) => `${shown(place)} is on no list agents may use here, ${NOTHING}. \`nebrio sealed choices\` shows what you may choose. If the work needs it, tell the owner: only they can add it.`,
  notYourList: (name: string) => `"${shown(name)}" is no list agents may use here, ${NOTHING}. \`nebrio sealed choices\` shows what you may choose. If the work needs it, tell the owner: only they can add it.`,
  notYourPreset: (name: string) => `"${shown(name)}" is no preset agents may use here, ${NOTHING}. \`nebrio sealed choices\` shows what you may choose.`,
  /** SAFETY TS-170. */
  notYoursToRunOn: `What a session runs on is the owner's to choose, ${NOTHING}. Leave --on out: then it has the isolated sessions' own sign-in.`,
  noHome: `No command reaches the home network, ${NOTHING}. Only the owner can choose it, in the app, for one session.`,
  tooLong: (most: number) => `Agents may start one for at most ${minutes(most)} here, ${NOTHING}. \`nebrio sealed choices\` shows what you may choose.`,
  beyond: (preset: string, what: string) => `The preset ${quoted(preset)} doesn't give ${what}, ${NOTHING}. What you say beside a preset only takes away from it.`,
  more: {
    reach: "that much reach",
    place: (name: string) => shown(name),
    folder: (f: string) => shown(f),
    tool: (t: string) => `the tool ${quoted(t)}`,
    minutes: (n: number) => minutes(n),
    finish: "so long after the last word",
    browser: "a browser",
    image: "the tools for building",
  },
  noList: (name: string) => `There is no list "${shown(name)}".`,
  noPreset: (name: string) => `There is no preset "${shown(name)}".`,
  notHere: (what: "list" | "preset", name: string, folder: string) => `The ${what} ${quoted(name)} is only for ${plain(folder)}.`,
  brokenPreset: (name: string, why: string) => `The preset ${quoted(name)} can't be used: ${why} Nothing was started.`,
  noCode: "The project's code is kept at none of the places on that list, so there would be nothing to reach.",
  tooManyPlaces: `That is more than ${PLACES_REACHED_MAX} places. Choose fewer lists.`,
  tooManyNamed: (lists: number, places: number) => `One session can name at most ${lists} lists and ${places} places. Put what it needs on a list.`,
  nothingToReach: "There is nothing on what was chosen, so there would be nothing to reach.",
  atHome: (place: string) => `${place} is in your home network. A list never opens that; choose the home network for this one session instead.`,
  notAPlace: (name: string) => `"${shown(name)}" isn't the name of a place. Write it whole, as in docs.example.org.`,
  ofAnybody: (name: string) => `"${shown(name)}" stands for sites of anybody. Name the site itself.`,
  paidElsewhere: (name: string | undefined) => `Without internet a session reaches only Claude Code's own maker, so it can't use ${name ?? "another provider"}.`,
  /** DESIGN §10.19: not at the price of opening what shuts such a session in. */
  browserNotShut: "A session without internet, or one that reaches only chosen places, can't have a browser here. Nothing was started. Leave the browser out, or let it reach the internet.",
  /** SAFETY TS-113: two words, and no other. */
  noImage: (given: string) => `There is no image "${shown(given)}" to run in: only "with_tools" and "small", which Nebrio makes itself. Nothing was started.`,
  badWord: (option: string, given: string) => `${option} can't be "${shown(given)}".`,
  notTogether: "No internet can't go together with the internet or with places to reach. Choose one.",
  notBoth: "The whole internet and places to reach can't go together. Choose one.",
  /** For places on none of the person's lists. */
  places: (names: string[]) => `${list(names.map(placeSaid))} ${names.length === 1 ? "is" : "are"} on none of your lists. This session, and only this one, may reach ${names.length === 1 ? "it" : "them"}.`,
  placesWarning: "What the session can read it can send there. The server can't see what is sent.",
  yesFirst: (what: string) => `${what} Say yes to it in your own shell, or add --yes.`,
  shellList: (name: string) => `Agents may not use the list ${quoted(name)}. This one session may reach what is on it.`,
  shellPreset: (name: string) => `Agents may not use the preset ${quoted(name)}. This one session gets what it gives.`,

  // ---- Not made sure of (71)
  notShut: (kind: string) =>
    kind === "maker_only"
      ? "The internet couldn't be made sure to be shut, so nothing was started. Tell the owner; `nebrio doctor` says more. Don't start it again without --no-internet in its place."
      : "What it may reach couldn't be made sure of, so nothing was started. Tell the owner; `nebrio doctor` says more. Don't start it again with more reach in its place.",
  lineNotShut: (kind: string) => (kind === "maker_only" ? "The server couldn't make sure that its internet is shut." : "The server couldn't make sure of what it may reach."),

  // ---- At its turn (`choice_gone`)
  gone: {
    list: (name: string) => `The list ${quoted(name)} it was to have is gone.`,
    listTaken: (name: string) => `You have since said that agents may not use the list ${quoted(name)}.`,
    preset: (name: string) => `The preset ${quoted(name)} it was to have is gone.`,
    presetTaken: (name: string) => `You have since said that agents may not use the preset ${quoted(name)}.`,
    presetBroken: (name: string, why: string) => `The preset ${quoted(name)} can't be used any more: ${why}`,
    presetLess: (name: string) => `The preset ${quoted(name)} gives less now than when it was asked for.`,
    place: (name: string) => `You have since taken ${shown(name)} off the lists agents may use.`,
    empty: "Nothing it was to reach is on its lists any more.",
    minutes: (most: number) => `You have since said that agents may have one for at most ${minutes(most)}.`,
    scope: (name: string) => `The list ${quoted(name)} is for another folder now.`,
  },

  // ---- Presets and lists (`isolated_choices.change`, `nebrio sealed preset`, `nebrio sealed places`)
  stale: "These were changed at the computer a moment ago. Look at them again.",
  changedMeanwhile: "They were changed elsewhere at this moment. Look at them and try again.",
  homeForAgents: "Agents never start sessions that reach your home network. Keep this preset for yourself.",
  folderForAgents: (folder: string, why: string) => `Agents can't be given ${plain(folder)} to read: ${why}. Keep this preset for yourself.`,
  presetsFull: (n: number) => `There are ${n} presets already. Remove one first.`,
  listsFull: (n: number) => `There are ${n} lists already. Remove one first.`,
  nameTaken: (what: "list" | "preset", name: string) => `There is a ${what} called ${quoted(name)} already.`,
  badName: `A name is one line of at most ${NAME_CHARS_MAX} characters.`,
  badFolder: (folder: string) => `${shown(folder)} isn't a folder on this computer.`,
  noPlaces: "Name at least one place.",
  needsYes: "This needs your approval.",
  brokenList: (name: string | undefined) => (name === undefined ? "A list it names is gone." : `The list ${quoted(name)} it names is gone.`),
  brokenFolder: (folder: string) => `The folder ${shown(folder).slice(0, 200)} it names is gone.`,
  /** `isolated_wider`. */
  wider: {
    list: (places: string[], presets: string[]) =>
      `Agents may then start sessions by themselves that reach ${list(places.map(placeSaid))}.${presets.length === 0 ? "" : ` The ${presets.length === 1 ? "preset" : "presets"} ${list(presets.map(quoted))} ${presets.length === 1 ? "uses" : "use"} this list too.`}`,
    /** A list agents may not name themselves, but presets they may use give it to them. */
    listByPreset: (places: string[], presets: string[]) =>
      `Agents may then start sessions by themselves that reach ${list(places.map(placeSaid))}, with the ${presets.length === 1 ? "preset" : "presets"} ${list(presets.map(quoted))}, which ${presets.length === 1 ? "uses" : "use"} this list.`,
    preset(o: { name: string; reach: "maker_only" | "places" | "internet_only"; places: string[]; folders: string[]; tools: string[] | undefined; onCopy: boolean; clean: boolean; minutes: number | undefined; browser: boolean; finish: number | null; forFolder: string | undefined }): string {
      const reach = o.reach === "maker_only" ? "have no internet" : o.reach === "internet_only" ? "reach the whole internet" : `reach ${list(o.places.map(placeSaid))}`
      const more = [
        ...(o.folders.length > 0 ? [`They can read ${list(o.folders.map(plain))}.`] : []),
        ...(o.clean ? [] : o.tools === undefined ? ["They have your connected tools."] : o.tools.length > 0 ? [`They have your ${o.tools.length === 1 ? "tool" : "tools"} ${list(o.tools.map(plain))}.`] : []),
        ...(o.browser ? ["They have a browser of their own."] : []),
        o.onCopy ? "They work on a copy." : "They change the folder itself.",
        ...(o.minutes !== undefined ? [`They last at most ${minutes(o.minutes)}.`] : []),
        ...(o.finish === null ? ["They don't end by themselves when they are done."] : []),
      ]
      return `Agents may then start sessions by themselves with the preset ${quoted(o.name)}${o.forFolder !== undefined ? ` in ${plain(o.forFolder)}` : ""}. Those ${reach}. ${more.join(" ")}`
    },
    minutes: (n: number) => `Agents may then start sessions that last up to ${minutes(n)}, and give theirs more time up to that.`,
  },
  anybody: (hosts: string[]) => `Anybody can put things on ${list(hosts)}, and be sent what a session can read.`,
  anywhere: "What a session can read it can send anywhere, the isolated sessions' own sign-in too where it works with that.",
  oldCopies: (days: number, go: number, kept: number) =>
    `Copies whose work is safely back are then deleted automatically after ${days === 1 ? "1 day" : `${days} days`}: ${kept === 0 ? "none is kept now" : go === 0 ? `none of the ${kept} kept now goes at once` : `${go} of the ${kept} kept now ${go === 1 ? "goes" : "go"} at once`}. A copy whose work isn't back is never deleted automatically.`,
  onlyDevice: "Agents may use this one, and would get more by it. Only a paired device can say that.",
  onlyOwnShell: "Only the owner can change this, in their own shell or in the app.",
  noHomeAtComputer: "The home network can't be put into a preset at the computer. Do that in the app.",

  // ---- More time
  moreTime: {
    stale: (endsAt: number) => `It has been given more time already: it ends at ${hhmm(endsAt)}.`,
    most: `It has had ${MORE_TIME_MOST_MINUTES} minutes, the most there is. Tell it to commit what it has, and start another.`,
    agentsMost: (n: number) => `It has the ${minutes(n)} agents may give one here. Save its work, and tell the owner if it needs longer.`,
    ended: "It has ended. What it left is kept.",
    noEnd: "This one has no end by time.",
    notYours: "Only the session that started it, or the owner in their own shell, can give it more time.",
    wrong: `The time is a number of minutes from ${MINUTES_MIN} to ${MINUTES_MAX}.`,
  },
  /** A message to one that is being ended: it stays with whoever sent it. */
  endedMeanwhile: "It ended before this message came, so nothing was sent. Resume the session, then send the message.",

} as const

/** The guide's parts (`nebrio sealed guide`), as DESIGN has them. */
export const GUIDE_LESS_REACH = `Less reach. Two words make a session reach less; choose what fits and say what you chose.
\`--no-internet\`: it reaches nothing but the model. Choose it for private code, for files nobody vouches for, and when the answer mustn't be looked up. Don't when it has to install, download or read something online: it can't. Add \`--copy\` where you can: then no program of the owner's runs what it changes.
\`--clean\`: without the owner's own instructions and tools. Choose it for a fresh opinion, such as a review of your own work, and put into the task what it must know. \`--clean=project-too\` leaves out the project's instructions as well.
Both only take away, go together, and hold until the end. The first line printed says which hold; if one you asked for isn't there, stop the session. While the owner has the internet off for isolated sessions, none has it: a start without a word has none either, and \`--internet\`, \`--reach\` or \`--site\` is refused. \`internet_off\`: only the owner can allow it, so don't ask again; start one without, or do the work without one.
\`--disk 5\` lets it write less than the owner's setting; more is the owner's to give. It is told when it nears the end of its room.
\`waiting: memory\`: the computer has none to spare now; it starts by itself. Don't start others in its place. \`not_shut\`: nothing was started; tell the owner. Don't look for a way round either.
\`signIn: box\` in the first line: what runs inside can use, and read, the isolated sessions' sign-in. So for files nobody vouches for choose \`--no-internet\`, or a list.
`
export const GUIDE_PLACES = `Places. \`--reach <list>\` lets the session reach the places on one of the owner's lists and nothing else; \`nebrio sealed choices\` shows the lists and presets you may use here. Choose it over the whole internet whenever you know what the work needs: usually \`--reach packages\`. \`--site <name>\` takes a place out of a list you may use, for less than the whole.
A place on no list isn't yours to add: \`not_yours_to_choose\` means tell the owner which place and why. \`--preset <name>\` takes the owner's choices; what you add beside it only takes away. A session that is done ends by itself after ${numberWord(FINISH_MINUTES)} minutes; \`--finish <minutes>\` says otherwise, \`tell\` keeps it open. \`finished\` is not \`timed out\`. If the work needs longer, \`nebrio sealed more <id>\` before the end. Pushing is the owner's: say in your report that the work is ready.
`
