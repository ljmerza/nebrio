package nebrio.manage

import nebrio.platform.*
import nebrio.manage.WordsCommon.size
import nebrio.model.common.WontOpen
import nebrio.model.common.LocalAt
import nebrio.model.files.Download
import nebrio.model.files.FileEntry

/**
 * Looking at the files of a computer from somewhere else. What the person wants to know when one doesn't open: is it closed to me, or is something
 * wrong with it, and where would I get at it. Never the system's message, never a path (CS-45).
 */
object WordsFiles {
    /** Why a row in a listing is closed: short, for it stands beside the name. */
    fun lockedWhy(why: WontOpen.Why): String = when (why) {
        WontOpen.Why.AskFirst -> asksFirst
        WontOpen.Why.InWords -> "The computer doesn't let Nebrio in here."
        WontOpen.Why.KeptShut -> "Can't be opened from here."
        else -> "Can only be opened at the computer."
    }

    // ---- a folder beside the projects, before it has its yes
    const val asksFirst = "Asks you before it opens."
    const val letInTitle = "Open this folder to your devices?"
    const val letIn = "Allow"
    const val letInNot = "Cancel"
    const val notLetIn = "Closed until you allow it."

    fun kind(e: FileEntry): String = when (e.kind) {
        FileEntry.Kind.Folder -> if (e.link) "Link to a folder" else "Folder"
        FileEntry.Kind.File -> if (e.link) "Link to a file" else "File"
        FileEntry.Kind.Other, FileEntry.Kind.Unknown -> "Other"
    }

    /** "4.1 KB · 3 h ago": what can't be read is left out, never shown as zero or 1970. */
    fun detail(e: FileEntry, modifiedLocal: LocalAt?, now: LocalAt): String =
        listOfNotNull(e.size?.takeIf { e.kind != FileEntry.Kind.Folder }?.let(::size), modifiedLocal?.let { WordsCommon.ago(it, now) }).joinToString(" · ")

    /**
     * A row read out: the name, by which somebody who listens knows whether to hear the rest; whether it opens ([closed]), with [why] or where it leads;
     * and only then what it is, how large and how old.
     */
    fun spokenRow(e: FileEntry, detail: String, why: String?, closed: Boolean = why != null): String =
        e.name + (if (closed) ", closed. " else ". ") + (why?.let { "$it " } ?: "") + listOf(kind(e), detail.replace(" · ", ", ")).filter { it.isNotBlank() }.joinToString(", ")

    fun firstOnes(shown: Int, total: Int): String? = if (shown in 1..<total) "These are the first ${WordsCommon.count(shown.toLong())} of ${WordsCommon.count(total.toLong())}." else null

    const val picture = "Picture"
    fun lines(n: Int): String = WordsCommon.plural(n.toLong(), "line")
    fun empty(): String = "This folder is empty."
    fun listing(): String = "Loading the folder…"
    fun opening(): String = "Loading…"
    fun old(server: String, at: LocalAt?, now: LocalAt): String =
        (at?.let { "As it was ${WordsCommon.ago(it, now)}. " } ?: "") + "No connection to $server."

    /**
     * Why a file or folder won't open and what can be done about it. The server knows what it found and says it ([says], LISTS 19.9); only where the app
     * itself has the way on does it speak instead. [p] null: a refusal about something else.
     */
    fun problem(p: WontOpen?, says: String): String = when (p?.why) {
        WontOpen.Why.AskFirst -> "This folder isn't open to your devices. Open it among the files of a session or project: there you are asked."
        else -> says.ifBlank { "This can't be opened." }
    }

    fun viewOnly(): String = "View only: it can't be downloaded or shared."

    fun textCut(shownBytes: Long, total: Long): String = "This is the beginning: ${size(shownBytes)} of ${size(total)}."

    fun tooBigToView(size: Long, viewLimit: Long, downloadable: Boolean, downloadLimit: Long): String =
        (if (downloadable) "Download it to read it" else "Read it at the computer") + ": with ${size(size)} it is too long to show here (up to ${size(viewLimit)})" +
            if (downloadable) "." else " or to download (up to ${size(downloadLimit)})."

    fun cantShow(size: Long, downloadable: Boolean, downloadLimit: Long, desktop: Boolean = false): String =
        if (downloadable) "Download it (${size(size)}) and open it with another app: Nebrio can't show files of this kind."
        else "Open it at the computer: Nebrio can't show files of this kind, and with ${size(size)} it is too large for ${nebrio.platform.Here.this_(desktop)}. Up to ${size(downloadLimit)} can be downloaded."

    fun unknownView(): String = "Showing this needs a newer app. You can still download it."
    fun pictureFetching(received: Long, total: Long?): String = "Loading the picture: " + (total?.let { "${size(received)} of ${size(it)}" } ?: size(received))
    fun pictureFailed(): String = "The picture couldn't be loaded. Press it to try again."

    // ---- downloads

    fun purpose(p: Download.Purpose): String = when (p) { Download.Purpose.Share -> "Share"; Download.Purpose.Save -> "Save"; Download.Purpose.OpenIn -> "Open in another app" }

    /** What the button beside a finished one does: the same as the first time. */
    fun again(p: Download.Purpose): String = when (p) { Download.Purpose.Share -> "Share again"; Download.Purpose.Save -> "Save again"; Download.Purpose.OpenIn -> "Open again" }

    fun progress(received: Long, size: Long?): String = if (size != null && size > 0) "${size(received)} of ${size(size)}" else "${size(received)} so far"

    fun state(s: Download.State, purpose: Download.Purpose): String = when (s) {
        Download.State.Running -> "Downloading"
        Download.State.Paused -> "Paused."
        Download.State.Interrupted -> "Interrupted. It can be resumed."
        Download.State.Done -> when (purpose) { Download.Purpose.Share -> "Downloaded and shared."; Download.Purpose.Save -> "Downloaded and saved."; Download.Purpose.OpenIn -> "Downloaded and opened." }
        Download.State.Failed -> "Download failed."
        Download.State.Cancelled -> "Canceled."
    }

    fun startedOver(): String = "Started over: the file changed on the computer meanwhile."
    fun tooBigToDownload(size: Long, limit: Long): String = "Copy it at the computer: with ${size(size)} it is too large to download. The limit is ${size(limit)}."
    fun alreadyRunning(): String = "It is already downloading."
    fun nothingTookIt(desktop: Boolean = false): String = "Not opened: no app on ${nebrio.platform.Here.this_(desktop)} opens files like this."
    fun noRoom(desktop: Boolean = false): String = "This file needs more room than ${nebrio.platform.Here.this_(desktop)} has. Delete something there, then download it again."

    // ---- in-app web pages (CS-37, VS-28)

    fun webExpired(): String = "This page has expired. Open it from its session again."
    fun webOpening(): String = "Loading the page…"
    fun linkAsk(site: String): String = "Opens $site outside Nebrio."
    /** What another app opens for one of [WebRules.otherApps]. */
    fun otherApp(scheme: String): String = when (scheme) { "geo" -> "A place on a map"; "mailto" -> "A mail"; "sms" -> "A message"; else -> "A phone number" }
    const val otherAppAsk = "Opens in another app. Nothing is sent and nobody is called before you say so there."
    fun linkUserInfo(fake: String): String = "Careful: it begins with “$fake”, but that isn't the site it opens."
    fun linkRefused(): String = "This isn't a web address, so it wasn't opened."
    fun windowRefused(): String = "The page tried to open a new window. It was blocked."

    const val projectsFolder = "Projects"
    const val cantOpenHere = "This can only be opened at the computer."
    fun webTitle(server: String) = "Page from $server"
    fun notSent(server: String) = "The file didn't come from $server. Try again."
    const val noLongerPaired = "a computer that isn't paired any more"
    fun entries(n: Int) = WordsCommon.plural(n.toLong(), "item")

    // ---- the page viewer, handing files on, the camera
    const val pageCantShow = "This page can't be shown here."
    const val pageCertificate = "Not opened: whoever answered isn't the computer you paired with."
    const val nothingOpens = "This phone has no app for files of this kind."
    fun nothingOpens(desktop: Boolean): String = "No app on ${nebrio.platform.Here.this_(desktop)} opens this."
    const val cameraRefused = "Allow the camera for Nebrio in Android's settings to take a photo here."
}
