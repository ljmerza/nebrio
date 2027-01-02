package nebrio.manage

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.platform.Clock
import nebrio.platform.FileStore
import nebrio.connection.Persist
import nebrio.connection.Persist.bool
import nebrio.connection.Persist.long
import nebrio.connection.Persist.longOrNull
import nebrio.connection.Persist.objOrNull
import nebrio.connection.Persist.objects
import nebrio.connection.Persist.str
import nebrio.connection.Persist.strings
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.Feature
import nebrio.model.device.CrashRecord
import nebrio.model.device.DebugLogNow
import nebrio.model.files.Download
import nebrio.connection.RouteResult
import java.io.IOException
import java.time.Instant

/**
 * For finding a fault of the app with its owner (CS-55, CS-57). Nobody has it on by
 * accident: it is off, and a day after it was put on it is off again, though the app was closed in between (C-43).
 * Of about five megabytes the oldest go first. A line is made of a kind, how it ended and numbers; where it must tell
 * two things apart it has a short hash. Words have no place in it. It leaves the device by a press, to a server of the
 * owner's, and the answer names the place there.
 * Crashes are kept with the log off too, the last [CrashesKept] for 30 days: without their messages, and without words
 * or paths.
 */
class AppDebugLog internal constructor(
    private val files: FileStore,
    private val blobs: Blobs,
    private val clock: Clock,
    private val scope: CoroutineScope,
    private val appVersion: String,
) {
    companion object {
        const val Allowance = nebrio.model.common.Limits.APP_LOG_BYTES
        const val Blob = "debug-log.txt"
        /** The same crash three times is one crash. */
        const val CrashesKept = 3
        /** After a month another version runs, and the crash says nothing about it. */
        const val CrashKeepMillis = 30L * nebrio.manage.DayMillis
        /** Where it happened and who called: what lies further out is the system's own and the same for every crash. */
        private const val CrashFrames = 12
        /** More than the longest class name here or in the platform; a made-up one is cut. */
        private const val ClassLetters = 80
        /** The longest fixed word of the code is half as long; what is longer was never one. */
        private const val EventLetters = 48
        private val EventWord = Regex("[a-z][a-z_]*(\\.[a-z_]+){0,3}")
    }

    /** What a line is about: fixed words only. */
    enum class Kind { Connection, Request, Download, Upload, AppUpdate, ServerUpdate, SignIn, Setup, Provider, Report, Screen, Notice, Alert, Arrival, Talk }
    enum class Result { Started, Done, Refused, NotKnown, Cut, Stopped, Failed }

    private val kept = Kept(files, "manage-debuglog.json", clock::now)
    private val crashKept = Kept(files, "manage-crashes.json", clock::now)
    private val lock = Any()
    private val state = MutableStateFlow(DebugLogNow(false, null, 0, emptyList(), null))
    private val crashes = MutableStateFlow<List<CrashRecord>>(emptyList())
    private var timer: Job? = null
    /**
     * Counts the clears. A line takes the count when it begins and is written only if no clear came in
     * between: a line on its way when the person cleared the log doesn't come back after the clear.
     */
    @Volatile private var clears = 0L

    val now: StateFlow<DebugLogNow> get() = state
    val crashRecords: StateFlow<List<CrashRecord>> get() = crashes

    init {
        kept.load { o ->
            val sent = o.objOrNull("lastSent")?.let { s -> DebugLogNow.Sent(ServerKey(s.str("server")), s.str("serverName"), s.str("savedAt"), s.long("at")) }
            DebugLogNow(o.bool("on"), o.longOrNull("endsAt"), blobs.size(Blob) ?: 0L, o.strings("kinds"), sent)
        }?.let { state.value = it }
        crashes.value = (crashKept.load { o -> o.objects("crashes").map { c -> CrashRecord(c.long("at"), c.str("version"), c.str("class"), c.strings("frames")) } } ?: emptyList())
            .filter { clock.now() - it.at < CrashKeepMillis }
        checkEnd()
        arm()
    }

    fun switchOn() {
        val ends = clock.now() + nebrio.model.common.Limits.DEBUG_LOG_MS
        synchronized(lock) { state.update { it.copy(on = true, endsAt = ends) }; save() }
        arm()
        note(Kind.Screen, Result.Started)
    }

    fun switchOff() {
        synchronized(lock) { state.update { it.copy(on = false, endsAt = null) }; save() }
        timer?.cancel()
    }

    /** One line: what, how it ended, and numbers. Nothing is written while the log is off. */
    fun note(kind: Kind, result: Result, millis: Long? = null, bytes: Long? = null, ref: String? = null) {
        val began = clears
        if (!checkEnd()) return
        val line = buildString {
            append(Instant.ofEpochMilli(clock.now())).append(' ').append(kind.name.lowercase()).append(' ').append(result.name.lowercase())
            millis?.let { append(" ms=").append(it) }
            bytes?.let { append(" bytes=").append(it) }
            ref?.let { append(" ref=").append(shortHash(it)) }
            append('\n')
        }.toByteArray()
        write(kind, line, began)
    }

    private fun write(kind: Kind, line: ByteArray, began: Long) {
        synchronized(lock) {
            if (began != clears) return
            try { blobs.append(Blob, line) } catch (_: IOException) { return } // A full disk: the line is lost, and nothing else for it
            var size = blobs.size(Blob) ?: 0L
            if (size > Allowance) {
                // The oldest half goes.
                val all = blobs.read(Blob) ?: ByteArray(0)
                var cut = all.size / 2
                while (cut < all.size && all[cut] != '\n'.code.toByte()) cut++
                try { blobs.write(Blob, all.copyOfRange(minOf(cut + 1, all.size), all.size)) } catch (_: IOException) { blobs.delete(Blob) }
                size = blobs.size(Blob) ?: 0L
            }
            state.update { s -> s.copy(sizeBytes = size, kinds = (s.kinds + kind.name).distinct()) }
            save()
        }
    }

    /**
     * An event of home (Home: `alert.ask`, `arrival.share`) or of a session's screen (the conversation: `box.send`, `terminal.open`): a
     * fixed word of the code and numbers. A [what] that isn't such a word (it could hold someone's words) is kept only as
     * "other".
     */
    fun event(kind: Kind, what: String, vararg numbers: Pair<String, Long>) {
        val began = clears
        if (!checkEnd()) return
        val w = if (what.length <= EventLetters && EventWord.matches(what)) what else "other"
        val line = buildString {
            append(Instant.ofEpochMilli(clock.now())).append(' ').append(kind.name.lowercase()).append(' ').append(w)
            numbers.forEach { (k, v) -> if (EventWord.matches(k)) append(' ').append(k).append('=').append(v) }
            append('\n')
        }.toByteArray()
        write(kind, line, began)
    }

    /** True while on; switches it off once its end has passed (at start and on every write, C-43). */
    private fun checkEnd(): Boolean {
        val s = state.value
        if (!s.on) return false
        val ends = s.endsAt
        if (ends == null || clock.now() >= ends) { switchOff(); return false }
        return true
    }

    private fun arm() {
        timer?.cancel()
        val ends = state.value.endsAt ?: return
        if (!state.value.on) return
        timer = scope.launch { clock.delayUntil(ends); checkEnd() }
    }

    /** Clears it (after the person was asked). */
    fun clear() {
        synchronized(lock) { clears++; blobs.delete(Blob); state.update { it.copy(sizeBytes = 0, kinds = emptyList()) }; save() }
    }

    /** What sending to [server] came to. */
    sealed interface SendEnd {
        data class Sent(val savedAt: String) : SendEnd
        data class Refused(val words: String) : SendEnd
        data class CantNow(val words: String) : SendEnd
    }

    /** By a press alone: the log goes to [server], which lays it down as it came (CS-59) and answers where. */
    suspend fun send(link: ServerLink, server: ServerKey): SendEnd {
        val view = link.view(server)?.value ?: return SendEnd.CantNow(WordsCommon.forgotten())
        if (!view.live) return SendEnd.CantNow(WordsCommon.notConnected(view.name))
        if (view.picture?.facts?.features?.contains(Feature.AppLogs) != true) return SendEnd.CantNow(WordsCommon.needsUpdating(view.name))
        val bytes = blobs.read(Blob) ?: ByteArray(0)
        if (bytes.isEmpty()) return SendEnd.CantNow(WordsUpkeep.logEmpty())
        val routes = link.routes(server) ?: return SendEnd.CantNow(WordsCommon.forgotten())
        return when (val r = routes.sendAppLog(bytes)) {
            is RouteResult.Ok -> {
                synchronized(lock) {
                    // Only what went goes: lines written while it was on its way stay for the next time. If
                    // the log was cleared or cut meanwhile, what is there now didn't go either way, and stays.
                    val now = blobs.read(Blob) ?: ByteArray(0)
                    val sent = now.size >= bytes.size && (bytes.indices).all { now[it] == bytes[it] }
                    // On a full disk the rest can't be written: then all of it stays, and goes once more the next time.
                    if (sent) try { if (now.size == bytes.size) blobs.delete(Blob) else blobs.write(Blob, now.copyOfRange(bytes.size, now.size)) } catch (_: IOException) { }
                    val left = blobs.size(Blob) ?: 0L
                    state.update { it.copy(sizeBytes = left, kinds = if (left == 0L) emptyList() else it.kinds, lastSent = DebugLogNow.Sent(server, view.name, r.value.savedAt, clock.now())) }
                    save()
                }
                SendEnd.Sent(r.value.savedAt)
            }
            RouteResult.NotConnected -> SendEnd.CantNow(WordsCommon.notConnected(view.name))
            is RouteResult.TurnedDown -> SendEnd.Refused(r.refusal?.let { rf ->
                if (rf.cause == Refusal.Cause.WaitFirst) WordsUpkeep.logWaits(rf.retryAfterSeconds ?: r.retryAfterSeconds) else WordsCommon.refusal(rf, view.name)
            } ?: WordsUpkeep.logNotTaken(view.name))
            is RouteResult.NotNebrio -> SendEnd.Refused(WordsUpkeep.logAnswerUnreadable(view.name))
            is RouteResult.PastLimit, is RouteResult.RangeNotSatisfiable -> SendEnd.Refused(WordsUpkeep.logNotTaken(view.name))
            is RouteResult.Failed -> SendEnd.Refused(WordsUpkeep.logCut(view.name))
        }
    }

    /** A forgotten server: the place the log was sent to there goes (it named that server). */
    fun forgotten(server: ServerKey) {
        synchronized(lock) { if (state.value.lastSent?.server == server) { state.update { it.copy(lastSent = null) }; save() } }
    }

    /** Hands the log to another app to share (phone), or opens its folder (desktop). */
    fun share(platform: AppPlatform): Boolean {
        if ((blobs.size(Blob) ?: 0L) == 0L) return false
        return if (platform.device.desktop) { platform.outside.openFolderOf(Blob); true } else platform.outside.hand(Blob, "nebrio-debug-log.txt", "text/plain", Download.Purpose.Share)
    }

    // ---- crashes

    /** Keeps the last crash: its class and frames, never its message (which could hold words or paths). */
    fun recordCrash(t: Throwable) {
        val frames = t.stackTrace.take(CrashFrames).map { "${it.className.substringAfterLast('.')}.${it.methodName}" }
        val rec = CrashRecord(clock.now(), appVersion, t.javaClass.simpleName.take(ClassLetters), frames)
        crashes.update { (listOf(rec) + it).filter { c -> clock.now() - c.at < CrashKeepMillis }.take(CrashesKept) }
        crashKept.write("crashes" to crashes.value.map { c -> Persist.obj("at" to c.at, "version" to c.appVersion, "class" to c.exceptionClass, "frames" to c.frames) })
        note(Kind.Screen, Result.Failed)
    }

    private fun save() {
        val s = state.value
        kept.write("on" to s.on, "endsAt" to s.endsAt, "kinds" to s.kinds,
            "lastSent" to s.lastSent?.let { Persist.obj("server" to it.server.value, "serverName" to it.serverName, "savedAt" to it.savedAt, "at" to it.at) })
    }
}
