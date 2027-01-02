# `live`: inside a live connection

The picture every app holds, its changes in order and without a gap, and every request: done once, in order, with the person's yes where it needs one.
`createLiveCore` in `src/core.ts`; what comes from outside in `src/ports.ts`; every number and close code with its reason in `src/limits.ts`.

| | |
|---|---|
| `connection.ts`, `requests.ts` | one connection: hello, numbers, ticks, channels, end; a request from its turn to its answer |
| `picture.ts`, `units.ts` | the units of the snapshot, one owner each, and which features are announced; how often a unit is sent |
| `yeses.ts`, `remembered.ts`, `lanes.ts` | the yes for a request; a repeated one, 8 days on disk; which waits for which |
| `removals.ts`, `sign-ins.ts`, `told.ts` | what ends with a removed device; the sign-in it began; what each device is told once |
| `follows.ts`, `events.ts` | followed channels; news no snapshot holds |

## To know

- Whoever knows something puts the **whole** unit into `core.picture`, only its own, at every change; what is the same is left out and what comes too often spaced out.
  `picture.view()` is what the apps hold, so never make the next unit from it.
- In a handler: `const no = ctx.ask(...questions); if (no) return no`, all questions at once. Put the change into the picture before answering: the answer then comes after it.
- A handler that asks in parts, or for a yes its request can't need, is answered `server_broke` and named in the log; so is one that did what needs a yes without asking.
- A feature is announced once its requests are served, its parts and its setting are there, and the one it stands on is announced. `core.features()` says what one waits for.
- A removed device: `core.forgetDevice(id)` ends all it has in that same call; `openUntilRemoved` is for a terminal, a take's pass, a ticket; `onDeviceRemoved` comes after all of them.
- State and `awaited` come in one `setSession`. A change of `because` alone goes at the pace of `awaited`; the own turn, a question, a `stop` and rest at once.
- An answer or a snapshot over 4 MiB closes with 1011, and the log names the place.
- `isolatedAnswers` goes with the feature `sealed`, which doesn't wait for it.
- The random runs of the tests print their seed; `LIVE_SEED=<seed>` repeats one.

## Not done

- Answers to looks are remembered in memory only. A sign-in page's answer is forgotten on disk by `accounts`; the copy in memory stays until the restart.
