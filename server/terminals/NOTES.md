# `terminals`: the agents' terminals

Each agent runs in a **berth**, a small process of its own that owns one pseudo-terminal, keeps an emulated screen and serves both on a socket that is the owner's
alone. The server, a person's shell and each phone's view are its clients, so the agent outlives all of them.

| | |
|---|---|
| `src/berth/` | the berth, its wire, its client, starting one |
| `src/tracker.ts`, `terminals.ts`, `berths.ts` | the server's watch over one, over all, and `berths.json` |
| `src/screen/`, `menu.ts`, `guard.ts` | a screen read as a box, a menu or "can't tell" |
| `src/typing.ts` | sending words, pressing a menu, stopping, changing the mode |
| `src/channel.ts`, `view.ts`, `signin.ts` | the phone's view and which terminal it is of; the agents' own sign-in |
| `src/shell/`, `attach.ts`, `cli.ts` | the owner's own shell |

## To know

- A screen is never guessed: what isn't there whole reads as something that waits. A menu that can't be read takes no press.
- How a message gets in, with a look at the screen before each step: paste the words; are all of them there? Press Enter, alone; is the box empty, and are they in the conversation? What stops before
  Enter is given back. After Enter nothing is taken back or typed twice: `not_known`.
- `settle()` gives null for a screen that won't stand still: that is not a terminal that ended (`tracker()` tells).
- Interrupted before it said anything, Claude Code puts the person's words back into the box; the next message then hears `terminal_has_words`.
- "Works" is the agent's own turn. `Waiting for 1 background agent to finish` is a turn that is over.
- The key for `nebrio work` is in no list, record or log. `terminalOfKey(key)` answers whose it is.
- The shell waits 300 ms for the server's yes and 2.6 s for the berth (`SHELL_BERTH_MS`); a late berth starts no agent. F9 leaves a view.
- The shell's line leaves the line break it added to a start file without one.
- `compiled` beside the sockets is Node's compile cache of the berth: with it the reader of TypeScript isn't loaded, and a berth takes half the memory. It may be deleted at any time.
- A runtime folder with a long path leaves no room for a socket: the program says so at the start.

## Not done

- The prompt after a blocked call isn't read (`readsBlockedPrompts` is false for every version); a measured version brings its reader to `src/screen/blocked.ts`.
- Vim mode in the box. A countdown in a question the agent answers by itself. `claude -cp` in one word is held, though `-p` asks only for an answer.
