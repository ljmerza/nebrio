/**
 * What `nebrio help` prints. The numbers and the ports in it come from their one place, so that the help can't tell another than the program has. The
 * commands stand by what an owner wants, as in PROTOCOL §10.7: to begin, to know how it stands, to work at this computer, to say who gets in and what the server
 * does by itself, to end; then what is for scripts.
 */
import { CODE_LASTS, NOT_THE_MAKERS } from "../../way-in/src/index.ts"
import { COMMAND_BESIDE } from "./names.ts"
import { FIRST_PORT, LAST_PORT, ROWS } from "./port-row.ts"
import { EXIT, FINISH_MINUTES, MORE_MINUTES, READ_FOLDERS, TASK_CHARS, TASK_MINUTES, WATCH_MS, WORK_NAME_CHARS, WORK_WAIT_MS, WORK_WORDS_CHARS } from "./numbers.ts"

const E = EXIT
const { least, most, usual } = TASK_MINUTES

export const HELP: Readonly<Record<string, string>> = {
  "": `nebrio: the Nebrio server and its commands

  nebrio setup                       installs the server, starts it and pairs a phone; run again, it mends what is missing
  nebrio pair                        shows a pairing code

  nebrio status                      whether the server runs, and how each part of it is
  nebrio doctor                      looks at everything that can be wrong, and says how to mend it
  nebrio logs                        the server's log, or what a device sent
  nebrio notices                     what the server told its owner
  nebrio licences                    what others made that is in this program, and their licences

  nebrio agents                      the agent sessions held on this computer
  nebrio attach <id>                 puts one of them on this screen
  nb [<id or name>]                  the sessions held for your own shell, or one of them on this screen; else as nebrio
  nebrio shell on|off|status         holds claude and codex typed in your own shell, so that a phone can use them too
  nebrio sealed "<task>"             gives a task to an isolated session
  nebrio sealed guide                all about that; \`nebrio help sealed\` lists its commands
  nebrio accounts                    what Claude Code runs on, and your accounts with Codex; add, try, use, move

  nebrio devices                     the paired devices; rename, remove
  nebrio folders                     what your devices may see beside the projects; take-back
  nebrio way-in on|off|status        whether phones can reach this server; address
  nebrio reset-pairing               unpairs every device
  nebrio hooks on|off|show|status    Nebrio's hooks in Claude Code's settings
  nebrio self-update on|off          whether the server updates itself
  nebrio debug on|off|status         the detailed log, for 24 hours

  nebrio stop                        stops the server; sessions keep running
  nebrio uninstall                   undoes setup: says what goes and what stays, then does it

  nebrio work begin|say|end          for scripts: shows a piece of work under the session it belongs to
  nebrio run                         runs the server in this terminal
  nebrio service install|remove|start|stop|restart|status

Every command has --json, for scripts, --state <folder>, and --beside for a server that was set up beside another Nebrio.
Nobody is asked anything with --yes, --no-input or --json, or without a terminal.
Exit codes: ${E.ok} done, ${E.failed} it couldn't be done, ${E.usage} typed wrongly or a yes is needed, ${E.noServer} the server isn't running, ${E.notYours} not from inside an agent's session.
Those with others name them in \`nebrio help <command>\`.

${NOT_THE_MAKERS}`,

  nb: `nb [--json]
nb <id or name>

Alone, lists the agent sessions held for your own shell; with one's id or name, puts it on this screen. With anything else it is \`nebrio\`: a
session that is called like a command is reached by its id.

Exit codes: ${E.ok} done, ${E.failed} there is no such session, or no terminal. Putting one on the screen ends with the agent's own.`,

  setup: `nebrio setup [--yes] [--port <first>] [--leave-older-sessions] [--no-input] [--json]
nebrio setup --beside [--yes] [--port <first>] [--no-input] [--json]
nebrio setup --look [--beside] [--json]

Makes a running server out of an unpacked release, and pairs your phone with it: puts the program where it belongs and the command in ~/.local/bin, makes the state
folder and the service, starts it, and shows a pairing code while no device is paired. One device can use it, within ${CODE_LASTS};
\`nebrio pair\` makes the next. Offers the shell line and Claude Code's hooks once each; both stay out unless you say yes. Run it again at any time: it mends
what is missing and changes nothing else. Where no service starts the server, this command does, after each start of the computer. After an update it
ends the server that runs and starts the new one; sessions go on, and if the new one shows no life the one before is put back.

The server has three ports in a row: for the apps, for web links (let these two through a firewall), and for this computer alone. The first run takes
the first of ${ROWS.length} rows from ${FIRST_PORT} to ${LAST_PORT} that is free, says which, and keeps it: each user of a computer has their own.
  --port <first>           another row, also later; a device that isn't connected then has to be paired again

Where an older Nebrio is, it says first what it would take out, what isn't read, what to write down, and which sessions are open in the older one's
terminals, and waits for a yes. If this server then doesn't come to run, the older one is put back.
  --look                   says only that, and changes nothing
  --yes                    takes the older one's place without asking, but not while sessions are open in its terminals
  --leave-older-sessions   leaves those behind

To try this one while another Nebrio stays, the older one or one like this:
  --beside                 puts it next to that one, with ports, folders and a service of its own, and asks nothing. The other one runs on
                           untouched. Claude Code's hooks and the shell line stay the other's, so only sessions you start from your phone ask
                           there. For this server the command is \`${COMMAND_BESIDE}\`; \`${COMMAND_BESIDE} uninstall\` ends the trial

Exit codes: ${E.ok} done, ${E.failed} something couldn't be done (it says what, and how to mend it), ${E.usage} typed wrongly, or a yes is needed.`,

  pair: `nebrio pair [--light|--dark] [--json]

Shows a code to scan with the phone, with the link under it. One device can use it, within ${CODE_LASTS}; for a second one, or if you are
too late, run this again. Says which device is paired with it. It is drawn for a dark terminal, or with --light for a light one. Ctrl+C ends the
code at once. Not from inside an agent's session.

Exit codes: ${E.ok} paired, or ended with Ctrl+C; ${E.failed} the code is over; ${E.noServer} the server isn't running; ${E.notYours} typed inside an agent's session.`,

  status: `nebrio status [--json]

Whether the server runs, its version, the way in, the paired devices, the agents it found, and every part that couldn't start.

Exit codes: ${E.ok} it runs, ${E.failed} a part of it doesn't answer, ${E.noServer} it isn't running.`,

  doctor: `nebrio doctor [--json]

Looks at the server and its service, the ports, the clock, the keys, the agents, the hooks, the shell line, Docker, the disk, the newest version, what
is left of an older Nebrio, and more. Says what is so, why it matters and what mends it. Changes nothing, and works when the server doesn't run.

Exit codes: 0 all fine, 1 a warning, 2 something is wrong, 3 something couldn't be checked, or typed wrongly.`,

  logs: `nebrio logs [--follow] [--since <time>] [--lines <number>] [--device <name>] [--json]

The server's log, also when it doesn't run: the last lines, or all since a time (30m, 2h, 3d, 2026-12-24, 2026-12-24T09:30). --follow goes on until
Ctrl+C. --device shows the logs that a device sent, by its name or id.

Exit codes: ${E.ok} done, ${E.failed} there is no such device, or typed wrongly.`,

  notices: `nebrio notices [--clear] [--json]

What the server told its owner since it started.`,

  licences: `nebrio licences

Prints the notices file of this installation: everything in it that others made, with their copyright lines and where each full text lies.

Exit codes: ${E.ok} done, ${E.failed} this installation has none.`,

  agents: `nebrio agents [--json]

The agent sessions held on this computer, from your own shell or started by a device.

Exit codes: ${E.ok} done, ${E.failed} typed wrongly.`,

  attach: `nebrio attach <id>

Puts a held session on this screen; two screens may show the same one.

Exit codes: ${E.failed} there is no such session, or no terminal; else the agent's own.`,

  shell: `nebrio shell on|off|status

With the shell line on, claude and codex typed in your own bash or zsh run as always, but held by the server: a phone can write to them, answer and
stop them, and they go on when the terminal closes. It is a marked block in the shell's start files; off takes it out again and leaves the rest byte
for byte. They start on what new sessions start on (\`nebrio help accounts\`), and a line says so where that has a key; unless you say it yourself, by
the agent's folder, a key, an address or --settings. If the server doesn't answer, they start as they would without it.

Exit codes: ${E.ok} done, ${E.failed} it couldn't be done, or typed wrongly.`,

  sealed: `nebrio sealed "<task>" [--folder <folder>] [--read <folder>]… [--minutes <${least}-${most}>] [--wait|--no-wait] [--copy] [--follow|--no-follow] [--json]
              [--internet|--no-internet] [--disk <GB>|none] [--clean[=project-too]] [--preset <name>] [--reach <list>]… [--site <name>]… [--tools <names>|none]
              [--finish <${FINISH_MINUTES.least}-${FINISH_MINUTES.most}>|never] [--browser] [--image small|with-tools] [--on <name>]
nebrio sealed -                           the task from standard input
nebrio sealed follow|stop <id>
nebrio sealed tell <id> "<words>"
nebrio sealed answer <id> <number…>|"<words>"|-
nebrio sealed status [<id>]
nebrio sealed guide
nebrio sealed off
nebrio sealed more <id> [<minutes>]
nebrio sealed choices [--folder <folder>]
nebrio sealed preset list|show|set|remove [<name>] [the choices of a task]
nebrio sealed places list|show|add|remove [<list>] [<place>…]
nebrio sealed line
nebrio sealed line remove <id>
nebrio sealed internet [on|off]
nebrio sealed room [disk <GB>|none] [memory <GB>|none]
nebrio sealed more-room <id> <GB>|none
nebrio sealed left [<id>] [--yes]           what a session left that couldn't be dealt with; with its own id: that you have
nebrio sealed limit [1|3|5|10]
nebrio sealed note may-offer|not-told

An isolated session is an agent shut in a container, on Linux with Docker: it changes one folder, reads others, reaches the internet only where
you allow that and never your home network, and works without asking.

  "<task>"          starts one, and follows it where the output is a terminal. At most ${TASK_CHARS.toLocaleString("en-US")} characters; a task of one word needs -- before it
  --folder          the folder it works in; this one when not said
  --read            a folder it may read, at most ${READ_FOLDERS}
  --minutes         after so many it is ended; ${usual} when not said. While it waits for your answer that time stands still
  --wait            when every place is taken, joins the line, and starts when its turn comes. One that waits only for memory does so by itself
  --no-wait         refused where it can't start now, also when memory is what is missing
  --copy            works on a copy of the folder's repository, so that several can work at once; you take over what is good
  --internet        it has the whole internet, and nothing starts where that is off. Without a word it has what there is, and the first line says which
  --disk            how much it may write in all, in GB, or none for no limit; an agent only less than your setting
  --no-internet     it reaches nothing but the model. With your subscription what runs inside can read and use the isolated sessions' own sign-in:
                    with the whole internet it could also send it away, with this the door stops that, and with --reach it can go only there
  --clean           without your own instructions and tools; =project-too leaves out the project's instructions as well
  --reach, --site   it reaches only the places on one of your lists, or one place
  --preset          what you kept under that name; what is said beside it only takes away from it
  --tools           only these of your connected tools
  --finish          how many minutes after its last word it ends by itself, or never
  --browser         gives it a browser, where this server can
  --image           with-tools, or small: without the tools that projects are built with
  --on              what it runs on instead of the isolated sessions' own sign-in: a name of \`nebrio accounts\` that has a key and an address with https.
                    The key stays outside the container. In your own shell only; what costs is asked first
  more              gives one more time: ${MORE_MINUTES} minutes when not said, ${most} in all at most
  choices           what may be chosen here; inside an agent's session only what agents may use
  preset, places    your presets, and your lists of places. set, add and remove work in your own shell only, and ask first. With --folder one is
                    for that folder only. Whether agents may use one is said in the app only
  line              what waits, in order; remove takes one out: what this session put there, or any in your own shell
  limit             how many may run at once; a number sets a lower one. A higher one is set in the app only
  note              takes back that every agent session is told to use isolated ones; that is given in the app only
  internet          whether they may reach the internet at all. off asks nothing and names those that still have it; on is asked here, in a shell of
                    your own: no script, no agent and no --yes can answer
  room              how much each may write and how much memory it has, and how the computer stands. With a size it sets it, in your own shell only
  more-room         lets one write more. One that ended because it had written all it may goes on after that with tell; so does one that made room
  off               turns them off, also when the server doesn't run. They are turned on in the app only, on a paired device

Exit codes of a task: ${E.ok} ended, nothing found; ${E.failed} failed, or it goes on without you; ${E.found} something was found or set aside; ${E.incomplete} the look afterwards couldn't be
finished; ${E.outOfTime} its time was up; ${E.stopped} stopped; ${E.usage} typed wrongly; ${E.off} not turned on, no internet for it, or not for agents to choose; ${E.noServer} the server isn't running; ${E.notShut} what
it reaches couldn't be made sure of, so nothing was started; ${E.busy} every place is taken, the line is full, or there is no memory or no room on the
disk; ${E.notYours} not from inside an agent's session.`,

  isolated: `nebrio isolated run --ticket <ticket> [--json]
nebrio isolated watch <id> [--json]
nebrio isolated report <id> [--json]

For the small helper that stands in the place of an agent's own one: it has the ticket from the server and runs these by itself. run and watch
return after ${WATCH_MS / 1000} seconds, or as soon as it is over. report prints the whole record, for 7 days after the end.

Exit codes: ${E.ok} whenever it could say how it stands; ${E.failed} report: there is none; ${E.noServer} the server isn't there; ${E.busy} the ticket ran out; ${E.notYours} the ticket or the session is another's.`,

  accounts: `nebrio accounts [--agent claude|codex] [--json]
nebrio accounts add <name> [--share instructions,skills,tool-servers,settings|none]
nebrio accounts add <name> --as anthropic|openrouter|<service>|address [--address <address>] [--model <name>] [--small-model <name>] [--key-from-stdin]
nebrio accounts services                  the services this server knows: who sees what is written, and who is paid
nebrio accounts try <name>                asks there whether the kept key is taken
nebrio accounts change <name> [--address <address>] [--model <name>] [--small-model <name>] [--key|--key-from-stdin]
nebrio accounts move <session> <name>     a session goes on with something else; named by its id or its name
nebrio accounts sign-in [<name>]          signs in again, or for the first time; to the one in use when no name is given
nebrio accounts sign-in --isolated        the sign-in that isolated sessions have of their own
nebrio accounts use [<name>]              the main one when no name is given
nebrio accounts rename <name> <new name>
nebrio accounts main <name>
nebrio accounts remove <name>

What Claude Code runs on: your subscriptions, and beside them any key for Anthropic, OpenRouter, another service or an address of your own. Codex has
its own accounts, with --agent codex. Nebrio recommends none of them and earns nothing with any.

A subscription, or an account of Codex, is a folder that the agent itself keeps, and is signed in to on the maker's own page: add
and sign-in run the agent's own sign-in in this terminal, and Nebrio neither sees nor keeps anything of it. add asks what of yours the new account
should have too, unless --share says so. use says which one new sessions start with; what runs goes on where it is. remove takes one off the list,
leaves its folder and says where.

With --as it is something with a key. Who sees what is written there and who is paid stands on the screen before the key is asked for. The key isn't shown
while you type it, is kept on this server, and goes to that one address alone; it is never an argument, which other users of this computer could read.
It is tried first: a key that is turned down isn't kept. try, use, rename and remove work for these too. Nothing changes over by itself, also not when one
is used up: use says what new sessions start on, move takes one session elsewhere and says first what goes along.

use, move and remove ask first and say how many sessions run; without a terminal they need --yes. Every paired device is told of a change. None of this
works from inside an agent's session.

Exit codes: ${E.ok} done, ${E.failed} it couldn't be done, ${E.usage} typed wrongly, or it needs --yes or a terminal, ${E.noServer} the server isn't running, ${E.notYours} typed inside an agent's session.`,

  devices: `nebrio devices [--json]
nebrio devices rename <id> <name>
nebrio devices remove <id> [--yes]

The paired devices. remove ends its connections at once, and then lists what to look over.`,

  folders: `nebrio folders [--json]
nebrio folders take-back <folder>

The folders beside the projects folder that your paired devices may look into. Each got its yes on a device, when somebody first wanted to see something
in it. take-back closes one again, for every device and at once; the next look asks anew.`,

  "way-in": `nebrio way-in on|off|status
nebrio way-in address <host>:<port>       for example vpn.example:${FIRST_PORT}
nebrio way-in address --clear

Whether phones can reach this server; off closes every connection. address names one that is given to phones as well,
for a server behind something that hides its own. The port is chosen by \`nebrio setup --port\`.`,

  "reset-pairing": `nebrio reset-pairing [--yes]

Unpairs every device at once; also the way out when the list of devices can't be read.`,

  hooks: `nebrio hooks on|off|show|status [--yes]

Nebrio's hooks in Claude Code's own settings, so that sessions started at the computer ask through the phone too. show and on first say exactly what
changes. off takes them out again.`,

  "self-update": `nebrio self-update on|off

Whether the server updates itself when a new release comes out.`,

  debug: `nebrio debug on|off|status

The detailed log: on for 24 hours, then off by itself. What is in it never goes to a phone.`,

  stop: `nebrio stop

Stops the server; sessions keep running. Its service starts it again by itself: \`nebrio service stop\` stops both.`,

  uninstall: `nebrio uninstall [--forget-everything] [--json]

Your agents work on at this computer as they did before Nebrio, and no phone reaches them any more: the service, the hooks, the shell line, the command and
the program are removed. The agents, their conversations and the folders of accounts you added are never touched. It lists what goes and what stays, then
begins without a question, also when the server doesn't run.

If you come back one day, your phones find this server again without a new pairing, for its keys and its list of devices are still in the state folder.
If you won't, or somebody else gets the computer:
  --forget-everything      deletes that folder too, with your settings and the logs

Of two servers here this ends the one whose command you type; \`${COMMAND_BESIDE} uninstall\` is for the one set up with --beside.

Exit codes: ${E.ok} done, ${E.failed} something couldn't be taken out, ${E.usage} typed wrongly.`,

  work: `nebrio work begin <name> [--pid <number>]
nebrio work say <id> [<words>] [--done <number> --of <number>]
nebrio work end <id> [done|failed|stopped] [<words>]

For scripts that an agent starts: shows a piece of work under its session on every device, how far it is and how it ended. A script needs four lines:

  work=$(nebrio work begin "Build the app") || true
  nebrio work say "$work" "compiling" --done 3 --of 12 || true
  nebrio work end "$work" done || true
  nebrio work end "$work" failed "it doesn't compile" || true

The last two are for the good end and the bad one. With an empty id nothing is done, so the script goes on as well where no server runs. Each
command gives up after ${WORK_WAIT_MS / 1000} seconds. A name has at most ${WORK_NAME_CHARS} characters, words ${WORK_WORDS_CHARS}.

Exit codes: ${E.ok} done, ${E.usage} typed wrongly, ${E.noServer} the server isn't there, ${E.busy} too many are announced, ${E.notYours} no session called this, or the work isn't its own.`,

  run: `nebrio run [--state <folder>]

Runs the server in this terminal. The service does this; in a container it is the main process. Ctrl+C or SIGTERM ends it; sessions in held terminals
keep running and are found again at the next start.`,

  service: `nebrio service install|remove|start|stop|restart|status

The server as a service that starts when you log in, and again after a crash. Not in a container: there \`nebrio run\` is the main process.`,
}
