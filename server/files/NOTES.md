# `files`: files in and out, what an agent changed, and the work of a session's copy

`createFilesAndWeb` (`src/piece.ts`). Numbers in `values.ts`, sentences in `words.ts` and `work/says.ts`, what others give in `ports.ts`.

| | |
|---|---|
| `judge.ts`, `names.ts` | whether a device may see a path, asked by everything here that opens one, and the names that are kept shut; how a path is judged: DESIGN §6.5 |
| `look-into.ts`, `sign-ins.ts` | whether one yes may cover a folder an agent looks in; where sign-ins of other programs lie |
| `files.ts`, `view.ts`, `tickets.ts`, `download.ts`, `uploads.ts`, `folders.ts`, `allowed.ts` | files and folders; the yes for a folder beside the projects |
| `web.ts` | web links, on the second HTTPS port |
| `thread.ts` | what every thread of this part does: one job at a time |
| `changes/` | what an agent changed: a reader of git's files of its own, in threads; runs nothing, writes nothing; `stake.ts`: what could be lost for good |
| `work/`, `sealed/` | a session's copy: made, compared, brought, pushed, deleted; the requests about it |

## To know
- `names.ts` has LISTS 1 and 2 and what gitleaks' rules add (its rule stands at the top). It is only added to, never taken from.
- On a Mac `~/Library` counts as a folder under a dot does. A folder under a dot is asked about only where a session works in it.
- Addresses of repositories are read in one place, `work/address.ts`: for a push, a pull request and what is said to be at stake. (`folders.ts` only names a repository on a card and takes any address git does.)
- `web.open` never opens a port of any Nebrio on this computer: all rows that `setup` may choose, not only its own (`program/src/port-row.ts`).
- A WebSocket let through a web link is looked after every `LINKS.webLookMs`: it ends with its link and with its device's pairing.
- While a copy is being brought, pushed or deleted, nothing else may touch it. If the server dies in the middle, its next start undoes or finishes what is half done.
- Where a copy lies is asked by session (`copyLiesWith`) and never made from its id: after `/clear` it is in the first session's folder.
- What can't go into a push (a link out, a repository inside, a name git keeps, a file over 512 MB or one that can't be read) is `closed` and named with the
  question; `files` and `closed` never share a path, or the server's own check refuses the answer.
- An unsound `.gitmodules` never goes along, out of a commit neither; the rest does.
- A push needs its proposal, shown to the same device within 10 minutes. One that was cut off is looked for at the place, never sent or opened twice.
- `bringing.json` has the contract's fields alone; a name that is no UTF-8 stands there with each odd byte as a lone surrogate.
- A record without a list, or one that can't be read: every file is marked.
- `gh` and `glab` get `HOME`, `PATH` and the ssh agent's socket: a sign-in kept only in a desktop keyring may not be found, and "sign in first" is said then.
- `test/work/real-git*.test.ts` skip themselves where `/usr/bin/git` can't be run. Until they have run once, the formats are checked by the tests' own reader.
