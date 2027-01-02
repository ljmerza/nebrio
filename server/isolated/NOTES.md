# `isolated`: what stands above the box

`createSealed` (`src/index.ts`) makes the box and this part together. It stands a wave above `box`.

| | |
|---|---|
| `line.ts`, `placing.ts`, `entries.ts`, `finish.ts` | places and the line; the sessions of commands |
| `allowed.ts` | the one place that decides what a start may reach |
| `room.ts`, `sizes.ts` | whether there is memory for one more, and who gives way; the sizes the person set |
| `command.ts`, `line-messages.ts` | what `nebrio sealed …` asks for and is told |
| `who-may.ts`, `choosing.ts`, `isolated-choices.ts`, `choices-change.ts` | who may ask for what, in one table; lists and presets |
| `copies.ts`, `kept.ts`, `packages.ts` | the copies, old ones, packages kept once |
| `turned*.ts` | sub-agents that become isolated sessions: the decision, tickets, the record |

## To know

- One owner counts places: from the count to the taking nothing is awaited.
- Whoever asks from a command is told from the process, not from what the command says.
- A turned call never waits for Docker: with none it is refused at once. Nothing here can let a plain sub-agent run.
- Whose asker is gone is over within ten seconds, whoever still follows. After a start of the server the asker's process isn't known, and the five minutes hold.
- An end that comes while a session starts is held back until the start is through (`entries.ts`): one by the person is "stopped", and is never tried again.
- A sub-agent type whose tools aren't known for certain counts as one that changes things.
- The person's own words to a session in a sub-agent's place make it theirs.
- The words of a session are counted, masked and marked line by line before an agent reads them. The log holds kinds and counts.
- A copy counts as brought back only when the contents of each of its files are in the project.
- The session's record keeps the command's task, which names its card until the agent titles it.
- `nebrio uninstall` calls `isolatedBox.takeAway` before it removes Docker's things: only the agent can sign itself out.

- The line looks at the internet first (passed by, no place), then at places, room, memory; what holds up the first holds up all behind it.
- One that gave way, or ended for room or memory, keeps its volume and its copy: `entries.again` puts it back among those that run.

## Not done

- A choice changed at the computer is told to devices under the server's name.
