# `program`: the server put together, and the command `nebrio`

`startServer` (`src/server.ts`) takes everything from outside, makes each part and hands them to each other; it decides nothing a part already decides. `runCli` (`src/cli.ts`)
is the command. With real programs: `real-docker.md`.

| | |
|---|---|
| `server.ts`, `joins.ts`, `answerers.ts`, `words-said.ts` | the assembly; the seams between parts; one answerer for each request |
| `own-handlers.ts`, `own-settings.ts`, `settings-here.ts`, `lock.ts` | what is answered here; one server for each state folder |
| `cli*.ts`, `owner-*.ts`, `work.ts`, `from-agent.ts` | the commands, the server's half of them, and who typed one |
| `own-shell.ts`, `internet.ts` | whether a person typed a command at a prompt of their own; the switch for the internet at the computer |
| `setup.ts`, `uninstall.ts`, `doctor.ts`, `service.ts`, `shell-*.ts` | what is put on this computer, looked at and taken out |
| `port-row.ts`, `port-holder.ts` | the three ports of this server, and who has one that is taken |
| `older-program.ts` | the only file that knows the names of the older Nebrio |

Whatever the tests need from outside is played by `test/kit/`: Claude Code, Docker, a phone, a service manager. `test/real/serve.ts` is the server `tools/try-real.ts` starts, and `held.ts` tells it which berths run.

## To know

- Parts are made in the order storage, way in, live core, terminals, conversations, files, sessions, isolated, asks, accounts, starts, upkeep. What one needs of a
  later one goes in as a function.
- Two sockets in the runtime folder: `admin.sock` (the way in's) and `owner.sock` (everything else).
- `nebrio run` asks the login shell for its PATH and runs the agents it finds with `--version`. A test hands the programs in instead.
- A state folder that isn't the usual one is told to all that has to find the server from inside a session (`found` in `server.ts`). What is new there and calls `nebrio` needs it too.
- Isolated sessions are taken up again before the accounts exist, so their provider is read from what is kept (`keyOfSession`).
- The accounts' last look is taken before a restart, a move or "skip asking" too, so that no session is ended for a start that is then refused.
- Of the two health reports upkeep's is served.
- `machine.ts` tells a rented computer by what cloud-init wrote down, and else by its firmware. A battery, a public address and the kind of system are looked up there too.
- Exit codes: 64 a wrong word, 70 no running server, 77 from inside an agent's session, unless a command's own row says otherwise.
- A sign-in begun by a command runs in that command's terminal (`HereSignIns`). Only the attempt that runs now is handed to it: one stopped before its
  terminal was there still asks for it afterwards, and for the same place.
- `setup` over a server that runs from another folder ends it and starts this one. Without a sign of life for two minutes the one before comes back, from its own folder. That is how the installer, the packages and a
  person bring it up to date; nothing else restarts it.
- Ports: `program.json`, else the row in `installed.json`, else the address in the hooks; else the server listens on none and `doctor` says why. It never takes another row by itself. A port that is taken is tried again,
  and the rest runs.
- `--beside` (or being called `nebrio-beside`): every name comes from `names.ts` through `hostName(beside)`; `Places.beside` tells the server, which then leaves the hooks and the shell line to the other one.
- `uninstall` undoes the entries of `installed.json`. A program that came as a package has none there: then it names the package system's command.
- What gives (the internet, a size, more room) needs the person's own shell as the server sees it, not "no agent above": the root `NOTES.md`, "The person's own shell".
- `doctor` knows our hooks by Nebrio's marks, whatever port or Node they name.
- The service starts the server again whenever it ends: `nebrio stop` holds only until then.
- A runtime folder with a long path is said at the start, with the variable that shortens it.

## Not done

- Which tools a running session's MCP server offers: the agent's list has only their number.
- The names of cloud makers in `machine.ts` have no list in the contract and weren't measured.
