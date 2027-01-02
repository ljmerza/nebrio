/** What a person reads of the packages. The commands named here are the server's own (PROTOCOL §10.7). */

/** DESIGN §10.20: one sentence, the same everywhere. */
export const NOT_THE_MAKERS = "Nebrio isn't made by, or connected with, Anthropic or OpenAI. Claude Code and Codex are their programs, and your account with them is yours."

export const SHORT = "tells your phone when Claude Code or Codex waits for you, and takes back your answer"

export const ABOUT = [
  "Nebrio shows the sessions of Claude Code and Codex on this computer in an app on your phone or another computer, and brings back what you answer or write there. This is its server.",
  "The package puts in the program alone. Each user who wants a server runs `nebrio setup` once, from their own account and not as root.",
  NOT_THE_MAKERS,
]

const STATE = "~/.local/state/nebrio-host"
const UNIT = "nebrio-host.service"

/** The files are in place. */
export const installed = (version: string): string[] => [
  `Nebrio ${version} is on this computer, and nothing of it runs yet.`,
  "Next, each user who wants Nebrio runs `nebrio setup` once, from their own account and not as root.",
  "If you put Nebrio in by its one line before, run `nebrio uninstall` first: that takes the copy in your own folders away, and pairings and settings stay.",
  "If the older Nebrio is here, run `/usr/bin/nebrio setup`: it says what it would take the place of, and asks.",
]

export const updated = (version: string): string[] => [
  `Nebrio ${version} is on this computer.`,
  "Each server here stays the old one until its user runs `nebrio setup`, from their own account and not as root. Sessions go on.",
]

/** After the program is gone. What it says has to work without it. */
export const removed = (): string[] => [
  "Nebrio's program is gone from this computer. What each user has stays:",
  `  pairings, settings and logs in ${STATE}`,
  "  the service, and what Nebrio put into the shell's start file and into Claude Code's settings",
  "  the agents, their settings and their conversations, which are theirs",
  `To stop a server that still runs, its user runs: systemctl --user disable --now ${UNIT}`,
  "To take the rest out too, install the package again, let each user run `nebrio uninstall`, and then remove it.",
]

export const purged = (): string[] => [`Nothing in a user's own folders was deleted. Each user's pairings and settings are in ${STATE}, where they are.`]

export const readme = (version: string): string => `This is Nebrio ${version}, the server.

${ABOUT.join("\n\n")}

SET IT UP
Run \`nebrio setup\` from your own account, not as root. It starts the server for you and
shows the code that pairs a phone.

ANOTHER USER OF THIS COMPUTER
does the same and has a server of their own. Setup finds ports for it that are free, and
says which.

${installed(version).slice(2).join("\n")}

UPDATE IT
The package system owns the program, so Nebrio doesn't update itself. Fetch the newer
package from the project's releases and install it over this one:
  sudo apt install ./nebrio-host-<version>-linux-<processor>.deb
Each server here stays the old one until its user runs \`nebrio setup\`.
Sessions go on.

REMOVE IT
First each user runs \`nebrio uninstall\`: it says what goes and what stays. Then remove
the package. It touches nothing in a user's own folders.

WHERE THINGS LIE
/usr/lib/nebrio-host/program   the program
/usr/lib/nebrio-host/node      the Node.js it runs on, for Nebrio alone
/usr/bin/nebrio, /usr/bin/nb   the command and its short name
${STATE}   each user's pairings, settings and logs

What others made that is in it: \`nebrio licences\`
`

// ---- The Mac's

export const macWelcome = (version: string): string => `This puts Nebrio's server, ${version}, into your own folders. It needs no administrator rights.

${ABOUT[0]}

When the files are in place, a Terminal window opens and sets Nebrio up: it starts the server and shows the code that pairs your phone. If an older Nebrio is on this Mac, it says first what it would take the place of, and asks.

An earlier version is brought up to date. Pairings, settings and running sessions stay.

${NOT_THE_MAKERS}
`

export const macConclusion = `The files are here. Setup goes on in the Terminal window that has opened.

If none has opened, or you closed it, open this package again.

To bring Nebrio up to date, open the newer package. To take it off, run in Terminal:

nebrio uninstall
`
