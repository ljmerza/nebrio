# `test/`: tools for trying

Shared by every part's tests. Nothing here runs or looks for a real agent, container program, git or the network: a fake is a class a test starts, or a program that a
server under test is given **by its path**. Every fake program leaves a mark (`marks`) when it is run.

| | |
|---|---|
| `contract.ts` | the only file that knows where the contract lies |
| `fixtures/`, `numbers.ts` | every sample by name; the contract's numbers |
| `clock/`, `network/` | a clock the test moves; places that refuse, say nothing or talk nonsense |
| `server/`, `app/` | the fake server (`node test/server/serve.ts` for the apps' tests, `jvm/` for theirs) and the fake app |
| `agents/` | fake Claude Code and Codex, their files, berths, hooks, commands |
| `maker/`, `containers/`, `releases/`, `codehost/`, `programs/` | the agents' maker, Docker, a release host, a code host, `nebrio` and Copilot |

## To know

- A **play** (`agents/play.ts`) says turn by turn what an agent does. Nothing in it waits for a time: a step stands at a named gate until the test opens it.
- Several calls of one answer run side by side (`atOnce`). A sub-agent's own file can lag behind (`helperFilesLate`), and a go-between can stand still before its first command (`goBetweenWaits`): so a test shows
  what the server does while it can't tell yet whose a call is.
- As the real one does, fake Claude Code writes an answer into the conversation only when it is complete; `streams` puts its first words on the screen alone. Every
  message of the fake maker has an id of its own (the real agent takes two of one id for one), and `ping`s keep a stream alive.
- A test that a busy computer may upset waits for what it means and not for a time, moves its own clock, or counts its own work (`workedMs` of `codec/src/testing`).
- `dialogsLinger`: a permission dialog of Claude Code stands a little after its key, while what was allowed has begun already. So 2.1.358 did it.
- By its real path every fake agent is Node: a server that knows agents by that gets `programIn` (`agents/command.ts`) in its tests.
- What runs below a fake agent ends with it, and fakes end by themselves when their test's folder is gone.
- Claude Code's screens are compared with the recorded ones. The plan's dialog, the settings warning and the list of `/rewind` are made up: nothing may be measured by them. The slider of
  `/effort` was recorded in words only: the widths in it are ours.
- On Codex's wire, what wasn't recorded is marked `open:` in `agents/codex/server.ts`.
- The fake container program isolates nothing, and an option it doesn't know is an error. It has a memory of a given size, ends a program for want of it (`outOfMemory`), and falls silent at a gate (`trouble` with no words).
  A disk of a given size, and who writes how much, is the fake in `server/box/test/helpers/docker.ts`; real files are counted by `server/box/test/count.test.ts`.

## Not done

- The fake server knows a repeated message by its `requestId` alone. The code host gives nothing out and speaks no ssh.
- Codex's hooks, its background work and its sub-agents on the wire: nobody recorded how they look.
