# A walk through what the apps should do

Every point, on the phone and at the computer: where it is, the test that goes there, or why it isn't in the apps. The two apps draw the same pages (`ARCHITECTURE.md`), so one place is named for both unless they differ. "Card" is a session's card in the list, "details" the sheet behind a session's ⓘ (a phone) or the column beside it (a computer), with its parts Overview, BTW, Permissions, Agents, MCP, Commands and Session, "agent's page" is Settings › the server › the agent.

A test is written "Class · its name", or the beginning of it. `WalkTest` reads this file: a point without a line, or a test that isn't there, fails it. Tests of the screens and the core run for both devices; those of `phone` and `desktop` are in the right column by their class. **Server** means that the point is the server's or its command's own work: this folder holds only the apps, so what is named is what the person sees of it.

# N

## 1. What an agent changed

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 1.1 | Details › Overview › Changes (at the computer a pane beside the chat); a project's from the menu of any of its cards (hold it, or the right button). The session's own, what isn't committed, each folder and worktree apart | `ChangedTest · the page opens from the details, tells every kind of file`, `EveryPageTest · a session's pages, a project's and the form`, `ChangedPagesTest · §1 1 each place shows` |
| 1.2 | A file there, one at a time, cut and said; pictures before and after; a closed file only by name | `ChangedTest · every kind of comparison`, `ChangedPagesTest · §1 2 what isn't text says what it is` |
| 1.3 | Commits under the same page, each opened the same way | `ChangedTest · a commit's words are its own` |
| 1.4 | Details › Session; the card says nothing of it | `NotificationAnswersTest · §1 4 a card has the branch only`, `ChangedPagesTest · §1 4 a session's facts have only what is known`, `AccountsOnSessionsTest · a session names its account` (opens that part) |
| 1.5 | "Ask to commit" at the foot of Changes: it fills the message box and sends nothing | `ChangedTest · asking to commit writes into the box and sends nothing` |
| 1.6 | Server. What was left out, cut short or not told is said and never looks like "nothing changed" | `ChangedTest · what isn't known, none and not everything never look alike`, `ChangedPagesTest · §1 6 a look cut short` |
| 1.7 | It follows while the page is open and lets go when it closes | `ChangedPagesTest · §1 7 it follows by itself` |

## 2. `claude` and `codex` typed in the owner's own shell

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 2.1 | Such a session is one like any other: answered, written to, its terminal drawn and typed into. One that can only be watched (no shell line) says so in the message box's place | `TerminalTest · the server's screen, then what the terminal writes` (phone), `DesktopHostTest · theTerminalIsDrawnAndTypedIntoOverTheConnection` (computer), `NotificationAnswersTest · no reply is offered for a session only watched` |
| 2.2 | Server: its command writes the shell line. Nothing of it is set from the apps | Not in the apps: on purpose, a device can't change the person's shell |
| 2.3 | Server for the person's own terminal. The apps' part: the size is that of the one who works in it and both see it right | `TermLookingTest · a terminal larger than its place shows what was written last`, `TerminalTest · sized to the space it has`, `TerminalTest · what is shown and typed belongs to the new session once it becomes another` |
| 2.4 | Server | Not in the apps: it is the shell's own exit code |

## 3. Later

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 3.1 | The clock beside Send in the message box: once, every day, weekdays, chosen days; the server's zone is said where it isn't one's own | `LaterTest · the box's words are set for every day`, `LaterTest · chosen days need one`, `DetailsTest · aTimeForLaterGoesOnTheComputersClock` |
| 3.2 | "Start later" in the form for a new session, with everything the form has; what would ask at night is asked or refused now | `LaterTest · a new session is set for later from its sheet`, `LaterTest · NS-17 what would ask at night is said when it is set` |
| 3.3 | "Scheduled", from the end of the list, a server's page or the settings' side; changed, sent now, paused, started again, taken away | `FullHomeTest · N-3_3 T-1_2 the page of what waits has the line first`, `FullHomeTest · what is set for later is sent now, paused, started again, changed and taken away`, `EveryPageTest · a server's page and its agents` |
| 3.4 | Server. What was skipped or sent late is on the line, under "More" | `LaterTest · one page has every server's` |
| 3.5 | Server. One that is over, or that the server stopped, has its reason in the line | `LaterTest · one of a kind only a newer server knows`, `FullHomeGalleryTest · waiting` |

## 4. An agent's setup, all of it

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 4.1 | Agent's page › Setup › Skills | `SetupScreensTest · a skill's state and an MCP server's state` |
| 4.2 | Setup › Plugins: options, installing for the person or a project, marketplaces | `LaterScreensTest · a plugin found is installed`, `LaterScreensTest · a plugin's hidden option is only written, and its marketplace is brought up to date` |
| 4.3 | Setup › MCP servers: each one's page, its sign-in, adding one; for this session only in the session's details › MCP | `EveryPageTest · a server's page and its agents`, `LaterScreensTest · signing an MCP server in takes only the address`, `LaterScreensTest · an MCP server is added by hand`, `LaterScreensTest · an MCP server's own words stay behind the bar`, `FactsTest · an MCP server is turned off here` |
| 4.4 | The same pages with Codex chosen; what it hasn't is said once before it is tried | `LaterScreensTest · what one agent has no way to do is said once` |
| 4.5 | On each skill's row, as on a plugin's | `AgentSetupTest · §4 1 a Codex that does have a skill switch`, `GalleryLaterTest · everyLaterPage` (picture `later-skills`) |

## 5. Answering from a notification

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 5.1 | Phone: Reply, a question's choices, "Keep planning" and "Approve plan", "Approve" and "Deny". Computer: a press on the system's alert opens the session (6.5 asks for that); what the systems' alerts have there is one button at most, and it is kept for "15 more minutes" (`WordsIsolated.moreTime`) | `NotifierTest · NS-12 NS-13 what is finished takes a reply`, `NotifierTest · what can't be a button is Open`, `DesktopHostTest · trayAlertsFollowTheCoreAndAPressOpensWhatItIsAbout` |
| 5.2 | Phone: all but "Deny" and "Keep planning" need it unlocked; what changed meanwhile isn't answered; words that can't go are in the session's box | `NotifierTest · CS-34 VS-5 NS-12 a press while locked sends nothing`, `NotifierTest · NS-12 Turn down is sent from the lock screen`, `FollowedChangesTest · NS-13 a reply refused as moved on is in the session's box` |
| 5.3 | The changed row of `SAFETY.md`, kept by the phone | `NotifierTest · CS-29 an answer only from the app's own notification`, `NotifierTest · VS-18 a locked phone shows only who needs the person` |

## 6. The server's own commands

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 6.1 | Server. The apps' part: a device's own log is sent to a server from the settings | `UpkeepScreensTest · the debug log is switched on, sent to the one server` |
| 6.2 | Server | Not in the apps: they need a server that runs |
| 6.3 | Server | Not in the apps: the command takes the server out |
| 6.4 | Server. A device's sent log is the apps' part, as in 6.1 | `UpkeepScreensTest · the debug log is switched on, sent to the one server` |
| 6.5 | Server | Not in the apps: they need a server that runs |

## 7. Isolated sessions

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 7.1 | A server's settings › Isolated sessions. On it: may they run, may they reach the home network, what is lacking, the image. Signing in is with the agent's accounts (13.2) | `LaterScreensTest · no limit is asked about in the server's words`, `EveryPageTest · the settings and each server's own`, `SealingTest · a server in a container has none and says why` |
| 7.2 | The form for a new session › Isolated session › More: folders it may read, and change, each with its yes | `StartIsolatedTest · everything under more`, `LaterTest · folders it may also change` |
| 7.3 | Details › Overview, what it left behind; only a whole look that found nothing is good news | `FactsTest · what it left behind is good news only when everything was looked at` |
| 7.4 | Server for the command. The apps' part: agents are allowed to start them on the server's page of isolated sessions, with a yes, and such a session is on the list like any other | `LaterScreensTest · always use isolated sessions is one of three` |
| 7.5 | Server. On the card and in the top line such a session has the sign of "Bypass permissions"; its questions and plans come as ever | `IsolatedTest · a question of the program says what is chosen without an answer` |
| 7.6 | Its place under the starter on the card, the starter under Session and those it started under Agents in the details, each leading there | `DayToDayTest · what a session started stands indented under it` |
| 7.7 | A server's settings › Isolated sessions, the three ways of telling agents | `LaterScreensTest · a note the server can't turn on says why`, `LaterScreensTest · always use isolated sessions is one of three` |

## 8. Smaller things

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 8.1 | Settings › notifications: the switch for a message that waits for the person | `LaterScreensTest · the settings lead to each server's own, and messages that wait have a switch`, `NotifierTest · what can't be a button is Open` |
| 8.2 | The message box's "Add something" › a file of the computer's: browse, several at once | `DayToDayTest · several files of the computer attached at once` |
| 8.3 | "What's new" at the offer of the app's update and in each server's settings | `EveryPageTest · the settings and each server's own`, `LaterScreensTest · a link in the news shows its whole address` |

# T

## 1. Isolated sessions, more of them

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 1.1 | A server's settings › Isolated sessions, the slider with its five places | `LaterScreensTest · no limit is asked about in the server's words` |
| 1.2 | At two places: under the card of the session that started it, and at the top of "Set for later". Both have its place in the line and "Take out" | `FullHomeTest · T-1_3 one is taken out with one press`, `FullHomeTest · one that began meanwhile`, `FullHomeTest · T-1_7 being started offers nothing` |
| 1.3 | A notification ten minutes before; the patch in the session's details and work | `EndNoticesTest · it is heard once` (phone), `EndTrayTest · moreTimeIsGivenOnTheAlertOnceAndTheAlertGoes` (computer), `IsolatedTest · what it left is fetched and looked at` |
| 1.4 | Details › Overview › Its work: commits, files with marked ones first, bringing it as changes or a branch after a question with both folders | `WorkTest · TS-10 TS-11 marked files come first and start left out`, `WorkTest · as a branch takes everything`, `WorkTest · TS-10 a folder that changed meanwhile is read again`, `EveryPageTest · a session's pages, a project's and the form` |
| 1.5 | In the chat, as any question; it waits (22.1). From another server with what is chosen without an answer and when | `IsolatedTest · a question of the program says what is chosen without an answer` |
| 1.6 | A server's settings › Isolated sessions, "Always", after a yes | `LaterScreensTest · always use isolated sessions is one of three`, `SettingsTest · T-1·6 TS-5 three ways` |
| 1.7 | A finished one leaves the list, and is in History under its starter | `FullHomeTest · one started by another that is done leaves the list`, `StartedByTest · finished, it leaves the list` |

## 2. Sub-agents and isolated sessions in the list

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 2.1 | Boxes of the same width and kind under the card, a press opens each | `FullHomeTest · T-2_1 what works under a session is one line each`, `FullHomeTest · a line opens its session, a helper its page` |
| 2.2 | The small tree sign on the card folds them; the setting stands in the filter's sheet, the exception in the card's menu | `FullHomeTest · T-2_4 the setting beside the order` |
| 2.3 | The groups' headings | `FullHomeTest · T-2_2 the heading's number is that of the cards` |
| 2.4 | The group "Working" | `HomeListsTest · T-2·4 a turn that is over while isolated ones still work stands with the working ones`, `OrdersTest · a finished session started by another is not on Home` |
| 2.5 | A sub-agent's page, from its line, its row in the details or the boxes under Agents | `WorkTest · a helper's page opens at its newest every time` |
| 2.6 | Details › Agents: sub-agents and isolated sessions, each with what it does now, how long, tokens and tool uses; on top what runs, under it what is over | `IsolatedTest · everyone at work has a box in the details`, `EveryPageTest · a session's pages, a project's and the form` |

## 3. More than one account (as part 13 changed it)

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 3.1 | Agent's page › Accounts: each under its name, the main one, the one in use. What kept a copy of an account became adding one (13.1) | `AgentAccountsScreensTest · an account is added by name`, `EveryPageTest · a server's page and its agents` |
| 3.2 | "Use for new sessions" asks and says what goes on as it is; renaming, main, removing under "More" | `AgentAccountsScreensTest · using another asks the owner`, `AgentAccountsScreensTest · renaming, making it the main one and removing` |
| 3.3 | Nothing is compared or put back any more (13.1). What the agent didn't say is "not known", never "signed out" | `AgentAccountsScreensTest · what the agent didn't say is never signed out` |
| 3.4 | Nothing is kept (13.1); no device receives a part of a sign-in, since none is sent | `AccountPagesTest · TS-87 what follows, what was copied once` |
| 3.5 | Server | Not in the apps: the server's own command |

## 4. The newest model

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 4.1 | A server's settings, off at first, with what it costs | `LaterScreensTest · the newest model says what it costs before it is turned on` |
| 4.2 | The form for a new session: "Default (…)", with the model that is meant today | `StartIsolatedTest · it opens at the standard model`, `StandardModelTest · T-4·2 a new session starts at the standard` |
| 4.3 | Server; a price that isn't known is said as that in the details, under Agents and beside the costs | `IsolatedTest · everyone at work has a box in the details` |

## 5. Speaking instead of typing

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 5.1 | Holding the key that sends, in every box: the session's, the form's; By the way has a microphone beside Ask | `SpeakTest · words change and settle in the box`, `SpeakTest · an edit while it is heard is the person's`, `SpeakTest · spoken into the form for a new session` |
| 5.2 | Asked the first time, and Settings › Speaking. At the computer there is only the server: a computer has no listener of its own that an app may use | `SpeakTest · the first time it asks once who listens`, `LaterScreensTest · each listener says where the sound goes`, `LaterScreensTest · a computer has no listener of its own` |
| 5.3 | Settings › Speaking › the server | `LaterScreensTest · a recogniser is fetched with the size that was shown`, `LaterScreensTest · only the server's own recogniser is taken away` |
| 5.4 | Phone: its own listener goes on. Computer: it says so and keeps the words | `SpeakTest · a server that fails hands over to the phone`, `SpeakTest · nobody goes on` |
| 5.5 | Server for how fast it is. The apps draw each word as it comes and take the finished text once | `SpeakTest · words change and settle in the box` |
| 5.6 | Said with each choice | `SpeakTest · the first time it asks once who listens and says where the sound goes`, `PartsTest · the microphone is asked for once` (phone), `SystemPartsTest · theMicrophoneIsThereWhenTheSystemHasOne` (computer) |
| 5.7 | Settings › Speaking, the sentence and a try for each listener | `LaterScreensTest · a listener is tried with the sentence` |

## 6. On a computer

| Point | Where, at the computer | Test, or why not |
|---|---|---|
| 6.1 | The same pages; a page of a folder or a site stands in the person's browser, and Nebrio closes it; the camera, the widget, the swipes, the fingerprint and handing an update to the system aren't there. The owner is asked in words, and the server is told that it was so (`OwnerAskedBy.Words`) | `EveryPageTest · the settings and each server's own, at a computer`, `EveryPageTest · a server's page and its agents, at a computer`, `EveryPageTest · a session's pages, a project's and the form, at a computer`, `WebPagesTest · TS-146 a page opens in the browser`, `SystemPartsTest · whatTheDesktopHasAndHasNot`, `WorkTest · without the owner's hand it isn't offered` |
| 6.2 | The list, the session, the pane; dragged widths kept; narrow, one at a time | `WindowTest · three panes in a wide window`, `WindowTest · a narrow window shows one at a time`, `WindowTest · dragged widths are kept`, `WindowTest · Escape in a wide window` |
| 6.3 | Every menu and picker | `SmallBoxTest · a picker opens under the button that was pressed`, `SmallBoxTest · a box goes under its piece`, `SmallBoxTest · the keyboard opens it under its button`, `JoinedTest · the card menu pictured where the secondary button pressed` |
| 6.4 | A session's Terminal, in the pane or over the whole window; where the keys go stands under it | `TerminalSurfaceTest · recordedOutputIsDrawnAsItsPictures`, `TerminalSurfaceTest · theMouseSelectsAndCopyingCopiesIt`, `TerminalSurfaceTest · theKeysAreTheTerminalsAfterAPress`, `TermLookingTest · copying, pasting, finding`, `GalleryTest · every place of the desktop app in a wide window` |
| 6.5 | The tray's alerts, by the same switches | `DesktopHostTest · trayAlertsFollowTheCoreAndAPressOpensWhatItIsAbout`, `WindowTest · without a tray it is said once` |
| 6.6 | Files over a session or the form; a link from anywhere to the window that is open | `WindowTest · files let go over a session are attached to it`, `DesktopHostTest · filesDroppedOnTheFormAreAttached`, `DesktopHostTest · anotherStartsLinkAsksBeforePairing`, `SystemPartsTest · aSecondStartShowsTheFirstAndHandsItsLinks` |
| 6.7 | The keys at the head of the list: usage, filter, sort, search, new session, which computer; the dot on an unread card | `WindowTest · the list is narrowed from its one field and ordered from a small box` |

## 7. All servers together

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 7.1 | The server's key over the list › All together; History and "Set for later" follow it | `HomeMoreTest · with two servers the chip chooses them`, `FullHomeTest · T-7_1 with all servers the one that is away`, `HomeListsTest · T-7·1 a server that doesn't answer is named` |

## 8. Agent programs as they are now

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 8.1 | In the chat, at its end: once, from now on, or leave it; the card says that it waits there | `IsolatedTest · allowing for this session names the very showing`, `IsolatedTest · always comes after the owner's hand`, `FullHomeTest · T-12_8 a command that is held back waits on its card` |

## 9. Coming from the older program

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 9.1 | Server (its installer) | Not in the apps |
| 9.2 | Server; pairing again is the apps' first page | `WelcomeTest · pasting the link from the first meeting pairs the server` |
| 9.3 | Server (its installer) | Not in the apps |
| 9.4 | Server for its releases. No phone gets the older program's app from a server | Not in the apps |
| 9.5 | Phone: the older app is taken off first, for this one has another key; the pairing page, the installer and the release's notes say so. What is found at the first start without this app's mark is deleted unread, then pairing. Computer: nothing of the older one is read | `FirstStartTest · CS-6 another app's files`, `ManifestTest · the app is Nebrio` (phone), `FoldersTest · an older desktop app beside this one is told of` |
| 9.6 | Server | Not in the apps: a file of the project's |
| 9.7 | Computer: said once, with how to remove it, until OK is pressed | `DesktopHostTest · anOlderDesktopAppIsToldOfUntilReadAndThenNoMore`, `FoldersTest · an older desktop app beside this one is told of` |

## 10. The pairing link on a phone

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 10.1 | Server for the page. Phone: its button opens the app, which asks before it pairs; computer: the link comes to the window that is open | `ArrivalsTest · TS-35 a pairing link from outside is asked about`, `WindowTest · a link another start handed over is asked about` |
| 10.2 | Server (its page) | Not in the apps |

## 11. How much an isolated session may reach

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 11.1 | The form › May reach › No internet | `StartIsolatedTest · what it may reach, a list with its warnings, and no internet` |
| 11.2 | The form › More › Clean start | `StartIsolatedTest · everything under more` |
| 11.3 | Two lines of the form, apart | `StartIsolatedTest · everything under more` |
| 11.4 | The form, what is set for later, what waits in the line | `IsolatedSessionsTest · every choice of the new-session form goes with a schedule` |
| 11.5 | A server's settings › Isolated sessions, no internet for those that agents start | `SettingsTest · T-1·6 TS-5 three ways` |
| 11.6 | Server; the start's refusal is said in the form in its words | `KeysTest · aFailedStartIsSaidOnce` |
| 11.7 | Server; what it tried is counted and named in the details | `IsolatedTest · what it tried without internet` |
| 11.8 | The details, and the boxes under Agents | `FullHomeTest · T-11_4 a card says how little an isolated session reaches`, `IsolatedTest · everyone at work has a box in the details` |
| 11.9 | Server | Not in the apps: always so, there is nothing to choose |

## 12. Isolated sessions that are easier to live with

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 12.1 | As 13.2 changed it: the card, the details and the form say whether what runs inside can use the sign-in | `AccountsOnSessionsTest · an isolated session's card and page say` |
| 12.2 | The form › More; in the details, when it finishes and that it did | `StartIsolatedTest · everything under more`, `IsolatedTest · more time names the end that was seen` |
| 12.3 | On the notification or alert, the banner, the details | `EndNoticesTest · it is heard once` (phone), `EndTrayTest · moreTimeIsGivenOnTheAlertOnceAndTheAlertGoes` (computer), `FullHomeTest · T-8_1 T-12_3 the word before the end`, `IsolatedTest · more time names the end that was seen` |
| 12.4 | The form › May reach › Only chosen places; the lists beside the presets | `StartIsolatedTest · what it may reach`, `LaterScreensTest · a list opened to agents is asked about` |
| 12.5 | Details › Permissions, what it reached, what is unusual first | `IsolatedTest · TS-49 TS-70 the unusual stands first` |
| 12.6 | Its work: push and pull request with title and text to change; discard after a question | `WorkTest · TS-74 exactly what stands in the boxes is pushed`, `WorkTest · throwing it away asks in the server's words` |
| 12.7 | A server's settings › Isolated sessions › Kept copies | `LaterScreensTest · only copies whose work is safe are thrown away together` |
| 12.8 | A server's settings › Isolated sessions › Presets; the form's first line | `LaterScreensTest · a new preset needs a name`, `StartIsolatedTest · a preset fills in the form` |
| 12.9 | On the page of kept copies: the packages' size and emptying them | `LaterScreensTest · copies that aren't as they were seen are read again, and the packages are emptied` |
| 12.10 | The form › More › a browser; its pictures with the work | `StartIsolatedTest · everything under more`, `WorkTest · TS-84 one file's comparison, and a picture the session's browser took` |
| 12.11 | The form: three lines, the rest folded | `StartIsolatedTest · three lines, nothing chosen` |

## 13. What the makers' terms ask

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 13.1 | Agent's page › Accounts: adding opens the agent's own sign-in in a terminal; what is shared is chosen; the switch says what stays. The account's name in the details, under Session; restarting asks which | `AgentAccountsScreensTest · an account is added by name`, `AgentAccountsScreensTest · using another asks the owner`, `AccountsOnSessionsTest · a session names its account`, `AccountsOnSessionsTest · started afresh from the list's menu`, `GalleryTest · every place of the phone app upright` (picture `agent_accounts`) |
| 13.2 | The same page › Isolated sessions; the form says it before every start and leads there | `AgentAccountsScreensTest · signing in for isolated sessions says whole what it means`, `AccountsOnSessionsTest · the form says what the sign-in inside means` |
| 13.3 | Server (its door) | Not in the apps |
| 13.4 | Nothing of accounts stands where a limit is spoken of, and nothing of a limit beside the accounts, a computer's wide window included | `AccountsOnSessionsTest · at a limit no session names an account`, `AgentAccountsScreensTest · in a computer's window they stand alone`, `AgentAccountsScreensTest · the agent's page leads there and shows nothing of it beside the allowance` |
| 13.5 | The first page, and the end of the settings | `AccountsOnSessionsTest · the first page says that this isn't the makers' program` |

## 14. The font of words

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 14.1 | Settings › Appearance › Font | `DayToDayTest · text size and font take effect at once`, `FontsTest · each family has its own regular and its own bold` |
| 14.2 | Everywhere | `FontsAndDetailsTest · a path keeps its own font`, `SaidOnceTest · words are in the chosen font`, `FontsTest · in the font of code` |
| 14.3 | The launcher, the window, the tray and the packages have the spiral, drawn from the owner's file | `IconTest · every form shows the spiral`, `IconTest · the launcher's icon is the look's drawing` (phone) |

## 15. MCP servers at work

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 15.1 | The card, the session's band and Details › Commands and MCP: the commands and, beside them, the calls to MCP servers | `RunningCallsTest · T-15·1 both numbers stand` |
| 15.2 | Server: what counts and from when. The apps show the number it sends and never keep an old one; not known is never said as none | `RunningCallsTest · TS-100 T-15·4 not known`, `RunningCallsTest · T-15·3 while its computer is away` |
| 15.3 | A tap on the number: server, tool and how long, in the one sheet of what is waited for; "Ask it to stop" on one in the background | `RunningCallsTest · T-15·3 a tap lists server, tool and how long`, `RunningCallsTest · TS-101 asking to stop names exactly that call`, `AwaitedTest · T-15·3 a call in the background has one row` |
| 15.4 | Where a server doesn't tell, nothing is said | `RunningCallsTest · TS-100 T-15·4 not known` |

## 16. Speaking on when something is in the message box

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 16.1 | Holding Send, on an empty box and a full one; the grey words say so, and there is no key "Speak" anywhere | `HoldTest · T-16·1 an empty box`, `HoldTest · T-16·2 where nothing can listen`, `HoldSendTest · T-16·1 an empty box listens`, `HoldTest · T-16·1 T-16·3 with words in the box`, `HoldSendTest · T-16·1 T-16·3 held with words` |
| 16.2 | Settings › Speaking, "When Send is held down"; what can't be done is said in a line | `HoldTest · T-16·2 set to later`, `HoldSendTest · TS-122 T-16·2 what can't be done`, `HoldSendTest · what holding does is the device's`, `OutsideTheAppTest · TS-122 holding Send where the microphone is forbidden` (phone) |
| 16.3 | Felt and seen when it has begun, then the bar with "Stop" and "Forget what was said"; a short press sends | `HoldSendTest · T-16·1 T-16·3 held with words`, `HoldTest · T-16·1 T-16·3 with words in the box` |
| 16.4 | In the message box itself | `HoldSendTest · T-16·4 the words go where the cursor is`, `InTheBoxTest · T-16·4 a blank stands`, `InTheBoxTest · however the person types round it` |
| 16.5 | The session's box and the form for a new session; a side question by its own microphone; the mouse holds as a finger does; Ctrl+Shift+Space, and an action of its own for a screen reader | `HoldTest · T-16·5 from the keyboard`, `HoldTest · T-16·5 on the desktop the mouse button`, `HoldTest · T-16·5 a screen reader`, `HoldTest · T-16·5 a side question`, `SpeakTest · spoken into the form for a new session` |

## 17. Keeping the agents up to date

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 17.1 | Agent's page › the program under "Programs": the switch, off until it is turned on, with what it does | `UpdateScreensTest · T-17·1 the switch is one press`, `AgentUpdateTest · TS-116 TS-118 turning the switch on` |
| 17.2 | The same page, beside the switch: whether the program updates itself, and the press that changes it after a yes | `UpdateScreensTest · T-17·2 who else updates the program`, `AgentUpdateTest · TS-119 the program's own updating changes only after a yes` |
| 17.3 | The same page: that it waits for a quiet moment, what it came to, and what was updated and when. The updating itself is the server's | `AgentUpdateTest · A-50 TS-120 what an update came to`, `UpdateScreensTest · T-17·5 where a container keeps the program` |
| 17.4 | The same page: "Is there a newer one?" and "Update now" | `SetupScreensTest · the server's question for an update is shown whole` |
| 17.5 | Agent's page › Copilot CLI, only where the server names it. What counts as it is decided by the server | `UpdateScreensTest · T-17·4 Copilot CLI has a row`, `AgentUpdateTest · Copilot CLI stands where the versions stand` |

## 18. Sub-agents become isolated sessions

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 18.1 | The list, the session's page, the chat: one row, not two, saying who asked for what | `InPlaceTest · the page says who asked`, `InPlaceTest · its card and its line say`, `IsolatedTest · a helper an isolated session stands for` |
| 18.2 | Server | Not in the apps: the server and the agent's own settings force it |
| 18.3 | Server | Not in the apps: the server judges it |
| 18.4 | The question, as any other: which it is, why, the beginning of the task | Not in the apps by itself: the server asks it like any other question, and the app shows it as one |
| 18.5 | The sub-agent's place in the chat and the page of the isolated session say the server's record; a question from inside is on the parent's page too | `InPlaceTest · TS-127 only what came to its end`, `AwaitedTest · T-19·2 every kind stands in one list`, `SamplesTest · TS-127 an outcome` |
| 18.6 | The session's page: when it ends, a press to keep it, a press to stop it | `InPlaceTest · TS-129 one nobody waits for`, `IsolatedTest · TS-127 TS-129 one in place` |
| 18.7 | Server | Not in the apps: it is about what the agents send each other |
| 18.8 | A server's settings › Isolated sessions, under "always": what it can't catch, and what workflows do | `SettingsTest · TS-137 while isolated`, `LaterScreensTest · TS-137 while always` |

## 19. Background tasks show as long as they run

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 19.1 | The card stands under "Working" with "Waits for 12 agents and 1 command"; it is told as finished at the step to rest, once | `AwaitedTest · T-19·1 one sentence says`, `AwaitedCardsTest · a card says what its session waits for`, `AwaitedTest · TS-143 what waits is never told as done`, `AwaitedTest · the news that it finished says what failed` |
| 19.2 | A tap on that line in the session: the sheet "Waits for" (at a computer the third pane), every kind in one list, those a command started under it; what can't be seen is said | `AwaitedTest · T-19·2 every kind stands in one list`, `AwaitedTest · T-19·2 a dozen under one command`, `AwaitedTest · T-19·2 what can't be seen`, `WaitsForTest · every sample is drawn` |
| 19.3 | Server for the command `nebrio work`. What it announces is a row like the others, in its own words, and one that ended without a word has no tick | `AwaitedTest · TS-141 a script's words`, `AwaitedTest · T-19·3 what doesn't count stands below with why`, `WaitsForTest · TS-144 only what is known to have ended well` |
| 19.4 | The row's key: "Doesn't count", this one or all like it in the project; "Counts after all" in the same place | `AwaitedTest · T-19·4 it can be said of this one`, `WaitsForTest · what can be said of one`, `AwaitedTest · where the person said it doesn't count` |
| 19.5 | The widget, the standing notification, the news, the window's title and the tray have the card's sentence | `AwaitedTest · card, standing notification and widget say the same`, `AwaitedTest · the window's title says it too`, `OutsideTheAppTest · TS-141 what a script calls its work` (phone) |

## 21. What Claude Code runs on

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 21.1 | Settings › the server › Claude Code › "What Claude Code runs on": each with its name, what it is, who is paid, how it stands; "For new sessions" on one of them. Codex keeps its accounts, behind its own tab | `RunsOnTest · one list`, `RunsOnTest · changing what new sessions start on`, `RunsOnScreensTest · the list says of each` |
| 21.2 | "Add" there asks what it is. A subscription goes on to its own sign-in; the rest open the form, with the services by name, the address filled in, "Try the key" before "Save" | `RunsOnTest · adding asks first what it is`, `RunsOnTest · a service is chosen from the server's list`, `RunsOnTest · a key for Anthropic has no address`, `RunsOnTest · without the list of services`, `RunsOnScreensTest · adding asks what it is` |
| 21.3 | In the form, above the key: who sees what is written, who is paid, what the service's own documentation says besides | `RunsOnTest · a service is chosen from the server's list`, `RunsOnScreensTest · adding asks what it is` |
| 21.4 | The new-session form: what it runs on, then the models of that. On the session's page. Moving: the session's page › "Move to another provider" | `RunsOnTest · a start chooses from the list`, `RunsOnTest · what a session runs on is said`, `RunsOnScreensTest · a new session is started`, `RunsOnScreensTest · a card names what its session runs on` |
| 21.5 | Nothing changes over by itself, and at a subscription's limit no other subscription is among what a session can go on with | `RunsOnTest · TS-94 at a subscription's limit` |
| 21.6 | Server: one place decides what goes into a session's environment and settings | Not in the apps |
| 21.7 | What was there is in the list with its name, key and folder: the list is worked out by the server | `RunsOnTest · one list` |

## 22. A question waits for ever, and what a session started stands under it

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| 22.1 | On the card and on the session's page: what is asked and the answers, on any day after; the time itself is in the details under Session. One notification, when it begins. An isolated session says that its time is paused and how much is left. A start that stands at the question of trust waits on its card | `WaitsTest · a question of thirty days`, `WaitsTest · a menu is told once`, `WaitsTest · while an isolated session waits`, `WaitsTest · a server of 1_0_0`, `StartedByTest · what one two levels below asks`, `StartedByTest · its own and those from below at once`, `StartedByTest · an isolated session's own page answers it`, `StartedByTest · one that lapses`, `StartedByTest · a parent that has ended asks`, `StartedByTest · one notification for the session at the top` |
| 22.2 | In every list and in History: indented under its starter, at any depth; dimmed starters above one that alone was found; an ended starter for as long as something under it works | `StartedByTest · at any depth, in every order`, `StartedByTest · one below wants the person`, `StartedByTest · its starter has ended and stays`, `StartedByTest · only the one below is found`, `StartedByTest · a folded group says`, `StartedByTest · a starter its server doesn't know`, `StartedByTest · finished, it leaves the list` |

# G

| Point | Where, on the phone and at the computer | Test, or why not |
|---|---|---|
| Seen | Agent's page › Programs › Copilot CLI, beside the agents' own versions; no row where it isn't there | `AgentUpdateTest · Copilot CLI stands where the versions stand`, `UpdateScreensTest · T-17·4 Copilot CLI has a row` |
| All that is done | Its page says that keeping it current is all Nebrio does with it | `UpdateScreensTest · T-17·4 Copilot CLI has a row`, `AgentUpdateTest · Copilot CLI stands where the versions stand` |
| Only with a yes | "Update now" shows the server's question whole; a look asks nothing and changes nothing | `SetupScreensTest · the server's question for an update is shown whole`, `AgentUpdateTest · a look is a tap` |
| Nothing untrue | What an update came to follows the version found; "up to date" only where the newest is known; what isn't understood leads to nothing said | `AgentUpdateTest · A-50 TS-120 what an update came to`, `AgentUpdateTest · a newest version that couldn't be learned`, `AgentUpdateTest · a server that can't keep programs current` |
| By hand | Where the updater can't, the exact command to copy | `AgentUpdateTest · Codex installed by another user`, `AgentUpdateTest · in a container the reason and the command` |
| No harm | Server: which program it is, how it is run, what is read of it | Not in the apps: a device runs nothing on the computer |
