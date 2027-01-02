# `upkeep`: updates, setup pages, MCP servers, speech, logs

`createUpkeep` (`src/upkeep.ts`) gives its handlers to the live core itself. Numbers in `numbers.ts`, names in `names.ts`, what is needed in `ports.ts`.

| | |
|---|---|
| `updates/`, `upkeep/` | the agents' programs; this server's own update and its guard, the app's file, logs |
| `setup/`, `text/` | reading the agents' files, the judge of a change, the editors for JSON and TOML (both on `text/places.ts`) |
| `toolservers/`, `health.ts` | a running session's MCP servers; the report about Claude Code |
| `speech/` | the channel, one take, the recogniser as a process apart |

## To know

- Why this server can't update itself comes from where it lies: in a container, in `/usr/lib/nebrio-host/program` (a Debian package), in a working copy. Each has the whole way to update with it.
- What is installed is told by its real path before anything of it runs. The program found afterwards decides, not the updater's word; another in its place is never run.
- A setting nobody knows asks. A change too long to be shown whole is refused. A secret is never kept for an undo.
- `speech.listenOn(wayIn)` has to be called, or no speech channel opens. After every sign-in `health.signedIn(agent, accountId)` is called.
- `health.read` is served here, from the files and `claude auth status`. `accounts` can read the problems page once it was recorded, and has to be served then.
- The switch of a running session's MCP server is typed by `start`; here is what is asked and kept.
- Without the first two minutes after its own update (the computer restarts) nobody puts the old version back.
- The berths one test starts end by themselves about a minute later.

## Not done

- `releases.json` has the repository and its number, as the owner named them. Empty, nothing is looked for.
- The problems Claude Code finds in its setup: `canReport` is false, and no app may say "no problems".
- A Mac doesn't update its own server, and swap isn't switched off there for the recogniser.
