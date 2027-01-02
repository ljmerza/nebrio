package nebrio.home


/** What stands around the list and in the marks: titles of sheets, names of icons for the ear, short tags. What a picture carries itself isn't here ([WordsHome]). */
object WordsHomeFrame {
    // ---- the sheet for ordering and folding
    const val orderTitle = "Sort"
    const val filterTitle = "Filter"
    const val filterProject = "Project"
    const val filterAgent = "Agent"
    const val filterComputer = "Computer"
    const val filterClear = "Clear"
    const val done = "Done"
    const val computerKey = filterComputer
    const val swipesTitle = "Swipes"
    /** Said with a key of the head whose matter isn't at its usual. */
    const val changed = "changed"
    const val fold = "Collapse"
    const val unfold = "Expand"

    // ---- pages reached from Home
    const val whatIsLeft = "Usage"
    const val thisApp = "This app"
    const val endedTitle = "History"

    // ---- the debug log's presses (on "This app")
    const val debugLogTitle = "Debug log"
    const val debugLogOn = WordsServers.serverLogSwitch

    // ---- icons, by what they do (a screen reader reads these)
    const val iconMore = "More"
    const val iconSettings = "Settings"
    /** What of this app alone is set, behind a row of the settings. */
    const val preferences = "Preferences"
    const val iconNewSession = "New session"
    const val iconBack = "Back"
    const val iconClose = "Close"
    const val iconOrder = orderTitle
    const val iconNotifications = "Notifications"

    // ---- marks on a card, by what they mean
    const val markUnread = WordsHome.unread
    /** The name of the mark for a session's state ([SessionStateLine.kind]). */
    fun markState(k: SessionStateLine.Kind): String = WordsHome.stateLine(k)
    // ---- the look's icons, by what they do
    const val iconForward = "Forward"
    const val iconArrowUp = "Move up"
    const val iconArrowDown = "Move down"
    const val iconSearch = "Search"
    const val iconCheck = "Selected"
    const val iconChevronDown = "Show options"
    const val iconTimer = "Duration"
    const val iconCalendar = "Scheduled"
    const val iconEdit = "Edit"
    const val iconListBullets = "Plan"
    const val iconRestart = WordsHome.restart
    const val iconAttach = "Attach"
    const val iconImage = "Pictures"
    const val iconCamera = "Camera"
    const val iconFile = "File"
    const val iconBranch = "Branch"
    const val iconLink = "Connected"
    const val iconUnlinked = "Not connected"
    const val iconEye = "Show"
    const val iconEyeOff = "Hide"
    const val iconInfo = "Info"
    const val iconWarning = "Warning"
    const val iconError = "Problem"
    const val iconDownload = "Download"
    const val iconExternal = "Open in another app"
    // ---- the look's marks
    const val markRefused = "Denied"
    const val markLinked = iconLink
    const val markLooking = "Connecting"
    const val markOff = "No connection"
    const val markNotPaired = "Pairing ended"
    // ---- the look's tags of a state (short, in capitals) and the states themselves
    const val tagRun = "WORKING"
    const val tagAsk = "NEEDS INPUT"
    const val tagIdle = "COMPLETED"
    const val tagWait = "ON HOLD"
    const val tagEnd = tagIdle
    const val tagReview = "READY FOR REVIEW"
    const val tagStopped = "STOPPED"
    const val tagErr = "FAILED"
    const val tagOff = "OFFLINE"
    // At the top of a session's own page alone; the others are as short already.
    const val tagAskShort = "INPUT"
    const val tagReviewShort = "REVIEW"
    const val tagDoneShort = "DONE"
    const val workWait = "On hold"
    const val workEnd = WordsHome.ended
    const val workErr = "Failed"
    // ---- the look's other words
    const val clearSearch = WordsHome.emptyField
    const val busy = "In progress"
    const val foldedState = "Collapsed"
    const val moreBeyond = "There is more to the side"
    // ---- the frame around the pages
    const val swipeLeft = "Swipe left"
    const val swipeRight = "Swipe right"
    const val usageNothing = nebrio.manage.WordsManageFrame.reportNothingRead
    const val nothingChosen = "The session you choose shows here."
    const val listWidth = "Width of the list"
    const val detailsWidth = "Width of the side page"
    const val rules = "Permissions"
    const val elsewhere = "More"
    const val openFiles = "Project files"
    const val openAccount = "Account"
    // ---- what waits to go
    /** For how long a start in the line may run, and where: on a copy of its folder, or in the folder itself. */
    fun runs(minutes: Int?, folder: String, copy: Boolean) =
        (if (copy) "On a copy of $folder, " else "In $folder itself, ") + (minutes?.let { "for $it minutes at most" } ?: "with no time limit")
    /** Over what is set for a time, below the line of isolated sessions. */
    const val laterTitle = nebrio.later.WordsLater.title
    const val askingWhatWaits = "Loading…"
    // ---- the settings' heading over what lists show under a session
    const val inLists = "In the lists"
    // ---- the app's keys, shown beside the presses they name
    const val keyNewSession = "Ctrl+N"
    const val keySearch = "Ctrl+F"
    const val closeSearch = "Close search"
    // ---- the look's notes: their short tag (an error's is [tagErr]) and their kind ([iconInfo], [iconWarning], [iconError])
    const val noteTagInfo = "NOTE"
    const val noteTagWarning = "WARNING"
    /** A meter of what is left, for a screen reader: "Five hours: 40 percent used, with 25 percent of the time gone". */
    fun meter(label: String, usedPercent: Int, timePercent: Int?, spent: Boolean): String = buildString {
        append(label).append(": ")
        append(if (spent) "limit reached" else "$usedPercent percent used")
        if (timePercent != null) append(", with $timePercent percent of the time gone")
    }

    /** The folded notices' line. */
    fun notices(n: Int) = if (n == 1) "1 notice" else "$n notices"
}
