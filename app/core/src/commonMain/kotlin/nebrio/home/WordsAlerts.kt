package nebrio.home

import nebrio.manage.WordsCommon
import nebrio.model.sessions.QueuedMessage
import nebrio.platform.*

/**
 * What reaches the person while they look elsewhere: notifications, banners, the tray, the window's title and the widget. Each is read in a
 * second and often on a locked phone, so it says who wants what of them, and never what would run (CS-35).
 */
object WordsAlerts {
    /** Names the computer once there is more than one. */
    fun titled(title: String, server: String?) = if (server == null) title else "$title · $server"

    // ---- the switch for messages that can't go
    const val waitsForYou = "Messages held back"
    const val waitsForYouSub = "Something you wrote needs your attention before it is sent."
    // ---- conversations
    val yoursNow = WordsHome.group(nebrio.model.sessions.Group.Waiting)
    const val menuWaiting = WordsHome.menuAtTerminal
    fun waitingForWords(question: String?) = question ?: "It asks how to continue."
    /** The app's own words first, then on a line of their own the agent's last ones: neither passes for the other. */
    fun finished(lastWords: String?, failed: String? = null, stillRuns: String? = null): String {
        val own = listOfNotNull(failed, stillRuns)
        return if (own.isEmpty()) lastWords ?: finishedTitle else WordsCommon.sentences(listOf(finishedTitle) + own) + (lastWords?.let { "\n$it" } ?: "")
    }
    /** An isolated session in place of a helper whom nobody follows any more. */
    fun nobodyWaits(endsAt: String) = "Keep it, or let it end at $endsAt: nobody is waiting for its answer now."
    const val nobodyWaited = "Its work is kept. It ended because nobody was waiting for its answer."
    const val finishedTitle = "Completed"
    fun failed(reason: String?) = WordsHome.failed(reason)
    const val stoppedUnanswered = "It had a question and got no answer in time. Write to it, and it continues."
    fun readyForTap(session: String) = "$session can continue. Press here to resume it."
    /** While the phone is locked: there is something, and nothing of what it is (VS-18). */
    fun locked(server: String) = "Needs input on $server"
    fun lockedNews(server: String) = "Something new on $server"

    // ---- buttons (never a lasting permission: CS-33)
    const val allow = WordsHome.allow
    const val refuse = WordsHome.refuse
    const val approve = "Approve plan"
    const val planOn = "Keep planning"
    const val open = WordsHome.open
    const val disconnect = "Disconnect"

    // ---- what became of a press
    const val onItsWay = WordsHome.onItsWay
    const val settledOnComputer = WordsHome.settledElsewhere
    const val movedOn = "It is past this already. Nothing was sent."
    const val didntGetThrough = WordsHome.didntGetThrough
    fun notConnected(server: String) = WordsHome.notConnectedNow(server)
    fun unlockFirst(desktop: Boolean): String = "Unlock ${Here.this_(desktop)}, then answer."

    // ---- accounts and providers
    fun creditAgain(name: String, waiting: Int, cap: Boolean = false) =
        (if (cap) "The spending limit at $name has room" else "$name has been topped up") + if (waiting == 1) ". Its session continues when you say so." else ". Its $waiting sessions continue when you say so."
    /** [out]: below the second mark (LISTS 19.8), else below the first. */
    fun battery(server: String, percent: Int, minutesLeft: Int?, out: Boolean) =
        "$server: ${if (out) "about to run out" else "getting low"}, " + (minutesLeft?.let { "some ${WordsHome.minutes(it * 60L)} left" } ?: "$percent% left")
    const val batteryTitle = "A computer's battery"

    // ---- updates
    fun appOffer(version: String, server: String) = "Nebrio $version can be downloaded from $server."
    const val appOfferTitle = "App update"
    fun devicePaired(device: String, server: String) = "Was that you? “$device” can now see and steer the sessions on $server. If not, remove it on that computer."
    const val devicePairedTitle = "Another device was paired"

    // ---- the standing notification (DESIGN §10.29), in the order in which the first that holds is said
    /** How many wait for the person, on which computers, and the one that has waited longest. */
    fun standingNeeds(n: Int, servers: List<String>, longest: String?) =
        (if (n == 1) "${longest ?: "1 session"} needs input" else "$n sessions need input") + " on " + WordsHome.names(servers) + (longest?.takeIf { n > 1 }?.let { ", $it the longest" } ?: "")
    fun standingAgent(trouble: String, server: String) = "$trouble ($server)"
    fun standingNotReached(servers: List<String>) = "Can't reach " + WordsHome.names(servers)
    const val standingQuiet = "Connected. No session is working."
    /** Behind the one that is said: how many of the other lines hold too. */
    fun standingMore(n: Int) = "and $n more"

    // ---- the desktop (CS-35: never what would run)
    fun desktopAsk(session: String, server: String) = "$session on $server needs input"
    /** Numbers alone beside the names: what the agent said last stays in the window. */
    fun desktopFinished(session: String, server: String, failed: String?, stillRuns: String?) = WordsCommon.sentences("$session on $server is completed", failed, stillRuns)
    fun desktopFailed(session: String, server: String, unanswered: Boolean) = "$session on $server " + if (unanswered) "got no answer in time and stopped" else "failed"
    /** [trouble]: the title of the account's card, which is the errand that helps or the reason. */
    fun desktopAccount(trouble: String, server: String) = if (server in trouble) trouble else standingAgent(trouble, server)
    /** Whoever waits for the person comes first; else what is under way, in the words the list has. */
    fun windowTitle(needs: Int, atWork: AtWork?) = if (needs > 0) "Nebrio (${WordsHome.needYou(needs)})" else if (atWork != null) "Nebrio (${atWork.words})" else "Nebrio"
    const val closingEndsAlerts = "Closing the window quits Nebrio. Nothing tells you then when a session needs input."
    /** Closing the window while the person stays connected: it hides, and the tray keeps the alerts. */
    const val closingKeepsRunning = "Closing the window keeps Nebrio in the tray, where it still notifies you. To quit, use the tray's menu."
    /** Said once, when the window first hides to the tray. */
    const val stillRunning = "Nebrio is in the tray now and still notifies you. To quit, use the menu there."
    /** What closing the window does on a desktop: without a [tray], [nebrio.window.WordsWindow.noTray]; else as the person chose ([holdsLine]). */
    fun closing(tray: Boolean, holdsLine: Boolean): String = when {
        !tray -> nebrio.window.WordsWindow.noTray
        holdsLine -> closingKeepsRunning
        else -> closingEndsAlerts
    }
    // ---- the tray's menu and the window's menu
    const val trayPressed = "Open Nebrio"
    const val trayQuit = "Quit Nebrio"
    const val trayCloseWindow = "Close window"
    const val startWithComputer = "Start Nebrio when this computer starts"

    // ---- the widget
    /** Said of the person alone: never that nothing is going on. */
    const val widgetNothing = "Nothing needs input"
    const val widgetCantTell = "Not known at the moment"
    const val widgetPair = "Pair with a computer, and what needs input shows here"
    /** Of an old picture: what was so then, and nothing about now. */
    fun widgetNothingAt(at: String) = "At $at nothing needed input"
    fun widgetWaitedAt(at: String) = "Needed input at $at"
    const val widgetWaitedBefore = "Needed input when last heard from"
    fun widgetNotReachable(server: String) = "Can't reach $server"
    fun widgetOthers(n: Int) = "and $n more"
    fun widgetSpoken(session: String, server: String?, short: String, cut: Boolean) =
        "$session${server?.let { " on $it" } ?: ""} asks: $short" + if (cut) ", shortened. Open it to read the whole." else "."

    // ==== the notification channels, as the system's settings list them
    val channelAsks = yoursNow
    const val channelAsksAbout = "A session needs input"
    const val channelNews = "Completed, failed, stopped"
    const val channelNewsAbout = "A session has completed, failed or stopped"
    const val channelAccounts = "Accounts and usage"
    const val channelAccountsAbout = "A usage limit, a sign-in or a payment that an agent needs, and when it is settled"
    const val channelUpdates = "Computers, devices and updates"
    const val channelUpdatesAbout = "A battery is running down, a device was paired, a newer app is ready"
    const val channelKeepAlive = "Connection"
    const val channelKeepAliveAbout = "Silent, and shown while Nebrio stays connected to your computers"

    // ==== a press on a notification from before the app was last started
    /** The press waits for its computer before anything is sent. */
    fun waitingFor(name: String) = "Connecting to $name. Your answer is sent once it is there."
    /** The computer wasn't reached in time: nothing was sent. */
    fun notReachedNothingSent(name: String) = "Not sent: can't reach $name. Open the app to answer."
    /** What was shown has changed since: nothing was sent, so nothing else is answered. */
    const val changedSince = "Not sent: it asks something else by now. Open the app to see what."

    // ==== a reply, and a message that waits for the person
    const val reply = "Reply"
    const val replyHint = "A message to the agent"
    /**
     * What a button of the app's own says, and the plain words everybody takes for a yes or a no: an agent's choice that reads like
     * one of these is never a button (NS-14), whatever words the app itself uses at the time.
     */
    val ownButtons = listOf(reply, allow, refuse, approve, planOn, open) +
        listOf("Permit", "Allow", "Approve", "Accept", "Confirm", "Grant", "Refuse", "Deny", "Reject", "Decline", "Reply", "Answer", "Always allow", "Always permit", "Turn down", "Keep planning", "Go ahead", "Write", "Skip")
    fun replyNotSent(why: String) = "$why The reply is in the session's message box."
    const val replyWaits = "Sending. What can't be delivered comes back into the session's message box."
    fun waitingForYou(why: QueuedMessage.HeldBecause, messages: Int): String {
        val what = if (messages == 1) "Your message is held back" else "$messages messages are held back"
        return when (why) {
            QueuedMessage.HeldBecause.WordsInTerminal -> "$what: there is unsent text in its terminal."
            QueuedMessage.HeldBecause.TrustQuestion -> "$what: first say whether its folder can be trusted."
            QueuedMessage.HeldBecause.MayHaveArrived -> if (messages == 1) "Check whether the agent has your message: Nebrio was stopped while sending it." else "$what. Open the session to see why."
            QueuedMessage.HeldBecause.AskOpen -> "$what until you answer its question."
            else -> "$what. Open the session to see why."
        }
    }
    const val channelWaiting = "Message held back"
    const val channelWaitingAbout = "Something you wrote needs your attention before it is sent"

    // ---- several of one computer, folded into one by the system
    /** What they have in common, where that says more than their number: sessions that wait for the person. */
    fun together(list: List<PhoneNotification>): String {
        val waiting = list.filter { it.kind == PhoneNotification.Kind.Ask || it.kind == PhoneNotification.Kind.YoursNow || it.kind == PhoneNotification.Kind.WaitingForWords }.mapNotNull { it.sessionId }.distinct().size
        return if (waiting == list.size) "$waiting sessions need input" else WordsHomeFrame.notices(list.size)
    }
}
