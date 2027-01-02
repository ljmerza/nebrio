package nebrio.manage

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.platform.Clock
import nebrio.connection.KeptPart
import nebrio.connection.RouteResult
import nebrio.connection.TransferCut
import nebrio.platform.FileStore
import nebrio.connection.Persist.long
import nebrio.home.NotificationChoices
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.connection.Reachability
import nebrio.model.connection.ServerView
import nebrio.model.device.CrashRecord
import nebrio.model.device.DebugLogNow
import nebrio.model.device.NotificationPrefs
import nebrio.model.updates.AppUpdate
import nebrio.model.updates.UpdateOffer
import java.io.IOException
import java.time.ZoneId

// =====================================================================================================================
// Updating the app

data class AppUpdatePicture(
    /** The offer, kept where settings describe the app; null: nothing newer is offered. */
    val offer: String?,
    val stage: AppUpdate.Stage?,
    val words: String?,
    /** 0…1 while downloading with a known size. */
    val progress: Double?,
    val canStart: Boolean,
    val canCancel: Boolean,
    val canInstall: Boolean,
    /** Said beforehand when it applies: going ahead would mean removing the app and losing the pairings. */
    val warning: String?,
    val desktop: Boolean,
    /** Android's question waits for the app to be in front; [words] say so. */
    val waitsForFront: Boolean = false,
    /** The server that can tell what's new in the offered version, before it is taken (`App.whatsNew`); null: no button. */
    val whatsNewFrom: ServerKey? = null,
)

/**
 * The newest offer across servers wins; one notice per version (kept across restarts). Downloading uses the same
 * trusted connection, also when the app is too old to talk to the server; the file is checked to be a newer Nebrio
 * before Android is asked, every time. Pressing twice doesn't start two.
 */
class OwnUpdate(
    private val link: ServerLink,
    private val platform: AppPlatform,
    private val blobs: Blobs,
    files: FileStore,
    private val clock: Clock,
    private val log: AppDebugLog?,
    private val scope: CoroutineScope,
    /** Where "installed" is said (Home's passing notes); the offer itself is announced by Home's alerts (C-37). */
    private val notes: nebrio.home.PassingNotes? = null,
) {
    private val kept = Kept(files, "manage-appupdate.json", clock::now)
    private val update = MutableStateFlow<AppUpdate?>(null)
    @Volatile private var job: Job? = null
    @Volatile private var readyAt: LocalAt? = null

    init { kept.load { o -> readyAt = try { o.long("readyAt") } catch (_: Exception) { null } } }

    /** The best offer now: the newest version code above the installed one. */
    val offer: StateFlow<UpdateOffer?> = scope.picture(link.servers, fixed(Unit)) { servers, _ -> best(servers) }

    val picture: StateFlow<AppUpdatePicture> = scope.picture(offer, update, platform.installer.waitingForFront) { o, u, w -> draw(o, u, w).copy(whatsNewFrom = o?.from?.takeIf { link.view(it)?.value?.picture != null }) }

    private fun best(servers: List<ServerView>): UpdateOffer? {
        val installed = platform.identity
        return servers.mapNotNull { v ->
            val o = v.picture?.appOffer ?: (v.reachability as? Reachability.VersionsApart)?.offer
            o?.takeIf { it.updates(installed.trial, installed.versionCode) }?.let { UpdateOffer(v.record.key, it) }
        }.maxByOrNull { it.offer.versionCode }
    }

    private fun serverName(k: ServerKey) = link.view(k)?.value?.name ?: ""

    private fun saveKept() = kept.write("readyAt" to readyAt)

    private fun draw(o: UpdateOffer?, u: AppUpdate?, waiting: Boolean = false): AppUpdatePicture {
        if (platform.device.desktop) return AppUpdatePicture(o?.let { WordsUpkeep.offer(it.offer.version, serverName(it.from), it.offer.size) }, null, if (o != null) WordsUpkeep.desktopUpdate() else null,
            null, false, false, false, null, true)
        val st = u?.stage
        val words = when (st) {
            null -> if (o == null) WordsUpkeep.noOffer() else null
            AppUpdate.Stage.NeedsInstallPermission -> WordsUpkeep.mayInstallFirst()
            is AppUpdate.Stage.Downloading -> WordsUpkeep.downloading(st.received, st.size)
            AppUpdate.Stage.Checking -> WordsUpkeep.checking()
            // Android's question can't be shown from the background; it waits for the app in front.
            AppUpdate.Stage.WaitingForAndroid -> if (waiting) WordsUpkeep.waitingForFront() else WordsUpkeep.waitingForAndroid()
            is AppUpdate.Stage.Installed -> WordsUpkeep.installed(st.version)
            is AppUpdate.Stage.Ready -> WordsUpkeep.ready()
            is AppUpdate.Stage.Failed -> WordsUpkeep.failed(st.why, platform.device.desktop)
        }
        val busy = st is AppUpdate.Stage.Downloading || st == AppUpdate.Stage.Checking || st == AppUpdate.Stage.WaitingForAndroid
        val progress = (st as? AppUpdate.Stage.Downloading)?.let { d -> d.size?.takeIf { it > 0 }?.let { d.received.toDouble() / it } }
        return AppUpdatePicture(o?.let { WordsUpkeep.offer(it.offer.version, serverName(it.from), it.offer.size) }, st, words, progress,
            o != null && !busy && st !is AppUpdate.Stage.Ready && st !is AppUpdate.Stage.Installed, st is AppUpdate.Stage.Downloading || st == AppUpdate.Stage.Checking || st == AppUpdate.Stage.NeedsInstallPermission,
            st is AppUpdate.Stage.Ready, (st as? AppUpdate.Stage.Failed)?.takeIf { it.why == AppUpdate.Why.OtherSigner }?.let { WordsUpkeep.signedBySomeoneElseWarning() }, false,
            waitsForFront = waiting && st == AppUpdate.Stage.WaitingForAndroid)
    }

    /** Starts (or carries on) the update. A second press while one is under way does nothing. */
    fun start(): Boolean {
        if (platform.device.desktop) return false
        val o = offer.value ?: return false
        synchronized(this) {
            if (job?.isActive == true) return false
            val st = update.value?.stage
            // A kept file is checked again before Android is asked: it may have been kept by a cancel that
            // came while it was being checked.
            if (st is AppUpdate.Stage.Ready) { job = launch { if (checked(o, st.file)) install(o, st.file) }; return true }
            if (!platform.installer.canInstallApps()) {
                update.value = AppUpdate(o, AppUpdate.Stage.NeedsInstallPermission, clock.now())
                platform.installer.openPermissionPage()
                return true
            }
            job = launch { run(o) }
            return true
        }
    }

    /** Starts [block] as the one job under way; it is known as [job] before it runs. */
    private fun launch(block: suspend () -> Unit): Job =
        scope.launch(start = kotlinx.coroutines.CoroutineStart.LAZY) { block() }.also { job = it; it.start() }

    /**
     * Sets the update's state only while the job asking is still the one under way: after a cancel, what the
     * cancelled job was doing (checking, asking Android) shows nothing and asks nothing.
     */
    private suspend fun mine(): Boolean { val me = kotlin.coroutines.coroutineContext[Job]; return synchronized(this) { job === me } }
    private suspend fun set(v: AppUpdate?, last: Boolean = false) {
        val me = kotlin.coroutines.coroutineContext[Job]
        // The job's last state ends it in the same step: a press on "try again" the moment it shows starts anew.
        synchronized(this) { if (job === me) { update.value = v; if (last) job = null } }
    }

    /** The person came back from Android's permission page. */
    fun permissionMayHaveChanged() {
        if (update.value?.stage == AppUpdate.Stage.NeedsInstallPermission && platform.installer.canInstallApps()) { update.value = null; start() }
    }

    /** Cancels before Android's question; a downloaded file stays ready. */
    fun cancel() = synchronized(this) {
        val st = update.value?.stage
        job?.cancel(); job = null
        update.value = when {
            st == AppUpdate.Stage.Checking -> update.value?.copy(stage = AppUpdate.Stage.Ready(FILE))
            else -> null
        }
    }

    private fun file(o: UpdateOffer) = "app-${o.offer.versionCode}.apk"
    private val FILE get() = offer.value?.let(::file) ?: "app.apk"

    private suspend fun run(o: UpdateOffer) {
        val name = file(o)
        val size = o.offer.size
        if (size != null && size > platform.device.freeBytes()) { fail(o, AppUpdate.Why.NoRoom); return }
        val have = blobs.size(name) ?: 0L
        set(AppUpdate(o, AppUpdate.Stage.Downloading(have, size), clock.now()))
        val started = clock.now()
        // Too old to talk to the server is no obstacle: the file comes without the live connection.
        val routes = link.routes(o.from)
        val r = routes?.appFile(if (have > 0) KeptPart(have, "\"${o.offer.sha256}\"") else null) ?: RouteResult.NotConnected
        when (r) {
            is RouteResult.Ok -> {
                val d = r.value
                if (d.whole) blobs.delete(name)
                var got = blobs.size(name) ?: 0L
                val total = d.total ?: d.length?.let { it + d.from } ?: size
                try {
                    while (true) {
                        val bytes = d.bytes.read() ?: break
                        blobs.append(name, bytes, 0, bytes.size)
                        got += bytes.size
                        set(AppUpdate(o, AppUpdate.Stage.Downloading(got, total), started))
                    }
                } catch (e: TransferCut) {
                    log?.note(AppDebugLog.Kind.AppUpdate, AppDebugLog.Result.Cut, clock.now() - started, got); fail(o, AppUpdate.Why.BrokeOff); return
                } catch (_: IOException) { // Not the way but the disk: it takes no more
                    fail(o, AppUpdate.Why.NoRoom); return
                } finally { d.bytes.stop() }
                if (total != null && got < total) { log?.note(AppDebugLog.Kind.AppUpdate, AppDebugLog.Result.Cut, clock.now() - started, got); fail(o, AppUpdate.Why.BrokeOff); return }
            }
            is RouteResult.TurnedDown -> { fail(o, if (r.status == 404) AppUpdate.Why.NoFile else AppUpdate.Why.BrokeOff); return }
            is RouteResult.RangeNotSatisfiable -> { blobs.delete(name); fail(o, AppUpdate.Why.BrokeOff); return }
            else -> { log?.note(AppDebugLog.Kind.AppUpdate, AppDebugLog.Result.Cut, clock.now() - started, blobs.size(name)); fail(o, AppUpdate.Why.BrokeOff); return }
        }
        if (!mine()) return
        set(AppUpdate(o, AppUpdate.Stage.Checking, started))
        if (checked(o, name)) install(o, name)
    }

    /** Whether the file is the newer Nebrio offered (CS-49); if not, it goes and the update fails. */
    private suspend fun checked(o: UpdateOffer, name: String): Boolean {
        val inst = platform.installed
        val seen = platform.installer.inspect(name)
        val sha = blobs.sha256(name)
        if (sha == null || !sha.equals(o.offer.sha256, ignoreCase = true) || seen == null || seen.applicationId != inst.applicationId || seen.versionCode <= inst.versionCode) {
            if (mine()) { blobs.delete(name); fail(o, AppUpdate.Why.NotUsable) }
            return false
        }
        return true
    }

    private suspend fun install(o: UpdateOffer, name: String) {
        // Not after a cancel: Android's question never comes for an update the person cancelled.
        val me = kotlin.coroutines.coroutineContext[Job]
        val asking = synchronized(this) { (job === me).also { if (it) update.value = AppUpdate(o, AppUpdate.Stage.WaitingForAndroid, clock.now()) } }
        if (!asking) return
        when (val end = platform.installer.install(name)) {
            InstallEnd.Installed -> {
                blobs.delete(name)
                set(AppUpdate(o, AppUpdate.Stage.Installed(o.offer.version), clock.now()), last = true)
                log?.note(AppDebugLog.Kind.AppUpdate, AppDebugLog.Result.Done)
                notes?.say(WordsUpkeep.installed(o.offer.version))
            }
            InstallEnd.Declined -> { readyAt = clock.now(); saveKept(); set(AppUpdate(o, AppUpdate.Stage.Ready(name), clock.now()), last = true) }
            is InstallEnd.Failed -> fail(o, when (end.why) {
                InstallEnd.Failed.Why.OtherSigner -> AppUpdate.Why.OtherSigner
                InstallEnd.Failed.Why.NoRoom -> AppUpdate.Why.NoRoom
                InstallEnd.Failed.Why.Forbidden -> AppUpdate.Why.NotPermitted
                InstallEnd.Failed.Why.NotAnApp -> AppUpdate.Why.NotUsable
                InstallEnd.Failed.Why.Other -> AppUpdate.Why.BrokeOff
            }, end.androidStatus)
        }
    }

    private suspend fun fail(o: UpdateOffer, why: AppUpdate.Why, status: Int? = null) {
        set(AppUpdate(o, AppUpdate.Stage.Failed(why, status), clock.now()), last = true)
        log?.note(AppDebugLog.Kind.AppUpdate, AppDebugLog.Result.Failed)
    }

    /** A downloaded file is kept a day at most. */
    fun tidy() {
        val at = readyAt ?: return
        if (clock.now() - at > DayMillis) { blobs.list().filter { it.startsWith("app-") && it.endsWith(".apk") }.forEach(blobs::delete); readyAt = null; saveKept(); if (update.value?.stage is AppUpdate.Stage.Ready) update.value = null }
    }
}

// =====================================================================================================================
// The app's own settings: notifications, the debug log, the last crash

data class AppSettingsPicture(
    val prefs: NotificationPrefs,
    val log: String,
    val logKinds: String?,
    val logOn: Boolean,
    val canSend: Boolean,
    val servers: List<Pair<ServerKey, String>>,
    val sent: String?,
    val sentPlace: String?,
    val crash: String,
    val update: AppUpdatePicture,
    val press: Press,
    val question: YesQuestion?,
    /** What the system holds back now, in Home's words, each with the way to its mending ([AppSettingsScreen.mend]). */
    val holds: List<HoldLine> = emptyList(),
    /** What this device can do that the page depends on. */
    val device: SettingsDevice = SettingsDevice(false, false, false),
    /**
     * The "stay connected" choice ([prefs].holdsLine) in this device's words: on a phone a quiet
     * notification keeps the connection; on a computer closing the window leaves the app running in the tray. Null on a
     * computer without a tray, where it can't apply.
     */
    val stay: SettingWords? = SettingWords(WordsManageFrame.prefStay, WordsManageFrame.prefStaySub),
    /** "About": that Nebrio isn't the agents' makers'. Drawn on the page itself, not behind a press. */
    val about: SettingWords = SettingWords(WordsAgentAccounts.about, WordsAgentAccounts.notTheirs),
    /** On a computer, what closing the window does now, as chosen (no tray, quits, or stays in the tray). Null on a phone. */
    val closing: String? = null,
    /** Starting the app with the computer; null where the platform can't (a phone, a desktop without a launcher). */
    val startWithComputer: StartWithComputer? = null,
    /** This app's version, worded ("Nebrio 8.4"). */
    val appVersion: String = "",
)

/** A choice's label and the line under it. */
data class SettingWords(val label: String, val sub: String)

/** Starting with the computer: [on] as the system has it; [note] when the last change wasn't taken. */
data class StartWithComputer(val on: Boolean, val label: String, val sub: String, val note: String?)

/**
 * The device's facts the settings page needs: [notifications] it posts the phone's
 * notifications (and has their switches); [logInFolder] the debug log opens in a folder; [updatesItself] the app is
 * updated from inside.
 */
data class SettingsDevice(val notifications: Boolean, val logInFolder: Boolean, val updatesItself: Boolean)

/** Something the system holds back: [line] says what it means; the system's own page mends it. */
data class HoldLine(val hold: nebrio.platform.SystemHold, val title: String, val line: String, val mend: String)

class AppSettingsScreen(
    private val link: ServerLink,
    private val choices: NotificationChoices?,
    private val debugLog: AppDebugLog,
    private val updater: OwnUpdate,
    private val platform: AppPlatform,
    private val ticker: Ticker,
    private val zone: ZoneId,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    private val press = MutableStateFlow<Press>(Press.Ready)
    private val yes = YesKeeper()
    private val sent = MutableStateFlow<Pair<String, String>?>(null)

    /** Starting with the computer as the system has it, read again after each change; and a change it didn't take. */
    private val starts = MutableStateFlow(platform.device.startsWithComputer to (null as String?))
    private class OfTheLog(val log: DebugLogNow, val crashes: List<CrashRecord>)
    private class OfTheDevice(val now: LocalAt, val holds: Set<nebrio.platform.SystemHold>, val starts: Pair<Boolean, String?>)
    private class OfThePress(val press: Press, val question: YesQuestion?, val sent: Pair<String, String>?, val update: AppUpdatePicture)
    private class Around(val prefs: NotificationPrefs, val of: OfTheLog, val device: OfTheDevice, val press: OfThePress)
    private val around = scope.picture(choices?.prefs ?: fixed(nebrio.home.HomeState.defaultPrefs), scope.picture(debugLog.now, debugLog.crashRecords, ::OfTheLog),
        scope.picture(ticker.now, platform.notifications.heldBack(scope), starts, ::OfTheDevice), scope.picture(press, yes.question, sent, updater.picture, ::OfThePress), ::Around)
    val picture: StateFlow<AppSettingsPicture> = scope.picture(around, link.servers) { a, servers ->
        val prefs = a.prefs
        val d = a.of.log
        val now = a.device.now
        val logWords = if (d.on && d.endsAt != null) WordsUpkeep.logOn(d.endsAt, now, zone, d.sizeBytes) else WordsUpkeep.logOff()
        val crash = a.of.crashes.firstOrNull()?.let { WordsUpkeep.crash(it.exceptionClass, it.at, now, zone) } ?: WordsUpkeep.noCrash()
        AppSettingsPicture(prefs, logWords, if (d.on || d.sizeBytes > 0) WordsUpkeep.logKinds(d.kinds) else null, d.on, d.sizeBytes > 0,
            servers.filter { it.live }.map { it.record.key to it.name }, a.press.sent?.first, a.press.sent?.second, crash, a.press.update, a.press.press, a.press.question,
            nebrio.home.WordsHolds.shown(a.device.holds, prefs.holdsLine).map { HoldLine(it, nebrio.home.WordsHolds.title(it), nebrio.home.WordsHolds.line(it, platform.device.desktop), nebrio.home.WordsHolds.mend(it)) },
            platform.device.desktop.let { desk -> SettingsDevice(notifications = !desk, logInFolder = desk, updatesItself = !desk) },
            stay = settingStay(), closing = closing(prefs), startWithComputer = startWithComputer(a.device.starts),
            appVersion = WordsManageFrame.appVersion(platform.identity.appVersion))
    }

    // ---- the desktop's own choices, in the computer's words
    private val desktop get() = platform.device.desktop
    private val tray get() = platform.notifications.trayAvailable
    private fun settingStay(): SettingWords? = when {
        !desktop -> SettingWords(WordsManageFrame.prefStay, WordsManageFrame.prefStaySub)
        tray -> SettingWords(WordsManageFrame.prefStayDesktop, WordsManageFrame.prefStayDesktopSub)
        else -> null
    }
    private fun closing(p: NotificationPrefs): String? = if (desktop) nebrio.home.WordsAlerts.closing(tray, p.holdsLine) else null
    private fun startWithComputer(s: Pair<Boolean, String?>): StartWithComputer? =
        if (!desktop || !platform.device.canStartWithComputer) null
        else StartWithComputer(s.first, nebrio.home.WordsAlerts.startWithComputer, WordsUpkeep.startWithComputerSub, s.second)

    /** Opens the place in the system's settings where [hold] is mended. */
    fun mend(hold: nebrio.platform.SystemHold) = platform.notifications.openMend(hold)

    /** Starts the app with the computer, or not (only where [AppSettingsPicture.startWithComputer] is given); false when the system didn't take it. */
    fun startWithComputer(on: Boolean): Boolean {
        if (!desktop || !platform.device.canStartWithComputer) return false
        val took = try { platform.device.startWithComputer(on) } catch (_: Exception) { false }
        starts.value = platform.device.startsWithComputer to (if (took) null else WordsUpkeep.startWithComputerDidntTake)
        return took
    }

    val question: StateFlow<YesQuestion?> get() = yes.question
    fun yes() = scope.launch { yes.yes() }
    fun no() = yes.no()

    /** Changes the notification choices; switching off the questions asks first, as agents would then wait unseen. */
    fun setPrefs(p: NotificationPrefs) {
        val c = choices ?: return
        val before = c.prefs.value
        if (before.questions && !p.questions) {
            yes.onceAgreed(YesQuestion(WordsUpkeep.questionsOffTitle, WordsUpkeep.questionsOffSays, null, null, emptyList(), WordsCommon.switchOff, WordsCommon.keepAsIs)) { c.set(p) }
            return
        }
        c.set(p)
    }

    fun logOn() = debugLog.switchOn()
    fun logOff() = debugLog.switchOff()
    fun clearLog() = yes.onceAgreed(YesQuestion(WordsUpkeep.logClearTitle, WordsUpkeep.logClearQuestion(), null, null, emptyList(), WordsCommon.clear, WordsCommon.keepAsIs)) { debugLog.clear() }
    fun shareLog(): Boolean = debugLog.share(platform)

    /** Sends the log to [server] (asked which when there are several); says where it is there (C-44). */
    fun sendLog(server: ServerKey) {
        if (press.value.busy) return
        press.value = Press.OnItsWay
        scope.launch {
            val name = link.view(server)?.value?.name ?: ""
            press.value = when (val r = debugLog.send(link, server)) {
                is AppDebugLog.SendEnd.Sent -> { sent.value = WordsUpkeep.logSent(name, r.savedAt) to r.savedAt; Press.Done(WordsUpkeep.logSent(name, r.savedAt)) }
                is AppDebugLog.SendEnd.Refused -> Press.Refused(r.words, true)
                is AppDebugLog.SendEnd.CantNow -> Press.CantNow(r.words)
            }
        }
    }

    fun copyLogPlace(): Boolean { val p = sent.value?.second ?: return false; platform.clipboard.copy(p); return true }
}
