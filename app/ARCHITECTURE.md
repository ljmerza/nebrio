# Architecture

Five modules, five rules. How the words are chosen is in `VOICE.md`. `screens/src/desktopTest/.../ArchitectureTest.kt` keeps every rule. It reads the whole
tree, which must break none of them, and for each rule it reads one made-up file that breaks it. That file's failure
is quoted below.

```
phone ─┐                       core   the connection and the minds; pictures (StateFlows of data) and functions
       ├─> screens ─┬─> look   look   colours, words of its own, pieces (package atlas)
desktop┘            └─> core   screens   what both apps draw: home/ talk/ manage/ (the pages), parts/ (shared),
                                         and the joints in nebrio.screens (the only code that sees the App)
```

**1. One way down.** phone/desktop → screens → look and core. Core draws nothing. Look knows nothing of
sessions, servers or agents. Nothing in core, look or screens names Android, AWT or Swing.
`src/commonMain/kotlin/nebrio/talk/Bad.kt: core draws nothing, but imports androidx.compose.foundation.layout.Box`
`src/commonMain/kotlin/atlas/Bad.kt: look knows nothing of sessions, servers or agents, but imports nebrio.model.common.SessionId`
`src/commonMain/kotlin/nebrio/screens/home/Bad.kt: screens names a system (java.awt.Toolkit)`

**2. The apps have no screens, and decide nothing.** phone and desktop may hold composables only for things the system
draws. Each one is listed in `ArchitectureTest.systemDrawn` with its reason, and there are three: the camera's picture
(`CameraPreview`), a server's web page (`WebPage`), a terminal's cells (`TerminalSurface`). Each reaches the screens
through `Surroundings`.
`src/main/kotlin/nebrio/desktop/Main.kt: SettingsWindow is a composable of the app that is not in the list of system-drawn things`
An app takes only the joints of the screens (`WholeApp`, `Surroundings`, `Room`, `ScreensTheme`, `Drops`, `TermSight`, `PageEnd`) and `nebrio.screens.apps`,
and only what a platform supplies to the look (fonts, motion, haptics, Back, pointing, colours).
`src/main/kotlin/nebrio/phone/Bad.kt: the app reaches a screen (nebrio.screens.talk.SessionPane); it reaches the screens through their joints`
`src/main/kotlin/nebrio/phone/Bad.kt: the app draws with a piece of the look (atlas.Button); it draws only what the system draws`
Its words are the core's, those of the desktop's own dialogs too (`core/…/window/WordsDesktop.kt`); neither app has a words file.
`src/main/kotlin/nebrio/phone/Bad.kt: writes its own words "Pair again in a moment"; the app's words are the core's`

**What both apps do that needs neither system** is in `nebrio.screens.apps`: the terminal (`Vt`, `Terminal`, `TermLooking`),
files handed on (`Handed`), an app's own small files (`Kept`), a server's page's rules (`PageGuard`). It draws nothing,
and no screen uses it. Only the terminal's two joints do: `TermSight` (what is looked at in a terminal: the size of its text, the
finding, whose the keys are) goes from the screens to what draws the cells, and `Terminals.kt` puts the core's terminal behind it.
Everything around the cells (the bar, the box to find in, the menu, the questions, a phone's keys) is `parts/TerminalView.kt`, one
for a session's terminal and an agent's own sign-in.

**3. A piece is made once.** Anything two screens need lives in look. No composable is made in two files. The joints share their screen's name on
purpose (`SessionPane(app, …)` → `talk.SessionPane(picture, does, …)`).
`ChangedLines is made in src/commonMain/kotlin/atlas/Lines.kt and src/commonMain/kotlin/nebrio/screens/talk/Pieces.kt`
Words are made once too, in the core: the screens write none of their own (no words file, no string holding a
capitalised word or two words; test tags, keys and `${…}` joins are not words).
`src/commonMain/kotlin/nebrio/screens/parts/Words.kt: the screens keep a words file; their words are the core's`
`src/commonMain/kotlin/nebrio/screens/talk/Bad.kt: writes its own words "try again"`
And the words are drawn in the person's font: a screen never picks the code font by itself. Code (a command, a path,
the terminal, numbers in a table) is drawn by `atlas.Code(text, kind)` or `codeStyle(kind)`, naming its kind.
`src/commonMain/kotlin/nebrio/screens/talk/Bad.kt: draws in mono by itself (t.code); code is atlas.Code, with its kind`

**4. Screens decide nothing: picture in, functions out.** A screen in home/, talk/, manage/ or parts/ takes the core's
picture and a `…Does` interface, plus the few facts it draws. A `…Does` interface names the core's own functions,
and each function does nothing by default. A screen never takes the App, so a test draws it in three lines, e.g.
`SessionPane(picture, object : SessionDoes {}, PlainSurroundings())`. The thin joints in `nebrio.screens` make the
minds and pass every call on unchanged: `HomePane`, `SessionPane`, `ManagePane`, `WholeApp`.
`src/commonMain/kotlin/nebrio/screens/manage/Bad.kt: a screen takes the App` (and `… reaches into the App`)

**5. A device difference is asked of one place.** `Surroundings.room` (One / SideBySide) and `Surroundings.pointing`
(Touch / Pointer) are the only differences a screen may meet. Look answers pointing itself: targets of 48dp, or 32dp
under a pointer (a section's heading is 48dp for both); hover; tooltips with name and shortcut; a menu or sheet as a small box under
what opened it, or from the bottom under a finger; scrollbars;
selectable text. `Panes` is the one place pane widths are decided: it tells the core's `WindowMind` the window's size
and reads back what stands where (list, session, pane), one at a time under 900 units, and adds the details beside a session and the page
beside another in 5M. An agent's accounts stand alone: never beside usage or the list. A screen names no target itself.
`src/commonMain/kotlin/nebrio/screens/talk/Bad.kt: names a target itself (Metrics.target); Atlas.target answers for a finger and a pointer`
What is really a fact of the device (notifications, how the app updates) is read by a joint and handed in as a
fact. No screen ever writes `if (desktop)`.
`src/commonMain/kotlin/nebrio/screens/home/Bad.kt: asks the device (desktop) instead of Room or Pointing`

**What is drawn once.** What can lie over any screen has one place in the code, `WholeApp`: the banner, the passing
note, the card menu, the servers' questions, an arrival waiting, the share sheet, the new-session sheet, and carrying
on with another provider, the file viewer, and the person's own choices (font, text size, scale, through
`atlas.AtlasChoices`). Words: everything a picture says is the core's, and the look's own few words are the core's
too (`parts/Theme.kt`'s `ScreenStrings`). The owner's question
(`parts/Owner.kt`) is drawn there too: whatever needs the owner asks the core, and one place answers.

**Every page is reached.** A page belongs to a joint, and a row leads to it: Home's server page and lists through `HomeWays`, a session's pages
through its details and the tabs over the pane (the core's `PaneContent`), settings and a server's own through `Place`. A row is drawn only where it leads somewhere (`HomeWays.hasSettings`).
`EveryPageTest` goes there from Home by pressing, on a phone and at a computer; a new page gets its presses there.
