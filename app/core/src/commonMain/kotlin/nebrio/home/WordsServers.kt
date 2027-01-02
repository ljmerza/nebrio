package nebrio.home

import nebrio.platform.*
import nebrio.model.connection.Battery
import nebrio.model.connection.MachineKind
import nebrio.model.connection.Platform
import nebrio.model.connection.ServerUpdate

/** The list of computers, the page of one, the log of its connection, and forgetting it. "Server" is the program; the person has computers, so that is said. */
object WordsServers {
    // ---- the chooser
    const val chooserTitle = "Computers"
    const val addAnother = "Add a computer"
    const val allTogether = "All"
    fun needsCount(n: Int, old: Boolean) = when {
        n == 0 -> if (old) "Nothing needed input when it last answered" else "Nothing needs input"
        else -> WordsHome.needYou(n) + if (old) ", when last heard from" else ""
    }
    fun rowSpoken(name: String, state: String, needs: String, chosen: Boolean) = "$name. $state. $needs." + if (chosen) " It is on screen." else ""
    fun steppedTo(name: String) = "$name is on screen now"

    // ---- a server's page
    /** The way to what one server is set to. */
    const val serverSettings = "Settings of this computer"
    fun machineLine(kind: MachineKind, version: String?) = WordsHome.machineCap(kind) + (version?.let { ", Nebrio $it" } ?: "")
    const val howReached = "Connection"
    fun pairedAddress(host: String) = "Paired at $host"
    fun directAddresses(n: Int) = if (n == 1) "1 address on its own network" else "$n addresses on its own network"
    const val notReachedNow = "No connection at the moment"
    const val nothingWrong = "No problems"
    fun basicPage(desktop: Boolean): String = "As ${Here.this_(desktop)} last knew it. The rest comes with the connection."
    fun pairedOn(day: String) = "Paired on $day"

    /** LISTS 19.8. The figure first; then what it means for whoever leaves work running there. */
    fun battery(b: Battery?): String? = when (b) {
        is Battery.Reading -> "Battery ${b.percent}%" + when (b.power) {
            Battery.Reading.Power.Charging -> ", charging"
            Battery.Reading.Power.PluggedNotCharging -> ", plugged in"
            Battery.Reading.Power.OnBattery -> (if (b.runsOut) ", about to run out" else if (b.runsShort) ", getting low" else ", on its own") +
                (b.enoughForMinutes?.let { ", some ${WordsHome.minutes(it * 60L)} left" } ?: "")
            Battery.Reading.Power.Unknown -> ""
        }
        else -> null
    }

    const val updatesTitle = "Nebrio updates"
    const val updateSwitch = "Update automatically"
    fun updateNow(n: ServerUpdate.Now): String? = when (n) {
        ServerUpdate.Now.Idle -> null
        ServerUpdate.Now.Checking -> "Checking for updates…"
        ServerUpdate.Now.Downloading -> "Downloading the update…"
        ServerUpdate.Now.Installing -> "Installing the update…"
        ServerUpdate.Now.Restarting -> "Starting the new version. You lose the connection for a second or two."
        ServerUpdate.Now.PuttingBack -> "Going back to the version before: the new one didn't start."
        ServerUpdate.Now.Unknown -> WordsHome.newer
    }
    fun updateLast(from: String, to: String, day: String) = "Since $day: $to, before that $from"
    /** Why, then [how] as the server says it: the whole way, in sentences of its own. */
    fun cantUpdate(why: ServerUpdate.Switch.Impossible.Why, how: String): String = when (why) {
        ServerUpdate.Switch.Impossible.Why.Container -> "Its container is updated from outside."
        ServerUpdate.Switch.Impossible.Why.SystemPackage -> "It was installed as a system package, so the system updates it."
        ServerUpdate.Switch.Impossible.Why.SourceCheckout -> "It runs from source, which you update yourself."
        ServerUpdate.Switch.Impossible.Why.Mac -> "On a Mac it is updated by hand."
        ServerUpdate.Switch.Impossible.Why.NotAService -> "Somebody starts it by hand, so nothing could start the new version."
        ServerUpdate.Switch.Impossible.Why.NotPublished -> "Its versions aren't published where it could download them."
        ServerUpdate.Switch.Impossible.Why.Unknown -> "It has to be updated by hand."
    } + if (how.isNotBlank()) " $how" else ""
    const val switchNeedsConnection = "This can be changed once there is a connection."

    const val serverLogTitle = WordsHomeFrame.debugLogTitle
    const val serverLogSwitch = "Write a debug log"
    fun serverLogEnds(at: String) = "Ends by itself ${nebrio.manage.WordsCommon.inSentence(at)}"
    const val serverLogNote = "It never leaves that computer by itself. Read it before you share it."

    const val devicesTitle = "Paired devices"
    fun device(name: String, model: String, platform: Platform) = if (model.isBlank() || model == name) name else "$name ($model)"
    const val thisDevice = "This device"
    const val connectedNow = "Connected now"
    fun lastConnected(at: String) = "Last connected: $at"
    const val neverConnected = "Not connected yet"
    const val removeOnServer = "Devices are removed at the computer. From that moment they can't connect."

    const val forget = "Remove this computer"
    const val tryNow = WordsHome.tryNow
    const val connectionLog = WordsHome.connectionLog

    // ---- the connection log
    const val logTitle = WordsHome.connectionLog
    const val logEmpty = "Nothing here yet."
    const val copy = "Copy"
    const val copied = "Copied"
    const val logConnected = WordsHomeFrame.markLinked
    const val logOut = "Out of reach"
    fun logSince(at: String) = "since $at"
    fun logFromTo(from: String, to: String) = "$from to $to"
    fun logEndUnseen(from: String) = "from $from, its end wasn't seen"
    /** Unfolds the single entries of one stretch. */
    fun logEntries(n: Int) = nebrio.manage.WordsCommon.plural(n.toLong(), "step")
    const val clear = WordsHomeFrame.filterClear
    const val clearAsk = "Clear the connection log? What it says so far is lost."
    fun clearAskOf(name: String) = "Clear the connection log of $name? What it says so far is lost."
    const val clearYes = WordsHomeFrame.filterClear
    const val keep = "Cancel"
    const val logSafe = "You can show this to anybody: nothing in it lets someone in, and nothing of what was said is there."

    // ---- forgetting
    fun forgetAsk(name: String, desktop: Boolean = false) = "Remove $name? Messages that haven't been sent to it yet are lost. Its sessions keep running; to see them from ${Here.this_(desktop)} again, pair again."
    const val forgetYes = "Remove"
    const val forgetNo = "Cancel"
    fun forgotTold(name: String, desktop: Boolean = false) = "$name was removed, and ${Here.this_(desktop)} is off its list."
    fun forgotStillListed(name: String, desktop: Boolean = false) = "Remove ${Here.this_(desktop)} from the devices on $name when you are next at it, since it couldn't be told."

    // ---- folders beside the projects
    const val foldersTitle = "Other open folders"
    const val noFolders = "Nothing: your devices see the projects folder. When you want to look into another one, you are asked about it then."
    const val someFolders = "Every paired device can look in here. Files whose name or place suggests a key, a password or a sign-in are never shown."
    fun folderSince(moment: String, device: String) = "Since $moment" + if (device.isBlank()) "" else ", asked for on $device"
    const val takeBack = "Close"
    fun takeBackSpoken(folder: String) = "Close $folder to your devices"

    // ---- the agents on it
    /** An agent on a server's page: its trouble, or else its version. */
    fun agentLine(version: String?, notReady: String?): String = notReady?.ifBlank { null } ?: version ?: "Not installed"
    fun agentSpoken(name: String, line: String?): String = listOfNotNull(name, line).joinToString(". ")

    // ---- a lost or stolen device (AS-17)
    fun lostPhone(desktop: Boolean): String = "Lost ${Here.this_(desktop)}? Remove it at the computer${if (desktop) " your agents run on" else ""}, and it can't connect any more. Then look through what somebody could have had an agent set up there, since that stays: hooks, helper commands, MCP servers, plugins, environment variables, permission rules."

    // ---- a server's mark in Home's frame
    fun mark(m: ServerMark): String = when (m) {
        ServerMark.Linked -> "Connected"
        ServerMark.Looking -> "Connecting"
        ServerMark.Off -> "Offline"
        ServerMark.VersionsApart -> "Needs an update first"
        ServerMark.Keychain -> "The keychain is locked"
        ServerMark.Unpaired -> "Pairing ended"
        ServerMark.Disconnected -> "Disconnected"
    }
}
