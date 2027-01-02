# `sessions`: which sessions there are, what each is doing, who started it

Finds every session of both agents on this computer, decides in one place what each does, and keeps the live core's picture of them whole. It starts no agent and changes nothing
of theirs. `Watcher` (`src/watcher.ts`) is what the others talk to.

| | |
|---|---|
| `watch/` | the four things watched: processes, folders, jobs, terminals |
| `carriers.ts`, `table.ts`, `dossier.ts` | which process, terminal or job carries which session |
| `decide.ts` | the one place that says what a session's own turn does |
| `awaited.ts`, `waiting.ts`, `below.ts`, `alike.ts` | what it waits for: what counts, and where that is gathered from |
| `summary.ts`, `card.ts`, `board.ts`, `requests.ts` | the card, the board, the answers |
| `limits.ts`, `lists.ts`, `says.ts` | every number, list and sentence, once |

## To know

- What wins: an open ask, a menu on the held screen, whether a turn runs (a held terminal's screen decides that, elsewhere the newest word), a question in words, what it
  waits for until ten seconds after the last of that ended, then rest.
- News from hooks is only another word beside the files: doubled, turned round or lost, the end is the same (`test/player.test.ts`).
- A source that can't be read is "not known", never "none". What has ended stays ended; only `ended_unknown` gives way to a better word.
- State, numbers and list are made from one set, and published in one `setSession`.
- `part(id, …)` stands until that part gives another; null takes it away.
- A name comes from the person, the title, the command's task, then the first words.
- A command is taken for gone only by a look that began after it was heard of.
- A session an agent started inside another is none of the person's, as long as a shell stands between them.
- Command files and skills of a project are read, links in it aren't followed (`commands.ts`).
- Processes are looked at every 2 seconds, folders every 5. Whoever has just started a session says so with `hear`, or it isn't on the list until then.
- "This one doesn't count" is kept in memory: after a start of the server the thing counts again.
- A card the contract's writer refuses goes out without the part that is wrong (`passing.ts`), and an isolated session is never shown as anything else for it. `leftOut` hears of it once for each part.
  What the other parts of the server get (`Known`) stays whole: a stop at a limit counts for them whether a phone can be told it or not.

## Not done

- Which of Copilot's words open no session (`COPILOT_NO_SESSION`). For Codex, `cantSee` always names all three.
- A program that ended while the server was away stands nowhere: nobody saw it.
