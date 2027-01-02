# The app

One app for Android, Linux, macOS and Windows. The rules of the code are in `ARCHITECTURE.md`, every point of the needs with its test in `WALK.md`, the voice in `VOICE.md`, sizes and times in `NUMBERS.md`, a first try in `TRY-IT.md`,
what only a real device shows in `phone/REAL-PHONE.md` and `desktop/REAL-DESKTOP.md`. `../CONTRIBUTING.md` has every command.

    export JAVA_HOME=/opt/jdk ANDROID_HOME=/opt/android
    ./gradlew --offline :core:desktopTest :look:desktopTest :screens:desktopTest :phone:testDebugUnitTest :desktop:test
    ./gradlew --offline :together:whole             # on the real server of this tree, the window and the phone too
    ./gradlew --offline :phone:lintDebug            # a call an Android 10 lacks is an error

The tests of `screens`, `look`, `phone` and `desktop` also draw every picture (`gallery/`, `look/gallery/`, neither is in the repository). The samples the tests read, and the source of the core's model, are the tree's `../contract`.

## What is there

| Where | What |
|---|---|
| the package `nebrio.model` | the contract's `kotlin/`, compiled in from `../contract`; `wire/` reads tolerantly and writes only what an app sends |
| `core/…/connection`, `sending` | every paired server at once: ways to it, pinning, events into one picture; requests, the outbox |
| `core/…/home`, `window`, `news` | the list, cards, notifications, tray, widget, where the person is, panes and their widths; the desktop's own words |
| `core/…/talk`, `speaking`, `changes`, `diagram` | a session, its asks, box, sheet "Waits for", terminal; the form for a new one; speaking; what changed; diagrams read and laid out |
| `core/…/manage`, `tools` | accounts, providers, setup, updates, files, web pages, settings, the debug log |
| `core/…/isolated`, `later`, `sealing` | isolated sessions, their work, the agent's own questions, presets; what is set for later; what a server needs for them |
| `core/…/platform` | what a device must give; `InMemory*` are the tests' stand-ins |
| `look` (package `atlas`) | colours, letters, measures, movement, the parts, the picture of a diagram, the icon. No session, no words |
| `screens` | the pages, and in the root package the joints: the only code that sees `App`. `apps/` is what both apps share without Compose |
| `phone`, `desktop` | what only the system can do: one `AppPlatform` and one `Surroundings` each |

## How it is joined

| From | To | Call |
|---|---|---|
| an app | the core | `App(AppPlatform, …).start()`, then `arrive`, `link`, `share`, `closeAndWait`, `crashed` |
| an app | the screens | `WholeApp(app, Surroundings)`. A diagram needs nothing of the app |
| a screen | the core | a picture and a `…Does`; the joint makes the mind and passes each call on |
| any part | a server | `connections.request(server, …)` or `ServerLink.act(server, confirmed) { id, confirmed -> … }`; each yes goes along with those before it |
| card, notification, widget, tray, session | what is waited for | `home.WordsAwaited`, one sentence for all |
| the sheet "Waits for" | Home's news | `alerts.saidDoesntCount(server, session)` |
| whatever needs the owner | one question | `OwnerMind.sure(title, says, yes)` |
| the connection, on 1009 | sending | `requests.tooLargeOn(channel)`: the message comes back with the reason |
| a server's page | the log and what waits, of that server alone | `nav.openLog(server)`, `nav.openWaiting(server)`; `nav.narrowed` says which |
| a page of a folder, or a site | a browser at the computer | `Outside.openInBrowser(url)` gives a `PageInBrowser`; the desktop's `WebPages` opens one door on loopback for it (TS-146). On a phone: the system's viewer |
| a link inside such a page | another app | `WebRules.otherApps` and `Outside.openFromPage`: `geo`, `mailto`, `sms`, `tel`, by a tap, after the whole address was seen |
| the first start on a phone | what isn't this app's | `FirstStart`, then `FolderMark.claim` |
| the release | version, signing | `version.json`, for both apps; `-Pnebrio.signing.*` or `NEBRIO_SIGNING_*`; without all four the phone's release is unsigned. Who looks after the desktop packages: `../package/maker.json` |

`leave()` is quiet until the app is opened; `disconnectByPerson()` until the person connects again. Whoever takes a mind (`app.helper(…)`, `app.sealed(…)`) closes it.

## What was chosen

How the words are chosen is in `VOICE.md`. Here is what a person meets.

**The list**

- **Order**: what needs input first, then what is ready for review, what works, what is completed. An account's trouble offers: mend it, wait, do it otherwise.
- **All computers together**: a card names its computer in every group; a folded group opens while somebody under it waits, on either computer.
- **One field finds and narrows.** What is typed narrows at once; a project or computer taken from it becomes a word under the field. A second word of the same kind takes the first one's place. A project that is gone stays there, greyed, until it is taken out; a computer that is forgotten takes its word with it. Narrowing begins the list at its top. Escape empties the field first, then closes.
- **A computer that is away** folds to one mark on top; its cards stay, faded.
- **A card's last line breaks** onto a second rather than being cut. The permission mode is a sign there and no word; a press and hold says its name, and so does a screen reader. An isolated session's closed box stands beside it.
- **"after 6 min of work"** on a card that waits, "for 6 min" on one that works: beside a question the plain number would be read as how long it has waited.
- **A dismissed notice** stands as one line at the foot of the list, "Dismissed", until its matter is over; a press brings it back. When its matter, its buttons or its weight changes it is a new one and stands on top again. "Details" opens it where it stands.
- **Three keys at the foot**: Sessions, History, Settings, on these pages and not inside a session. Home has no title; the key at the head's end names the computer and opens the choice of computers. On a phone 360 wide the mark is drawn smaller for it, so that about eight letters stand whole; a name a little longer is drawn smaller, down to 11, before it is cut.
- **Two versions apart** (app and server) is looked at again every 30 minutes. Passing trouble of a provider is told after 15 minutes, since most of it is over by then.

**Yes and no**

- The no stands at the left and the yes at the right, of equal width and height (48 to 50), in every ask and at the foot of every sheet (`parts/Answers.kt`, look's `AnswerRow`); colour and sign tell them apart. They stand one above the other only where the words truly don't fit. A tool's question in a session has three of a size in that row, Always between the two; a sign goes, and the words are drawn a little smaller, before they wrap. "Always" opens what it reaches and is "Always allow" for the ear. "Approve all 3" only after the end of each was in sight. The look's `Confirm` keeps the yes at the end side and takes no press until it has opened.
- **Work on the computer itself** (`outside`) is approved in the app alone, after the owner's check; outside it there are "Deny" and "Open", on the banner too. The server is told how the owner was asked (`OwnerAskedBy`).
- **A page's own link** is asked about by its address; the question a page would like to ask is never shown.
- **An agent that never asks** is asked about with what it would have in its hands here, a line each, and the safer ways beside the yes.
- **What several devices answered at once**: the first counts, and the others say so. An agent's choice that reads like a yes or no of any app's ("Allow", "Deny", "Accept", …) never becomes a button of a notification (NS-14), whatever words this app uses itself.
- **A session that is only watched**: what it asks is answered in the app like any other's; only typing is left to its terminal, and the sentence says so.
- **A banner whose computer isn't connected** has no buttons and says why; a tap still opens it. A notification already posted keeps its buttons, and a press then says that nothing was sent.
- **A move or restart that would stop work** is asked in the server's words; a move that also costs asks twice, each in its own words.

**A session**

- **What is asked below it** is asked by the session at the top (DESIGN §10.4): `HangingTree.needs` is the one list, oldest first, which the card, the page, the notification, the widget and every count read.
- **Its details** are a page over the session's own on a phone, of its size whatever part is open (look's `FullPane`): head and foot stay, the rest scrolls. Back, the arrow or a pull down from the top closes it. On a tablet held sideways and a desktop they are the third column.
- **The form for a new session** has every box on one grid (look's `EqualGrid`): two columns, one at the largest letters, an odd one over both. The filter, the permission rules and the kinds of a service stand on it too.
- **While it waits for the person** the line over the message box says "Needs input" and not what the agent last said of itself.
- **A session opened anew opens on its conversation.** In a narrow window what was left open beside another one (Changes, a sub-agent, the terminal) used to come back over it, so its text didn't show; that was the cause of the text that came late or not at all in the demo's pictures (`AppWindowTest`, `OpenedAgainTest`).
- **A session left for a moment and opened again** could leave the list drawn in its place in a narrow window until something else moved: the window was redrawn during the short stop at Home, and the way back brought the same page as before, which a `StateFlow` doesn't tell. The window now follows a count of the moves (`Navigator.moves`), not the page alone (`AppWindowTest`).
- **A stopped session** says when it starts again, or whose word it waits for. Where the server doesn't say whether the end is known, nothing is said of a limit. A server's own sentence at a limit is quoted (TS-94).
- **Quoting a message** puts it where the cursor is, by the paragraphs that were ticked.
- **Attach** offers a photo, pictures, files, in that order: the camera is what a phone has and a computer hasn't. A photo is 2,576 pixels on its long side, pressed at 90 of 100, on both apps. A long file name is cut as the server cuts it, its beginning and its end left.
- **A command** is marked by a small square before it, not by a shell's prompt: it isn't always a shell that runs it.
- **Holding Send speaks**, and no box has a key of its own for that (the owner, twice). On an empty box it speaks whatever holding is set to; Send is alive there: not lit, but on a small foot in the main colour, which only a key that is there to be held has and which rises through it while it is held; the grey words say "Hold ↑ to dictate", and a short press says so too instead of doing nothing. Where nobody here could listen the grey words promise nothing and Send is dim. By the way has a microphone beside Ask instead (the owner): there a press begins and another ends it, and holding Ask does nothing of its own. What was heard stays one piece, so dropping takes away only that. A take that grew too long says so in the contract's words.
- **A session whose news couldn't be read** stays as it was, and says "May have moved on" on its card and on its page.
- **The sessions that ended** are under History.

**Isolated sessions**

- With the switch for the internet off, the further reaches stand there dimmed, with why. Those still running with it can be ended by one press. A reach the project's wall forbids keeps its own line beside the wall.
- Whoever signs in with a key of their own hears nothing of a sign-in (DESIGN §10.16).
- "Disk and memory" is a section of their settings, not a page.
- **A server in a container** says why it has none, and offers nothing to install, make or sign in to there. How a server is updated is its own sentence, as it comes.

**The connection**

- An address of the same private range as one of the device's own counts as within reach directly; one on the device itself always does. Which ways are shaky is kept for each address and network.
- **A server on this very computer** isn't tried while the system says that there is no network at all.
- **The standing notification on a phone** says one line: who waits, else an agent that stands still, else a computer out of reach, else what works, else that it is quiet. A tap opens what its line says at that moment, never what it said when it was drawn; its one button is "Disconnect".

**Figures and drawings**

- **Meters** say "43% used", and change colour at 75 and 90 %, in what is said of them too (LISTS 19.8).
- **Tables**: one level of width is looked for that all columns share, and none gets more unless a word of its own needs it. They scroll sideways only when the longest words don't fit. Where a column stands is what its writer said in the line under the headings, and nothing is guessed from its cells; figures are of equal width in every cell.
- **A list at its very top** stays there when a note comes in above its first row (`manage/Kit.kt`, `PageFrame`): so what a press came to is seen.
- **Diagrams**: the app draws them itself. One line that isn't understood makes the whole its text. Styles, links and actions in a source are passed over.
- **Code** goes from left to right in every language, in Cascadia Mono. A hidden character is written `⟨U+202E⟩` and drawn with two marks this face has, `❮…❯`. A row of the terminal is exactly as high as the face makes itself, in whole pixels, or frames would be torn.

**The apps**

- **Keys in a file**: only on a computer without any keychain. It is said once in the window, and stands in the settings under the servers.
- **What was waited for on a computer**: finished news there holds numbers only, no words of the agent's, since the system keeps such news in lists others can read.
- **The page of licences** (Settings, "This app") shows what the package brings: `NOTICES`, `licences/`, `notices.json`. They are made by `../notices/`, which has the only lists: the phone's come in by `-Pnebrio.notices=<folder>`, the desktop's with the package. A build without them says that it has none.
- **Swiping** is for phones and tablets. Where one points, `Swipeable` stands still and swallows a drag; a card's menu has all a swipe can do.
- **The door for a page** (desktop) hands on no cookies, serves one request for each connection, and closes after three hours, with the connection, and with the app.
- **Drafts** on a phone are kept in the state Android keeps for a screen, up to 256 KB, in no file.
- **`targetSdk` 36** is the newest that Robolectric runs, so the newest that is tested. **OkHttp 5** tries a name's next address beside one that stays silent (`Tls.client`); on Android it brings a provider of its own into the manifest (`androidx.startup`), closed to other apps.
- **Tests** use Compose's first runners, in one place (`uitest/Runners.kt`): their waits are placed for them.
- **Words** are written out once each (`PageWordsTest`); a second name for the same words points to the first.

## What isn't done

- Gradle keeps no descriptions (POMs) of the parts without a network, so its list of parts then names no licences and warns of each. The notices take them from `../notices/by-hand/poms/`.
- Sankey, C4, block, requirement, packet, kanban and architecture diagrams are shown as their text.
- The desktop packages are made by `packaging/` (`sh packaging/test.sh` tries them). The `.deb` was built, installed and started here; `.rpm`, `.dmg` and `.msi` were tried on stand-ins alone, and the AppImage without its makers' runtime.
- A desktop page's three hours count from its opening here, some seconds after the server's own.
- A site that signs in by cookie doesn't stay signed in through the door; a server's page that sandboxes itself without `allow-same-origin` would be refused there.
- A light look is drawn and tested, but nothing chooses it.

## What couldn't be tried

- The tests of each module run against their own server (`testing/FakeServer.kt`), which answers with the samples. The real server is met in `together/` (`:together:whole`), with fake agents; no real agent was tried.
- No phone and no emulator: Robolectric, for Android 15 and 16; for 10 to 14 lint alone. Never run: the real key store, Doze, the installer, a camera, a real keyboard or listener, and what Android says when the older app is still there (`phone/REAL-PHONE.md`).
- No macOS, no Windows, no real tray, keychain, browser or window manager (`desktop/REAL-DESKTOP.md`). The desktop's real window ran on a bare display of our own.
- No screen reader has read it; names, roles and order are checked in the tree alone.
- The waits for mobile networks are reckoned, not measured.

## How the numbers in tests and comments are meant

- `A-n`, `C-n`, `V-n`, `T-n.m` are COVERAGE's; `AS-`, `CS-`, `VS-`, `NS-`, `TS-` are SAFETY's; `M-n` is the measuring list's.
- In a test's name `T-2·1` is T-2.1, because a name in Kotlin can't hold a dot. `§1 6` is N-1.6.
