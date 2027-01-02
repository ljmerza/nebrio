/**
 * What Home says: which computer is looked at, what is the matter with it, how each session stands, and how one is found among many.
 * The words follow VOICE.md; where `contract/LISTS.md` part 19 has one, that one.
 */
package nebrio.home

import nebrio.platform.*
import nebrio.connection.ConnectionNote
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.Caution
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.connection.MachineKind
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.Reachability
import nebrio.model.connection.Route
import nebrio.model.sessions.WhatNext
import nebrio.model.sessions.Group
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionStop
import nebrio.model.sessions.Wall
import nebrio.model.sessions.PutRightFirst
import java.time.Instant
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

object WordsHome {
    /** Instead of something this app has no word for. */
    const val newer = "Needs a newer app"
    /** A computer shows an ask cut, covered or cleaned: there it can be permitted only where all of it is seen (CS-32). */
    const val allowWhereWhole = "Some of this isn't shown here. Open the session to see all of it before you approve it."
    /** On a session's page, the way to the one that started it. */
    fun startedBySpoken(name: String): String = "${name.ifBlank { "Another session" }} started it"
    /** On a session's page, over those it started. */
    fun startedSpoken(n: Int): String = if (n == 1) "It started one more session" else "It started $n more sessions"

    // ---- the machine, as its owner calls it
    fun machine(kind: MachineKind) = if (kind.isMac) "your Mac" else "your computer"
    fun machineCap(kind: MachineKind) = if (kind.isMac) "Your Mac" else "Your computer"

    // ---- times
    fun clock(at: LocalAt, zone: ZoneId): String = nebrio.manage.WordsCommon.clock(at, zone)
    fun day(at: LocalAt, zone: ZoneId): String = Instant.ofEpochMilli(at).atZone(zone).let { "${it.dayOfMonth} ${it.month.getDisplayName(TextStyle.FULL, Locale.UK)}" }
    fun weekday(at: LocalAt, zone: ZoneId): String = Instant.ofEpochMilli(at).atZone(zone).dayOfWeek.getDisplayName(TextStyle.FULL, Locale.UK)
    /** The clock alone for today; the word for the day beside; the weekday while there is only one it can mean; then the date. */
    fun moment(at: LocalAt, now: LocalAt, zone: ZoneId): String {
        val that = Instant.ofEpochMilli(at).atZone(zone).toLocalDate(); val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val days = that.toEpochDay() - today.toEpochDay()
        return when (days) {
            0L -> clock(at, zone)
            1L -> "tomorrow ${clock(at, zone)}"
            -1L -> "yesterday ${clock(at, zone)}"
            // Within a week only one day has that name.
            in -6L..6L -> "${weekday(at, zone)} ${clock(at, zone)}"
            else -> day(at, zone)
        }
    }
    /** What is left, to the second: "0:27", "4:05", "1:02:09". The last second is still shown as one. */
    fun countdown(millis: Long): String {
        val left = (millis.coerceAtLeast(0) + 999) / 1000
        val seconds = "%02d".format(left % 60)
        val minutes = left / 60
        return if (minutes < 60) "$minutes:$seconds" else "${minutes / 60}:${"%02d".format(minutes % 60)}:$seconds"
    }
    /** A length to the minute: "5 min", "1 h 20 min". */
    fun minutes(seconds: Long): String {
        val h = seconds / 3600; val m = seconds / 60 % 60
        return listOfNotNull("$h h".takeIf { h > 0 }, "$m min".takeIf { m > 0 || h == 0L }).joinToString(" ")
    }
    fun age(millis: Long): String {
        val s = millis.coerceAtLeast(0) / 1000
        return when {
            s < 60 -> "just now"
            s < 3600 -> "${s / 60} min ago"
            s < 86_400 -> "${s / 3600} h ago"
            s < 172_800 -> "1 day ago"
            else -> "${s / 86_400} days ago"
        }
    }

    // ---- how a computer is reached (LISTS 19.2), over the list and in the list of computers
    fun state(r: Reachability, name: String): String = when (r) {
        Reachability.Connecting -> "Connecting to ${name.ifBlank { "the computer" }}"
        is Reachability.Connected -> "Connected"
        is Reachability.Reconnecting -> "Connection lost, trying again"
        is Reachability.Offline -> "Can't reach ${name.ifBlank { "the computer" }}"
        is Reachability.VersionsApart -> "Needs an update first"
        Reachability.Unpaired -> "Pairing ended"
        Reachability.WaitingForKeychain -> "The keychain is locked"
        Reachability.DisconnectedByPerson -> "Disconnected"
    }
    fun route(route: Route, host: String) = when (route) {
        Route.Direct -> "Directly, at $host"
        Route.PairedAddress -> "By way of $host"
    }
    fun lastHeard(at: LocalAt, now: LocalAt, zone: ZoneId) = "Last heard from: ${moment(at, now, zone)}"
    const val allServers = "All computers"
    fun needYou(n: Int) = if (n == 1) "1 needs input" else "$n need input"
    fun waitingElsewhere(n: Int) = if (n == 1) "1 needs input on another computer" else "$n need input on other computers"
    fun notConnected(names: List<String>) = if (names.isEmpty()) null else "No connection to ${names(names)}"
    fun names(l: List<String>) = if (l.size < 2) l.joinToString("") else l.dropLast(1).joinToString(", ") + " and " + l.last()
    fun topSpoken(name: String, state: String, needs: Int, elsewhere: Int, desktop: Boolean) =
        listOfNotNull(name, state, needYou(needs).takeIf { needs > 0 }, waitingElsewhere(elsewhere).takeIf { elsewhere > 0 }).joinToString(", ") +
            (if (desktop) ". Press for the list of computers, hold for the next one." else ". Double-tap for the list of computers, hold for the next one.")

    /** Of this session the server sent something this version can't read: its row stands as it was known before. */
    const val sessionOld = "May have moved on"

    // ---- a computer that doesn't answer (DESIGN §5.3): one line with what is wanted; the rest is behind "Details"
    /** What is wanted of the person, or that nothing is. */
    fun offlineTitle(r: OfflineReason, name: String, maySleep: Boolean?, note: ConnectionNote?, desktop: Boolean = false): String = when {
        note == ConnectionNote.WayInTurnedOff -> "Turn on access for ${if (desktop) "other computers" else "phones"} on $name."
        note == ConnectionNote.CertificateNotTaken -> "$name doesn't recognise ${Here.this_(desktop)} at the moment."
        else -> when (r) {
            OfflineReason.PHONE_NO_NETWORK -> "${Here.This(desktop)} has no network. $name is back when it does."
            OfflineReason.NO_ANSWER -> if (maySleep == true) "$name is probably asleep. It comes back when it wakes." else "Check that $name is switched on and has a network."
            OfflineReason.NOT_RUNNING -> "Start Nebrio on $name."
            OfflineReason.WAY_IN_OFF -> "Turn on access for ${if (desktop) "other computers" else "phones"} on $name."
            OfflineReason.SERVER_TROUBLE -> "Check Nebrio on $name: it has a problem of its own."
            OfflineReason.OTHER_IDENTITY -> "Another computer answers at the address of $name."
        }
    }
    /** What was found, for whoever looks closer. */
    fun offlineReason(r: OfflineReason, kind: MachineKind, maySleep: Boolean?, name: String, note: ConnectionNote?, desktop: Boolean = false, said: String? = null): String = when {
        note == ConnectionNote.ServerSaid && said != null -> "$name closed the connection and said: “$said”"
        note == ConnectionNote.CertificateNotTaken -> "It didn't accept the identity of ${Here.this_(desktop)}. The pairing is kept, and Nebrio keeps trying."
        note == ConnectionNote.WayInTurnedOff || r == OfflineReason.WAY_IN_OFF -> "Nebrio runs there, with access for ${if (desktop) "other computers" else "phones"} turned off."
        else -> when (r) {
            OfflineReason.PHONE_NO_NETWORK -> "Nothing was tried: there is no network to try it on."
            OfflineReason.NO_ANSWER -> if (maySleep == true) "No sound from ${machine(kind)}: asleep, switched off, or on a network that can't be reached from here."
                else "No sound from ${machine(kind)}: switched off, or on a network that can't be reached from here."
            OfflineReason.NOT_RUNNING -> "${machineCap(kind)} is on, but Nebrio isn't running there."
            OfflineReason.OTHER_IDENTITY -> "The key shown there isn't the one from pairing. So it is another computer, or Nebrio was set up again on this one. Nothing was sent."
            OfflineReason.WAY_IN_OFF, OfflineReason.SERVER_TROUBLE -> "Nebrio answers, but no safe connection comes about. “nebrio doctor” there says why."
        }
    }
    fun offlineNext(r: OfflineReason, kind: MachineKind, note: ConnectionNote?, desktop: Boolean = false): String? = when {
        note == ConnectionNote.WayInTurnedOff || r == OfflineReason.WAY_IN_OFF -> "That is done at the computer; from here nobody can."
        else -> when (r) {
            OfflineReason.PHONE_NO_NETWORK, OfflineReason.NO_ANSWER -> null
            OfflineReason.NOT_RUNNING -> "Once it runs, the connection comes by itself."
            OfflineReason.OTHER_IDENTITY -> "Did you set it up again? Then pair with it again. If not, find out who has its address now."
            OfflineReason.WAY_IN_OFF, OfflineReason.SERVER_TROUBLE -> null
        }
    }
    fun perRoute(route: Route, r: OfflineReason): String = (if (route == Route.Direct) "Directly: " else "By the address it was paired at: ") + when (r) {
        OfflineReason.PHONE_NO_NETWORK -> "not tried, no network"
        OfflineReason.NO_ANSWER -> "no answer"
        OfflineReason.NOT_RUNNING -> "the computer answers, Nebrio doesn't"
        OfflineReason.OTHER_IDENTITY -> "another key than at pairing"
        OfflineReason.WAY_IN_OFF -> "access is turned off"
        OfflineReason.SERVER_TROUBLE -> "Nebrio there has a problem"
    }
    /** Nothing left of [millis]: the try has begun, and may take a while. */
    fun nextTry(millis: Long) = if (millis <= 0) "Listening for an answer…" else "${countdown(millis)} until the next try"
    const val lookCloser = "Details"
    const val tryNow = "Try now"
    const val connectionLog = "Connection log"
    fun versionsApartTitle(name: String, side: PairingFailure.VersionsApart.Side) = when (side) {
        PairingFailure.VersionsApart.Side.Server -> "$name is too old for this app"
        PairingFailure.VersionsApart.Side.App -> "$name needs a newer app"
    }
    fun versionsApartNext(name: String, side: PairingFailure.VersionsApart.Side, offered: String?) = when {
        side == PairingFailure.VersionsApart.Side.Server -> "Update Nebrio there. Until then its sessions stay where they are, out of sight."
        offered != null -> "$name has it ready: Nebrio $offered."
        else -> "Update this app, and its sessions are back."
    }
    const val updateApp = "Update this app"
    fun unpairedTitle(name: String, desktop: Boolean = false) = "The pairing with $name has ended"
    fun unpairedNext(kind: MachineKind) = "This device was removed on ${machine(kind)}. Pair again to get back in; you begin with a clean page."
    const val pairAgain = "Pair again"
    const val forget = "Remove computer"
    fun keychainTitle(name: String) = "$name waits for the keychain"
    const val keychainNext = "Unlock the keychain, and the connection comes by itself. Nothing gets lost meanwhile."
    const val keychainRetry = "Try again"
    const val keychainGiveUp = "Remove this computer"
    /** The title of the keychain's card, on a phone the protected store's (on a desktop, [keychainTitle]). */
    fun keychainTitle(name: String, desktop: Boolean) = if (desktop) keychainTitle(name) else "$name waits for this phone's safe storage"
    /**
     * What the keychain (a desktop's) or the safe storage (a phone's) did, and what to do: [keeping] a
     * pairing (while pairing) or reading one (while connecting). Reading from a locked keychain is [keychainNext].
     */
    /** [making]: before a pairing, this device's key has to be laid in there first; otherwise the key that opens the computers is wanted out of it. */
    fun keychain(t: nebrio.model.connection.KeychainTrouble, making: Boolean, desktop: Boolean): String = if (desktop) when (t) {
        nebrio.model.connection.KeychainTrouble.Locked -> if (making) "Unlock the keychain: this computer's key goes in there, and then it pairs." else keychainNext
        nebrio.model.connection.KeychainTrouble.Refused -> if (making) "Let Nebrio into the keychain, then try again. It wouldn't take this computer's key."
            else "Let Nebrio into the keychain, then try again. This computer's key is still in there."
        nebrio.model.connection.KeychainTrouble.Silent -> "Look whether the keychain is asking you something. It hasn't answered Nebrio."
        nebrio.model.connection.KeychainTrouble.Missing -> if (making) "This computer's key needs a keychain to lie in, and none runs here. On Linux that is a Secret Service such as GNOME Keyring or KWallet. Start one, then try again."
            else "Start the keychain, then try again: this computer's key lies in it, untouched. On Linux it is a Secret Service such as GNOME Keyring or KWallet."
        nebrio.model.connection.KeychainTrouble.Lying -> "What came out of the keychain isn't what Nebrio put in. It was left alone and not used."
    } else when (t) {
        nebrio.model.connection.KeychainTrouble.Locked -> if (making) "Unlock the phone: it makes its key in its safe storage, and then it pairs."
            else "Unlock the phone, and the connection comes by itself. Nothing gets lost meanwhile."
        nebrio.model.connection.KeychainTrouble.Refused -> if (making) "This phone's safe storage hasn't made a key yet. Unlock the phone or come back to this app, and it is asked again."
            else "The pairing is safe, but the phone's storage won't let its key be used yet. Unlock the phone, and it is asked again."
        nebrio.model.connection.KeychainTrouble.Silent -> "This phone's safe storage gives no answer. It is asked again whenever you unlock the phone."
        nebrio.model.connection.KeychainTrouble.Missing -> if (making) "Restart the phone, then try again. A pairing needs its safe storage, and that isn't there."
            else "Restart the phone, then try again. This phone's key lies in its safe storage, which isn't there at the moment."
        nebrio.model.connection.KeychainTrouble.Lying -> "What came out of this phone's safe storage isn't what Nebrio put in. It was left alone and not used."
    }
    fun disconnected(name: String) = "$name is disconnected"
    const val disconnectedNext = "You did that. It stays so until you connect again."
    const val connectAgain = "Connect"
    fun restarting(name: String) = "Nebrio on $name restarts. It's back in a moment."
    fun crowded(name: String) = "$name has too many connections. It is tried again soon."
    fun keyGone(name: String, desktop: Boolean = false) = "${Here.This(desktop)} has lost its key for $name"
    const val keyGoneNext = "A new pairing makes a new one."
    fun certificateBusy(name: String) = "$name will renew the safe connection a little later"

    // ---- other cards
    fun jobsBehind(n: Int, agent: AgentKind) = if (n == 1) "1 job still runs with an older ${agent(agent)}" else "$n jobs still run with an older ${agent(agent)}"
    const val jobsBehindNext = "A restart updates them and interrupts what they do."
    const val restartJobs = "Restart them"
    fun signInEnding(agent: AgentKind, name: String, shownDay: String) = "${agent(agent)} on $name wants a new sign-in around $shownDay"
    const val signIn = "Sign in"
    const val openServerPage = "Open"
    /** Over what a server says of its own files, in its words. */
    fun serverSays(name: String) = "From $name, about itself"
    fun devicePaired(device: String, name: String) = "“$device” is now paired with $name"
    const val devicePairedNext = "Wasn't that you? Remove it on the computer."
    const val putAway = "Dismiss"
    fun putAwaySpoken(title: String) = "Dismiss: $title"
    const val bringBack = "Restore"
    const val putAwayDone = "Dismissed"

    // ---- groups and cards (LISTS 19.1)
    fun group(g: Group) = when (g) {
        Group.Waiting -> "Needs input"
        Group.PullRequestsWaiting -> "Ready for review"
        Group.Working -> "Working"
        Group.Resting -> "Completed"
    }
    fun groupSpoken(g: Group, n: Int, folded: Boolean) = "${group(g)}, ${sessions(n)}" + if (folded) ", collapsed" else ""
    fun sessions(n: Int) = if (n == 1) "1 session" else "$n sessions"
    fun agent(a: AgentKind) = when (a) { AgentKind.ClaudeCode -> "Claude Code"; AgentKind.Codex -> "Codex"; AgentKind.Unknown -> "an agent that needs a newer app" }
    /** Asking first is what a session does unless it was set otherwise: a card has no mark for it. */
    fun caution(c: Caution): String? = if (c == Caution.Ask) null else nebrio.talk.WordsFreedom.name(c)
    const val waitingForYou = "Needs your answer"
    const val menuAtTerminal = "Something is to be chosen at its terminal"
    const val working = "Thinking"
    /** The agent's own list: what it is on, and how much comes after it. */
    fun todo(now: String, after: Int) = if (after > 0) "$now, then $after more" else now
    /** How long the agent has worked at this turn. While it waits for the person that has to say whose time it is, or it reads as how long it has waited. */
    fun forTime(seconds: Long, waits: Boolean = false) = if (waits) "after ${minutes(seconds)} of work" else "for ${minutes(seconds)}"
    /** [stillRuns]: "1 command is still running". */
    fun doneBut(stillRuns: String) = "Completed, but $stillRuns"
    fun failed(reason: String?) = if (reason.isNullOrBlank()) "Failed" else "Failed: $reason"
    const val withCutText = "Cut off by a restart"
    const val stopped = "Stopped"
    const val pausedUnanswered = "Waited too long for you"
    const val restingNeutral = "Completed"
    const val stateUnknown = newer
    fun waitingMessages(n: Int) = if (n == 1) "1 message not sent yet" else "$n messages not sent yet"
    fun refusedCalls(n: Int) = if (n == 1) "1 step denied unseen" else "$n steps denied unseen"
    fun pendingName(name: String) = "Soon called “$name”"
    fun background(n: Int) = if (n == 1) "1 command is still running" else "$n commands are still running"
    fun pullRequests(n: Int, why: List<String>) = (if (n == 1) "1 pull request" else "$n pull requests") +
        why.map(::pullWhy).distinct().ifEmpty { listOf(pullWhy("")) }.joinToString(", ", ": ")
    fun outOfReach(name: String, desktop: Boolean = false) = "As last seen. No connection to $name"
    const val unread = "New reply"
    const val agentBehind = "Runs with an older agent"

    // ---- why a session stands still, on its card: what the person has to do or not, then why (LISTS 19.3, 19.4)
    fun stop(s: SessionStop, now: LocalAt, offsetMillis: Long, zone: ZoneId): String {
        fun said(at: Long) = moment(at - offsetMillis, now, zone)
        val wall = when (val w = s.wall) {
            is Wall.Account -> trouble(agent(w.agent), w.trouble, w.says) { said(it) }
            is Wall.Model -> w.endsAt?.let { "${w.model.label}: usage limit reached. Resets ${nebrio.manage.WordsCommon.inSentence(said(it))}." } ?: "${w.model.label} isn't available."
            is Wall.Provider -> "${w.name} has a problem."
            is Wall.ProviderGone -> "${w.name} was removed."
            is Wall.Other -> "It says: “${w.says}”"
            is Wall.Unrecognised -> "$newer."
        }
        val then = when (val c = s.whatNext) {
            is WhatNext.ByItself -> startsAgain(c, c.at?.let(::said))
            is WhatNext.Ready -> c.says
            is WhatNext.IfArranged -> c.says
            is WhatNext.SomethingFirst -> first(c.first)
            is WhatNext.NotFromHere -> "Only its own terminal can resume it."
            is WhatNext.Unrecognised -> null
        }
        return listOfNotNull(then, wall).joinToString(" ")
    }
    /** That nothing is to be done (LISTS 19.3, `by_itself`). [at]: worded; null: nobody knows when. */
    fun startsAgain(c: WhatNext.ByItself, at: String?): String = when {
        at != null -> "Continues ${nebrio.manage.WordsCommon.inSentence(at)} by itself."
        else -> "Continues by itself when the limit resets."
    }
    /** What an agent lacks (LISTS 19.4): what has to happen, or else the reason. */
    fun trouble(agent: String, t: AccountHindrance, says: String?, at: (Long) -> String): String = when (t) {
        is AccountHindrance.SignIn -> "Sign in to $agent." + if (t.planMayBeOver) " If that changes nothing, look at the plan." else ""
        is AccountHindrance.Held -> when (t.by) {
            AccountHindrance.Held.By.PlanOver -> "Renew the plan for $agent."
            AccountHindrance.Held.By.Organisation -> "Your organisation has turned $agent off."
            AccountHindrance.Held.By.Maker, AccountHindrance.Held.By.Unknown -> "Contact support about the account for $agent."
        }
        is AccountHindrance.Pay -> when (t.errand) {
            AccountHindrance.Pay.Errand.OwnCap -> "Raise your spending limit for $agent."
            AccountHindrance.Pay.Errand.ExtraUse -> "Allow more extra usage for $agent."
            AccountHindrance.Pay.Errand.Prepaid -> "Add credit for $agent."
            AccountHindrance.Pay.Errand.Balance, AccountHindrance.Pay.Errand.Unknown -> "Add to the balance for $agent."
        }
        is AccountHindrance.Wait -> t.endsAt?.let { "$agent: usage limit reached. Resets ${nebrio.manage.WordsCommon.inSentence(at(it))}." }
            ?: if (t.window == AccountHindrance.Wait.Window.Service) "The maker's service doesn't answer $agent." else "$agent: usage limit reached. When it resets isn't known."
        AccountHindrance.Other, is AccountHindrance.Unrecognised -> says?.ifBlank { null }?.let { "$agent says: “$it”" } ?: "See what $agent says in its terminal: the cause isn't known here."
    }
    /** What has to be put right before it starts again (PROTOCOL §6.10, `something_first.first`). */
    fun first(f: PutRightFirst): String = when (f) {
        PutRightFirst.Answer -> "First: answer its question."
        PutRightFirst.SignIn -> "First: sign in. Then it continues."
        PutRightFirst.Pay -> "First: add money. Then resume it."
        PutRightFirst.Key -> "First: put the key right. Then resume it."
        PutRightFirst.Address -> "First: put the address right. Then resume it."
        PutRightFirst.Hold -> "First: have the account unlocked. Then resume it."
        PutRightFirst.Provider -> "First: choose another provider for it."
        PutRightFirst.Unknown -> "Something comes first. Open it to see."
    }

    /** Whatever came after this app was made (LISTS 19.7), in a sentence: never what it is called on the wire. */
    fun newer(server: String) = "${server.ifBlank { "The computer" }} sent something that came after this app was made. A newer app can show it."

    fun state(s: SessionState): String = when (s) {
        is SessionState.Waiting -> "needs input"
        is SessionState.Working -> "working"
        is SessionState.Resting -> "completed"
        is SessionState.Unrecognised -> "needs a newer app"
    }
    // ---- a session's state as its card and its bar both word it ([SessionStates])
    fun stateLine(k: SessionStateLine.Kind): String = when (k) {
        SessionStateLine.Kind.YoursNow -> group(Group.Waiting)
        SessionStateLine.Kind.Working -> group(Group.Working)
        SessionStateLine.Kind.Resting -> group(Group.Resting)
        SessionStateLine.Kind.Review -> group(Group.PullRequestsWaiting)
        SessionStateLine.Kind.Failed -> "Failed"
        SessionStateLine.Kind.Stopped -> "Stopped"
        SessionStateLine.Kind.HeldBack -> "On hold"
        SessionStateLine.Kind.Ended -> "Completed"
        SessionStateLine.Kind.OutOfReach -> "As last seen"
        SessionStateLine.Kind.Unknown -> newer
    }
    fun stateLineSpoken(k: SessionStateLine.Kind, word: String?, serverName: String): String = when (k) {
        SessionStateLine.Kind.Working -> if (word != null) "Working: $word" else "Working"
        SessionStateLine.Kind.HeldBack -> "On hold: something else comes first"
        SessionStateLine.Kind.OutOfReach -> "As last seen: no connection to ${serverName.ifBlank { "its computer" }}"
        SessionStateLine.Kind.YoursNow, SessionStateLine.Kind.Review, SessionStateLine.Kind.Failed, SessionStateLine.Kind.Stopped, SessionStateLine.Kind.Resting, SessionStateLine.Kind.Ended, SessionStateLine.Kind.Unknown -> stateLine(k)
    }

    // ---- the card's model, effort, last moment and way of working, short
    /** The effort as the maker names it, readable: "low", "medium", "high", "extra high", "max". */
    /** Where nobody chose, on a card: what the agent takes by itself. */
    const val defaultModel = "Default"
    const val defaultEffort = "default"
    /** The effort beside a model: one nobody chose is the default. Where the model isn't known, neither is that. */
    fun effortOf(effort: String?, model: String?): String? = effort?.takeIf { it.isNotBlank() }?.let(::effortShort) ?: defaultEffort.takeIf { !model.isNullOrBlank() }
    /** On a card's last line, as short as they go: what it set going. */
    fun pullsShort(n: Int) = if (n == 1) "1 PR" else "$n PRs"
    fun shellsShort(n: Int) = "shells $n"
    fun pullsSpoken(n: Int) = if (n == 1) "1 pull request" else "$n pull requests"
    fun shellsSpoken(n: Int) = if (n == 1) "1 background command" else "$n background commands"
    fun effortShort(e: String): String = if (e == "xhigh") "extra high" else e.replace('_', ' ').lowercase()
    /** How long ago, shortest and still words: "1 min" for all under two minutes, then "3 min", "2 hrs", "4 days". */
    fun agoShort(millis: Long): String {
        val minutes = millis.coerceAtLeast(0) / 60_000
        return when {
            minutes < 60 -> "${maxOf(1, minutes)} min"
            minutes < 1440 -> (minutes / 60).let { if (it == 1L) "1 hr" else "$it hrs" }
            else -> (minutes / 1440).let { if (it == 1L) "1 day" else "$it days" }
        }
    }
    /** The same, for a screen reader. */
    fun agoSpoken(millis: Long): String {
        val minutes = millis.coerceAtLeast(0) / 60_000
        fun ago(n: Long, one: String) = "last heard from $n $one${if (n == 1L) "" else "s"} ago"
        return when {
            minutes == 0L -> "last heard from just now"
            minutes < 60 -> ago(minutes, "minute")
            minutes < 1440 -> ago(minutes / 60, "hour")
            else -> ago(minutes / 1440, "day")
        }
    }
    /** Its permission mode; null where it isn't known. */
    fun freedom(c: Caution): String? = nebrio.talk.Words.caution(c)
    fun modelSpoken(model: String?, effort: String?): String? = listOfNotNull(model, effort?.let { "$it effort" }).joinToString(", ").ifEmpty { null }
    /** Why a pull request waits for the person (the server's reasons, in words). */
    fun pullWhy(w: String): String = when (w) {
        "changes_asked" -> "changes requested"
        "failing_check" -> "a check failed"
        "review_not_given" -> "needs a review"
        else -> "ready for review"
    }

    fun cardSpoken(name: String, project: String, computer: String?, state: String, now: String?, extras: List<String>): String =
        // One full stop between two, however each of them ends.
        nebrio.manage.WordsCommon.sentences(listOf("$name, in $project" + (if (computer != null) ", on $computer" else "") + ", $state", now) + extras)
    const val cutMark = "shortened"
    const val coveredMark = "a secret is covered"
    const val allow = "Approve"
    const val refuse = "Deny"
    const val open = "Open"
    const val onItsWay = "Sending your answer…"
    const val didntGetThrough = "Your answer didn't arrive. Give it again."
    const val settledElsewhere = "This was already answered."
    const val askGone = "It no longer asks this. Nothing was sent."
    fun notConnectedNow(name: String) = "Nothing was sent: no connection to $name."

    // ---- long press (conversations "Acting from the list")
    const val rename = "Rename"
    const val end = "End session"
    const val restart = "Restart"
    const val takeOff = "Remove from list"
    const val howFreely = nebrio.talk.WordsTalkFrame.bandFreedom
    const val markRead = "Mark as read"
    const val atTerminalOnly = "Only its own terminal can do this. Nebrio only watches."
    const val workingCantRestart = "Stop it first. It is working."
    const val onlyJobsEnd = "Only a job in the background can be ended here."
    const val renameHint = "Up to ${nebrio.model.common.Limits.SESSION_NAME} characters"
    const val save = "Save"
    const val done = "Done."
    const val notKnownWhether = "Check the list before you do it again: the answer got lost, so it may be done or not."
    fun stillRunsInTerminal(name: String) = "$name was removed from the list. It still runs in its terminal."
    const val renamedLater = "It takes the new name as soon as it has a moment."
    const val confirm = "Continue"
    const val dontConfirm = "Cancel"

    // ---- swipes
    fun swipe(a: nebrio.model.device.SwipeAction) = when (a) {
        nebrio.model.device.SwipeAction.Natural -> "Automatic"
        nebrio.model.device.SwipeAction.Nothing -> "Nothing"
        nebrio.model.device.SwipeAction.Open -> open
        nebrio.model.device.SwipeAction.TakeOff -> takeOff
        nebrio.model.device.SwipeAction.MarkRead -> markRead
        nebrio.model.device.SwipeAction.Stop -> nebrio.talk.WordsToolCalls.stopTurn
        nebrio.model.device.SwipeAction.Rename -> rename
        nebrio.model.device.SwipeAction.Restart -> restart
    }
    /** Asked before a swipe starts a session afresh. */
    fun restartAsk(name: String) = "Restart “$name”? What it is doing is interrupted. The conversation so far is kept."
    /** The card menu's way to the session's model and effort. */
    const val model = "Model"
    const val effort = "Effort"

    const val stoppedIt = "It was told to stop."

    // ---- in which order, and finding one among many (DESIGN §10.35)
    fun order(o: nebrio.model.device.HomeArrangement.Order) = when (o) {
        nebrio.model.device.HomeArrangement.Order.ByName -> "By name"
        nebrio.model.device.HomeArrangement.Order.ByProject -> "By project"
        nebrio.model.device.HomeArrangement.Order.LatestFirst -> "Latest first"
    }
    /** In the empty field. */
    const val findHint = "Session, project, computer"
    /** What stands over the whole words offered while typing. */
    const val offers = "Filter by"
    fun findWordSpoken(kind: FindWord.Kind, label: String, gone: Boolean) = when (kind) {
        FindWord.Kind.Agent -> "Agent $label"
        FindWord.Kind.Computer -> "Computer $label"
        FindWord.Kind.Project -> "Project $label"
        FindWord.Kind.Words -> "Names with “$label”"
    } + if (gone) ", not here any more" else ""
    fun takeWordOut(label: String) = "Remove “$label”"
    const val emptyField = "Clear search and filter"
    /** Under the last card: a tap shows them all again. */
    /** Taken off, and still to be seen. */
    fun staysFor(name: String) = "$name leaves the list once what it started is completed."
    const val ended = "Completed"
    fun othersHidden(n: Int) = if (n == 1) "1 more is hidden by the filter" else "$n more are hidden by the filter"
    const val widen = "Show all"
    /** Over the sessions that don't match and yet stay in sight. */
    const val elsewhereTitle = "Needs input, elsewhere"
    fun elsewhere(project: String, computer: String?) = "elsewhere: " + listOfNotNull(project.ifBlank { null }, computer).joinToString(", ")
    const val nothingMatches = "No results."
    const val noSessions = "No sessions yet."
    const val newSession = "New session"
    const val cantStartNone = "No computer is connected."
    fun cantStart(name: String) = "A new session needs $name, and there is no connection to it."

    /**
     * The three sides of Home, in the order in which a day with agents needs them: what runs is looked at many times, what is over now and then, for
     * something said in it, and what is set once stands last. The second is called as such a page is in every app.
     */
    fun side(s: nebrio.model.device.HomeArrangement.Side) = when (s) {
        nebrio.model.device.HomeArrangement.Side.Live -> "Sessions"
        nebrio.model.device.HomeArrangement.Side.Ended -> "History"
        nebrio.model.device.HomeArrangement.Side.Settings -> "Settings"
    }
    const val saidTitle = "In conversations"
    const val searching = "Searching conversations…"
    const val mayHaveMissed = "Time ran out before the oldest conversations. There may be more."
    fun searchedPhoneOnly(desktop: Boolean): String = "Only the names ${Here.this_(desktop)} knows were searched."
    fun searchedPhoneOnlyFor(names: List<String>, desktop: Boolean = false) = "Of ${names(names)}, only the names ${Here.this_(desktop)} knows were searched."
    fun searchFailed(names: List<String>) = "Conversations on ${names(names)} couldn't be searched this time."
    const val searchTooShort = "Type three letters to search conversations too."
    const val byPerson = "You"
    fun byAgent(agent: AgentKind) = agent(agent)
    const val agentSaid = "The agent"
    const val noResults = "No results in conversations."
    /** Under a part of which the computer sent only some. */
    fun moreThen(n: Int) = "$n more then. Search by name to find them."
    const val loadMore = "Load more"
    const val endedLoading = "Loading history…"
    fun endedOffline(names: List<String>) = "History of ${names(names)} loads once it is connected."
    fun endedNotFetched(names: List<String>) = "History of ${names(names)} couldn't be loaded."
    const val endedAgain = nebrio.manage.WordsCommon.tryAgain
    fun endedItem(outcome: String, folderAway: Boolean) = when (outcome) {
        "computer_went_down" -> withCutText; "done" -> "Completed"; "failed" -> "Failed"; "stopped" -> stopped
        else -> "Completed"
    } + if (folderAway) ". $folderGone" else ""
    /** What the tag of an ended one (completed, failed, stopped) doesn't say. */
    fun endedSays(outcome: String, folderAway: Boolean): String? = listOfNotNull(withCutText.takeIf { outcome == "computer_went_down" }, folderGone.takeIf { folderAway }).joinToString(". ").ifEmpty { null }
    private const val folderGone = "Its folder is gone"
    const val today = "Today"
    const val yesterday = "Yesterday"
    const val thisWeek = "This week"
    fun month(at: LocalAt, now: LocalAt, zone: ZoneId): String {
        val that = Instant.ofEpochMilli(at).atZone(zone); val name = that.month.getDisplayName(TextStyle.FULL, Locale.UK)
        return if (that.year == Instant.ofEpochMilli(now).atZone(zone).year) name else "$name ${that.year}"
    }
    const val noEnded = "No history yet."

    // ---- passing notes
    const val pressBackAgain = "Press back again to leave."
    fun serverGone(desktop: Boolean): String = "That computer is no longer on ${Here.this_(desktop)}."
    const val sessionGone = "Open another session here, or start a new one: the one you were on your way to is gone from its computer."
    fun diskFull(desktop: Boolean): String = "Make some room on ${Here.this_(desktop)}: it is full, and Nebrio can't note down changes. What was sent is safe."
}

/**
 * What the system keeps from the person or from the connection, said alike on Home and in the settings. Where it is put right is
 * the platform's to say ([nebrio.platform.Notifications.openMend]).
 */
object WordsHolds {
    fun title(h: nebrio.platform.SystemHold): String = when (h) {
        nebrio.platform.SystemHold.NotificationsHeld -> "Notifications are blocked"
        nebrio.platform.SystemHold.BatterySaving -> "Battery saving ends the connection"
    }
    fun line(h: nebrio.platform.SystemHold, desktop: Boolean): String = when (h) {
        nebrio.platform.SystemHold.NotificationsHeld -> "You won't hear when a session needs input: ${Here.this_(desktop)} is set not to show Nebrio's notifications."
        nebrio.platform.SystemHold.BatterySaving -> "You asked to stay connected. ${Here.This(desktop)} is set to stop Nebrio once you leave it."
    }
    fun mend(h: nebrio.platform.SystemHold): String = when (h) {
        nebrio.platform.SystemHold.NotificationsHeld -> "Allow notifications"
        nebrio.platform.SystemHold.BatterySaving -> "Exempt Nebrio"
    }
    /** The holds worth telling: battery saving matters only while the person asked to stay connected. */
    fun shown(holds: Set<nebrio.platform.SystemHold>, holdsLine: Boolean): List<nebrio.platform.SystemHold> =
        nebrio.platform.SystemHold.entries.filter { it in holds && (it != nebrio.platform.SystemHold.BatterySaving || holdsLine) }
}

/** One word for them everywhere: the one in [nebrio.manage.WordsManageFrame]. Beside [WordsHome], whose own words are each there once. */
val WordsHome.toolServers: String get() = nebrio.manage.WordsManageFrame.toolServers
