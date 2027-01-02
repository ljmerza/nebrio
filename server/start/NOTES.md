# `start`: starting, changing, moving, ending; schedules

`createStarts` (`src/piece.ts`); numbers in `values.ts`, sentences in `says.ts`, what comes from outside in `ports.ts`.

| | |
|---|---|
| `start.ts`, `starting.ts`, `launch.ts`, `isolated.ts` | the one way every start goes: what is asked, the yes, the refusal, the start |
| `restart.ts` | everything that ends a program or puts another in its place: end, clear, restart, pick up, another account |
| `move.ts`, `go-back.ts`, `model.ts`, `side.ts`, `tool-servers.ts`, `jobs.ts` | what each is named after; which request goes where: `answers` in `piece.ts` |
| `schedules.ts`, `scheduled.ts`, `agreed.ts`, `when.ts` | the clock, what a schedule does, what its yes was for |
| `core.ts`, `drive.ts`, `claude.ts` | where a session is; keys; **Claude Code's screens and command line** |

## To know

- New sessions get their id here. It is told to `sessions` before the answer goes out, as the app opens the chat at once.
- One change at a time for each terminal, and each key only while the screen still shows what it was meant for. A screen that won't stand still is `busy`, not `gone`.
- In the model picker `s` is pressed (this session only), never Enter, which saves the default. A model named with another version than its family's row has isn't offered.
- Whether a restart goes over to today's model is judged by the name it was last moved to, else by the card's, which is as old as the last answer.
- What is typed waits for the session's own turn alone. What ends its program asks first and names all that stops (`awaited.counted`).
- A question that waits for a yes stands for 5 minutes, then it is answered no and nothing is left started.
- An isolated session: weighed, the agent's own questions, the yeses, the record, and only then copy and container.
- An isolated one that the person ends while it starts counts as started, without its first words: answered otherwise, whoever asked would begin a second one.
- A schedule is written down as begun before anything is done; a stop in between is looked into, never done again.
- Where memory looks free and is gone when a start is made, the next try comes later each time, up to a minute: each try is written down twice.
- What goes on in the background of a yes to not asking (`atStake`): the folder is looked at by `files`, whether a copy or a container could be had by the isolated sessions' own weighing, both within 2 s. What isn't known is named, never guessed. The safer ways are weighed without the internet, so they stand there also while its switch is off.
- A session at work moves to the other agent by a yes: whether the other would ask about the folder is looked at first, then the old one ends, then the new one begins. If it would ask, the move is refused before anything ends: the person answers in a session of that agent there. At rest the old one ends last. Only watched and at work: it can't be ended from here, so it isn't moved.
- Whether something was said since the hand-over was looked at goes by how much had been said then (`allChars`). After a restart of the server that isn't known, and nothing is said of it.
- After a clear or a copy the old one is itself meant while it is on the list, a cleared one from 2 minutes on.
- `look()` after a device was removed or a limit changed; `heard(news)` for each `message_returned`.

## Not done

- An isolated Codex session can't be cleared (`machine_cannot`). What an isolated session runs on changes by `session.move_to` alone (PROTOCOL §11.21); `session.move_provider` refuses it.
- An odd mark in `/mcp`'s list leaves that server out.
