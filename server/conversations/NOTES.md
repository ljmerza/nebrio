# `conversations`: what the agents write

Reads the files Claude Code and Codex keep of their own conversations: the chat and its sub-agents, where a session is, the history, the search, the use, what it set going
that still runs. It only reads; nothing read is logged. What it needs is in `src/ports.ts`, every number in `src/limits.ts`.

| | |
|---|---|
| `tail.ts`, `reader.ts` | one file followed as it grows, is cut or comes back |
| `claude-lines.ts`, `codex-lines.ts` → `happen.ts` → `derive.ts` | an agent's lines, what they mean, the chat's entries |
| `chat.ts`, `conversations.ts`, `serve.ts` | following and paging; what is shared; the requests |
| `finding.ts`, `locate.ts`, `list.ts`, `search.ts`, `glance.ts` | where a conversation lies, the history, the search |
| `work*.ts`, `*-work.ts`, `background-tasks.ts`, `tool-calls.ts`, `last-steps.ts` | what runs, what changed files, what each did last |
| `few.ts`, `kept.ts` | many asked a few at a time; the last few of something read, kept |
| `guard.ts`, `key-shapes.ts` | **the one masker, cleaner and cutter** of the whole server; what issued keys look like, by a rule from gitleaks |
| `going-on.ts` | what a session is told that starts again; the chat and the search don't take it for the person's |
| `handover.ts` | what goes along to the other agent, from one of the person's messages on |

## To know

- `known: false` is never "none". Text in `Said`, `ToolCallsSaid` and `TasksSaid` is the agent's own: `shortText(text, max)` before it is shown.
- A session that is on the list and runs without a file yet has an empty chat (`not_yet` in `finding.ts`); whoever follows it is told by a new epoch when the file comes.
  Only one that is over is `gone`.
- A silent sub-agent is given up only once the agent's program has gone and its file has been quiet for a minute (`HELPER_SILENT_MS`).
- Only regular files are opened (`inside.ts`): a pipe would hold the reader for ever. Of one id in two folders the file written last counts.
- `waits`: the sub-agent's turn is over and it waits for work of its own. It hasn't ended, whatever the hook at its stop says.
- A row in the history of a file over 6 MiB is read by its first and last MiB.
- Which options are secret is told by their name (`--token`, `--dbPassword`); `-p X` says nothing and isn't covered; `-u name:X` is `curl`'s alone.
- The masker must stay linear in the length: a test masks long made-up texts and measures the processor's time.
- A line of the sub-agent types that can't be read makes the whole list unknown until it is written whole again: it fails towards isolating.
- Some names of tools of older agent versions were never recorded; they keep old conversations readable.
- An entry the contract's writer refuses goes out without the field that is wrong, or as an `event` in its place (`passing.ts`). In `derive.ts` it stays as it was.

## Not done

- Codex's calls to MCP servers and background commands: `known: false`.
- An agent program with a folder of its own that is none of the accounts' has no last step here.
- On a Mac no folder of an isolated session is read, since what was really opened can't be asked of the system.
