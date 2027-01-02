# Coverage: every example and every need, and what gives its outcome

What Nebrio was asked to do, in rows. First the examples: `C-n` about the connection and the app's shell, `V-n` about
conversations, `A-n` about accounts and usage. Then the numbered needs, in the order in which they came: `N-`, then `T-`; `G-` about
GitHub's Copilot, `R-` about the release. Tests are named by these rows. Message names are PROTOCOL.md headings (the samples in `fixtures/` carry the same
names); app facts are Kotlin types under `kotlin/nebrio/model`; server facts are in `ts/server-model.ts` and `ts/storage.ts`.

## Connection and the app's shell

| ID | Example (short) | Messages and facts that give the outcome |
|---|---|---|
| C-1 | Scan, paired at once, then notifications asked. | `PairingLink` from QR → `GET /v1/hello` to every address at once (`http.hello.answer`) → `http.pair.request`/`http.pair.answer`, on a connection opened with the device's key → `/v1/live` `hello` → `snapshot`. App `PairingAttempt.Stage` drives the screen; then Android’s notification permission is asked (from Android 13). |
| C-2 | A code that has run out: show a new one, no retry. | `http.refusal~code-spent` (`code_spent`, the same for expired and used); `PairingFailure.CodeSpent.canRetrySameLink = false`. |
| C-3 | Tablet scans an already-used code. | Same refusal `code_spent`; server `PairingDisplay.usedAt` set atomically; the phone's `DeviceRecord` untouched. |
| C-4 | Link in the middle of a chat message. | App `PairingLink` finder scans pasted text for the pairing page's `https://…` link or `nebrio://join#…`. |
| C-5 | Shopping list pasted. | No link found → `PairingFailure.NotAPairingLink` with the how-to sentence. |
| C-6 | Web page opens a link with many addresses; back out. | `PairingLink.From.Outside` → `OutsideLinkQuestion` (name; addresses shown: the first 4; `moreAddresses` for the rest); nothing sent until agreed; `ServerRecord` list unchanged. |
| C-7 | A press just as the question appears. | `OutsideLinkQuestion.armedAt` (button inactive ~600 ms; obscured touches filtered). |
| C-8 | Impostor "attic-box" link. | Pin in link `proof=` ≠ attic-box's pins → new `ServerRecord` (DESIGN §5.1); attic-box's live connection and `OutboxMessage` untouched. |
| C-9 | A laptop guesses codes until it is shut out. | `http.refusal` `too_many_codes` with `retryAfterSeconds`; server `WrongCodes` per source; the phone's source is fine. |
| C-10 | App too new for the server. | `http.hello.answer.speaks` lacks 1 → `PairingFailure.VersionsApart(update = Server)` before `pair` is sent; a restart clears `PairingDisplay` (memory only). |
| C-11 | Cancel while trying; server wakes later. | The app discarded `PairingAttempt` and never sends its code later. If the code had gone out already, the entry it made has no user and is taken off the list after a day (PROTOCOL §2.2). |
| C-12 | VPN then Wi-Fi: becomes direct; no jump. | App route choice (DESIGN §5.2) opens the direct way in the background and switches; `ServerView.route`; chat follow resumes with `chat.follow` cursor (`chat.follow.answer~catch-up`, no reload). |
| C-13 | Laptop asleep: reconnecting, offline "may be asleep", when it tries next; wake → connected. | `Reachability.Reconnecting` then `Offline` with its `OfflineReason` (DESIGN §5.3) and `nextTryAt` (3 seconds after the drop, then each time it has lasted twice as long, at last every 5 minutes, each up to 2 seconds later at random), worded "may be asleep" by `ServerFacts.can.maySleep`; retry schedule PROTOCOL §9. |
| C-14 | Old address now a printer. | TLS pin mismatch on that address → the offline reason for it (DESIGN §5.3); nothing after the handshake; new `server_changed.addresses` or other route used. |
| C-15 | Server stopped, computer on. | TCP refused (RST) → the offline reason for it (DESIGN §5.3). |
| C-16 | No signal. | Android reports no network → `Offline` with the reason for it (DESIGN §5.3), `nextTryAt = null`: no countdown. |
| C-17 | Silent death in a pocket. | `tick`: 40 seconds; silence: 90 seconds → reconnect; `snapshot` brings `asks` → notification. |
| C-18 | Answered at the desktop while away. | Fresh `snapshot` lacks the ask (or `ask_settled` arrives) → notification cancelled (`Announced`). |
| C-19 | The device certificate runs out. | Renewal before its end (60 days; lifetime 180 days) (`POST /v1/certificate`, empty, on a connection opened with the last certificate → `http.certificate.answer`); if already out, `http.refusal~certificate` (`certificate_needed`), then the same: the key still says who it is; no UI. |
| C-20 | A phone is removed at the computer while it shows a terminal. | Server closes `/v1/live` with the close code for a removed device, and terminal channels; app sets `Reachability.Unpaired` → "no longer paired". |
| C-21 | Disconnect from the permanent notification. | `Reachability.DisconnectedByPerson`, kept on disk (STORAGE §4.1): it stays until the person connects again, through opening the app, a restart and an update. |
| C-22 | Session on vestry-mac needs her while attic-box shown. | `ask_settled`/`session_changed` on vestry-mac's own connection; the top control counts asks in the other servers’ pictures (`ServerView.picture`); notification carries `Arrival.server = vestry-mac` key → `ask.answer` on that connection. |
| C-23 | Forgot vestry-mac; Allow on an old notification. | `Arrival.server` key no longer in the servers list → dropped (CS-61). |
| C-24 | All computers in one list, attic-box out of reach. | `ServerView.live = false` → sessions faded with `ServerPicture` tag; swipe actions disabled; the new-session sheet lists live servers only. |
| C-25 | Back from a vestry-mac session goes to combined view. | `HomeArrangement.scope = Scope.AllServers(lastChosen, visiting)`: leaving the visit clears `visiting`; leaving the combined view goes to `lastChosen`. |
| C-26 | Session deleted since. | `session.lookup` → `session.lookup.answer~gone`. |
| C-27 | Share some pictures, pick session, leave. | `Arrival.Share` → server/session chooser → the files in the message box (local, not uploaded until send); nothing sent. |
| C-28 | Android kills the app mid-description. | what the sheet holds is in the saved state (STORAGE §4.1). |
| C-29 | Another app shares Nebrio's own file. | Share receiver refuses own provider URIs (CS-30). |
| C-30 | Environment file locked; sample opens. | `files.list.answer` entry `access.open=false` `why: kept_shut`; `files.open.answer~secret-file`; `.env.example` open. |
| C-31 | Link to SSH folder; capitals. | Server judges `realpath` case-insensitively → `files.open.answer~private-place`. |
| C-32 | A log too big to view; an image too big to download. | `files.open.answer~too-big-to-view` (`download` offered; view limit 32 MB); a file over the download limit (2 GB) → `files.open.answer~too-big`, and `too_large` with `size` and `limit` before any byte. |
| C-33 | Large download resumed; rebuilt → restart. | `GET /v1/files/content` with `Range` + `If-Range: <ETag>`; changed ETag → 200 and the whole file; `Download` keeps the ETag. |
| C-34 | Screenshot in scratch folder; key named `.png`. | `files.view_private` (ticket, view only) → `files.view_private.answer~not-a-picture` for the key. |
| C-35 | A folder outside the projects gets its yes; the tablet can open it at once. | `folders.allow` with `allow_folder` → `settings_changed` to all devices; the server's judge reads the list at every look. |
| C-36 | Search "ferry timetable"; what a command printed isn't found. | `search.history` answers names first (`search.history.answer` `hits`); conversation hits carry the words around; `incomplete: true` gives the note. Search reads only the person's and the reply's texts (`SearchHit.byPerson`); what commands printed isn't indexed. |
| C-37 | A newer app is offered. | `snapshot.appOffer` / `app_offer_changed`; `UpdateOffer`; `Announced.appVersionsOffered`; one notice per new version. |
| C-38 | Download stops partway. | `AppUpdate.Stage.Failed` with the reason (PROTOCOL §6.10); Range retry; installed app untouched. |
| C-39 | Friend's server offers an app signed by the friend. | Android refuses; the app's reason for it (PROTOCOL §6.10) with the explanation. |
| C-40 | Server self-updates with two sessions working. | Close with the code for a restarting server; sessions live in the server's berths; `server_update_changed~went-in` (`last`: from, to, at); `server_changed.startedAt`. |
| C-41 | The new version doesn't start; back to the old one. | Server `SelfUpdateFile.inFlight` health check → put back; `server_update_changed~failed` (`reason`, `nextTryAt`), and `server_update_changed~gave-up` when it is not tried again; `Announced` keys per state. |
| C-42 | Server in a container. | `ServerUpdate.switch` byFlag `available: false`, `why: container` with words (`server_update_changed`); isolated sessions `why: container` (`server_changed~in-a-container`). |
| C-43 | Debug log ends by itself across a restart. | `DebugLogNow.endsAt` (1 day) stored; checked at start and on every write. |
| C-44 | Sent log contains no project name or typed sentence. | `POST /v1/app-logs` → `http.app_log.answer` (`storedAs`); debug log holds no free text (CS-57). |
| C-45 | Desktop starts with keychain locked. | `KeychainTrouble.Locked` in `ServerView.keychain` → `Reachability.WaitingForKeychain`; nothing about pairing. |

Further situations of this part that no example names:

| ID | Example (short) | Messages and facts that give the outcome |
|---|---|---|
| C-46 | Reinstall pairs twice. | New installation → new key and new mark (`appMark`) → new `DeviceRecord`; `devices_changed` lists both. Pairing again with the same key keeps the record; the same installation with another key (its store lost the first) has its record replaced (`http.pair.answer~replaced`). |
| C-47 | Copy the connection log. | `ConnectionLogEntry` (host, port, fixed words), entries kept: 340; no secrets, pins or paths. |
| C-48 | Notification A then B; back goes Home. | An `Arrival` from a notification replaces the back stack with Home → session (navigation rule; nothing older is kept). |
| C-49 | Folder with more files than are listed. | `files.list.answer` `entries` (1,000 entries), `total`, `cut: true`. |
| C-50 | An attachment past its time. | `files.open.answer~not-kept` (`keptDays`; attachments kept: 90 days). |

## Conversations

| ID | Example (short) | Messages and facts that give the outcome |
|---|---|---|
| V-1 | Two sessions named alike. | `SessionSummary.place` (project name / folder) shown with the title. |
| V-2 | Sub-agents still reading; finished once. | `SessionSummary.state` stays `under_way` while `helpers` active (`HelperActivity`); `session_changed` to `at_rest` once all end; app announces on that change only. |
| V-3 | Development server left running. | Since T-19.4: at work (`set_going`) until the person says once that it doesn't count, or for 8 hours; then at rest, outcome `done`, once, "1 command still runs" (`session_changed~at-rest-still-runs`). DESIGN §10.31. |
| V-4 | Turn ends with a question. | `SessionState` `asks_you`, `by: question_in_words`, with `question` (masked, cut) shown on the card. |
| V-5 | Working, waiting for an answer, working: only the work is counted. | `turn_end.seconds` counts only working time; `SessionSummary.turn.waitedSeconds` while it runs. |
| V-6 | Access token in latest words. | `SessionSummary.lastWords` is `ShortText` masked at the server (`covered: true`). |
| V-7 | One of two computers lost. | `Reachability` per server; sessions dimmed; other server's asks still answerable. |
| V-8 | Widget out of touch for a while. | `WidgetPicture.takenAt` too old (10 minutes) → dimmed, age shown, open only. |
| V-9 | Allowed at the keyboard almost at once. | `Ask.announceAt` (at once; with somebody at the keys of the session's own terminal, once those have been still for 45 seconds); `ask_settled` (`by: computer`) before → no sound. |
| V-10 | Phone allow vs terminal refuse; terminal first. | `ask.answer` → `ask.answer.answer~already-settled` (`settled.by: computer, outcome: refused`). |
| V-11 | A command longer than a card shows. | `Ask.short` (`cut: true`) on card/notification; chat holds `Ask.Tool.action` whole; desktop: `whole=false` → only refuse/open. |
| V-12 | Bidi character. | `Ask.cleaned = true` → desktop card and allow-many refuse to offer allow; server `ask.allow_many` → `not_eligible`. |
| V-13 | Claude Code left unanswered for long. | Still the same open `Ask`, `silence: waits` (`session_changed`); `ask.answer` accepted on any day after. From another server `Ask.leftStack` (`session_changed~another-server-claude`). |
| V-14 | Codex left unanswered for long. | The same as V-13. From another server a refusal after 3 hours: `session_changed~another-server-codex`, `ask_settled~silence` (`by: silence, outcome: refused`); `SessionStop` says why (PROTOCOL §6.10), `session.go_on` offered. |
| V-15 | Allow several; one settled meanwhile. | `ask.allow_many` → `ask.allow_many.answer` (`allowed: 2`, `settled: [...]`). |
| V-16 | Menu closed as she taps. | `menu.choose` with `showingId` → `menu.choose.answer~menu-changed`. |
| V-17 | No to trusting a folder. | `session.start` refused `needs_trust`; the answer "no" → nothing started; the sheet keeps words and folder. |
| V-18 | Misleading link. | App link dialog (SAFETY VS-28) shows the URL host emphasised. |
| V-19 | Reading up while a reply arrives. | `chat_update.appends` added below; app `ChatCopy` keeps the anchor `order`; jump-to-end button. |
| V-20 | Owner of background command crashed. | `BackgroundCommand.state = cant_tell`; not counted in `background`, nor in `awaited`. |
| V-21 | "Also update the changelog" in a lift; restart; sent in order. | App `OutboxMessage` persisted with `messageId` and order; on reconnect `message.send` in order; server sequences after earlier messages. |
| V-22 | Drop just after arrival; resend. | Same `requestId`/`messageId` → `repeat: true` answer; one chat entry. |
| V-23 | "yes" twice on purpose. | Two different `messageId`s → two messages. |
| V-24 | Message while a dialog shows. | `message.send.answer` `delivered: kept`; `QueuedMessage` in `session_changed.queue`; sent after `ask_settled`. |
| V-25 | Kept message held while rewording. | `queue.hold` (`QueuedMessage.heldBy`), released by `queue.change`/`queue.release`; later messages wait behind. |
| V-26 | Half-typed words at the keyboard. | `message.send.answer~terminal-words` (refused `terminal_has_words` with `terminalWords`); `message.send.request~replace-terminal-words` to proceed. |
| V-27 | Send while the last photo uploads. | `message.send` refused `busy` (upload incomplete) and retried; or attachments referenced by `uploadId` wait; one message with four. |
| V-28 | Uploaded file cleaned before sending. | `message.send.answer~missing-file` (`missing` names it). |
| V-29 | Holding Send, set to speaking, with words in the box. | `SpeechPrefs.holdSend` = speak (kotlin `device`), app only; `speech.pass` → the speech channel → `Take` put beside what the box holds; dropping it gives the box back as it was (DESIGN §10.6); no `message.send`. SAFETY TS-122. |
| V-30 | Holding Send, set to sending later; the message can't wait. | App only: where `message.send` with `later` isn't possible (no feature `later`, or the server is out of reach and the message names something not kept) a line says so; nothing is sent, nothing listens (DESIGN §10.6). SAFETY TS-122. |
| V-31 | A limit lifts while the phone is off; it goes on. | `WhatNext` says it will, and when (PROTOCOL §6.10); server `ContinuationRecord`; chat `event` entry that the limit lifted and it started again (LISTS 19.3); nothing sent in the person's name. |
| V-32 | Computer slept long past the moment. | Server notices it woke too late (8 hours) → `WhatNext` `ready` (`session_changed~stopped-slept-through`; PROTOCOL §6.10), and `session.go_on` `now` is offered. |
| V-33 | Rename twice while ask open. | `session.rename` → `PendingName` (last wins); applied after ask. |
| V-34 | Picked-up session asks. | `session.pick_up` restores `caution: ask` when it was `skip_asking` (`session.pick_up.answer`). An isolated session's card says `skip_asking` also after a restart of the server. |
| V-35 | Double-tap resume. | Same `requestId` → `session.pick_up.answer~repeat`. |
| V-36 | Folder deleted. | `session.pick_up.answer~folder-gone`; chat still via `chat.page`. |
| V-37 | Go back far; second phone opens an old notification. | `session.go_back.preview` (`filesKeepChanges`), `session.go_back` → words back in the message box; redirect makes `session.lookup.answer~listed` with `moved`. |
| V-38 | Clear on phone; tablet writes. | Redirect old → new: for 2 minutes the message goes to the new one and the tablet follows; later `message.send.answer~moved` (`moved` → new session id). |
| V-39 | Sealed session leaves a hook. | `SetAsideFile` list in session; `sealed.put_back` (+ confirmation `put_back_sealed_file`). |
| V-40 | Server restarts with work going. | Close with the code for a restarting server, sessions in the server's berths; `snapshot` shows them at work; no stale failures; `KeptMessagesFile` kept on disk. |
| V-41 | App newer, server can't change queued messages. | `ServerFacts.features` lacks `edit_queued` → app hides the choice. |
| V-42 | Unknown chat line kind. | `chat_update~unknown-entry` → `ChatEntry.Unrecognised` shown as nothing / a quiet line. |

## Accounts and usage

| ID | Example (short) | Messages and facts that give the outcome |
|---|---|---|
| A-1 | A limit is reached with several working. | `agent_changed` (`standing.stopped`, the kind of trouble PROTOCOL §6.10, `until`); each `session_changed.wall` + `WhatNext` (PROTOCOL §6.10); one card (`HomeNotice`). |
| A-2 | Limit lifts without signal. | App counts to `until` with `ClockOffset`; meter reads empty (`AllowanceWindow.resetsAt` passed); on reconnect `snapshot` with the chat's event "The limit reset, and it continued" (LISTS 19.3). |
| A-3 | End corrected slightly. | `agent_changed` with new `until`; `Announced` key per stop, not per time → no alert. |
| A-4 | Call off the going on twice. | `session.go_on` `leave_it`, twice → same `whatNext` both times (no error); at reset `WhatNext` says it is the person's turn (PROTOCOL §6.10). |
| A-5 | Half sentence in terminal at reset. | Server reads the box → `WhatNext` `ready`, whose sentence names the line (`session_changed~stopped-words-typed`); offer tap. |
| A-6 | Server asleep at the time. | `WhatNext` `ready` after 8 hours (PROTOCOL §6.10). |
| A-7 | Continued and stopped again and again. | `ContinuationRecord.continuedAt` (3 within 1 hour) → `WhatNext` `ready` (`session_changed~stopped-going-round`). |
| A-8 | A limit that ends far off. | `Wall.until` far → `WhatNext` `if_arranged` (`session_changed~stopped-week-too-far`); app offers providers (`session.move_provider`). |
| A-9 | Only Opus out. | `AccountStanding.fine` with `modelsOut` (`ModelOut`); only Opus sessions get `Wall`; offers `session.set_model`. |
| A-10 | Paid extra usage took over. | `agent_changed~paid-extra` (PROTOCOL §6.10), no `Wall`; calm card. |
| A-11 | Sign-in revoked on Marlow; signed in later. | `agent_changed~signed-out` and `session_changed~stopped-sign-in`; one notification; `signin.start` … `signin.code` (`taken`) → `signin_changed~done`; continuations staggered (`ContinuationRecord`). |
| A-12 | Person wrote meanwhile. | Server sees a newer person message → skips continuation. |
| A-13 | Sign-in lost again soon. | `ContinuationRecord.signInRounds` → `WhatNext` `something_first`, `sign_in` (PROTOCOL §6.10). |
| A-19 | Sign-in has a stated end. | `AgentOnServer.signInEnds`; app `HomeNotice`, calm and later a warning (14 days before, and as a warning from 3 days before); `Dismissals`. |
| A-20 | A second account added; the first untouched. | `accounts.add` → `accounts_changed~in-its-terminal` (the agent's own sign-in, in a folder of its own, its terminal opened as in PROTOCOL §8) → `accounts_changed`; the usual folder isn't touched; `session_changed~with-an-account` says which account a session runs on; new sessions change only by `accounts.use` (DESIGN §10.5; SAFETY TS-18). |
| A-21 | No short window on the plan. | `Allowance.short` absent → nothing shown. |
| A-22 | Marlow off for a while. | App keeps last `Allowance` with `ServerView.live = false`; window whose `resetsAt` has passed → empty. |
| A-23 | Use far ahead of an even spread. | `AllowanceWindow.usedPercent`, `resetsAt` and `lengthMinutes` (so the elapsed share is known); app compares with even spread; no run-out field. |
| A-24 | Overloaded for a while. | Chat `event` (retrying); no `agent_changed` trouble. |
| A-25 | New host, empty key. | `provider.save.request~no-key` + `provider.save.answer~new-host` (`invalid`, field key): nothing is changed, the key stays with the address it was given for and goes nowhere else (AS-2). |
| A-26 | Plain address on the internet. | `provider.save.answer~plain-address` (`forbidden`). |
| A-27 | Provider removed under sessions. | `provider.remove` → sessions' `session_changed~stopped-provider-gone`, `WhatNext` `something_first`, `provider` (PROTOCOL §6.10); never falls back. |
| A-33 | Paid model switch asks. | `session.set_model` → `needs_confirmation` `paid_model` (`ModelChoice.price`); free → direct. |
| A-34 | Haiku re-read warning; keep. | Server answers the switch menu "keep" → `session.set_model` refused `settled` (kept); terminal back at prompt. |
| A-35 | Accept; default unchanged. | `session.set_model` with `confirmed` → session only; `settings` default untouched. |
| A-36 | Model changed at the keyboard. | `session_changed.model` within seconds. |
| A-37 | Only Codex installed. | `AgentOnServer.readiness` `ready: false, why: not_installed` for Claude Code → left out of the form and home. |
| A-38 | Codex signed out. | `AgentOnServer.readiness` `ready: false` (`why: signed_out`) with `command` to copy; greyed in the sheet. |
| A-39 | Codex week used up. | `agent_changed` for codex only. |
| A-40 | Condensed: fill unknown. | `SessionUse.fill` absent. |
| A-41 | No known price. | `SessionUse.cost` absent. |
| A-42 | Report with Marlow off. | `activity.report` per server; app marks Marlow not counted. |
| A-43 | Old transcripts deleted. | `ActivityYearFile` keeps day totals. |
| A-44 | Concurrent editor save. | `setup.change` with `basedOn` → refused `settled`/`changed`; `setup_files_changed`. |
| A-45 | Undo would restore never-ask. | `setup.undo` → `forbidden`. |
| A-46 | Unknown new setting. | `SettingItem` by name, `risk: asks` → `needs_confirmation`. |
| A-47 | MCP token variable. | `EnvItem.value: hidden` cover `⟦hidden:N⟧`; unchanged cover → kept. |
| A-48 | Unapproved MCP server never started. | `commands.list`, `models.list`, `allowance.refresh` read-only paths (AS-20). |
| A-49 | Update started, connection lost. | `agent.update.start` → `AgentUpdateState` in `agent_changed`; on reconnecting the `snapshot` has it; `history[0]` says which version is there. |
| A-50 | Updater success, same version. | `AgentUpdateState.history[0].result: unchanged`. |
| A-51 | Broken skill file; second breaks next day. | `HealthReport.problems` count; `HomeNotice.dismissKey` includes the problem set. |
| A-52 | Battery runs low. | `server_changed.battery` (`Battery.reading`); app `Announced.batteryWarned`: `runsShort` from 30 % ("Getting low"), `runsOut` from 12 % ("About to run out"), each said once and anew only after the charge was above 45 %. |
| A-53 | Power loss with three open. | `SessionState` `at_rest`, `outcome: computer_went_down` in `snapshot`; written to → resumes; moved to history after a time (14 days). |
| A-54 | Unknown trouble kind. | `agent_changed~unknown-trouble` → `AccountHindrance.Other` with `says`; standing not fine; `account.check`. |
| A-55 | Older server lacks after-sign-in switch. | `ServerFacts.features` lacks `continue_after_signin` → "server needs updating". |

## The second list of needs

One row per numbered need, `N-<part>.<number>`. Where a need is met without a new message, the row says which existing
one carries it.

| ID | Need (short) | Messages and facts that give the outcome |
|---|---|---|
| N-1.1 | See what changed: the session's own changes, what isn't committed, what was committed; pictures; binaries; closed files only "changed". | `changes.follow` → `ChangesView` places with `whoChanged` (`certain` for file tools, not for commands), `uncommitted`, `commits` (`changes.follow.answer`, `~no-repository` for no repository, gone and closed folders); `changes.diff.answer~picture`, `~binary`, `~closed`; Kotlin `nebrio.model.changes`. |
| N-1.2 | A file's comparison, coloured with line numbers, one at a time; a long one cut and said. | `changes.diff` → `DiffView.text` hunks with `oldStart`/`newStart` (`changes.diff.answer`), `cut`/`totalLines` (`~cut`), `too_big` (`~too-big`), moved files (`~moved`), unchanged (`~unchanged`). |
| N-1.3 | Commits made while the session ran, each openable. | `ChangePlace.commits` (first line as `ShortText`); `changes.diff.request~commit` with `side: commit`. |
| N-1.4 | Branch, worktree, ahead/behind, uncommitted lines, start and agent time; the card shows the branch only when not main. | `RepoFacts` in `ChangePlace.repo` and `SessionSummary.repo` (`session_changed~owner-shell`, `~sealed-found`); `isMain`; `SessionSummary.startedAt`, `agentSeconds`. |
| N-1.5 | "Ask to commit" writes a message the person sees and can change; the server never commits. | App fills the box; `message.send` as ever; no request commits (SAFETY NS-28). |
| N-1.6 | Looking runs nothing, never writes the repository, gives up quickly and says what it left out. | DESIGN §9.1 reader; `Incomplete` (`changes_changed~incomplete`, `changes.follow.answer~unknown-extras`); SAFETY NS-1…NS-4. |
| N-1.7 | Follows on by itself while the page is open. | `changes_changed` (at most every 2 s, every 10 s while followed) until `changes.unfollow`; `wait_first` beyond 4 targets (`changes.follow.answer~wait-first`). |
| N-2.1 | `claude` typed in the owner's own terminal can be used from the phone. | Shell line + berth (DESIGN §9.2); the session is `place: own_terminal`, `control: types`, `startedBy: computer` (`session_changed~owner-shell`). |
| N-2.2 | The server's command offers the shell line once, bash and zsh, with fallbacks. | `nebrio setup` / `nebrio shell on|off|status` (PROTOCOL §10.7); marks and fallbacks in DESIGN §9.2; `cli.doctor` check `shell_line`. |
| N-2.3 | The terminal is as without it; closing it doesn't end the agent; a list to come back; size follows the last typer. | Berth passes bytes, size and signals through (DESIGN §9.2); `nebrio agents` and `nebrio attach`; size rule as PROTOCOL §8 (`terminal.resize` only on typing). |
| N-2.4 | Leaving gives the shell back with the agent's own exit code. | Berth client exits with the agent's code (DESIGN §9.2). |
| N-3.1 | A message again and again: daily, weekdays, days; server time zone; DST; waits; no doubling; failures said; stops after several. | `schedule.put` with `ScheduleWhen` `daily`/`weekdays`/`days` (`schedule.put.request`, `~daily`); `ServerFacts.timeZone` (`server_changed~time-zone`); `ScheduleState.due` (`schedules_changed`); `skipped_previous_waiting`; `failed`; `stopped`/`failures` (3); `QueuedMessage.scheduleId`. |
| N-3.2 | A new session later: limit lifts, time, repeating; all start fields; refused when set if it would need an answer; forbidden stays forbidden; missing files said. | `ScheduleWhat.start` (`schedule.put.request~start`, `~limit`); `schedule.put.answer~would-ask`, `~would-ask-confirmation`, `~needs-confirmation`, `~forbidden`; `stopped`/`files_gone`; `StartedBy.schedule`. |
| N-3.3 | One page of everything waiting to go, for one server and all. | `snapshot.schedules` and `schedules_changed`, in going order, beside kept `later` messages (`QueuedMessage.later`); the app merges servers. |
| N-3.4 | Missed times: sent late once if not too late (2 hours), else skipped; said. | `ScheduleRun.result` `sent_late` / `skipped_missed` (`schedules_changed`). |
| N-3.5 | Ends with its session or folder, says so; survives restarts; a limit on how often and on how many. | `ScheduleState.ended` `session_gone`/`folder_gone`; STORAGE §2.8 `schedules.json`; how often: once a day for one schedule; how many: 30 (`schedule.put.answer~too-many`); ended ones listed: 14 days. |
| N-4.1 | Skills on and off. | `setup.change` `skill_set`; Codex has one switch for all folders, and no `name_only` or `user_only` (PROTOCOL §10.4). |
| N-4.2 | Plugin options (secret write-only); install for the person or a project; marketplaces updated one or all. | `plugin_option` (secret masked); `plugin_install.scope` (`setup.change.request~plugin-install-project`); `marketplace_update` (`~marketplace-update`, `~marketplace-update-one`). |
| N-4.3 | MCP on/off for person, project, session with keep-for-new; sign in to the end from the phone; sign out; state; tools with read-only/destructive; prompts, resources, instructions; never start unapproved; add by form; forget approvals. | `tool_server_switch.scope` (`~tool-server-switch-local`); `session.tool_server.switch` (`~keep`); `toolserver.signin.start`/`finish`/`cancel` and `toolserver_signin_changed`; `tool_server_sign_out`; `ToolServerItem.signedIn`; `toolserver.details` (`answer`, `~not-known`, `~not-approved`); `tool_server_add` (`~tool-server-add-address`, `~tool-server-add-command`); `approvals_forget`. |
| N-4.4 | Codex as far as it has it, saying what it lacks before the person tries. | `SetupView.cannot` (`setup.read.answer~codex-cannot`); `toolserver.signin.start.answer~machine-cannot`. |
| N-4.5 | What each skill costs of a session's memory. | `SkillItem.contextTokens`. |
| N-5.1 | Writing back, up to three single-choice buttons, a plan's two answers and a permission from a notification. | PROTOCOL §10.5; `message.send.request~from-notification`; `ask.answer.request~notification-choice`, `~notification-plan`. |
| N-5.2 | Whatever lets the agent act (approving, accepting a plan, choosing, writing) needs the phone unlocked; denying and keeping on planning don't; only what was shown is answered; words never lost. | SAFETY NS-12, NS-13; digest as ever; `message.send.answer~moved-on` with the words returned to the box. |
| N-5.3 | CS-33 changed. | SAFETY CS-33; `ask.answer.answer~not-from-notification`. |
| N-6.1 | `setup` from unpacked to running and paired in one go; `doctor`, `uninstall`, `logs`. | PROTOCOL §10.7; `cli.doctor` (`~not-running`, `~unknown-check`). |
| N-6.2 | All work without the server; none asks with nobody there. | PROTOCOL §10.7 rules; `cli.doctor~not-running`; SAFETY NS-27. |
| N-6.3 | Going back to a computer without Nebrio: each thing installed is undone, what is left is named with its place; pairings and settings are lost only when told so, an agent's conversations never. | `nebrio uninstall [--forget-everything]` (PROTOCOL §10.7); `installed.json` (STORAGE §2.8); DESIGN §11.4. |
| N-6.4 | Logs followed as they are written, a device's sent ones too. | `nebrio logs --follow`, `--device` (PROTOCOL §10.7); `app-logs` (STORAGE §2.6). |
| N-6.5 | All work without the server; none asks when nobody is there to answer. | PROTOCOL §10.7; `cli.doctor~not-running`; SAFETY NS-27. |
| N-7.1 | Switch, local-network switch and status from the app; image progress; on needs a yes on a paired device; the command line can always turn off. | `settings.change.request~sealed` → `settings.change.answer~sealed-on` (`sealed_on`); `sealed_home_network`; `sealed.status` (`answer`, `~outdated`, `~failed`, `~too-old`, `~missing`, `~machine-cannot`); `sealed.image.build`; `sealed_status_changed`; `nebrio sealed off`. |
| N-7.2 | Folders it may read, and each with its own yes, write. | `session.start.request~sealed-write` → `session.start.answer~write-folder` (`sealed_write_folder`); `SessionSummary.sealed.writeFolders`; SAFETY NS-19. |
| N-7.3 | When it ends: what was looked at and found, or nothing, or incomplete never shown as nothing. | `SessionSummary.sealed.look` (`session_changed~sealed-found`, `~sealed-nothing-found`, `~sealed-look-incomplete`, `~sealed-by-command` while looking). |
| N-7.4 | Started by a command: task, folder, read folders, minutes, one at a time, off until a device's yes, follow/tell/answer/stop, internet not home network. | `settings.change.request~sealed-command` → `~sealed-command-on` (`sealed_command_on`); PROTOCOL §10.7 `nebrio sealed`; `cli.sealed.started`; `cli.sealed.line` (`~waiting`, `~question`, `~said`, `~ended`, `~ended-timed-out`); SAFETY NS-8, NS-9. |
| N-7.5 | Inside, nothing asks for tool permission whatever the settings; never-rules hold. | DESIGN §9.4. |
| N-7.6 | Every session says who started it. | `SessionSummary.startedBy` (`device`, `computer`, `session`, `schedule`; `session_changed~sealed-by-command`, `~unknown-started-by`). |
| N-7.7 | The agent note switch, off at first, on only from a device. | `isolated_note.set`; `ServerSettings.isolatedNote`; DESIGN §9.7; SAFETY NS-21. |
| N-8.1 | Its own notification for a message waiting on the person. | `QueuedMessage.heldBecause` `words_in_terminal`, `trust_question`, `may_have_arrived` (and `ask_open`); app notification channel "Message held back" (DESIGN §9.6). |
| N-8.2 | Attach several server files by browsing. | `files.list` with the app's multi-select; `attachments` hold `server_file`s, as many as a message takes (PROTOCOL §1.7). |
| N-8.3 | What's new, before updating. | `release.notes` (`request`, `~app`, `answer`, `~unavailable`). |

## The third list of needs

One row per numbered need, `T-<part>.<number>`; fixtures by name.

| ID | Need (short) | Messages and facts that give the outcome |
|---|---|---|
| T-1.1 | Several at once: 1, 3, 5, 10 or no limit; lowering ends nothing; two at the same moment. | `sealed.limit.set` (`sealed.limit.set.request~no-limit` → `sealed.limit.set.answer~needs-confirmation`, `sealed.limit.set.answer~invalid`); `ServerSettings.sealedLimit`; `sealed_line_changed~lowered`; `cli.refused~try-again`; SAFETY TS-1, TS-2. |
| T-1.2 | Waiting in a line when asked for: seen with its place, taken out, begins by itself, survives a restart. | `--wait`, `cli.sealed.queued`; `sealed_line_changed` (`sealed_line_changed~starting-and-failed`, `sealed_line_changed~could-not-start`); `sealed.line.remove`; STORAGE `sealed-line.json`; TS-2, TS-3. |
| T-1.3 | Told ten minutes before the end, one notification; uncommitted work kept as a patch, said, deleted. | `sealed.endToldAt` (`session_changed~ten-minutes-left`); `leftWork` (`session_changed~left-a-patch`, `session_changed~left-nothing`, `session_changed~left-in-folder`, `session_changed~left-not-kept`); `sealed.patch.open`. |
| T-1.4 | Read what one on a copy did, marked files first; bring it as changes or a branch after a question naming both folders; the real folder moved on or changed; the project's list as it was at the start. | `session.start.request~sealed-on-copy`; `sealed.work.read` (`sealed.work.read.answer~moved-on`, `sealed.work.read.answer~same-files`, `sealed.work.read.answer~cut-short`, `sealed.work.read.answer~nothing-changed`, `sealed.work.read.answer~busy`); `sealed.work.diff`; `sealed.work.bring` (`sealed.work.bring.answer~needs-confirmation`, `sealed.work.bring.answer~branch-with-marked`, `sealed.work.bring.answer~moved-on`, `sealed.work.bring.answer~same-files`); `sealed.work.discard`; `.nebrio/protected`; TS-7…TS-12. |
| T-1.5 | The agent program's own questions: known ones answered beforehand, an unknown one told; it waits for the person (T-22.1 wins over the two minutes). | A `menu` as any; `answeredAlone` (`session_changed~answered-alone`); from another server `TerminalMenu.answersItself` (`session_changed~another-server-own-question`); `cli.sealed.line~own-question`; DESIGN §10.2; the welcome, working without asking and trust only as the person answered (T-13.2, DESIGN §10.24); TS-13, TS-14. |
| T-1.6 | "Always": sub-agents become isolated sessions by themselves (part 18 says how), only from a paired device, never inside an isolated one. | `isolated_note.set` (`isolated_note.set.answer~needs-confirmation`, `isolated_note.set.answer~off`); `settings_changed~part-three`; PROTOCOL §11.3; TS-5, TS-6, T-18.1 to T-18.8. |
| T-1.7 | A finished one isn't listed or counted under its parent. | DESIGN §10.4 (`HangingLine` holds what works, needs the person or waits, and an ended one only above such a one). |
| T-2.1 | Sub-agents and isolated sessions at work under a card, at any depth, name and state, joined by a line, a tap opens. | `session_activity` sub-agents, `startedBy`, `sealed_line_changed`; Kotlin `HangingLine` (`says`, `opens`); DESIGN §10.4. |
| T-2.2 | A mark with the number folds them; a setting, and one session's menu against it. | Device only: `HangingPrefs.shownFor`, `folded`; DESIGN §10.4. |
| T-2.3 | A heading counts sessions a person started, folded or open. | Whoever stands on the first level is counted; `startedBy` decides that; DESIGN §10.4. |
| T-2.4 | Turn over but others still work: with the working ones. | `state` `working` `because: "isolated"` (`session_changed~isolated-still-work`), `helpers` as before, `set_going` for several kinds (T-19.1). |
| T-2.5 | A sub-agent's page opens at its newest message every time. | `chat.follow` of the sub-agent without a cursor; DESIGN §10.4. |
| T-2.6 | The board: what each did last, how long, how much used. | `session.board` (`session.board.answer~empty`, `session.board.answer~gone`). |
| T-3.1 | Several accounts under names for each agent; main, in use, how each stands. | `accounts_changed` (`accounts_changed~none`, `accounts_changed~not-known`), `accounts.add` (`accounts.add.answer~name-taken`, `accounts.add.answer~too-many`), `accounts.signin` |
| T-3.2 | Using another asks and says how many run; rename, main, remove; the one in use can't be removed; the account at the maker's is never touched. | `accounts.use` (`accounts.use.answer~needs-confirmation`, `accounts.use.answer~stale`), `accounts.rename`, `accounts.set_main`, `accounts.remove` (`accounts.remove.answer~needs-confirmation`, `accounts.remove.answer~in-use`, `accounts.remove.answer~usual`) |
| T-3.3 | Nothing is guessed about an account, and what fails half way changes nothing. | `accounts_changed~not-known`, `accounts_changed~managed`, `accounts_changed~set-outside`, `accounts.remove.answer~did-not-sign-out`; TS-17, TS-18 |
| T-3.4 | No device ever gets any part of a sign-in, and the program has none to give. | `ts/agent-accounts.ts` has no field for one; STORAGE §2.7; TS-15 |
| T-3.5 | The command does all of it. | `nebrio accounts …` (PROTOCOL §11.10), `cli.accounts`, `cli.refused~needs-yes`, `cli.refused~from-an-agent`; TS-16 |
| T-4.1 | A session on the standard model moves to today's at a restart, when switched on; by hand never; not known stays; the setting says what it costs. | `settings.change.request~newest-model`; `modelFrom` (`session_changed~model-by-hand`, absent: not known); `session.restart.answer~moved-to-newest`; PROTOCOL §11.7. |
| T-4.2 | A new session starts at the standard model and effort and names the model. | `models.list.answer~newest` (`usual`, `usualEffort`); DESIGN §10.7. |
| T-4.3 | A model newer than the program: its family's memory, no price. | `models.list.answer~newest` third model (`contextFrom: "family"`, no `price`); `costUnsaid: "no_price"`. |
| T-5.1 | A microphone at every box; words while speaking, earlier ones settled; edited before sending. | `speech.words` (`speech.words~first`), `speech.stop`, `speech.done`; Kotlin `Take`. |
| T-5.2 | Chosen once per device: phone, phone offline, the session's server; which servers can listen. | `SpeechPrefs`, `SpeechChoice`; `snapshot.speech`, `speech_changed`. |
| T-5.3 | A recogniser that is there, or fetching one: size, progress, stop, why failed, removable, said beforehand; exactly the file; apart; memory given back. | `speech_changed~found`, `speech_changed~can-fetch`, `speech_changed~fetching`, `speech_changed~wrong-file`, `speech_changed~cannot`; `speech.fetch`, `speech.fetch.stop`, `speech.remove`; DESIGN §10.6; TS-22, TS-23. |
| T-5.4 | Hands over to the phone's listener without losing words. | No `speech.ready` in 3 s, or `speech.failed` (`speech.failed~listener-stopped`, `speech.failed~too-slow`); `Take.handedOverFrom`; PROTOCOL §11.6. |
| T-5.5 | First words well under a second, several updates a second, finished within a second; from long stretches. | `speech.pass` starts loading; `speech.words` `heard`/`guess`; DESIGN §10.6 (`own/`). |
| T-5.6 | Never on disk or logged; where the sound goes is said. | Memory only (STORAGE §3); DESIGN §10.6 texts; TS-21. |
| T-5.7 | A test: a sentence, and for each listener first words, done, wrong words. | Kotlin `ListenerTest`; the same channel; DESIGN §10.6. |
| T-6.1 | The desktop does everything but camera, widget, swipes, fingerprint; asks in words instead. | Every message is the same; `OwnerAskedBy.Words`; web pages through a door of the app's own (PROTOCOL §6.9, TS-146); DESIGN §10.9; TS-31. |
| T-6.2 | List, session, third pane; remembered width; a narrow window; Back and Escape. | `WindowLayout`, `PaneContent`; DESIGN §10.9. |
| T-6.3 | Menus as small boxes, within the window, walked by keyboard. | DESIGN §10.9. |
| T-6.4 | Its own terminal: colours, wide, mouse, copy, paste question, find, text size, filling the window, where keys go. | `terminal.screen~modes`, `earlier` (PROTOCOL §8), `TerminalPrefs`, `PasteQuestion`, `KeysTo`; TS-28, TS-29. |
| T-6.5 | The tray notifies with the same switches; a click opens; without one said once. | `NotificationPrefs`, `TrayPrefs`; DESIGN §10.9. |
| T-6.6 | Dropped files attached; a pairing link comes to the open window. | `PUT /v1/uploads/…` as before; DESIGN §10.9; TS-30. |
| T-6.7 | Search, filter, sort, unread marks. | `HomeArrangement`, `Narrowing`, `ReadUpTo`, `search.history`; DESIGN §10.9, §10.35. |
| T-7.1 | Lists, past ones and what waits over all servers; one that doesn't answer is named. | `AllServers`, `ServerPart.standing`; `history.page`, `schedules`, `sealedLine` of each; DESIGN §10.10; TS-32. |
| T-8.1 | Prompts after a turn to allow what was blocked. | `session_changed~allow-blocked`, `session_changed~allow-blocked-cleaned`; `menu.choose.request~allow-this-session`, `menu.choose.request~allow-always`, `menu.choose.request~leave-blocked` → `menu.choose.answer~blocked-changed`; TS-25, TS-26. |
| T-9.1 | Installed over the older one in one line; ports: its own, 6327 for apps, 6328 for web links and 6329 on loopback for the hooks, where they are free, never one the older program used; the person is told which two to let through a firewall and that a rule for the older one's can go; its hooks and lines out, its data left. | `nebrio setup` (PROTOCOL §11.10), `cli.setup.older`; DESIGN §10.11; TS-33, TS-147. |
| T-9.2 | Told beforehand what isn't read and what to write down; open sessions named, a yes waited for. | `cli.setup.older` `notRead`, `openSessions` (`cli.setup.older~cannot-list`); `--leave-older-sessions`; TS-33. |
| T-9.3 | Told beforehand that devices pair again and what isn't read; open sessions named and a yes waited for; the agents' own conversations are all there. | `cli.setup.older` (`notRead`, `openSessions`); DESIGN §10.11; `history.page` reads what the agents keep. |
| T-9.4 | The older program never takes up the new version by itself. | DESIGN §11.2: none of a release's names is one its updater takes; SAFETY TS-124. |
| T-9.5 | The phone app has a key of its own: the older one is taken off first, which is said before it is met, and the new one begins with pairing. | DESIGN §10.11, §11.2 (app id, key, version code); PROTOCOL §2.3 (the pairing page); STORAGE §4 (a file without this program's mark is deleted unread). |
| T-9.6 | A project's `.nebrio/protected` is read as it is. | PROTOCOL §11.2; SAFETY TS-7. |
| T-9.7 | The older desktop app: told of, how to remove it, none of its data read or written. | DESIGN §10.11, §11.1 (folders of its own). |
| T-10.1 | The page opens the app by itself where allowed; after Chrome's warning the same page asks for a tap; the button leads to the download only where the app is missing. | PROTOCOL §2.3 (three faces: none, `?open`, `?download`); no message; DESIGN §10.14; TS-35. |
| T-10.2 | The download is an ordinary link, fetched in the tab. | PROTOCOL §2.3, §2.4 (`/v1/app.apk` without `download` and without `content-disposition`). |
| T-11.1 | No internet: only the maker, for the model's answers; the maker's own searching and reading off too. | `sealed.network` `less`, `less.network` `maker_only` (`session.start.request~no-internet`, `session.start.answer~less-needs-confirmation`); DESIGN §10.13; TS-37…TS-42. |
| T-11.2 | Clean start: without the person's own instructions and tools; the project's stay, unless left out too. | `less.clean` (`session.start.request~clean-start`, `session.start.request~no-internet-and-clean`); DESIGN §10.13; TS-43. |
| T-11.3 | Either, both or neither. | `SealedLess` has two fields of its own (`session.start.request~clean-with-home-network`, `session_changed~clean-start`, `session_changed~no-internet`). |
| T-11.4 | Whoever starts one chooses: a word each on the command, the guide, the form, schedules, the line. | `--no-internet`, `--clean` (PROTOCOL §11.10); the guide's words (DESIGN §10.13); `schedule.put.request~start-no-internet`, `schedules_changed~start-no-internet`; `sealed_line_changed~less-reach`, `cli.sealed.queued~less-reach`; TS-47. |
| T-11.5 | Only takes away; the person's setting for all that agents start, said and not passed over; never widened while it runs. | `settings.change.request~agents-no-internet`, `settings_changed~agents-no-internet`; `cli.refused~internet-off`; `session.move_provider.answer~would-reach-more`; TS-44, TS-45, TS-46, TS-51. |
| T-11.6 | Can't be made sure that it is shut: doesn't start and says why. | `not_shut`: `session.start.answer~not-shut`, `session.start.answer~not-shut-for-this-agent`, `cli.refused~not-shut`, `sealed_line_changed~less-reach`; the check of DESIGN §10.13; TS-37. |
| T-11.7 | Told what it can't reach; what it tried is counted and named at the end. | The fixed words of DESIGN §10.13; `tried` (`session_changed~no-internet`, `session_changed~no-internet-tried-nothing`, `cli.sealed.line~ended-tried`); TS-49. |
| T-11.8 | Card, page, board and command say which hold. | `SessionSummary.sealed.less`; `session.board.answer~less-reach`; `cli.sealed.started~less-reach`; `session_changed~unknown-less` for a newer server's. |
| T-11.9 | Every isolated session gives way. | No message; DESIGN §10.13 "Coming last". |
| T-12.1 | The sign-in is never inside: only for an API key of the person's own. | `session_changed~key-outside`, `cli.sealed.started~key-outside`; the door puts it on (DESIGN §10.15, §10.22); an agent it can't serve: `session.start.answer~not-shut-for-this-agent`; TS-53, TS-93; with a subscription: T-13.2 A project can't change where the sign-in goes: TS-149. |
| T-12.2 | Finished by itself: ten minutes, another number, or never; not the same as out of time; a message keeps it open; the whole time holds. | `finish` (`session.start.request~places`, `session.start.request~never-by-itself-with-browser`); `finishesAt` (`session_changed~finishes-soon`, `cli.sealed.line~said-finishes`); `overBecause` (`session_changed~finished-by-itself`, `session_changed~time-up`); `cli.sealed.line~ended-finished`; DESIGN §10.16; TS-67. |
| T-12.3 | Fifteen more minutes from the notification, the page and the command, within the most there is and what agents are allowed. | `sealed.more_time` (`sealed.more_time.answer~the-last-there-is`, `sealed.more_time.answer~given-already`, `sealed.more_time.answer~no-more`); PROTOCOL §10.5, §11.10 (`nebrio sealed more`); TS-68, TS-69. |
| T-12.4 | Only the places named: ready lists to read and change, names at the start; refused by name and address; never the home network; an agent a list or fewer, a new name the person. | `less.network` `places` (`session.start.request~places`, `session.start.answer~places-need-confirmation`, `session.start.answer~not-a-place`, `session.start.answer~home-network-name`); `isolated_choices.change.request~list`, `isolated_choices_changed~as-it-begins`; `schedule.put.request~start-places`, `sealed_line_changed~choice-gone`; `cli.refused~not-yours`; DESIGN §10.15; TS-56 to TS-66. |
| T-12.5 | What it reached: places, how often, how much, what was refused; names only; the unusual first. | `reached` (`session_changed~places-at-work`, `session_changed~time-up`, `session_changed~stopped-with-count-not-complete`, `cli.sealed.line~ended-finished`); DESIGN §10.15; TS-70. |
| T-12.6 | Push its branch and open a pull request with a text the person has read; or throw it away; the server with the person's tools; only where there is a place. | `sealed.work.proposal` (`sealed.work.proposal.answer~no-place`), `sealed.work.push` (`sealed.work.push.answer~needs-confirmation`, `sealed.work.push.answer~pull-refused`, `sealed.work.push.answer~not-pushed`), `session_changed~pushed`; `sealed.work.discard` as before; DESIGN §10.17; TS-71 to TS-77. |
| T-12.7 | How many old copies, their room, whether each is back; the safe ones together with one yes; others by themselves; by itself after days, off at first. | `sealed.kept.read`, `sealed.kept.discard` (`sealed.kept.discard.answer~needs-confirmation`, `sealed.kept.discard.answer~not-back`, `sealed.kept.discard.answer~one-left`); `isolated_choices.change.request~old-copies`; DESIGN §10.18; TS-81, TS-82. How much each may write: TS-152, T-20.4. |
| T-12.8 | Presets, for a project or all; an agent by name and for less; only the person makes them; no file in the project. | `IsolatedPreset` (`isolated_choices_changed`), `isolated_choices.change`, `less.tools` (`session.start.request~fewer-tools`); `cli.sealed.choices`; the table of PROTOCOL §11.13; TS-62 to TS-66. |
| T-12.9 | Packages kept once, read-only to each, by the lock file and its sums; no session puts any in; size and emptying. | `KeptRoom.packages` (`sealed.kept.read.answer`), `sealed.kept.discard.request~packages`; `reached` `package`; DESIGN §10.18; TS-78, TS-79, TS-80. |
| T-12.10 | A browser of its own inside, signed in to nothing, reaching what the session reaches; its pictures with the work. | `browser` (`session.start.request~never-by-itself-with-browser`); `picture_taken` (`sealed.work.read.answer~pictures-and-workflow`); DESIGN §10.19; TS-83, TS-84. |
| T-12.11 | The form stays short. | No message; PROTOCOL §11.13 "The form", DESIGN §10.16; `presetId` (`session.start.request~places`). |
| T-13.1 | The program never holds a subscription's sign-in: accounts are the agent's own folders, added by its own flow; whose it is is asked of the agent; the switch is for new sessions; what is shared is said and chosen; all conversations are found. | `accounts.add` (`accounts.add.request~nothing-shared`), `accounts_changed~in-its-terminal`, `accounts_changed`, `session_changed~account-taken-off`, `accounts.use.answer~needs-confirmation`, `session_changed~with-an-account`, `session.restart` with `accountId` (`session.restart.request~other-account`, `session.restart.answer~other-account-needs-confirmation`), `session_changed~came-from-another-account`; DESIGN §10.5; TS-15, TS-17, TS-18, TS-87 |
| T-13.2 | An isolated session is signed in to by itself, once; each in a folder of its own with that one file shared; the person is told that what runs inside can use it. | `accounts.signin.request~isolated`, `accounts.signin.answer~isolated-needs-confirmation`, `accounts_changed~isolated-signing-in`, `session.start.answer~sign-in-inside`, `session.start.answer~not-signed-in-inside`, `session_changed~sign-in-inside`, `cli.sealed.started~sign-in-inside`; DESIGN §10.21; TS-86, TS-88, TS-89, TS-90 |
| T-13.3 | The door passes or refuses, unchanged; with no internet a request for the maker's web is refused whole; only an own API key is added. | No message (`tried` `makers_web` as before); DESIGN §10.22; TS-39, TS-91, TS-92, TS-93 |
| T-13.4 | No way round a limit. | `session.restart.answer~at-a-limit`; no message or word offers an account at a limit; TS-20, TS-94 |
| T-13.5 | It says that it isn't made by, or connected with, the agents' makers. | No message: the app's first page and settings, the pairing page, `nebrio setup` (DESIGN §10.20); TS-96 |
| T-14.1 | Plus Jakarta Sans is the font of words from the start; Atkinson Hyperlegible Next and Noto Sans besides. | No message: `WordFont` on the device (`kotlin/nebrio/model/device/Device3.kt`), read with any unknown word as the first; DESIGN §10.28, STORAGE §4.3. |
| T-14.2 | Code, commands, paths, numbers in a table and the terminal keep their own font. | No message; DESIGN §10.28. |
| T-14.3 | The icon stays the spiral it has. | No message; DESIGN §10.28. |
| T-15.1 | Beside the background commands, how many calls to MCP servers run now, in the list and the session. | `SessionSummary.callsOut` (`session_changed~tool-calls`); `ts/tool-calls.ts`; DESIGN §10.23. |
| T-15.2 | From when it really runs until its end; not while it waits for the yes; on in the background; after three seconds; never stuck. | `session_changed~tool-call-waits-for-yes`, `session_changed~tool-call-after-the-turn`, `session_changed~no-tool-calls`; PROTOCOL §11.14, DESIGN §10.23 "How the number is come to"; TS-100. |
| T-15.3 | A tap shows server, tool and how long; never what it was given or gave; one in the background can be stopped by asking the agent. | `session.tool_calls` (`session.tool_calls.answer~stop-asked`), `session.tool_call.stop` (`session.tool_call.stop.answer~with-the-turn`); TS-99, TS-101, TS-102. |
| T-15.4 | A server that doesn't send the number: the app says nothing. | The field is absent. |
| T-16.1 | One speaks by holding Send, on an empty box (whatever is set) as with words or files in it; no second key, and the grey words say so. | No message: DESIGN §10.6; the speech channel (PROTOCOL §11.6). |
| T-16.2 | A setting of the device: speaking, until the person changes it, or sending later; what can't be done now is said in a line and never replaced by the other. | `SpeechPrefs.holdSend`; DESIGN §10.6; SAFETY TS-122. |
| T-16.3 | Listening is felt and seen when it has begun; the person may let go; a short press sends, holding never does. | DESIGN §10.6 "Speaking is begun by holding Send"; `speech.pass`, `speech.ready`; SAFETY TS-122. |
| T-16.4 | The words go where the cursor is or in place of what is selected; dropping takes only them away; files stay. | Kotlin `Take`; DESIGN §10.6 "Where the words go". |
| T-16.5 | In every box that can be spoken into, with the mouse too, and as an action with its own name. | DESIGN §10.6 "Where", "Without holding". |
| T-17.1 | For each agent one switch on each server, off until turned on, saying what it does. | `agent.update.switch` (`agent.update.switch.answer~needs-confirmation`); `AgentUpdateState.switch` in `agent_changed` and `companions_changed`; SAFETY TS-116, TS-118. |
| T-17.2 | Where an agent updates itself: who does it is said, never two at once, its setting changed only with a yes, and off doesn't claim that nothing changes. | `AgentUpdateState.itself`; `agent.update.own` (always `agent_own_updater`); PROTOCOL §6.11; SAFETY TS-117, TS-119. |
| T-17.3 | Only its own documented updater; a quiet moment; told if none comes; what is there afterwards; one failure said once; what was updated, from what to what, when. | `waiting`, `toldAt` (`agent_changed~update-waiting`), `history`, `gaveUpOn` (`agent_changed~update-gave-up`); STORAGE `upkeep.json`; SAFETY TS-117, TS-120. |
| T-17.4 | Looking and updating now by a tap stay. | `agent.update.check`, `agent.update.start`, `agent.update.output`. |
| T-17.5 | Copilot CLI only if it is really there; a stand-in is never taken for it nor run. | `companions_changed` (`companions_changed~none`); DESIGN §11.5; SAFETY TS-121. |
| T-18.1 | A sub-agent becomes an isolated session by itself: no error, no lost turn, nothing to install, there once in the app. | DESIGN §10.30 "Turning", "In the app"; `sealed.inPlaceOf` (`session_changed~in-place-of-a-helper`), `turnedInto` (`chat_update~turned-helpers`); PROTOCOL §3.3 `session_activity`, §11.3. While Docker doesn't answer, the status says so (`sealed.status.answer~not-answering`). |
| T-18.2 | Forced: asking again changes nothing; a silent server means no plain sub-agent, and the person's own words are never held up. | DESIGN §10.30, the table of hooks; `isolated_note.set.answer~agent-too-old`; `cli.isolated.record~refused`; SAFETY TS-130, TS-131. |
| T-18.3 | Those that only read run as they are; not certain counts as not. | DESIGN §10.30 "Only reads"; LISTS §16; SAFETY TS-133. |
| T-18.4 | Docker, the real folder, the home network, a sign-in: the agent says which and why, the person is asked with those words and the task, each time; nobody there, nothing runs. | Ask kind `outside` (`session_changed~outside-docker`, `session_changed~outside-real-folder`, `session_changed~outside-home-network`, `session_changed~outside-sign-in`); PROTOCOL §6.4, §10.5, §11.3; `ask.answer.answer~outside-from-notification`; SAFETY TS-126, TS-136. |
| T-18.5 | The report is the server's record, success only when there was one; a question from inside reaches the person. | `cli.isolated.record` (`cli.isolated.record~failed`, `cli.isolated.record~asks`), `given`; `session_changed~in-place-asks-the-person`; SAFETY TS-127, TS-134, TS-135. **Not whole:** in the background Claude Code leaves the go-between's words standing and the record comes beside them (`session_changed~in-place-beside`). |
| T-18.6 | Whoever waited is gone: it ends, or the person is told and can stop it. | `waits`, `overBecause` `nobody_waited` (`session_changed~in-place-nobody-waits`, `session_changed~in-place-nobody-waited`); PROTOCOL §9; SAFETY TS-129. |
| T-18.7 | It costs little and grows little. | DESIGN §10.30 "`run` and `watch` return by themselves"; the smallest model, 3 short lines each 150 s; SAFETY TS-132. |
| T-18.8 | The setting says in plain words what it can't catch; workflows ask each time or are off. | `isolated_note.set.answer~needs-confirmation`, `isolated_note.set.request~workflows-off`, `settings_changed~workflows-off`; PROTOCOL §11.3; SAFETY TS-137. |
| T-19.1 | Not done while something it set going and waits for runs; what and how many; told as finished once, after the last. | `SessionState.under_way` `set_going`, `SessionSummary.awaited` (`session_changed~waits-for-a-dozen`, `session_changed~waits-for-several`, `session_changed~works-and-waits`, `session_changed~ended-badly`); PROTOCOL §11.18, DESIGN §10.31; TS-143. |
| T-19.2 | A tap shows all in one place: its words, since when, what it said last; agents a command started among them, with what they do. | `session.awaited` (`session.awaited.answer`, `session.awaited.answer~a-dozen-builders`, `session.awaited.answer~ended`, `session.awaited.answer~cant-see`); DESIGN §10.31 "What the app shows". |
| T-19.3 | One command by which a script announces work under its session, says how far and how it ended; gone without a word counts as ended after a while, and says so. | `nebrio work` (`cli.work.begun`, `cli.refused~no-session`, `cli.refused~too-many-announced`, `cli.refused~not-found-work`); `ended_unknown` in `session.awaited.answer~ended`; TS-139 to TS-141, TS-144. |
| T-19.4 | What merely stays on holds no session for ever; the person says that it doesn't count, kept for its like. | `session.awaited.count` (`session.awaited.count.request~counts-again`, `session.awaited.count.request~this-one-only`); `whyNot` in `session.awaited.answer~doesnt-count`; `session_changed~at-rest-still-runs`; `awaited.json`; TS-142. |
| T-19.5 | The same in the widget, the notifications and on the computer. | All from `SessionSummary.state` and `awaited` (`counted`, `alsoRuns`, `endedBadly` of `ended`); the widget's in `WidgetServer.atWork` and `waits`; one sentence of the core; PROTOCOL §10.5, §11.18; DESIGN §10.29, §10.31. |
| T-20.1 | The internet for isolated sessions is a switch of each server, off until a person turns it on; off holds for every way to start one. | `ServerSettings.isolatedInternet`, `settings.change` `isolated_internet` (`settings_changed~isolated-room`, `snapshot~change-seven`); `session.start.answer~internet-off`, `session.pick_up.answer~internet-off`, `cli.refused~internet-off-here`; PROTOCOL §11.19, DESIGN §10.32; TS-153, TS-156; for Codex TS-157. |
| T-20.2 | What is forbidden is seen where a start is chosen, with the way there; the guide says it before; an agent is told once; a schedule or waiting start doesn't run with less in silence. | DESIGN §10.16 "The form", §10.13 the guide; `cli.refused~internet-off-here`; `schedules_changed~internet-off-and-memory`, `schedule.put.answer~internet-off`; `sealed_line_changed~what-each-waits-for`; TS-154, TS-155. |
| T-20.3 | Turning on asks once and says what it means; off holds from then on, those running are named with ending offered; on, all as in part 11. | `settings.change.answer~isolated-internet-needs-confirmation`; `SessionSummary.sealed` and `session.end`; `nebrio sealed internet`; PROTOCOL §11.19. |
| T-20.4 | How much disk one may take, in a few sizes and "no limit"; all it writes from its start; one start more or less, an agent only less. | `isolatedRoom.disk`, `isolated_room.set` (`isolated_room.set.request`, `isolated_room.set.request~no-limit`), `sealed.disk` (`session.start.request~more-disk`, `cli.sealed.started~less-disk`, `cli.refused~more-disk-from-an-agent`); DESIGN §10.33; TS-152, TS-164. |
| T-20.5 | It is told near its limit with what takes most, the card too; past it stopped, why, nothing lost, goes on when given more. | `sealed.room` (`session_changed~room-near-its-limit`, `session_changed~room-used-up`); `sealed.more_room` (`sealed.more_room.answer~less-than-written`), `session.pick_up.answer~no-room`; TS-159. |
| T-20.6 | The computer always keeps room: too little and nothing starts, what writes is stopped before the disk is full. | `no_room` (`session.start.answer~no-room`, `cli.refused~no-room`), `sealed_line_changed~for-room-on-the-disk`, `session_changed~computer-full`; DESIGN §10.33; TS-158. |
| T-20.7 | What copies take together; all that are back or hold nothing go at once; work that is nowhere else one by one, with a question. | `sealed.kept.read`, `sealed.kept.discard`, `sealed.work.discard` as before; `isolated_room.read` beside them (`isolated_room.read.answer~disk-nearly-full`); DESIGN §10.33 "The copies' page"; TS-160. |
| T-20.8 | How much memory one may take, in a few sizes, and what fits; a program ended for want of it is told of in the session's words. | `isolatedRoom.memory`, `IsolatedRoom.memory.sizes` (`isolated_room.read.answer`, `isolated_room.set.answer~invalid`); `room.memoryStops` (`session_changed~memory-stopped-a-program`), `session_changed~memory-used-up`; DESIGN §10.34. |
| T-20.9 | A start looks whether memory is enough for one more now; else it waits in the line, says so and goes by itself; the number at once stays; the person's programs first. | `waits` (`session.start.answer~waits-for-memory`), `sealed_line_changed~what-each-waits-for`, `cli.sealed.queued~for-memory`, `cli.refused~no-memory`; `isolated_room.read.answer~dockers-own-machine`; DESIGN §10.34; TS-161. |
| T-20.10 | One whose work is over gives way and is taken up again as if nothing had been; one at work never. | `overBecause` `gave_way` (`session_changed~gave-way`, `cli.sealed.line~ended-gave-way`), `session.pick_up`; DESIGN §10.34 "Giving way"; TS-162, TS-163. |
| T-20.11 | What the program takes beside each agent is small and measured, for one and for twelve. | No message; DESIGN §10.34. |
| T-20.12 | Set in the apps, the server's settings and by command, with the same words, for both agents. | PROTOCOL §11.10 (`nebrio sealed internet`, `room`, `more-room`, `left`), §11.13 "Whose choice it is", §11.19, §11.20; `cli.sealed.room`. |
| T-20.13 | The list over all servers looks as each server's own: what a session started hangs under it. | No message: `startedBy` as before; PROTOCOL §11.11, DESIGN §10.10. |
| T-21.1 | One list for each server of all Claude Code can run on, each with its name, what it is, who is paid and how it stands; one that new sessions start on, seen and changed there; Codex apart. | `snapshot.runsOn` (`snapshot~runs-on`), `runs_on_changed` (`runs_on_changed~signed-out`, `runs_on_changed~own-setup`), `runs_on.use` (`runs_on.use.answer~needs-confirmation`, `runs_on.use.answer~stale`); what is left: `allowance`, `provider.credit`; PROTOCOL §11.21. |
| T-21.2 | One way to add, asking first what it is and then only what that needs; the address known but changeable, the key never shown again, models offered or typed, tried before it is kept, with words that lead on. | `runs_on.services`, `provider.check` (`provider.check.request~anthropic-key`, `provider.check.answer~models`, `provider.check.answer~no-list`, `provider.check.answer~address-wrong`), `provider.save` (`provider.save.request~a-service`), `accounts.add`. |
| T-21.3 | Who sees what is written, who is paid and that it may not do everything, said where it is decided; nothing recommended. | `Service.sees`, `paid`, `notes` (`runs_on.services.answer`); `RunsOnEntry.paid`; the `warning` of `runs_on.use.answer~needs-confirmation` and `session.move_to.answer~needs-confirmation`. |
| T-21.4 | Chosen for each session, by hand, later or again and again; two side by side on two; the models are those of what was chosen; seen on the card and the page; moved to another, with what goes along said before. | `runsOn` (`session.start.request~on-an-entry`, `schedule.put.request~start-on-an-entry`, `session.restart.request~other-entry`, `session.pick_up.request~other-entry`, `session.move_agent.request~on-an-entry`); `models.list`; `SessionSummary.provider`, `account`; `session.move_to` (`session.move_to.answer~needs-confirmation`, `session.move_to.answer~handed-over`). |
| T-21.5 | Nothing changes over by itself; an empty subscription is never quietly replaced by something that costs. | No setting and no message for it; the `Wall` of the session as before; `session.move_to.answer~at-a-limit`, `provider.remove.answer~for-new-sessions`; TS-169. |
| T-21.6 | A subscription's sign-in goes to Anthropic alone, and no key to another's address. | `session.move_to.answer~leads-elsewhere`; DESIGN §10.37; TS-165, TS-166, TS-167, TS-168. |
| T-21.7 | What is there is taken over with names, keys and folders; the command does all of it; isolated sessions choose from the same list, and what can't be used there says why. | DESIGN §10.37; `nebrio accounts …` and `nebrio sealed --on` (PROTOCOL §11.10), `cli.accounts~with-keys`; `isolated` of an entry (`runs_on_changed`), `session.move_to.answer~not-in-isolated`, `session.move_to.request~back-to-the-isolated-sign-in`; TS-170. |
| T-22.1 | A question waits for ever: nothing an agent asks is given up, refused, answered or ended by time, for every agent and isolated too; it says since when; answered from anywhere, on any day, over restarts and updates. | `Ask.silence` `waits`, `waitsSince` (`session_changed`, `session_changed~question-in-words`), `sealed.minutesLeft` (`session_changed~in-place-asks-the-person`), `trust.sessionId` (`session.start.answer~needs-trust`); PROTOCOL §6.4, §11.1, DESIGN §4.4, §10.2; `waiting.json`; TS-13. |
| T-22.2 | What a session started always stands indented under it, on every list, however sorted, narrowed or searched, on one server and on all; no "from …". | `startedBy`, `over` (`session_changed~over-but-for-its-own`), `HistoryItem.starter` (`history.page.answer`), `session.lookup`; Kotlin `HangingLine`, `WidgetRow.under`; DESIGN §10.4, §10.10, §10.35. |

## Copilot CLI

Where T-17 says otherwise it wins: the switch of 17.1 is for Copilot too, and its own updater may be changed with a yes.

| ID | Need (short) | Messages and facts that give the outcome |
|---|---|---|
| G-1 | Its version and whether a newer one is out for the person. | `companions_changed`, `snapshot.companions` (`installed`, `newest`, `standing`). |
| G-2 | Updated when they ask, or by the switch. | `agent.update.start` with `agent: "copilot"`; `companions_changed~updating`. |
| G-3 | Not there: nothing is said. | `companions_changed~none`; the app shows no line for it. |
| G-4 | It says that keeping it current is all Nebrio does with it. | The app's own words (PROTOCOL §6.11); no request starts, steers or signs in Copilot. |
| G-5 | The outcome is what the program says of itself afterwards; "up to date" only when the newest was learned; no preview as newer. | `history[0]`; `standing: cannot_tell`; PROTOCOL §6.11; SAFETY TS-120. |
| G-6 | A program that isn't GitHub's Copilot is never run; `~/.copilot` is never read. | DESIGN §11.5; SAFETY TS-121. |
| G-7 | Found also when the server doesn't see what the person's terminal sees; looking holds nothing else up. | DESIGN §11.5 (the login shell's search path, a time limit of its own); `companions_changed` comes when it is known and the `snapshot` doesn't wait for it. |

## A release

Most of it is no message: what the contract has for it is the place where it is said.

| ID | Need (short) | What holds it |
|---|---|---|
| R-1 | Getting it onto a computer, keeping it, taking it off. | DESIGN §11.1, §11.4; `nebrio setup`, `uninstall` (PROTOCOL §10.7, §11.10); `cli.setup.older`; SAFETY TS-33, TS-123. |
| R-2 | The server in a container. | DESIGN §11.1, §11.6 (`/data` with `state/`, `home/`, `projects/`), `ServerUpdate.switch` and `AgentUpdateState.switch` with `why: container` (`agent_changed~cannot-update-here`). |
| R-3 | One server that builds. | `server/`, one folder for each part, each with its `NOTES.md`. |
| R-4 | Making a release. | DESIGN §11.2 (the files and their names), §11.3 (versions beside each other); PROTOCOL §2.4 (`/v1/app.apk`); SAFETY CS-51, CS-52, TS-124. |
| R-5 | Checks. | The commands of `../CONTRIBUTING.md`; the samples and `check.ts` are run by every change. |
| R-6 | What belongs to others. | DESIGN §11.2 (notices in every file of a release); `nebrio licences` (PROTOCOL §10.7); `speech_changed~can-fetch` (`SpeechStatus.credit`) credits a model where it is offered. |
| R-7 | Documents. | `../README.md`, `../docs/INSTALL.md`, `../SECURITY.md`, `../CONTRIBUTING.md`; what listens and what is contacted: PROTOCOL §1.1, SAFETY CS-19, CS-28. |
| R-8 | Demo and pictures. | The samples in `fixtures/` played through the real protocol: `app/demo/`. |
| R-9 | Diagrams in the chat. | No message of its own: a diagram is a fenced part of a reply (`ChatEntry`), drawn by the app without a network; SAFETY TS-125. |
| R-10 | What the owner still says. | `../release/README.md`. |
