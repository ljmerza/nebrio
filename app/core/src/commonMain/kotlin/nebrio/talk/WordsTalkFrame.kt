/**
 * What is short in a session: its buttons, headings, fields and the keys of its terminal. Whole sentences are in [Words]. A button is what the
 * person says by pressing it (VOICE.md).
 */
package nebrio.talk

object WordsTalkFrame {
    // ---- the band at the top: what each value is
    const val bandModel = "Model"
    const val bandEffort = "Effort"
    const val bandProvider = "Provider"
    const val bandFreedom = "Permission mode"
    const val bandSealed = "Isolated"
    const val bandComputer = nebrio.home.WordsHomeFrame.filterComputer
    const val bandProject = nebrio.home.WordsHomeFrame.filterProject
    const val bandFolder = "Folder"
    const val bandAgent = nebrio.home.WordsHomeFrame.filterAgent
    const val bandState = "State"

    // ---- the chat
    const val goToNewest = "Jump to latest"
    const val showOlder = "Show earlier messages"
    const val tryAgain = "Try again"
    const val openFold = "Show steps"
    const val closeFold = "Hide steps"

    // ---- a message's menu
    const val menuCopy = "Copy"
    const val menuSelect = "Select text"
    const val menuGoBack = "Rewind to here"

    // ---- the titles of the sheets
    const val sheetFreedom = "Permission mode"
    const val sheetRename = nebrio.home.WordsHome.rename
    const val sheetGoBack = "Rewind"
    const val sheetMoveAgent = "Switch to the other agent"
    const val sheetMoveProvider = "Move to another provider"
    const val sheetSendLater = "Send later"
    const val sheetPrompts = "Saved prompts"
    const val sheetAskAside = "By the way"
    const val sheetQueued = "Queued messages"
    const val sheetNewSession = "New session"

    // ---- answers that had no words here
    const val always = "Always allow"
    /** The same on its key, where three stand in one row. */
    const val alwaysKey = "Always"
    const val refuseWithWord = "Deny and say why"
    const val refuseWordHint = "Why not, or what to do instead"

    // ---- sending later
    const val laterNextRest = "When this turn is over"
    const val laterLimitLifts = "When the limit resets"
    const val laterAtTime = "At a time you choose"

    // ---- the box's icons
    const val iconSend = "Send"
    /** Send as it is drawn, for grey words that point at it. */
    const val sendPicture = "↑"
    const val iconDictate = nebrio.speaking.WordsSpeaking.speak
    const val iconTerminal = "Terminal"
    const val iconRemoveFile = "Remove this file"
    const val iconStop = "Stop"
    const val iconClose = "Close"

    // ---- the terminal's keys: the label on the key, and its name for a screen reader
    fun keyLabel(k: TerminalPage.Keys): String = when (k) {
        TerminalPage.Keys.Enter -> "Enter"
        TerminalPage.Keys.Escape -> "Esc"
        TerminalPage.Keys.Tab -> "Tab"
        TerminalPage.Keys.ShiftTab -> "Shift-Tab"
        TerminalPage.Keys.Backspace -> "⌫"
        TerminalPage.Keys.Up -> "↑"
        TerminalPage.Keys.Down -> "↓"
        TerminalPage.Keys.Right -> "→"
        TerminalPage.Keys.Left -> "←"
        TerminalPage.Keys.CtrlC -> "Ctrl-C"
        TerminalPage.Keys.CtrlD -> "Ctrl-D"
    }
    fun keySpoken(k: TerminalPage.Keys): String = when (k) {
        TerminalPage.Keys.Enter -> "Enter"
        TerminalPage.Keys.Escape -> "Escape"
        TerminalPage.Keys.Tab -> "Tab"
        TerminalPage.Keys.ShiftTab -> "Shift Tab"
        TerminalPage.Keys.Backspace -> "Backspace"
        TerminalPage.Keys.Up -> "Up arrow"
        TerminalPage.Keys.Down -> "Down arrow"
        TerminalPage.Keys.Right -> "Right arrow"
        TerminalPage.Keys.Left -> "Left arrow"
        TerminalPage.Keys.CtrlC -> "Control C, interrupts what runs"
        TerminalPage.Keys.CtrlD -> "Control D, end of input"
    }
    /** The field to find in a terminal: the match before, the next, putting it away. */
    const val findBefore = nebrio.manage.WordsManageFrame.previous
    const val findNext = nebrio.later.WordsLater.next
    const val findClose = nebrio.home.WordsHomeFrame.closeSearch
    const val terminalTakeSize = "Fit to this screen"

    // ---- the line at the top, what each part can be called
    const val bandMemory = "Context"
    const val bandTokens = "Tokens"
    const val bandCost = "Cost"
    /** A short key for the band, where the full one is too long to sit beside its value. */
    fun bandShort(p: nebrio.manage.BandPart): String = when (p) {
        // What they say names itself: "Opus 5.5", "High effort", a mode with its sign.
        nebrio.manage.BandPart.Model, nebrio.manage.BandPart.Effort, nebrio.manage.BandPart.Freedom -> ""
        else -> band(p)
    }
    fun band(p: nebrio.manage.BandPart): String = when (p) {
        nebrio.manage.BandPart.State -> bandState
        nebrio.manage.BandPart.Model -> bandModel
        nebrio.manage.BandPart.Effort -> bandEffort
        nebrio.manage.BandPart.Freedom -> bandFreedom
        nebrio.manage.BandPart.Provider -> bandProvider
        nebrio.manage.BandPart.Agent -> bandAgent
        nebrio.manage.BandPart.Project -> bandProject
        nebrio.manage.BandPart.Folder -> bandFolder
        nebrio.manage.BandPart.Computer -> bandComputer
        nebrio.manage.BandPart.Sealed -> bandSealed
        nebrio.manage.BandPart.Memory -> bandMemory
        nebrio.manage.BandPart.Tokens -> bandTokens
        nebrio.manage.BandPart.Cost -> bandCost
    }

    // ---- a session's parts, by their full names and by a short one for a row of tabs
    fun partName(p: SessionPart): String = when (p) {
        SessionPart.Overview -> "Overview"
        SessionPart.Side -> sheetAskAside
        SessionPart.Permissions -> "Permissions"
        SessionPart.Agents -> nebrio.isolated.WordsIsolated.boardTitle
        SessionPart.ToolServers -> WordsTalkPages.toolServersTitle
        SessionPart.Commands -> WordsTalkPages.backgroundTitle
        SessionPart.Session -> "Session"
    }
    fun partShort(p: SessionPart): String = when (p) {
        SessionPart.Side -> "BTW"
        SessionPart.ToolServers -> "MCP"
        SessionPart.Commands -> "Commands"
        else -> partName(p)
    }
    /** What the first line of the details says to the ear of the time: "Running for 1 h 24 min". */
    fun runsFor(time: String) = "Running for $time"
    const val projectFiles = nebrio.home.WordsHomeFrame.openFiles
    const val runningFor = "Running for"
    const val lastActivity = "Last activity"
    const val waitsSince = "Needs input since"

    // ---- walking through the computer's folders
    const val walkTitleFolder = "In which folder?"
    const val walkTitleFiles = "Files on the computer"
    const val walkChooseFolder = "Use this folder"
    fun walkAttach(n: Int): String = when (n) { 0 -> "Choose files"; 1 -> "Add this file"; else -> "Add these $n files" }
    const val walkShowHidden = nebrio.manage.WordsManageFrame.showHidden
    const val walkTypePath = "Type a path"
    const val walkGo = "Open"
    const val walkUp = "One folder up"
    // ==== the screens' own words, now the core's
    // ---- the page of a session
    const val sessionChoices = "Session options"
    const val aboutSession = "Session details"
    const val openTerminal = iconTerminal
    const val ctx = "ctx"
    const val cut = "…"
    const val covered = "(a secret is covered)"
    const val cleaned = "(hidden signs are shown)"
    const val loading = "Loading the conversation…"
    const val beginning = "Start of the conversation"
    const val backToSession = "Back to the session"
    /** On a sub-agent's page while it needs input. */
    const val answerInSession = "Answer in the session"
    const val copyTable = "Copy table"
    const val copyCode = "Copy code"
    const val exitCode = "exit code"
    const val outputCut = "Only the end is shown"
    const val step = "Step"
    const val writing = "Writing"
    const val menuFor = "This message"
    const val exactTime = "Sent"
    const val quote = "Quote in message box"
    const val linkTitle = "Open this page?"
    const val linkWhole = "Full address"
    const val linkSite = "Opens"
    const val linkNotSite = "Before the @, so not the site it opens"
    const val linkShown = "In the text it reads"
    const val linkPlain = "Not encrypted (http)"
    const val linkComputer = "A page of the computer's own, opened through Nebrio"
    const val chooseOne = "Choose one"
    const val chooseAny = "Choose any number"
    const val freeWords = nebrio.manage.WordsManageFrame.compatible
    /** Where there is nothing to choose from. */
    const val onlyWords = "Your answer"
    const val secretAnswer = "Type it here: only the agent gets it"
    const val next = nebrio.later.WordsLater.next
    const val keepPlanningWithNote = "What the plan should do differently"
    const val note = "Add a note (optional)"
    const val allowAlwaysTitle = always
    const val rule = "Permission rule"
    const val wider = "Covers more"
    const val narrower = "Covers less"
    const val where = "Applies"
    const val scopeSession = "In this session"
    const val scopeProject = "In this project"
    const val scopeEverywhere = "In all projects"
    const val allowManyTitle = "Approve all of these"
    const val allowManyBody = "Each runs once, exactly as shown. Questions and plans aren't among them, and nothing is always allowed by it."
    const val seeAll = nebrio.home.WordsHome.widen
    const val menuTag = "Something is to be chosen in its terminal"
    const val submit = nebrio.home.WordsHomeFrame.done
    const val current = "current"
    const val main = "main"
    const val agents = "agents"
    const val todo = "Tasks"
    const val turn = "turn"
    const val stepFor = "step"
    const val written = "written"
    const val showWork = "Show what it is doing"
    const val workTitle = "Now"
    const val helpers = nebrio.isolated.WordsIsolated.boardTitle
    const val workflows = "Workflows"
    /** While it waits for the person: how long the turn had taken until then. */
    fun afterWork(turn: String): String = "After $turn of work"
    /** How many the agent has set to work and that are still at it; null: none. */
    fun workForIt(helpers: Int, workflows: Int): String? = listOfNotNull(
        when (workflows) { 0 -> null; 1 -> "1 workflow"; else -> "$workflows workflows" }, when (helpers) { 0 -> null; 1 -> "1 agent"; else -> "$helpers agents" },
    ).joinToString(", ").ifEmpty { null }
    const val writeHere = nebrio.later.WordsLater.message
    const val more = "Add"
    const val photo = "Take a photo"
    /** Pictures alone, by the device's own chooser. */
    const val pictures = "Photos"
    const val files = nebrio.manage.WordsManageFrame.files
    const val fileOnComputer = walkTitleFiles
    const val add = "Add"
    const val sideHint = "Ask a side question without interrupting the work"
    const val sideAsk = "Ask"
    const val sideWrite = "$sheetAskAside…"
    const val sideMaybeCut = "The answer may be longer: it was cut here."
    const val keepPrompt = "Save as prompt"
    /** Where the kept prompts stand, while there are none: what they are for, and how one comes to be there. */
    const val promptsNone = "For messages you send often. Write one in the message box and save it here; then one press sends it."
    const val putBack = "Put in message box"
    const val change = "Edit"
    const val startNew = "Start a new session with this"
    const val keep = "Pin"
    const val kept = "Pinned"
    const val takes = "takes"
    const val atTerminalOnly = "works in the terminal"
    const val sweeping = "clears the conversation"
    const val id = "Session ID"
    const val used = "Tokens and cost"
    fun readAt(at: String) = "As of $at"
    const val condense = "Context is nearly full. /compact makes room."
    const val setAside = "Set aside when it ended"
    const val putBackFile = nebrio.home.WordsHome.bringBack
    const val putBackTitle = "Restore this file to the folder?"
    const val putBackBody = "It was taken out because the computer could run something in it without being asked."
    const val actions = "Actions"
    const val renameHint = "Name"
    const val modelEffort = "Model and effort"
    const val defaultEffort = nebrio.home.WordsHome.defaultModel
    const val clear = nebrio.home.WordsHomeFrame.filterClear
    const val clearTitle = "Clear this conversation?"
    const val clearBody = "It starts again with empty context. What was said so far stays in History."
    const val goBack = sheetGoBack
    const val goBackHow = "Press and hold the message you want to go back to, then choose “Rewind to here”."
    const val goBackTitle = "Rewind to before this message?"
    const val moveYes = "Switch"
    const val endJob = nebrio.home.WordsHome.end
    const val endTitle = "End this session?"
    const val endBody = "The agent stops. You can resume the conversation later."
    const val pickUp = nebrio.later.WordsLater.startAgain
    const val restart = nebrio.home.WordsHome.restart
    const val takeOffTitle = "Remove this from the list?"
    const val takeOffBody = "All that was said stays on the computer."
    const val stopTurn = iconStop
    const val confirmWarning = "Use this one"
    const val task = "Describe a task"
    const val takeFolder = "Other folder"
    const val searchFolders = "Search folders"
    const val newProject = "New project"
    const val newProjectName = "Project name"
    const val create = "Create"
    const val mayAsk = "The computer may ask somebody there first"
    const val subscription = "The agent's own account"
    const val sealedTitle = bandSealed
    const val homeNetwork = "Allow the home network"
    const val readFolders = "Read-only folders"
    const val addReadFolder = "Allow reading this one"
    const val start = "Start"
    const val trustTag = "The agent asks first"
    const val trustTitle = "Trust this folder?"
    const val trustNote = "If you trust it, the session starts, and what the folder brings may run: its settings, hooks and MCP servers."
    const val isolatedConfirmTitle = "Start an isolated session?"
    const val typeHere = "Type into the terminal"
    const val openingTerminal = "Opening the terminal…"
    /** The line between a session and the pane beside it, as heard. */
    const val paneWidth = "Width of the side pane"
    const val partSession = "Session"
    const val whatAnswersDo = "What each answer does"
    const val hideAnswersDo = "Hide what each answer does"
    const val goAhead = "Yes…"
    // ---- the few that take a value
    /** Where an "always allow" holds. */
    fun scope(s: nebrio.model.asks.RuleScope): String = when (s) {
        nebrio.model.asks.RuleScope.Session -> scopeSession; nebrio.model.asks.RuleScope.Project -> scopeProject
        nebrio.model.asks.RuleScope.Everywhere -> scopeEverywhere; nebrio.model.asks.RuleScope.Unknown -> scopeUnknown
    }
    const val scopeUnknown = "Needs a newer app"
    /** What a message on its way can be pressed for. */
    fun outboxAction(a: OutboxAction): String = when (a) {
        OutboxAction.Retry -> tryAgain
        OutboxAction.SendNow -> "Send now"
        OutboxAction.Withdraw -> "Cancel message"
        OutboxAction.StartNew -> startNew
        OutboxAction.SendWhereMoved -> "Send to the new session"
        OutboxAction.Replace -> "Replace that text"
        OutboxAction.OpenTerminal -> "Open terminal"
    }
    fun asksFirst(agent: String): String = "$agent asks first"
    fun leftOut(n: Int): String = "$n more, not shown"
    /** A pick button for a screen reader: "Model: Opus 5.5". */
    fun pickSpoken(label: String, value: String): String = "$label: $value"
    /** A guarded short text, so that a cut or a covered part shows plainly ([ShortText]'s rule). */
    fun shown(t: nebrio.model.common.ShortText): String = buildString {
        append(t.text)
        if (t.cut && !t.text.endsWith(cut)) append(cut)
        if (t.covered) append(" ").append(covered)
    }
    /** The label of a kept prompt's words field. */
    const val promptWords = nebrio.isolated.WordsIsolated.pushTextLabel
    /** The headings of the plans and the scratch files in the Files part. */
    const val plansHeading = "Plans"
    const val scratchHeading = "Scratch files"
}
