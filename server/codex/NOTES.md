# `codex`: Codex's own server, and both agents' setup files

`CodexServer` (`src/codex/`) speaks to Codex's app-server: sessions, messages, asks, accounts, and Codex isolated. `createSetup` (`src/setup/`) changes the settings of Claude
Code and Codex, and signs in to MCP servers. This part answers no request itself. Numbers in `numbers.ts`, both sides' types in `ports.ts`.

## To know

- No wait of Codex's is documented, nor its largest frame: each in `numbers.ts` is ours, from the app's own waits and from a slow computer with 1 GB of memory.
- `version.ts` has the oldest Codex driven (0.164.0) with the reason.
- A sub-agent ends by the first word that says so, and only new work brings it back. Those that seem to run are asked about at each end of a turn and every minute.
- Codex gets this server's environment without the names of ours: with a berth's key a script could announce work under another session.
- Nothing an isolated Codex says of a place is taken for one on this computer.
- **The judge (`upkeep`) is asked for every change and undo**, on what would really stand in the file; without one nothing can be written.
- After an edit the new text is read again and has to mean what was meant. `.claude.json` is written for approvals only.
- A project's own settings file never counts as an approval, nor does `enableAllProjectMcpServers` for a start with nobody there.
- A file with a second name (hard link) is refused as a link.
- Before Codex reads a folder's settings it is looked at (`look` in the options): at a start, a copy, a pick-up, and at a joining that has to open the conversation anew. One that is
  still loaded has read them already, and is joined.

## Not done

- Codex's calls to MCP servers aren't told (`TELLS_TOOL_CALLS` is off), nor its background commands and what they start.
- A header or variable of a new MCP server stands in the arguments of Claude Code's own command for a moment, where the same user's programs can read it.
