package nebrio.manage

/**
 * Titles, headings, labels and the switches for notifications on the pages where the person sets things up. A label names what is found behind it or what a
 * press does; a word another file already has is used from there.
 */
object WordsManageFrame {
    // ---- titles, headings, presses, fields and the notification switches of managing's screens
    const val files = "Files"
    const val downloads = "Downloads"
    const val accounts = "Account and usage"
    const val usage = nebrio.home.WordsHomeFrame.whatIsLeft
    const val signIn = "Claude Code sign-in"
    const val providers = "Providers"
    const val newProvider = "Add a provider"
    const val changeProvider = "Edit provider"
    const val update = "Version"
    const val health = "Claude Code health"
    const val report = "Activity"
    const val reportNothingRead = "No data yet."
    const val webPage = "Web page"
    const val everyday = "Common settings"
    const val allSettings = "All settings"
    const val env = "Environment variables"
    const val toolServers = nebrio.isolated.WordsIsolated.toolsTitle
    const val plugins = "Plugins"
    const val skills = "Skills"
    const val settingsFile = "Settings file"
    const val filesItReads = "Instructions and memory files"
    const val serverUpdate = nebrio.home.WordsServers.updatesTitle
    const val serverLog = "Debug log there"
    const val account = nebrio.home.WordsHomeFrame.openAccount
    const val switches = "On this computer"
    const val workByDay = "Work per day"
    const val workByWeek = "Work per week"
    const val tools = "Tools"
    const val details = nebrio.home.WordsHome.lookCloser
    const val problems = "Problems"
    const val output = "Updater output"
    const val found = "Found"
    const val showHidden = "Show hidden files"
    const val hideHidden = "Hide hidden files"
    const val asWebPage = "Open as web page"
    const val smaller = "Smaller text"
    const val larger = "Larger text"
    const val source = "Source"
    const val reading = "Preview"
    const val sendTo = "Share"
    const val saveCopy = nebrio.home.WordsHome.save
    const val openIn = "Open with…"
    const val goOnFetching = "Resume download"
    const val zoomIn = "Zoom in"
    const val wholePicture = "Fit to screen"
    const val pictureNotDrawn = "This device can't draw this kind of picture."
    const val keepHere = "Stay"
    const val check = "Test key"
    const val listModels = "List models"
    const val keepAsTyped = "Keep my version"
    const val undo = "Undo"
    const val showText = "Show file"
    const val replaceText = nebrio.home.WordsHome.save
    const val search = "Search settings"
    const val findPlugins = WordsSetup.pluginSearchTitle
    const val install = "Install"
    const val switchOn = WordsAgentUpdate.keepYes
    const val lookForUpdate = "Check for updates"
    const val updateNow = "Update now"
    const val copyPath = "Copy path"
    const val pasteHere = "Code from the page"
    const val send = nebrio.home.WordsHome.signIn
    const val setupPage = "Agent settings"
    const val updatePage = "Version and updates"
    const val healthPage = health
    const val reportPage = "Activity by day"
    const val providersPage = providers
    const val connectionLogPage = nebrio.home.WordsHome.connectionLog
    const val sendLog = "Send to a computer"
    const val shareLog = sendTo
    const val openFolder = "Open folder"
    const val copyPlace = "Copy file path"
    const val copyLog = "Copy all"
    const val name = "Name"
    const val address = "Address"
    const val key = "Key"
    const val large = "Large model"
    const val middle = "Middle model"
    const val small = "Small model"
    const val openRouter = "OpenRouter"
    const val compatible = "Other"
    const val chooseServer = "Choose a computer"
    const val previous = "Previous"
    const val newRule = "Add a permission rule"
    const val envName = name
    const val envValue = "Value"
    const val pluginQuery = "Plugin name"
    const val opening = "Opening…"
    const val prefAllSub = "From every computer, on this phone."
    fun prefAllSub(desktop: Boolean): String = "From every computer, on ${nebrio.platform.Here.this_(desktop)}."
    const val prefQuestions = "Needs input"
    const val prefQuestionsSub = "An agent asks a question or needs your approval."
    const val prefFinishedSub = "A session is completed."
    const val prefWaitingSub = "An agent asked how to continue."
    const val prefFailed = nebrio.home.WordsHomeFrame.workErr
    const val prefFailedSub = "A session, a job or a schedule failed."
    const val prefAccount = "Accounts, usage, batteries"
    const val prefAccountSub = "A usage limit is reached or reset, an agent needs a sign-in or credit, or a computer's battery is low."
    const val prefUpdates = "Updates"
    const val prefUpdatesSub = "A newer app is ready, or an update failed."
    const val prefStay = "Stay connected"
    const val prefStaySub = "Nebrio keeps its connection open so notifications come at once. Android shows that as a silent notification."
    // ---- the few that take a value
    fun setup(agent: String): String = "$agent settings"
    fun wrap(on: Boolean): String = if (on) "Long lines: wrapped" else "Long lines: not wrapped"
    fun barsSpoken(title: String, n: Int): String = "$title, $n bars. Each can be read by itself."
    /** A period of the report, short, as its choices show it; [key] is one of [ActivityReportScreen.Periods]. */
    fun period(key: String): String = WordsSetup.period(key)
    /** [prefStay], worded for a computer: closing the window leaves the app running in the tray. */
    const val prefStayDesktop = "Keep running in the tray"
    const val prefStayDesktopSub = "Nebrio keeps notifying you after the window is closed."
    /** The app's version on its settings page. */
    fun appVersion(version: String) = "Nebrio $version"
    // ---- what several pages say
    /** At a field a refusal was about; what is wrong stands at the top. */
    const val lookHere = "This one."
    /** Nothing was chosen: the agent does as it usually does. */
    const val usual = nebrio.talk.WordsTalkFrame.defaultEffort
    const val programs = "Programs"
    const val servers = nebrio.home.WordsServers.chooserTitle
    const val nothingHere = "There is nothing to set here. A newer Nebrio on that computer may have more."
    const val noDownloads = "What you download shows here."
    // ---- plugins
    const val installedHere = "Installed"
    const val installForMe = "For all my projects"
    const val installForProject = "For this project"
    const val pluginOptions = "Plugin options"
    const val marketplaces = "Marketplaces"
}
