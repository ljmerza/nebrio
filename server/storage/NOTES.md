# `storage`: everything on disk

One call opens everything, `openServerStorage()` in `src/index.ts`, and a server makes it once. Which files there are, where, with which rights and in which shape, stands in `src/files.ts`; those with rules of their own
are in `src/stores/`; every time and count is in `src/limits.ts`.

## To know

- Everything is written beside, flushed, renamed, and the folder flushed (`state-folder.ts`). A change resolves only once it is on disk, else it rejects with a
  `StorageError`. What is read is frozen. `update(fn)`: `fn` is not async.
- A file that can't be read or put aside is `blocked`: never written over, every change refused. A damaged sealed one is copied aside and replaced in one step, since a
  missing file can mean more than a narrow one.
- A new file gets one entry in `FILES` and one in `test/cases.ts`: `files.test.ts` and `power.test.ts` go over that table.
- A change that changes nothing isn't written. What has to stand there although it is the default takes `settings.store.rewrite()`.
- Values can hold words this version doesn't know: act only on known ones.
- Only when it says true may anything begin: `continuations.claim`, `sealedLine.starting`, `upkeep.begin`, `turnedCalls.use`.
- `wasLetOut` `false` is no leave: after a loss of the file nobody is known.
- `noticeSays(n)` is the sentence devices get; `noticeWords(n)` the same with the file's place, for the computer alone.
- `storage.idle()` is the last call before the server stops. There is no timer here: a script's words wait for the next change, look or stop.
- A removed device's word ends for every reader at once, also while the disk refuses. What stays is what needed no yes, and what the same tap takes back.
- `test/memory-disk.ts` forgets what wasn't flushed, as Linux file systems may.

## Not done

A file system without folder flush, or with other rights (network shares), was never tried.
