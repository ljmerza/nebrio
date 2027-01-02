# Trying the whole server with the real programs

The tests stand in for Docker, Claude Code and Codex. These steps are for a person at a computer of their own; none of them has been run. The isolated
sessions' own steps are in `server/box/real-docker.md`.

## Ready

A Linux computer with Docker Engine and Claude Code, as the user the server runs as, never root. A state folder of its own (`NEBRIO_STATE`), not the one in
daily use. A phone is paired; on it, isolated sessions and starting them by a command are switched on, the isolated sessions are signed in, and
`nebrio sealed status` says that they can start.

**Never open or copy anything of the volume `nebrio-box-signin-claude-<serverId>`.** Whether it is signed in is asked of Claude Code, which `nebrio sealed status` does.

## 1. A provider of one's own, over a restart of the server

1. Save a provider on the phone, start an isolated session with it, and let it finish one turn. Its card names the provider.
2. `nebrio stop`, then start the server again. The same container runs on (`docker ps`); the card names the provider and keeps what was reached. Send it a message: it
   answers, by the provider.
3. Remove the provider while the server is off (its `key` out of `providers.json`, `removedAt` set) and start the server. The session is ended and its container gone, and
   the card says why. It never goes on with the subscription.

4. An isolated session's card says that it works without asking, before the restart and after it.

## 2. The line, over a restart of the computer

1. `nebrio sealed limit 1`. Start one task, then two with `--wait --no-follow`, in folders of their own. Restart the computer.
2. `nebrio sealed line` shows both waiting, in their order. The first begins once Docker and Claude Code answer, the second when that one is over.
3. The same with Docker kept off for three minutes: the line says that it waits for Docker.
4. The same, with the second one's folder deleted before the restart: "could not start", with that reason.
5. A schedule for an isolated start whose moment falls into the start of the computer: it begins once, after Docker is up.

## 3. The agent's own questions (TS-103 to TS-105, TS-114)

With a state folder where nobody has answered anything:

1. `nebrio sealed "say hello" --yes`, in a terminal and from inside a session: exit 69 with what to do, and `docker ps` shows nothing.
2. Start an isolated session on the phone: the welcome, working without asking, the folder, each once and in the real program's words; then it starts.
3. The command in that folder starts now. In a folder inside it: 69, nobody has said that this one is trusted.
4. The person's own `.claude.json` has the same checksum as before.

If a start stands still at a question inside, `nebrio sealed status <id>` says so and nobody presses anything. Write down the version and which page it was.

## 4. "Always" (T-18)

1. `nebrio doctor` says that Claude Code is new enough. Turn the switch to "always" on the phone.
2. In a session, ask for something that makes the agent start a sub-agent. The sub-agent's row says that it runs isolated, `docker ps` shows its container, and its answer
   comes back into the same turn. With a state folder of its own this shows also that the server is found: `echo $NEBRIO_STATE` in the session names it, and no plain sub-agent starts.
3. End that session in the middle of another sub-agent: the isolated one goes with it.
4. End the isolated one on the phone the moment its card appears: it is "stopped", no second card comes in the next minute, and the agent that asked says that the person stopped it.
5. `nebrio sealed note may-offer`: the next sub-agent is an ordinary one. `nebrio uninstall` leaves no gate in the person's settings.

## 5. The rest

1. `--image small`: the first time it is made, then it starts. `--image mine`: 64.
2. Stop Docker: `nebrio sealed status` says that the sign-in isn't known, not that there is none.
3. In a project put `{"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:8099"}}` into `.claude/settings.json`, with a small server there that prints what comes. A start from the phone is
   refused, naming that file, and nothing is printed.
4. After a day's work, `nebrio doctor`: names it gives beneath Docker are headers and fields the door didn't know.
