package nebrio.manage

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.connection.Persist
import nebrio.connection.Persist.long
import nebrio.connection.Persist.longOrNull
import nebrio.connection.Persist.objects
import nebrio.connection.Persist.str
import nebrio.connection.Persist.strOrNull
import nebrio.connection.KeptPart
import nebrio.connection.RouteResult
import nebrio.connection.TransferCut
import nebrio.model.common.Limits
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.files.Download
import nebrio.model.wire.JsonObject
import nebrio.platform.AppPlatform
import nebrio.platform.Blobs
import nebrio.platform.Clock
import nebrio.platform.FileStore
import nebrio.platform.hex
import java.io.IOException
import java.security.SecureRandom

/**
 * Downloads for share, save and open-in: progress and a way to stop; after an interruption it carries
 * on from where it stopped, but only if the file on the server is still the same one (strong ETag with `If-Range`);
 * otherwise it starts over and the partial file is deleted, never joined (C-33). Kept [KeepMillis], also across a restart.
 * Nothing over [Limit] is downloaded at all.
 */
class Downloads internal constructor(
    private val link: ServerLink,
    private val blobs: Blobs,
    files: FileStore,
    private val clock: Clock,
    private val platform: AppPlatform,
    private val scope: CoroutineScope,
    private val log: AppDebugLog? = null,
) {
    companion object {
        /** The largest file the server sends: a system image or a film fits, and it doesn't fill a phone. */
        const val Limit = Limits.DOWNLOAD_BYTES
        /** A week: begun on Monday, gone on with at the weekend. */
        const val KeepMillis = 7 * DayMillis
        private val CanGoOn = setOf(Download.State.Paused, Download.State.Interrupted, Download.State.Failed)
    }

    /** One download with what the app keeps for it. */
    data class Item(val id: String, val download: Download, val name: String, val mime: String?, val note: String?)

    data class Row(
        val id: String,
        val name: String,
        val server: String,
        val purpose: String,
        /** 0..1 when the size is known; null = bytes only. */
        val fraction: Double?,
        val progress: String,
        val state: String,
        val note: String?,
        val canStop: Boolean,
        val canGoOn: Boolean,
        val canRemove: Boolean,
        val spoken: String,
        /** Hands the file over once more ([handAgain]); null while there is no whole one. */
        val again: String? = null,
    )

    sealed interface Started {
        data class Going(val id: String) : Started
        data class AlreadyGoing(val id: String, val words: String) : Started
        data class NotStarted(val words: String) : Started
    }

    private val kept = Kept(files, "manage-downloads.json", clock::now)
    private val items = MutableStateFlow<List<Item>>(emptyList())
    private val random = SecureRandom()

    /** A download under way. What it does counts only while it is the one in [going]: a stop or a removal takes it out, and it changes nothing any more. */
    private class Going {
        var job: Job? = null
        /**
         * All its bytes are here and are being handed on, which may wait for the person (a computer's "Save as"). There is nothing left to
         * stop, and the file isn't taken from under them: a removal is done after it ([thenGone]).
         */
        var handing = false
        var thenGone = false
    }
    private val going = HashMap<String, Going>()
    /** Held for each step, never while bytes or the person are waited for. */
    private val lock = Any()

    val all: StateFlow<List<Item>> get() = items
    val rows: StateFlow<List<Row>> = scope.picture(items, link.servers) { list, servers ->
        list.map { i ->
            val d = i.download
            val sname = servers.firstOrNull { it.record.key == d.server }?.name ?: WordsFiles.noLongerPaired
            val fraction = d.size?.takeIf { it > 0 }?.let { (d.received.toDouble() / it).coerceIn(0.0, 1.0) }
            val running = d.state == Download.State.Running
            val resumable = d.state in CanGoOn
            val progress = WordsFiles.progress(d.received, d.size)
            val state = WordsFiles.state(d.state, d.purpose)
            Row(i.id, i.name, sname, WordsFiles.purpose(d.purpose), fraction, progress, state, i.note, running, resumable,
                !running, listOfNotNull(i.name, state, progress, i.note).joinToString(". "), WordsFiles.again(d.purpose).takeIf { d.state == Download.State.Done })
        }
    }

    init {
        // One that was going when the app ended was cut short. How much of it is here its file knows best: it was written piece by piece.
        items.value = kept.load { o -> o.objects("items").map(::decode) }.orEmpty().map { i ->
            if (i.download.state != Download.State.Running) i
            else i.copy(download = i.download.copy(state = Download.State.Interrupted, received = blobs.size(i.download.partialFile) ?: 0))
        }
        dropOld()
    }

    /** Lets go of what was begun longer ago than [KeepMillis], and of its file; one that is running stays. */
    private fun dropOld() = synchronized(lock) {
        val old = items.value.filter { it.id !in going && clock.now() - it.download.startedAt >= KeepMillis }
        old.forEach { drop(it.id) }
    }

    /**
     * Starts a download. Pressing twice doesn't start two; a file over [Limit] is refused with its size and the limit
     * before any byte (C-32).
     */
    fun start(server: ServerKey, path: String, purpose: Download.Purpose, size: Long?, mime: String?): Started {
        dropOld()
        if (size != null && size > Limit) return Started.NotStarted(WordsFiles.tooBigToDownload(size, Limit))
        if (size != null && size > platform.device.freeBytes()) return Started.NotStarted(WordsFiles.noRoom(desktop = platform.device.desktop))
        val name = link.view(server)?.value?.name ?: return Started.NotStarted(WordsCommon.forgotten())
        if (!link.canAct(server)) return Started.NotStarted(WordsCommon.notConnected(name))
        synchronized(lock) {
            items.value.firstOrNull { i -> i.download.let { it.server == server && it.path == path && it.purpose == purpose && it.state == Download.State.Running } }
                ?.let { return Started.AlreadyGoing(it.id, WordsFiles.alreadyRunning()) }
            val id = "dl-" + random.hex(6)
            val d = Download(server, path, "", size, 0, "download-$id", purpose, Download.State.Running, clock.now())
            items.update { it + Item(id, d, path.substringAfterLast('/'), mime, null) }
            save()
            run(id)
            return Started.Going(id)
        }
    }

    /** Stops it; it can carry on later. */
    fun stop(id: String) {
        val stopped = synchronized(lock) {
            if (going[id]?.handing != false) return
            change(id) { it.to(Download.State.Paused) }
            going.remove(id)
        }
        stopped?.job?.cancel()
    }

    /** Carries on from where it stopped, if the file is still the same; else starts over. */
    fun resume(id: String): Boolean = synchronized(lock) {
        val item = item(id)?.takeIf { it.download.state in CanGoOn } ?: return false
        val server = item.download.server
        if (!link.canAct(server)) {
            change(id) { it.copy(note = WordsCommon.notConnected(nameOf(server))) }
            return false
        }
        change(id) { it.to(Download.State.Running, null) }
        run(id)
        true
    }

    /** Stops and removes it, with what had arrived. */
    fun remove(id: String) {
        val stopped = synchronized(lock) {
            going[id]?.let { if (it.handing) { it.thenGone = true; return } }
            drop(id)
            going.remove(id)
        }
        stopped?.job?.cancel()
    }

    /** A finished file handed over again (it is kept as long as a half one). */
    fun handAgain(id: String): Boolean {
        val i = item(id)?.takeIf { it.download.state == Download.State.Done } ?: return false
        return platform.outside.hand(i.download.partialFile, i.name, i.mime, i.download.purpose)
    }

    // ---- a download under way

    private fun run(id: String) {
        val me = Going()
        going[id] = me
        me.job = scope.launch {
            val began = clock.now()
            // The part held isn't in the file any more as it is now: once more, whole.
            val end = fetch(id, me, fresh = false).let { if (it == End.NoSuchPart) fetch(id, me, fresh = true) else it }
            note(id, me, end, clock.now() - began)
            when (end) {
                End.AllHere -> handOn(id, me)
                is End.Refused -> settle(id, me) { it.to(Download.State.Failed, end.says) }
                is End.Broken -> settle(id, me) { it.to(Download.State.Interrupted, end.says ?: it.note) }
                End.NoSuchPart -> settle(id, me) { it.to(Download.State.Interrupted) }
            }
        }
    }

    /** What asking for the bytes came to. */
    private sealed interface End {
        data object AllHere : End
        data class Refused(val says: String) : End
        /** On the way; what came stays. */
        data class Broken(val says: String? = null) : End
        data object NoSuchPart : End
    }

    /** Asks for the file, or for the rest of it, and puts what comes behind what is here. */
    private suspend fun fetch(id: String, me: Going, fresh: Boolean): End {
        val d = step(id, me) { it.download }
        val held = if (fresh || d.etag.isEmpty()) 0L else blobs.size(d.partialFile) ?: 0L
        if (held > 0 && held == d.size) return End.AllHere
        // Over the server's own pinned, mutual TLS (the connection's file route), which also ends one that is silent too long or brings too much.
        val r = when (val r = link.routes(d.server)?.file(d.path, if (held > 0) KeptPart(held, d.etag) else null)) {
            is RouteResult.Ok -> r.value
            null, RouteResult.NotConnected -> return End.Broken(WordsCommon.notConnected(nameOf(d.server)))
            is RouteResult.TurnedDown -> return End.Refused(refused(r, d))
            is RouteResult.PastLimit -> return End.Refused(WordsFiles.tooBigToDownload(r.size, r.limit))
            is RouteResult.RangeNotSatisfiable -> return End.NoSuchPart
            is RouteResult.NotNebrio, is RouteResult.Failed -> return End.Broken()
        }
        try {
            step(id, me) { i ->
                // The whole file: anything kept from before is thrown away, never joined (C-33).
                if (r.whole) blobs.delete(d.partialFile)
                change(id) { it.copy(download = it.download.copy(etag = if (r.whole) r.etag.orEmpty() else i.download.etag, received = r.from, size = r.total ?: r.length?.plus(r.from) ?: d.size),
                    note = if (r.whole && held > 0) WordsFiles.startedOver() else null) }
            }
            while (true) {
                val bytes = r.bytes.read() ?: break
                step(id, me) {
                    blobs.append(d.partialFile, bytes)
                    items.update { l -> l.map { if (it.id == id) it.copy(download = it.download.copy(received = it.download.received + bytes.size)) else it } }
                }
            }
        } catch (_: TransferCut) {
            return End.Broken()
        } catch (_: IOException) {
            return End.Broken(WordsFiles.noRoom(desktop = platform.device.desktop))
        } finally { r.bytes.stop() }
        return step(id, me) { if (it.download.size.let { size -> size == null || it.download.received >= size }) End.AllHere else End.Broken() }
    }

    private fun refused(r: RouteResult.TurnedDown, d: Download): String {
        val why = r.refusal
        return when (why?.cause) {
            null -> WordsFiles.notSent(nameOf(d.server))
            Refusal.Cause.FileRefused -> WordsFiles.problem(why.file, why.says)
            Refusal.Cause.TooLarge -> WordsFiles.tooBigToDownload(why.size ?: d.size ?: 0, why.limit ?: Limit)
            else -> WordsCommon.refusal(why, nameOf(d.server))
        }
    }

    /** Handed on first, then said to be done: whoever saw it done could find nothing handed on yet, and pressing "hand again" then would hand it on twice. */
    private suspend fun handOn(id: String, me: Going) {
        val item = step(id, me) { me.handing = true; it }
        val taken = try { platform.outside.handOver(item.download.partialFile, item.name, item.mime, item.download.purpose) }
            catch (e: CancellationException) { throw e } catch (_: Exception) { false }
        settle(id, me) { it.to(Download.State.Done, if (taken) it.note else WordsFiles.nothingTookIt(desktop = platform.device.desktop)) }
    }

    /** One step of [me], unless it was stopped or removed: then it is over. */
    private inline fun <T> step(id: String, me: Going, f: (Item) -> T): T = synchronized(lock) {
        f(item(id)?.takeIf { going[id] === me } ?: throw CancellationException("stopped"))
    }

    private fun settle(id: String, me: Going, f: (Item) -> Item) = step(id, me) {
        going.remove(id)
        if (me.thenGone) drop(id) else change(id, f)
    }

    private fun note(id: String, me: Going, end: End, took: Long) {
        val result = when (end) { End.AllHere -> AppDebugLog.Result.Done; is End.Refused -> AppDebugLog.Result.Refused; is End.Broken, End.NoSuchPart -> AppDebugLog.Result.Cut }
        log?.note(AppDebugLog.Kind.Download, result, took, step(id, me) { it.download.received })
    }

    // ---- what is kept

    private fun item(id: String): Item? = items.value.firstOrNull { it.id == id }
    private fun nameOf(server: ServerKey): String = link.view(server)?.value?.name ?: WordsCommon.theServer
    private fun Item.to(state: Download.State, note: String? = this.note) = copy(download = download.copy(state = state), note = note)

    private fun change(id: String, f: (Item) -> Item) {
        items.update { l -> l.map { if (it.id == id) f(it) else it } }
        save()
    }

    private fun drop(id: String) {
        blobs.delete((item(id) ?: return).download.partialFile)
        items.update { l -> l.filter { it.id != id } }
        save()
    }

    private fun save() {
        kept.write("items" to items.value.map { i ->
            val d = i.download
            Persist.obj("id" to i.id, "server" to d.server.value, "path" to d.path, "etag" to d.etag, "size" to d.size, "received" to d.received,
                "partial" to d.partialFile, "purpose" to d.purpose.name, "state" to d.state.name, "startedAt" to d.startedAt, "name" to i.name, "mime" to i.mime)
        })
    }

    private fun decode(o: JsonObject): Item = Item(
        o.str("id"),
        Download(ServerKey(o.str("server")), o.str("path"), o.str("etag"), o.longOrNull("size"), o.long("received"), o.str("partial"),
            Download.Purpose.valueOf(o.str("purpose")), Download.State.valueOf(o.str("state")), o.long("startedAt")),
        o.str("name"), o.strOrNull("mime"), null,
    )

    /** Everything for a forgotten server goes. */
    fun forget(server: ServerKey) {
        items.value.filter { it.download.server == server }.forEach { remove(it.id) }
    }
}
