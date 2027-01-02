# `accounts`: the agents' accounts, other providers, going on after a stop

`createAccounts` (`src/index.ts`), after `AccountPlaces`, which sessions, conversations and Codex need first. Numbers in `limits.ts`, sentences in `says.ts`.

| | |
|---|---|
| `standing.ts`, `claude/` | how the account in use stands, read off Claude Code's own pages in a hidden terminal that spends nothing |
| `signin.ts`, `agent-accounts/` | signing in; several accounts; `paths.ts` is the only way to a file of an agent's |
| `stops.ts`, `claude/walls.ts` | why a session stopped, until when, and what follows |
| `providers/`, `session-provider.ts` | providers, keys, addresses, credit |
| `last-look.ts`, `env.ts` | what is looked at before any agent starts, and what it inherits |

## To know

- Whatever is told of a limit before its window ends is the same limit, however the end is rounded or corrected: the later end holds. Of what is used up the larger figure of a window holds.
- Whoever has to pay or sign in is looked after every 5 minutes for an hour, then hourly. The same for a provider that ran empty, for a week; later its credit is read when somebody looks or a start needs it. A key of OpenRouter's without a cap of its own doesn't tell what is left: there only an answer to a session ends that trouble.
- What is at stake before an agent stops asking (`atStake`) is found out by `files` and `start`; no made-up cases are told here.
- A page worded otherwise gives "not known", never a wrong number.
- A session that waits for what it set going has its stop, and is sent on, as one at rest.
- An isolated session with `overBecause` has no stop and nothing to go on; one whose container is over without it is started again, or refused `not_shut`.
- Paying, and a hold on the subscription, are over only once the model has answered the agent again: words or a tool call that came from it, not a message the program wrote itself.
- A provider at a plain `http://` name is resolved anew before each request made here with its key. The agent's own requests aren't covered by that.
- A refused start throws `StartRefused`; `program/src/joins.ts` carries its sentence to the answer.
- What of a person's settings goes along into an added account is decided here alone (`agent-accounts/`): only what is on the list, and never what names an address, a key, a sub-agent program or a hook. An MCP server that is shared keeps its own command or address.
- `hidden` names the server's own look-ups: they are never sessions.
- One test needs `/usr/bin/strace`.
- `last-look.ts` counts a folder's settings as Claude Code does, over what the start says. The settings in the home folder are the person's, not a project's.

## Not done

- On a Mac no account can be added (`managed`).
- Problems of the setup: whoever records the page of `/status` puts its version into `STATUS_RECORDED_FROM`.
- Codex's effort has no default in `models.list`. Conversations inside containers aren't counted in the report.
