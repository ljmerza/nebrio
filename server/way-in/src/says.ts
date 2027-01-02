/**
 * Every sentence the way in says, to apps (`http.refusal`) and at the computer. Fixed words with numbers from `values.ts` and the server's
 * own name; nothing a visitor sent is ever in one. Where the contract's samples have the sentence it is theirs, letter for letter
 * (`test/sentences.test.ts`).
 */
import { invalid, type Refusal } from "../../codec/src/index.ts"
import { CODE_LIFE_MS, MINUTE } from "./values.ts"

/** What must be said wherever people first meet the program (DESIGN §10.20). */
export const NOT_THE_MAKERS =
  "Nebrio isn't made by, or connected with, Anthropic or OpenAI. Claude Code and Codex are their programs, and your account with them is yours."

/** How long something still takes, in whole minutes, rounded up: "7 minutes". */
export function minutes(ms: number): string {
  const n = Math.max(1, Math.ceil(ms / MINUTE))
  return n === 1 ? "1 minute" : `${n} minutes`
}

export const CODE_LASTS = minutes(CODE_LIFE_MS)

const wait = (ms: number): number => Math.max(1, Math.ceil(ms / 1000))

// ---------------------------------------------------------------------------------------------------------------------
// To apps.

export const REFUSED = {
  tooManyCodes(ms: number): Refusal {
    const retryAfterSeconds = wait(ms)
    return { cause: "too_many_codes", says: "That was a wrong code too many. Have the computer show a new code, then scan that.", retry: "later", retryAfterSeconds }
  },
  noCode: (): Refusal => ({ cause: "no_code_showing", says: "No code is on display. Run the pairing command again and leave it up.", retry: "now" }),
  codeSpent: (): Refusal => ({
    cause: "code_spent",
    says: "The computer has moved on from this code. Have it show a new one, then scan that.",
    retry: "no",
  }),
  codeWrong: (): Refusal => ({ cause: "code_wrong", says: "The computer is showing another code than this one. Scan what is on its screen now.", retry: "no" }),
  versionsApart: (server: string, update: "app" | "server"): Refusal => ({
    cause: "version_mismatch",
    says: update === "server"
      ? `This app is newer than ${server} can talk to. Update the server.`
      : `This app is older than ${server} can talk to. Update this app.`,
    retry: "no",
    update,
  }),
  certificateNeeded: (): Refusal => ({ cause: "certificate_needed", says: "This device needs a new certificate.", retry: "now" }),
  deviceUnknown: (server: string): Refusal => ({ cause: "device_unknown", says: `This device isn't on ${server}'s list. Pair again to get back in.`, retry: "no" }),
  certificatesWaitFirst(ms: number): Refusal {
    const retryAfterSeconds = wait(ms)
    return { cause: "wait_first", says: `New certificates were asked for too often. Try again in ${minutes(retryAfterSeconds * 1000)}.`, retry: "later", retryAfterSeconds }
  },
  /** The list of devices can't be read: nobody is told they were removed for that (STORAGE §2.3). */
  devicesUnreadable: (): Refusal => ({ cause: "server_broke", says: "The server can't read its list of devices at the moment. Its owner sees why at the computer.", retry: "later" }),
  noAppFile: (): Refusal => ({ cause: "gone", says: "Get Nebrio from its releases page: no app file lies on this server.", retry: "no" }),
  noPage: (): Refusal => ({ cause: "gone", says: "There is a page here only while a pairing code is on display.", retry: "no" }),
  nothingHere: (): Refusal => ({ cause: "gone", says: "There is nothing at this address.", retry: "no" }),
  pastTheEnd: (): Refusal => ({ ...invalid(), says: "The file ends before the part that was asked for." }),
  /** The same whatever was wrong with the pass, so that it doesn't tell which. */
  speechPass: (): Refusal => ({ cause: "gone", says: "This pass for speaking was used already or ran out. Ask for another.", retry: "no" }),
} as const

// ---------------------------------------------------------------------------------------------------------------------
// At the computer.

const RUN_AGAIN = "Run the command again for a new one."

/** What stands with a code on the owner's screen (PROTOCOL §2.1). */
export function besideTheCode(server: string, appSha256: string | null): string[] {
  return [
    "The phone's camera reads this square and opens the pairing page. The link leads there too, for a device that has no camera.",
    `One device can use it, within ${CODE_LASTS}. For a second one, or if you are too late, this command makes the next.`,
    "Keep the square and the link to yourself till then: anybody who gets one of them could pair a device of their own, and with that run what they like on this computer.",
    `Expect a warning in the phone's browser; choose Advanced there, then go on. A browser takes only certificates signed by companies on its list, and ${server} signed its own. The Nebrio app needs no such list: the code says which certificate is the right one.`,
    ...(appSha256 === null ? [] : [`Before the phone installs the app, compare its SHA-256 on the pairing page with this one: ${appSha256}`]),
  ]
}

/** Why a code on display can no longer pair anything. */
export type CodeOverWhy = "another_display" | "ran_out" | "stopped"

export const CODE_OVER: Readonly<Record<CodeOverWhy, string>> = {
  another_display: "Another pairing command shows a newer code, so this one no longer works. Use the newer one.",
  ran_out: `No device came within the ${CODE_LASTS} this code had. ${RUN_AGAIN}`,
  stopped: `Pairing was stopped, so the code no longer works. ${RUN_AGAIN}`,
}

export const OWNER = {
  wayInOff: "The way in for phones is off. Turn it on first.",
  noAddress: "This computer has no address a phone could use. Enter one for phones first.",
  /** The two ways on from a list that can't be trusted (STORAGE §2.3). */
  devicesUnreadable: (why: string): string =>
    `The list of paired devices can't be used (${why}); phones are told to try again later. Put devices.json right and send reload_devices, or send reset_pairing to unpair every device.`,
  noSuchDevice: "There is no such device.",
  nameDevice: "No device was named. The list of devices has their ids.",
  nameDeviceAndName: "A rename needs the id of a device and its new name. One of the two is missing.",
  onOrOff: "This can be on or off, and neither was asked for.",
  givePort: "The port is missing.",
  portInUse: "That port is in use.",
  portUnusable: "That port can't be used.",
  giveAddress: "Phones need a host, by name or number, with a port behind it.",
  resetNeedsYes: "This unpairs every device. Send it again with confirm to go ahead.",
  unknownCommand: "That command isn't known.",
  notACommand: "That isn't a command.",
  commandTooLong: "That command is too long.",
  broke: "A fault in the server stopped this.",
} as const

/** Printed after a device was removed: what it could have changed outlives it. */
export const REMOVAL_CHECKLIST = [
  "Look over what could have been changed from that device and outlives it:",
  "hooks, sub-agents, MCP servers, plugins, variables and permission rules, in each agent's setup.",
] as const
