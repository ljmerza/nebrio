# `asks`: the agents' questions, and the person's messages

Brings a question to the person and the answer back, and messages to the agent: Claude Code by its hooks and its terminal, Codex by its server's part.
`createDesk` (`src/desk.ts`) joins it all; numbers in `numbers.ts`, what is needed in `ports.ts`.

| | |
|---|---|
| `asks.ts`, `ask-build.ts`, `resolve.ts` | the open asks, one settlement each; which session a request means |
| `hooks/` | the hooks' address, what each hook means, the forms of an answer, the gate of "always" (`gate.ts`) |
| `screen.ts`, `own-screens.ts`, `typing.ts` | pressing on dialogs and menus |
| `messages.ts`, `stop.ts`, `tool-call-stop.ts` | messages, kept ones, stopping |
| `rules.ts`, `refused.ts`, `chat-asks.ts` | the rules in force; refused calls; asks in the chat |

## To know

- An answer goes by the digest of what was shown. The hooks' key goes in the header `Authorization: Bearer`, which logs and lists of processes don't keep; the address only names the event, and the gate shares its event with a hook of our own, so it has `/gate` behind it. The settings hold the key, so they go into a file of the owner's, never a command line.
- A message while a menu is up is `kept` and goes by itself once the menu has gone. Keys that went in without anybody seeing what came of them count as sent.
- Whether words are typed, queued or wait is asked of the session's own turn (`ownTurnRuns`, `ownTurnOver`).
- "The rest of the session" is in memory: a clear, a pick-up, another permission mode and a restart of the server end it.
- A gate that fails, or can't read its call, denies; every other hook then says nothing.
- A sub-agent that can't be told yet is refused once for each thing it asks for, with "Ask again for exactly the same and it goes through"; the same again (tool and input, another call) goes through, whatever came between. A repeat that Claude Code sends of the same call stays refused.
- "Look in this folder" (`looksIn`) covers one folder with what lies beneath, for the main agent and sub-agents. Never home or above, no closed place, no secret name; `Grep` counts the names beneath it, and with more than 20,000, or half a second, it asks all the same.
- While a device's answer is on its way, what the agent does (a sub-agent starts at the key, before the dialog was seen to go) settles nothing: it is
  remembered, and the end of the way says whose answer it was.
- A device may answer the gate's question before the terminal shows it: the dialog is waited for, 3 s.
- Claude Code never says which sub-agent a call became: a start is taken for the oldest waiting call of its type, and the ticket corrects that.
- If one entry of the list at a stop has no id, the list counts as none: a short one would end what still runs.
- A process the list still names may have just ended (`processRuns`): a message then picks the session up and isn't typed into nothing.
- Files of a message above 12 are refused where the request is read (`codec`); nothing here cuts them.
- A permission rule is looked at by its first 4,000 characters.

## Not done

- `session.rules` doesn't see rules agreed to at the terminal, managed settings from the network, nor Codex's `rules/*.rules`.
- After a restart the asks held by hook are forgotten; dialogs still on a screen become asks again.
- On a Mac the user of a hook's caller can't be told, and the key alone decides.
