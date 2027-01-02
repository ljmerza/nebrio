package nebrio.manage

import nebrio.platform.*
import nebrio.manage.WordsCommon.size
import nebrio.model.common.LocalAt
import nebrio.model.connection.ServerUpdate
import nebrio.model.updates.AppUpdate
import java.time.ZoneId

/** Keeping the app itself in order: its log, its updates, its crashes. Read by somebody for whom something doesn't work, so what can be done comes first. */
object WordsUpkeep {
    // ---- the app's debug log
    fun logOff(): String = "Off. When on, it writes for a day and then stops by itself."
    fun logOn(endsAt: LocalAt, now: LocalAt, zone: ZoneId, bytes: Long): String =
        "Writes until ${WordsCommon.moment(endsAt, now, zone)}. So far ${size(bytes)}."
    fun logKinds(kinds: List<String>): String =
        if (kinds.isEmpty()) "It is empty." else "It contains when something happened, how large it was and how it ended (" + kinds.map(::sortWord).distinct().sortedBy { it == OtherThings }.joinToString(", ") +
            "). It doesn't contain messages, or names of files, sessions or projects."
    private fun sortWord(k: String): String = when (k) {
        "Connection" -> "connections"; "Request" -> "requests"; "Download" -> "downloads"; "Upload" -> "uploads"; "AppUpdate" -> "app updates"
        "ServerUpdate" -> "updates of Nebrio there"; "SignIn" -> "sign-ins"; "Setup" -> "changes to the setup"; "Provider" -> "tries of a key"
        "Report" -> "reports"; "Screen" -> "screens"; "Notice" -> "notices"; "Alert" -> "notifications"
        "Arrival" -> "what other apps handed over"; "Talk" -> "steps in a session"; else -> OtherThings
    }
    /** For a kind an older app wrote, which this one doesn't know: said once, and last. */
    private const val OtherThings = "other things"
    fun logEmpty(): String = "It is empty, so there is nothing to send."
    fun logSent(server: String, path: String): String = "Saved on $server: $path. An agent there can read it if you give it that path."
    fun logNotTaken(server: String): String = "The log wasn't sent: $server didn't accept it."
    fun logCut(server: String): String = "Not all of it reached $server. Send it again."
    fun logAnswerUnreadable(server: String): String = "It has reached $server, but where it lies takes a newer app to read."
    fun logWaits(seconds: Int?): String = seconds?.let { "The next one can go in ${WordsCommon.duration(it.toLong())}. Several went within the hour." } ?: "Several went within the hour. Send the next one later."
    const val logClearTitle = "Clear the log?"
    fun logClearQuestion(): String = "What is in it is lost."
    fun logDesktopPlace(): String = "It is a file on this computer. You can open its folder or copy its path."
    fun crash(cls: String, at: LocalAt, now: LocalAt, zone: ZoneId): String = "Nebrio crashed ${WordsCommon.inSentence(WordsCommon.moment(at, now, zone))} ($cls)."
    fun noCrash(): String = "Nebrio hasn't crashed."

    // ---- the server's update
    fun nothingWrong(): String = "The last update went well."
    /** [release] null: the address of the releases is itself wrong. Then [says] is all there is to say: no release was tried, none given up. */
    fun failure(release: String?, says: String, nextTryAt: LocalAt?, now: LocalAt, zone: ZoneId): String =
        if (release == null) says else (nextTryAt?.let { "Tried again by itself ${WordsCommon.inSentence(WordsCommon.moment(it, now, zone))}." }
            ?: "Not tried again by itself. To have it tried once more, turn the switch off and on.") + " $release couldn't be installed: $says"
    fun failureNoticeTitle(server: String, gaveUp: Boolean): String = if (gaveUp) "Nebrio on $server wasn't updated" else "Nebrio on $server will try its update again"

    // ---- the app's update
    fun offer(version: String, from: String, size: Long?): String = "$from has Nebrio $version for you" + (size?.let { " (${size(it)})" } ?: "") + "."
    fun noOffer(): String = "Up to date."
    fun desktopUpdate(): String = "Newer versions come the way this one came: from the page with the releases, or with your system's packages."
    fun mayInstallFirst(): String = "The next page is Android's. Allow Nebrio to install apps there, then come back."
    fun downloading(received: Long, size: Long?): String = "Downloading: " + WordsFiles.progress(received, size)
    fun checking(): String = "Checking the download…"
    fun waitingForAndroid(): String = "Android asks you to confirm the installation."
    fun installed(version: String): String = "You are using Nebrio $version now, with the pairings and settings you had."
    fun ready(): String = "Downloaded. Android asks once before it installs."
    fun signedBySomeoneElseWarning(): String =
        "Android won't install this over yours: it was signed with another key. If you know why, uninstall Nebrio and install it again: " +
            "its pairings, settings and unsent messages go with it, and the sessions stay on the computer."
    fun failed(why: AppUpdate.Why, desktop: Boolean = false): String = when (why) {
        AppUpdate.Why.BrokeOff -> "The download was interrupted. Press again."
        AppUpdate.Why.NoRoom -> "Free up space on ${nebrio.platform.Here.this_(desktop)}, then press again."
        AppUpdate.Why.NoFile -> "Nothing to download: that computer has no newer app after all."
        AppUpdate.Why.NotUsable -> "Not installed: the download is damaged or not newer."
        AppUpdate.Why.NotPermitted -> "Ask whoever manages ${nebrio.platform.Here.this_(desktop)}: apps can't be installed this way there."
        AppUpdate.Why.OtherSigner -> signedBySomeoneElseWarning()
    }

    const val questionsOffTitle = "Turn off notifications for input?"
    const val questionsOffSays = "A session that needs input then waits until you look."

    // ---- starting with the computer
    const val startWithComputerSub = "You sign in to this computer, and Nebrio is in the tray."
    const val startWithComputerDidntTake = "This stays as it was: the computer refused the change."
    fun waitingForFront(): String = "Open Nebrio, and Android asks you to install the update."
}
