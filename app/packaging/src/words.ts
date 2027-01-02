/** What a person reads of the packages, in the app's own voice (VOICE.md): what they can do first, then what stays. */
import type { System } from "./image.ts"
import { DESKTOP } from "./numbers.ts"

/** DESIGN §10.20: one sentence, the same everywhere. */
export const NOT_THE_MAKERS = "Nebrio isn't made by, or connected with, Anthropic or OpenAI. Claude Code and Codex are their programs, and your account with them is yours."

export const SHORT = "where your coding agents find you when they need a decision"
/** The same where it stands alone, as a sentence without its stop: menus and lists of packages. */
export const SHORT_ALONE = SHORT.replace(/^./, (c) => c.toUpperCase())

export const ABOUT = [
  "For whoever lets Claude Code or Codex work on a computer and doesn't want to sit in front of it: Nebrio shows how far they are, brings you their questions and takes them your answers and next wishes. You need its server as well, on every computer the agents work on; this is only the app.",
  "Nothing else is needed: the Java it runs on comes with it. Its keys go into the system's keychain. Where there is none, they lie in a file only you can read, and the app tells you.",
  NOT_THE_MAKERS,
]

const DATA = `~/.local/share/${DESKTOP}`
const UPDATE = "Is Nebrio open? It becomes the new one when you end it and open it again."

/** The files are in place. That a package can't set whose links they are for a person is why the first start is asked for. */
export const installed = (version: string): string[] => [
  `Nebrio ${version} is here. Start it from your menus, or with /opt/${DESKTOP}/bin/${DESKTOP}.`,
  "Start it once, and it takes the pairing links from then on, also from an app that had them until now.",
]
export const updated = (version: string): string[] => [`This is Nebrio ${version} now. Pairings, keys and settings are all there.`, UPDATE]

/** What it says has to work without the app. */
export const removed = (): string[] => [
  "The Nebrio app is gone from this computer. Your agents and their conversations aren't touched.",
  "It left what belongs to each person who used it:",
  `  ${DATA}   pairings and settings`,
  `  ${DESKTOP}   the name its keys have in the system's keychain`,
  `Who wants that gone too runs: rm -r ${DATA}; secret-tool clear service ${DESKTOP}`,
]

export const readme = (version: string, update: string, remove: string): string => `The Nebrio app, ${version}

${ABOUT.join("\n\n")}

To start it, look for Nebrio in your menus. From the first start on it opens the pairing links
(nebrio://). The Nebrio from before can stay: it has them back once this one is gone.

For a newer version, fetch its package from the project's releases and put it over this one.
Pairings, keys and settings stay.
  ${update}

To be rid of it:
  ${remove}
${removed().slice(1).join("\n")}

The app and its Java lie in /opt/${DESKTOP}. What others made that is in it, with its licences:
/opt/${DESKTOP}/lib/app/resources/notices
`

/**
 * Of a package nobody signed: what makes sure of it, and the way past the system's refusal. For the release's notes, by name, as `release.manifest`
 * has it. On a Mac one line does both, and lets in only the file whose sum is right: who has agents at work on a computer has a terminal at hand.
 * Windows' buttons are its own words.
 */
export const unsigned = (name: string, system: System): string => ({
  linux: `${name}: it carries no signature. Only its SHA-256 shows that the download is the file the project put out, so check it against SHA256SUMS before you install it.`,
  mac: `${name}: Apple hasn't signed it, so a Mac won't start it until you have said that it may. Before you open the file, open Terminal in the folder where it lies beside SHA256SUMS, and paste: grep '${name}$' SHA256SUMS | shasum -a 256 -c && xattr -d com.apple.quarantine '${name}' If it answers OK, this is the file that was published, and the Mac lets this one in. If it answers FAILED, throw the file away: nothing has been let in.`,
  windows: `${name}: it carries no signature, so Windows may say "Windows protected your PC". If its SHA-256 is the one in SHA256SUMS, it is the project's file: press "More info" and then "Run anyway".`,
})[system]

/** The name of the page beside the app in an unsigned disk image: read before anything is opened. */
export const MAC_PAGE = "Opening Nebrio on this Mac.txt"
export const macPage = (name: string): string => `${unsigned(name, "mac")}

If you have opened it already, put this disk away, paste the line, and open the file again. Then
drag Nebrio onto Applications: it is started from there. A newer version is dragged there the
same way.

Should you want to be rid of it, turn off "Start Nebrio along with this computer" in its menu,
then drag it from Applications to the Trash. Your pairings and settings are still in
~/Library/Application Support/${DESKTOP} then, and its keys in Keychain Access under the
name ${DESKTOP}.

${NOT_THE_MAKERS}
`

/** Windows shows this beside the app in its settings. */
export const WINDOWS_COMMENT = `Removing the app leaves your pairings and settings in %LOCALAPPDATA%\\${DESKTOP} and its keys in the Credential Manager under ${DESKTOP}.`
export const WINDOWS_NEWER = "The Nebrio on this computer is newer than this one. It stays as it is."
