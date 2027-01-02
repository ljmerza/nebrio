# What each side keeps on disk

Types for the server's files are in `ts/storage.ts`; the app's are the Kotlin types named below. Nothing here is ever
sent to a cloud, and neither side makes backups.

## 1. Rules for every file

- **Where.** The state folder is handed to the code by its host (the service unit or `nebrio` itself); no piece
  works out its own path. Paths below are relative to it.

- **Format.** JSON, UTF-8, one object per file with `format: 1` first. Larger collections are split per item (attachments,
  sealed sessions, activity years) so no single write rewrites everything.
- **Writing safely.** Write to `<name>.tmp-<random>` in the same folder, `fsync` it, `rename` over the old one, `fsync` the
  folder. A reader therefore sees the old file or the new one, never half. One writer per file inside the server process
  (writes to a file are queued).
- **Permissions.** The state folder is 0700; files holding anything private are 0600 and say so below. The server refuses
  to start if its state folder is writable by others.
- **Missing.** A missing file means "nothing of this yet", except where said.
- **Told.** What the owner is told of a file goes to every device as well, once each: `server_changed.notices` (PROTOCOL §3.3); kept in memory until the server stops, at most 10 in one event, the rest right behind. So for one set aside, one from a newer Nebrio, and one "changed outside Nebrio".
- **Damaged** (not JSON, wrong shape, or a higher `format` this version doesn't know). The file is renamed
  `<name>.damaged-<time>` (the newest three kept), the owner is told on the server's own screen/log in fixed words, and the
  server starts as if the file were missing, except `devices.json` (§2.3) and `providers.json` (§2.6). One with a higher `format` is told in words of its own ("written by a newer Nebrio"); its contents aren't touched, so the newer version can be given it back.
- **Reading tolerantly.** Unknown fields in a file are kept when the file is rewritten (read → update known fields → write
  the rest back), so a downgrade-then-upgrade loses nothing.

## 2. The server

### 2.1 Where
`$XDG_STATE_HOME/nebrio-host/` (usually `~/.local/state/nebrio-host/`) on Linux, `~/Library/Application Support/nebrio-host/state/` on macOS,
the same with `nebrio-host-beside` for a server that stands beside another (`setup --beside`, PROTOCOL §11.10); `/data/state/` in a container, beside the home and the projects and never above them: the whole state folder is closed to sessions, so nothing a session works in may lie in it (DESIGN §11.6). Inside: `identity/`, `devices.json`, `settings.json`, `remembered.json`, `kept-messages.json`, `sent-messages.json`, `redirects.json`,
`sessions-state.json`, `refused-calls.json`, `waiting.json`, `continuations.json`, `accounts.json`, `upkeep.json`, `providers.json`, `session-use.json`, `self-update.json`, `activity/`,
`setup-history/`, `attachments/`, `sealed/`, `app/`, `app-logs/`, `log/`, and what §2.8 and §2.9 list. The sockets, `admin.sock` (0600) among them, are in
`$XDG_RUNTIME_DIR/nebrio-host/` on Linux and `~/Library/Caches/nebrio-host/run/` on macOS, folders of 0700.

### 2.2 Identity and devices
| File | Holds | Kept | Written |
|---|---|---|---|
| `identity/server.key` (0600), `identity/server.crt` | the server's TLS key (EC P-256) and self-signed certificate, lasting 15 years | until replaced | at first start; 2 years before its end a successor is made (`next.key`/`next.crt`), so that every device hears of it in good time, and it takes over 30 days before the end |
| `identity/server-id` | the `serverId` | for good | at first start |
| `devices.json` (0600) | per device: its id; what a connection is judged by, the **SHA-256 of its public key** and the current certificate's fingerprint, serial and end (nothing that opens a connection); its app's mark and platform; what its person reads, name and model; when it was last connected, and paired | until removed | on pairing, each new certificate, rename, removal; daily for `lastConnectedAt`. One that hasn't connected within a day of being paired is taken out |
| `devices.json.prev` | the previous generation | one | before each write |

The code on display, which key used it, wrong-code counts and refusal notes are **memory only**: a restart
ends them. A pairing is written in one step or not at all, so no restart leaves half of one.

### 2.3 When `devices.json` is damaged or missing
- Damaged and `.prev` reads: use `.prev` (its devices may lack a certificate renewed since; they renew). Tell the owner.
- Damaged and no good `.prev`: the server keeps running but refuses every credentialed request with **503
  `server_broke`, `retry: "later"`**, never `device_unknown`, so no phone believes it was removed. The owner is told to
  repair or reset pairing on the computer.
- Missing with a `.prev` present: treated as damaged. Missing with neither: no devices (a fresh server).
- A higher `format` than known: refuse as damaged-without-`.prev` (never rewrite it downwards).

### 2.4 Settings
`settings.json` (0600): projects folder, `allowedFolders` (each folder with a yes: where it really is, since when, the device's name then; missing: none), self-update, way in
on/off and why it started off, address the owner stated, go on after sign-in, Codex in use, server debug log end; and
the guarded switches `sealed`, `sealedHomeNetwork`, `sealedCommand`, `sealedLimit`, `isolatedNote` (with what workflows do while it is `always`), `newestModel`, `isolatedInternet`,
`agentsNoInternet`, and `upkeep` (one switch for each program that is kept current, PROTOCOL §6.11), each with the device that turned it on or chose it. One `seal` (HMAC-SHA-256 under
`identity/settings.key`) stands over the guarded switches.

**What a seal is over**, in this file and in every other sealed one (§2.9): first the file's name and a line break, then the object as canonical JSON (keys by the alphabet, no blanks). Two things are left out: `seal`, and in `settings.json` the plain settings. What a later version adds is thereby under the seal, and no
file's seal fits another file.

- Missing → defaults (way in off until the owner turns it on; self-update on; no folder beside the projects
  open; go on after sign-in on; every guarded switch off, one isolated session at a time).
- Damaged → defaults, *with the way in off* until the owner turns it on.
- Seal missing or wrong, or the file damaged → every guarded switch is read as off or the narrower (one at a time, not
  `always`, no internet for what agents start), the file rewritten so, the owner told "changed outside Nebrio"
  (SAFETY NS-10). Turning one on again needs a device's yes as always.
- `isolatedInternet` missing in a good file (first installation, or a server that didn't know it wrote it) → off. After an update, and only where isolated sessions are on, every device is told once that they have no internet until it is turned on (the notice `internet_off`); at a first installation there was nothing before to miss, and the page of the switch says how it stands (PROTOCOL §11.19). `isolatedRoom`, the two sizes, is a plain setting: missing or not understood → 10 GB of disk, and memory by the computer's (DESIGN §10.34).
- `isolatedWorkflows` goes when `always` goes, and begins again at `ask`; the device kept beside `isolatedNote` is the one that said `always`, also after another changed only `workflows`.
- `identity/settings.key` (0600) is kept for good; missing → made anew, the seal then fails once. `identity/settings.mark`
  (0600) holds nothing but that `settings.json` was written once: with it, a missing `settings.json` is treated as a wrong
  seal, so taking the file away does not quietly open the internet again.

### 2.5 Remembered answers
`remembered.json`: per device and request id: the request's type and SHA-256 of its fields, when answered, and the
outcome (`ok` or `refused`). Entries older than 8 days are dropped on each write. Written **before** the answer is
sent, so a restart between doing and answering still recognises the repeat. A repeat whose fields differ from the
remembered hash is refused `invalid` (an app bug, never silently merged). Missing/damaged → empty: the risk is one
duplicate shortly after a crash, softened by `messageId` checks against the conversation for messages.

A message id taken is an entry of its own there: `type` `message.taken`, `requestId` the message's id, with the first answer. A look-up for a request passes these over. The answer that shows a
sign-in's page is in there too, for as long as the sign-in may stand: 15 minutes without progress; whoever keeps the sign-in has it taken out when that ends. This file is 0600 and no log. What is never put in it, answers that only look among them: PROTOCOL §4.2.

### 2.6 Everything else on the server
| File | Holds | Kept | Missing / damaged |
|---|---|---|---|
| `kept-messages.json` | messages waiting for a dialog or turn end, names waiting, later-messages sent | until sent or returned; sent records 7 days. One that is being typed has `onItsWay` beside it: written before its first key and before its Enter, and looked for by the server that finds it (PROTOCOL §6.3) | empty; damaged → set aside and the owner told. No words are lost: the sending device holds every kept message (`OutboxMessage.State.KeptByServer`) until it is in the chat, and puts it back in the box when it vanishes from the queue |
| `sent-messages.json` (0600) | of each message the server typed: a digest of its words and their length, never the words, with the message's id, where it came from and its files (`SentMessagesFile`) | 7 days | none: a message whose answer was lost in a crash may be shown twice, the second time without its files |
| `redirects.json` | session moves (clear, go back, move agent, copies) | 90 days | none: old ids answer `gone` |
| `sessions-state.json` | which conversations are open and in which run of the computer (so that the next run can tell which were cut off by a restart), those that were; what was taken off, which ends were reported, go-on switches, who started each session (`StartedBy`), moves to follow | open: 3 hours; cut off by a restart: 14 days, the newest 30; who started: 7 days after a session leaves the list (`leftAt`) | none: a restart may report a finish again once; `startedBy` absent (not known) |
| `refused-calls.json` | calls refused while nobody watched | per session 50; listed 7 days | none |
| `waiting.json` (0600) | what waits for the person: every open question whole, with its id, since when it waits and how its dialog is known again; and since when each session stands still for the person (`WaitingFile`) | until it is settled or its session is over; never by its age | none: a question that still stands in a terminal is shown again as one of that moment |
| `continuations.json` | arrangements to go on, with when each was acted on (`claimedAt`, so that one without a time can't go twice), and sign-in rounds | a day; the offer to go on 2 days; going round in circles 3 within 1 hour | none: **nothing continues by itself** (fails safe) |
| `accounts.json` | trouble per agent with since and occurrence | until the trouble ends | unknown standing until next read |
| `upkeep.json` | of each program kept current: the newest version known and when it was looked up, an update that waits or runs, the last 20 updates, a version given up on | until replaced; 20 updates of each | looked up anew; the history begins again, and nothing is updated by itself before the next look. An update found under way whose process is gone is judged by the version there is |
| `providers.json` (0600) | providers **with their keys**, which of the known services each is, tombstones | until removed | damaged → set aside, providers shown as none and sessions on them stopped with `provider_gone`; the owner is told; never guessed |
| `session-use.json` | last tokens/cost/fill per session | a week after last seen | not known (shown as such) |
| `activity/<year>.json` | per day of the server's calendar, what the report needs (PROTOCOL §6.10); lines counted | for good | that year is rebuilt from the agents' files that still exist and marked `partial`, which goes into `countedFrom` of the report |
| `setup-history/<agent>.json` (0600) | last 20 changes with the file before, its secrets covered (SAFETY NS-24): an undo takes them from the file as it is now | 20 | no undo offered; nor where one of the covered values has changed since |
| `self-update.json` | last update, in-flight update, failure, GitHub ETag | until replaced | in-flight unknown: the running version counts as good |
| `app/offer.json`, `app/nebrio-phone-<version>.apk`, `app/nebrio-phone-trial-<version>.apk` | the app on offer; the build to try goes before the released one (PROTOCOL, `app_offer_changed`) | until a newer one or the owner's | no offer |
| `attachments/<id>/meta.json`, `data` (0600) | uploaded files | 90 days (`UPLOADS.days`; the refusal carries it as `keptDays`); longer while a waiting message needs it | that attachment `expired` |
| `sealed/<sessionId>.json`, `sealed/<sessionId>/…` | isolated sessions: what §2.8 lists, and the set-aside files | until put back or the owner deletes | as §2.8 says; set-aside files still in the folder, listed from it |
| `app-logs/<deviceId>/…` (0600) | logs apps sent, stored as they came | the latest 10 of a device, for 14 days | nothing served from here, ever |
| `log/nebrio-host.log` | the server's own log (lengths not texts, DESIGN §6.6) | 10 MB, then put aside as `.1` to `.4`, the oldest dropped: at 1 to 2 MB on a busy day a trouble somebody mentions weeks later still has its beginning in it, and one that repeats itself without end can't fill the disk | — |
| `log/debug.log` | the server's debug log when on | until it switches off: 1 day | — |

### 2.7 Files the server reads or writes that belong to others
The agents' conversations (`~/.claude/projects/**.jsonl`, `~/.codex/sessions/**`) are read only; never written, moved or
deleted except the hidden look-ups' own files (AS-34). Settings files are written only by `setup.change`/`setup.undo`,
by text span, never through a link (AS-22, AS-23). `~/.claude.json` is read for MCP servers and approvals and written
only for approvals. Sign-in files are never read.
That holds without exception: not to tell accounts apart, not to keep one, not for isolated sessions. One function gives out paths in agents'
folders and refuses `.credentials.json` and `auth.json` by name (DESIGN §10.5). All of the above is meant for every account's folder, the usual one and
the added ones (`agent-folders/`, §2.9).
A repository's `.git` is written in one case: a new branch when a person brings an isolated session's work as one
(DESIGN §10.3).

Approving a project's MCP servers is written to the folder's `.claude/settings.local.json`, and to `~/.claude.json` where there is no such folder; both are read. A person's own MCP server is switched off for one folder by `disabledMcpServers` there. A change that took away a header a device
had given has no history entry with its value, so it can't be undone (`canUndo: false`). In an isolated session's new folder the server writes its `.claude.json` once, before the agent first runs, with the person's answers and nothing else (DESIGN §10.24).

### 2.8 More files

All in the state folder, written as §1 says; types in `ts/storage.ts`.

| File | Holds | Rights | Kept | Damaged or missing, and mended how |
|---|---|---|---|---|
| `schedules.json` | schedules with their revisions, those that take reach away whole among them, the yeses given for them (kind, device, when), the message each last put in a queue, up to when each was seen to (`doneUntil`), a run that was begun (`run`; its `messageId` is written right before the message is handed over or the session started: without one nothing was done yet), what exactly the yes was for (`facts`: they go when a yes of that schedule goes with its device, so the next start needs a yes again; a schedule that loses none keeps them), and `lastTickAt` | 0600 (it holds words) | until removed; ended ones 14 days | damaged → set aside as `schedules.json.damaged-<time>`, nothing runs, the owner is told on every device with how many were lost; never guessed. Missing → none. A run is written as begun before it acts, so a crash between can't send twice |
| `changes/<sessionId>/index.json`, `changes/<sessionId>/<n>` | the files as they were before the session first changed them, where `HEAD` was at its start | 0700 folder, 0600 files (they are copies of the owner's files) | while listed and 7 days after; at most 2 MB a file, 200 MB a session | damaged → that session's store is deleted; `session` comparisons answer `gone`; uncommitted and commits still work |
| `berths.json`, `berths/<id>.sock` | the terminals the server's berths keep | 0600; sockets 0600 in a folder 0700, both looked at before each connection (SAFETY NS-6) | while the berth lives | missing or damaged → the server lists the sockets and asks each berth; a socket without a berth is removed |
| `program.json` | the three ports of this server, in a row: apps, web links, hooks (`ProgramFile`); written by `nebrio setup` alone (PROTOCOL §11.10) | 0600 | for good | missing or damaged → the ports are read from what `setup` wrote elsewhere (the address in the hooks' settings, `installed.json`); if they can't be, the server starts on none and `doctor` says that `nebrio setup` mends it. Never another row by itself |
| `installed.json` | what `setup` put where (service, hooks, shell line, links, the program's folder), exactly | 0600 | for good | missing → `uninstall` and `doctor` look for each known thing by its marks and say what they couldn't be sure of; nothing else is removed |
| `release-notes/<of>.json` (`of`: `server` or `app`) | release notes last fetched | 0644 | until replaced | missing → fetched again; `release.notes` says `unavailable` if it can't |

The shell line itself is in the owner's `~/.bashrc` and `~/.zshrc`, between the two marks of DESIGN §9.2.
`nebrio shell off` and `uninstall` remove exactly the text between the marks that `installed.json` recorded, and if it
was edited by hand they leave it and say so. The isolated session's image and container belong to Docker; the server
names them as DESIGN §10.1 says (`nebrio-box:<image>-<recipe>`), and removes old images it made, nothing else.

### 2.9 Isolated sessions, accounts, speech

All in the state folder too; types in `ts/storage.ts`.

| File | Holds | Rights | Kept | Damaged or missing, and mended how |
|---|---|---|---|---|
| `sealed-line.json` | the line: tasks, folders, who asked, state, and what else was agreed at the start (`more`), for those that take reach away too; what it waits for; with one from a device its request (`request`), so that a repeat finds the same one | 0600 (it holds words) | an entry until it began, was taken out, or a day after it couldn't start | damaged → set aside as `sealed-line.json.damaged-<time>`, the line is empty, the owner told how many were lost if that can be read; nothing is started from a guess |
| `turned-calls.json` | sub-agents that became isolated sessions (DESIGN §10.30): ticket, the call's own id, who asked, the task, the asked type and model, which go-between, how often it was sent back, the record and whether it was handed over; and the sub-agents a person let run on the computer | 0600 (it holds tasks) | a ticket nobody used: 15 minutes; one that was used: 7 days after its session's end (`endedAt`; without it the moment its record was made, unless that says `asks` or `still_runs`); at most 500, then no sub-agent is turned and the agent is told so; one let out: as long as the asking session | written before the agent hears of its ticket. Missing or damaged → set aside as `turned-calls.json.damaged-<time>`: no old ticket is good (`ticket_lapsed`), what runs is followed by nobody and ends after 5 minutes unless a person takes it, its record is `not_known`, and more work for any sub-agent is asked |
| `awaited.json` | what sessions set going, as far as it must outlive the server (DESIGN §10.31): announced work with its process and last word; agent programs seen below a session; what the person said doesn't count, for its like in a project (said of one thing alone it is in memory only, §3) | 0600 (it holds words) | announced: 50 running and 50 ended of a session, an ended one for a day; programs: with their process; the person's words: 200, the one not met for longest goes first | missing → nothing is announced and everything counts: scripts hear `not_found`, and the person says it again. Damaged → set aside as `awaited.json.damaged-<time>`, the same |
| `sealed/<sessionId>.json` | what an isolated session was allowed (network, write and read folders), what it set aside, `endsAt`, the end look, the task of a command-started one; the copy, the project's list as it was, when it was told of the end, what it left, the patch's SHA-256, questions answered alone; `less` (what one that reaches less was given, written before it is made and never changed) and `tried`; `signIn`, `image`, `providerId`, `keptWith`, `answersDigest`; `finish`, `browser`, `preset`, `mayReach`, `reached`, `overBecause`, with `broke` the sentence for it (`endedSays`), `pushPlaceThen`; how much disk it may take when that isn't the setting (`disk`), what its folders held before it began (`before`), what it had written at the last count (`written`), up to which mark it was told (`roomToldAt`); the names of the project's settings held off (`heldOff`); what the end look could do nothing about (`left`: id `left-…`, folder, name within it, why, how, sentence, when, and when somebody said it is dealt with), which outlives the look, also when the session runs again | 0600 | until put back or the owner deletes | a missing look reads as not looked (never as nothing found). The list missing for one on a copy → read as `unreadable`: every file is marked. `network` `less` without a readable `less`, `less.network` `places` without a readable `mayReach`, or `providerId` missing on one with `key_outside` → never started again (`not_shut`); it can be read and taken off. `reached` missing or damaged → `complete: false`. `finish` missing → ten minutes. `pushPlaceThen` missing → `changedSince` is true. `endedSays` missing beside `broke` → told as when the server was gone (`server_lost`). `before` missing for one that works in a folder of the person's → all that lies there counts, up to a new sum at the next start, and the card says "not counted yet". `left` damaged → looked for anew at the next look |
| `less-reach/<sessionId>/agent/` | the conversation of an isolated session, in `projects/` for Claude Code and `sessions/` for Codex, mounted into its own folder; written by what ran inside, read as TS-115 says | 0700 | as long as other conversations are; deleted only with the session's record | damaged → what can be read is shown; it isn't started again |
| `less-reach/<sessionId>/door/` | the door's socket | 0700 | while it runs; emptied at every start | missing → the session reaches nothing |
| `sealed/<sessionId>.patch` | work not committed when it ended | 0600 | 7 days, or until deleted; at most 200 MB | its SHA-256 differs → `gone`, and told on every device as `changed_outside`; nothing is put back; the copy may still have it |
| `copies/<sessionId>/` | the copy of the repository; `before/` and `bringing.json` while its work is brought | 0700 | 7 days after the end, or until deleted; 2 GB each, 20 GB in all, but with `isolated_room` the size and the kept room of DESIGN §10.33 instead (then the oldest ended one that was brought goes first, and one never brought only after its 7 days: a new copy is refused `too_large`) | damaged → `sealed.work.read` is `incomplete` or `gone`. `bringing.json` there at a start → the old files are put back first |
| `agent-folders/index.json` | the accounts: ids, names, what each shares, main, in use, removed ones; that the isolated sessions are signed in to and when the person approved it; which folder is a key's for Anthropic, and which provider new sessions start on, where it isn't an account (PROTOCOL §11.21): ids only. Not whose they are | 0600, folder 0700; sealed with the key `identity/settings.key` | for good | missing → only the usual folder; folders that are there are listed anew as "Added 1", "Added 2"…. Damaged or wrongly sealed → set aside as `agent-folders/index.json.damaged-<time>`, the same, the usual one in use, the owner told "changed outside Nebrio" |
| `agent-folders/<agent>/<accountId>/` | an added account: the agent's own configuration folder. The server put in what is shared (DESIGN §10.5) and opens conversations, settings, instructions and skills there; never what the agent signs in with | 0700; the files are the agent's | for good, also when the account is removed and with `uninstall --forget-everything`, which name it: the person's conversations are in it | the agent's own matter; gone → the account is `not_known` and says so. Wider rights → set right, the owner told |
| one volume for each agent (Docker's, not in the state folder), named `nebrio-box-signin-<agent>-<serverId>` for the folder an agent's isolated sessions share, so that two servers with one container program never share it, and `nebrio-box-home-<session>` for the one of each | the one file with the isolated sessions' own sign-in, the agent's; nothing else | Docker's; no path of it is known to the server | until "Sign out of the isolated sessions" or `uninstall` | gone or spoiled → `sealedStatus.signIn` `missing`, the person signs in again. The server never opens it, also not to mend it |
| one volume for each isolated session (Docker's) | the agent's own folder of one isolated session: all it keeps but the sign-in and the conversation | Docker's | as long as `sealed/<sessionId>.json`, also after an end for want of room or memory, so that it can go on; one without a record is deleted at a start | gone → the session can be read; resumed, it begins with a new folder and the same conversation |
| `isolated-answers.json` | the person's answers for each agent: question, the SHA-256 of its words, the look chosen, when and on which device; beside them the folders trusted. Sealed with the key `identity/settings.key` | 0600 | until taken back, the words change or the device is removed | missing → nothing answered: no isolated session starts before the person has. Damaged or wrongly sealed → set aside as `isolated-answers.json.damaged-<time>`, the same, the owner told "changed outside Nebrio" |
| `session-providers.json` | which provider a session runs with: ids only | 0600 | with the session | missing → the subscription is **not** taken for granted: a session whose record names a provider keeps it, any other is "not known" until it is started again |
| `setup-notes.json` | what `nebrio setup` left behind and which links the older commands had | 0600 | for good | missing → nothing can be put back by it |
| `sealed/.commands.json` | which sessions a command started, for whom, until when, how they ended; the newest 50 ended | 0600 | as long as they are among those | missing → made anew from what runs; how earlier ones ended isn't known |
| `sealed/image.json`, `sealed/image.small.json`, `sealed/image.browser.json` | each image built: its id, the sum of its recipe, when | 0600 | until built anew | missing → built once more |
| `sealed/.runs/<sessionId>/` | what a running one needs outside its container: its sockets, the settings mounted into it, how far its conversation was copied | 0700 | goes with the end; without a session that runs it is deleted at a start | missing while it runs → the session ends `broke` |
| `copies/looked.json`, `copies/<sessionId>/about.json` | when the copies were last looked at by the day; when a copy ended | 0600 | for good; with the copy | missing → the look is due; the end isn't known |
| `outgoing/<sessionId>/asked.json` | written for every push: the address pushed to, a sum of the request and which tool was to open a pull request (`none`: a push alone), beside `pushing.json` | 0600 | with the folder | missing → as `pushing.json` when it can't be read |
| `speech/own.json`, `speech/files/` | the server's own recogniser | 0644; folder 0755 | until taken away | a file whose size or SHA-256 differs, looked at before each start of the recogniser → it isn't started, `failed` `wrong_file`, offered anew |
| `speech/part/` | what is being fetched | 0600 | until checked | deleted at every start and when stopped |
| `isolated-choices.json` | presets, lists, the most minutes for agents, days for old copies, each with who set it; sealed with the key `identity/settings.key` | 0600 | for good | missing → as the program begins: the two lists, nothing for agents, 240 minutes, no copy by itself. Damaged or wrongly sealed → set aside as `isolated-choices.json.damaged-<time>`, the same but 30 minutes for agents, the owner told "changed outside Nebrio" |
| `copies/<sessionId>/` with `isolated_kept` | as above | 0700 | until deleted, by the owner or by their setting (DESIGN §10.18); a new copy is refused where it would touch the room the computer keeps (DESIGN §10.33; without `isolated_room`: 20 GB in all) | as above; what can't be compared is `cannot_tell` and stays |
| `outgoing/<sessionId>/` | the repository the server makes for one push, and `pushing.json`: where to, branch, commit, how far | 0700, 0600 (it holds the work and the text) | until the push is answered; at a start it is looked at, then deleted | `pushing.json` there at a start → the place is asked whether the branch is there; unreadable → `not_pushed`, "can't be told", and the folder deleted |
| `packages/index.json`, `packages/<algorithm>/<sum>` | which packages are kept, when last used; the files | 0600, 0400; folders 0700 | 10 GB, least recently used first; until emptied | a file whose sum differs → deleted, fetched again. The index damaged → made anew from the files. Unfinished ones (`packages/part/`) deleted at every start |
| `packages/views/<sessionId>/` | links to the packages one session's lock file names | 0500 | while it runs; what no container has is deleted at a start | missing → made anew before the session starts again |
| `older-program.json` | what was taken out of the older Nebrio's places, whole, and sessions left behind | 0600 | for good | missing → nothing can be put back by it; nothing else changes |

The gate of DESIGN §10.30 is written into the person's settings of Claude Code by text span, like the other hooks (`installed.json` has it, so `uninstall` and `nebrio sealed note …` take out exactly that), only while `always` is on. It is looked at before any yes is asked for: a file that is a link, can't be read as settings, can't be written or changed meanwhile is left as it is, and `always` isn't turned on (`machine_cannot`, naming the file).

Sound and words spoken are in none of these, nor in any log, nor in a temporary file.

In the project itself, the person's own: `.nebrio/protected`, only ever read.

### 2.10 Said more exactly

- **Never written by the server, anywhere:** a file in which an agent keeps what its maker or an organisation decided (SAFETY TS-106).
- `.damaged-<time>`: the newest three of each are kept. A damaged `sealed/<sessionId>.json` is made anew from what lies in `sealed/<sessionId>/`; where it came from is then not known, so nothing of it can be put back by pressing.
- `sealed/<sessionId>.json` keeps every file set aside; the card shows the newest 200.
- `copies/<sessionId>/copy/` is the copy; beside it `before/`, `bringing.json`, `brought.json` and `before-<word>/` (old files that couldn't be put back). Only `copy/` is ever mounted. After `/clear` it stays in the folder of the first id: the record of the new one says whose (`keptWith`), and whoever wants the copy asks the piece of the isolated sessions where it lies.
- In the store of changes a file with `size: 0` and no contents wasn't there; one with a size and no contents wasn't copied.
- A pairing while `devices.json` is damaged isn't lost: PROTOCOL §1.3. Connections that were open stay.
- Ports are kept by the host of the server (`program.json`, §2.8), not in `settings.json`.

## 3. Memory only, on purpose
Server: pairing display and code hash, wrong codes per source, refusal-note throttle, live connections, confirmation
tokens, web links, sign-in pages, followed chats, ask announcements' timers. App: the typed key and
sign-in code (as `CharArray`, zeroed after sending), the pairing code, a pairing attempt.

Server, also memory only: changes follows per connection, the last view sent per follow, tool-server sign-in
attempts (their codes and verifiers), the sealed state last asked of Docker, the agent note's text (read from the program
at start). App, also memory only: the headers, environment values and secret plugin options typed into a form, as
`CharArray`/strings dropped after sending (SAFETY NS-24).

Server, also memory only: places being taken, the last work read of each copy, speech passes
and takes with their sound and words, the state of speech, the doors of sessions without internet and what passes through them
(never logged; the log has times, sizes and why something was refused). App, also memory only: a take's sound and words until it is
finished (then the words are a draft like any other), the results of the listeners' test, a patch's ticket.

Server, also memory only: each session's word for its door where an API key of the person's own is put on, connections open through it (a request the door judges is held in memory until it is sent on or refused, at most 32 MB, never logged), when a session was done, proposals shown for a push, what
`git`, `gh` and `glab` printed (masked before anything of it is said or logged; the log has the place, the branch and how it ended). App, also memory only: the title and text of a push until it is sent (kept over a rotation as other drafts are).

Server, also memory only: whose each account is and how it stands, as the agent answered; the sign-in under way with its page; passes for its terminal. What that
terminal shows or is typed there isn't kept even here: it goes through. App, also memory only: that terminal's screen, gone when it is closed (not in a screenshot of recent apps, as the pairing code).

Server, also memory only: the calls to MCP servers that run (made anew from the conversations after a start), whose turn it is at the maker's sign-in, the names of headers and fields the door didn't know. App, also memory only: the list of running calls while its sheet is open.

Server, also memory only: the rest of what sessions wait for (made anew from the conversations and the processes after a start), "doesn't count" and "counts after all" said of one thing alone (after a start it counts as anything does), whether a session was at work before the start, and the key of each berth for `nebrio work` (`NEBRIO_SESSION_KEY`; the berth has it too and gives it back to a server that started anew). App, also memory only: the open list of it.

Server, also memory only: who follows an isolated session in place of a sub-agent, since when nobody does, and the types of sub-agents each session listed with their tools (read from its conversation, never kept). After a start of the server the 5 minutes without a follower begin anew.

Server, also memory only: what was last counted of each running isolated session and what was free then, when it is counted next, how much memory is free and what each takes (`RoomWatch`, `MemoryNow` in `ts/server-model.ts`; read anew after a start), and which are held still: after a start they are found held and judged again.
App, also memory only: whether the page of connections or of what waits was opened for one server alone. Come back to after the app ended, it shows all again.

**`NEBRIO_STATE`** names the state folder where it isn't the usual one. Every agent, job and held shell the server starts outside a container gets it, and the gate's command has it as `--state`, so that a hook or `nebrio` in there finds this server and no other; what runs isolated never gets it. With the usual folder it isn't set.

## 4. The apps

On Android everything is in the app's private storage (`noBackupFilesDir` and an encrypted database); `allowBackup` is off
and data-extraction rules exclude everything, so nothing goes to cloud backups or device transfers (CS-36). From Android 12 on `allowBackup` alone doesn't stop a device transfer: `dataExtractionRules` must exclude everything for both, files lie in `noBackupFilesDir`, and one list in the core (`KeptOutOfBackups`) names every file the app writes. The desktop uses
the user's application-data folder (0700) and the OS keychain.

What the phone app finds at its first start without its own mark isn't its own: it is deleted unread (DESIGN §10.11).

### 4.1 Per server
| What | Type | Kept | Missing/damaged |
|---|---|---|---|
| The server record: names, `serverId`, machine kind, pins (and successor), direct addresses, paired address, device id, device certificate, order in the list, `unpairedAt`, `disconnectedAt` (the person chose to disconnect; it stays so until they connect again) | `ServerRecord` | until forgotten | the server isn't listed; pairing again is needed |
| Device key, one for all servers | phone: AndroidKeyStore alias, never readable; desktop: the keychain (or a file only the owner can read where there is none, with a warning) | until the last server is forgotten | the device can't prove itself: pair again |
| Last picture (snapshot units) | the wire types | until replaced | shown as not known until connected |
| Outbox | `OutboxMessage` with `requestId`, `messageId`, order, attachments' local copies | until answered; a message the server keeps, until it is in the chat or returned; one that waited too long to go unasked (DESIGN §4.6), until the person sends it or takes it back | **written before sending**; damaged → set aside and the person is told words may be missing |
| Drafts and the new-session sheet being described | classes of the app's own | while Android remembers the app, also if it had to end it; a restart of the phone clears them. What was sent is in the outbox and safe | empty |
| Last choices of the new-session sheet | `LastStart` (never a permission mode) | until forgotten | defaults |
| Chat caches | entries per conversation with cursor | the latest 40 conversations, 180 entries of each, for 30 days | re-fetched |
| Pending answers | `PendingAnswer` (server key, ask id, digest) | until answered or settled, at the longest 8 days | dropped (never retried blindly) |
| Saved prompts, command memory | `SavedPrompt`, `CommandMemory` | until removed | none. The app brings no prompts of its own: one press sends what stands there to an agent, in the person's name and out of their usage, so it has to be words they chose. While there are none, their place says what it is for |
| Words written in a notification that didn't go (`moved_on`, no connection) | `OutboxMessage` as any message, marked to go back to the box | until the person has seen them in the session's box | **written before sending**, as the outbox |
| What each notification showed (ask digest, `lastReadableAt`) | `PendingAnswer` (grown in memory of the notification) | until the notification goes | the action does nothing; the app opens |

Forgetting a server deletes all of the above for it, and sends `server.forget_me` (retried when it reappears within 30
days).

### 4.2 Announcements and dismissals
`Announced` (per server: ask ids announced, finishes announced by session and turn, trouble occurrences, app offer
version, battery warnings, update failure) — so nothing is announced twice, even across restarts; entries for gone things
are dropped after 7 days. `Dismissals` (home notices by `dismissKey`) kept: a dismissed notice stands as one line under "Dismissed" at the foot of the list, and a press brings it back. It is itself again when its button is another one, when it turns from a notice into a warning, or when its notification is opened; its entry goes with the matter, or after 7 days once no notice is left that it belongs to.

### 4.3 The device's own
| What | Type | Kept |
|---|---|---|
| Whether lists show what hangs under a session, sessions against it, folds | `HangingPrefs` | until changed; an entry with its session or server |
| The font of words | `WordFont` | until changed; missing or an unknown word → Plus Jakarta Sans |
| Notifications posted, with the digest each showed | `Arrival` | until the notification goes; never in a backup |
| Who listens; what holding Send does | `SpeechPrefs` | until changed; missing → holding Send speaks |
| Desktop: window and pane widths, terminal text size, "no tray" said | `WindowLayout`, `TerminalPrefs`, `TrayPrefs` | until changed; damaged → the first layout |
| Desktop: what was said once (an older app is still there, keys lie in a file) | `desktop/told.json` in the app's folder, 0600 | for good; damaged or missing → said again |
| Desktop: the running app's socket for links | in the user's runtime folder, 0600, peer checked | while the app runs |
| Installation id, key alias | `Installation` | for good (a reinstall makes a new one) |
| In `home.json`: which of the server's notices were shown, when each thing on Home was first met, for each session at rest the `startedAt` of the last turn told of, and whose sub-agent stands in the third pane (`paneOf`: server and session, as `PaneContent.Helper` has the sub-agent's id alone) | the app's own | notices: until the server is forgotten; the rest with its session or card; damaged → a notice may be shown again |
| Home arrangement, narrowing, swipe actions, notification preferences, viewer preferences | `HomeArrangement`, `Narrowing`, `SwipeAction`, `NotificationPrefs`, `ViewerPrefs` | until changed |
| Connection log | `ConnectionLogEntry` | the latest entries: 340; the person can clear it |
| Debug log | `DebugLogNow` (+ log file) | ends by itself: 1 day (`endsAt` survives restarts); file deleted when sent or after 7 days |
| Crash records | `CrashRecord` | the latest 3, for 30 days |
| Widget picture | `WidgetPicture` | replaced each update; shown dimmed when stale: 10 minutes |
| Downloads | `Download` (partial file + ETag) | 7 days; partial files deleted when restarted, never joined |
| App update in progress | `AppUpdate` | until installed or failed; the file deleted after |
| Last screen | `LastScreen`, the connection log and what waits with the server they were opened for; written each time it changes (at most once a second), not only when the app is left: a computer that is switched off tells nobody | an hour |
| Back state, arrivals | `BackState`, `Arrival` | process lifetime (an `Arrival` id is checked against the issued set) |
