# `box`: an isolated session's container and its watched way out

`halves.ts` has the only calls between this part and `isolated`. Numbers in `values.ts`, sentences in `words.ts`. No test needs Docker; `real-docker.md` has the tries with it.

| | |
|---|---|
| `start.ts`, `watch.ts`, `end.ts`, `again.ts` | a start; what is looked after; the end and its look; what an earlier run of the server left |
| `endcheck.ts`, `look.ts`, `left.ts` | what the end sets aside; what it says; what it couldn't deal with, until the person has |
| `raw.ts`, `opened.ts`, `rights.ts` | names as bytes; opening without following a link; rights lent for the look, written down first and given back |
| `own-count.ts`, `door/counter.ts`, `door/count.sh`, `door/count.py` | how much a session wrote, counted in a container beside it when it is asked |
| `room.ts`, `room-watch.ts` | the sizes, the free room, and what follows from both |
| `memory.ts`, `own-memory.ts` | the computer's memory and a container's; what Nebrio's own parts take |
| `door/`, `image/` | the door and its rules; what lies in the images (Python and shell, standard library alone) |
| `box*.ts`, `codex-box.ts`, `session-volumes.ts` | the volume with the one sign-in, containers for signing in, a session's own volume |
| `mirror.ts`, `codex-copy.ts` | the conversation where the readers find it |
| `first-questions.ts`, `isolated-answers.ts` | what the agent asks at its first start, and the person's answers |

## To know

- The ports inside and the browser's user stand in several files at once, since the image has no TypeScript: `values.ts` (`INNER_PORTS`, with the reason), `home.ts`, `door/door.ts`, `door/registries.ts`,
  `door/containers.ts`, and in `image/` `porch.py`, `porch.sh`, `said.py`, `web.py`, `pages.py`, `web-settings.json`, `Dockerfile.browser`. Change them together. A session that is running then was made with the
  numbers of before: at the server's next start it doesn't pass the check, so it is ended with that said, and picking it up again gives it a container of today. A changed image builds itself anew.
- Every session goes through the door, one with the whole internet too: the container's network has none, and a short one looks from inside before the first word.
- What a start is to be is on disk before anything of it is made. A start cut off is one session or begins once more, never two.
- Volumes, containers and images carry the server's id in their names or in the label `nebrio.server`. What has another's, or none, isn't touched: several users may share one Docker.
- Where the server itself runs in a container there is none of this (`can.sealed`, `why: container`), and Docker isn't even looked for.
- The sign-in's volume is never opened or copied. Whether it is signed in is asked of the agent.
- Codex's conversation is copied out of the session's volume once Codex has named it; nothing else is.
- `sealed/.runs/<id>/` gone or unreadable: the session is ended as broken, and its look says that not everything was looked at.
- Whatever isn't plain ASCII in a name a session gave is shown as its number, so that no letter passes for another.
- Each step of the end stands alone (`endcheck.ts`): what throws is one thing `left`, by its place, and never the end of the rest. A new step has to go
  through the same way.
- A name that isn't UTF-8 carries each such byte as U+DC80 to U+DCFF (`raw.ts`). Never hand such a path to `fs` as it is: `at(path)`. Shown it is `⟨U+DCFF⟩`.
- What an end set aside but couldn't write down (a full disk) lies in `sealed/<id>/` and is found by the next server (`foundInStore`).
- The counter (`<container>-count`) runs as root with two rights, `DAC_READ_SEARCH` and `SYS_PTRACE`, a read-only disk, no network. It is in the session's process namespace, so
  that it finds files that were deleted while open, and ends with it. It is a waiting shell until the server asks. One that gives no sign for 30 s ends the session as "couldn't be counted"; another counter is tried once before.
- A sign-in file that was emptied leaves `sign-in-emptied` in the runs folder until the next sign-in, so that the refusal says so.
- Docker that doesn't answer is `machine.away`, and ends nothing: the isolation look asks the kernel about the processes it knew, the count waits,
  the free room and the own files on this computer are still held. After a start of the server a run is given up as gone only when a Docker that answers has said so.
- A second image made by another recipe is made again as soon as one is wanted.
- Where the agent goes and how it signs in is said in `leads-away.ts` alone, whole, at every start. A new variable of an agent's goes into `terminals/src/elsewhere.ts` and, if it is
  Claude Code's, into `NOTHING` there. Never write Claude Code's managed settings (TS-106).

- `start.ts` asks for the reach (`reachesNow`) before it makes any container: nothing else may make one for a session (`program/test/every-way.test.ts`).
- `ssl` is shut out of `porch.py` on purpose: it never opens TLS, and without it the program is 1.4 MB smaller.
- The container with a session's network is its **porch** (`porch.py`, `porch.sh`); a berth is something else, the process that keeps a terminal.
- The person is told at 75 and at 90 % of a session's room.

## Not done

- `door/endings.txt` is written by hand, not the whole public suffix list, and Google Cloud's ranges are missing. A missing one costs a warning, not a wall.
- A browser beside less reach is refused; `browserWhenShut` lifts that for the try. Codex held to a list of places is refused; without the internet it reaches its maker's names, unread.
- Between two counts what is written isn't held, only the computer's room is (looked at every second when it gets short). Folders moved
  about while it counts can be missed in that count. A deleted file that is only mapped into memory, or on its way over a socket, isn't seen:
  what leaves the disk and no count explains makes one more count while the session stands still.
- The look at the end doesn't follow links.
