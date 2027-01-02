package nebrio.testing

import nebrio.connection.PairingLinks
import nebrio.connection.fingerprintOf
import nebrio.model.connection.Address
import nebrio.model.wire.Decoded
import nebrio.model.wire.Json
import nebrio.model.wire.JsonObject
import nebrio.model.wire.Interpreter
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import mockwebserver3.SocketEffect
import okhttp3.tls.HeldCertificate
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.net.InetAddress
import java.security.KeyPair
import java.security.MessageDigest
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * A Nebrio server for tests: `/v1` over real mutual TLS on loopback (MockWebServer with its own self-issued P-256
 * certificate, asking for but never requiring a client certificate), driven from the contract's fixtures. It pairs with
 * codes, issues device certificates for the key it has seen, judges credentials exactly as PROTOCOL.md §1.3 says, serves `/v1/live`
 * (hello → snapshot, numbered events, answers with remembered requestIds and messageIds), and takes uploads with resume.
 *
 * Each address a test hands the app is a [Gate] in front of the one listener ([gate]), so an address can be made
 * silent, refusing or pointed elsewhere.
 *
 * The other routes (PROTOCOL.md §2.4, §8): a file's bytes ([files], ranges, `If-Range`, strong ETags), private
 * pictures by ticket ([pictures]; `files.view_private` answers make the tickets), the app file ([appFile]), app logs
 * ([appLogs]) and a small made-up terminal ([terminals]). Any of them can be told
 * to fail, stall, change the file half-way or cut the connection ([fault]); [seen] records what each was asked.
 * [change] sends a changed picture to every live connection with its next `seq` and keeps it for later snapshots.
 */
class FakeServer(
    val name: String = "attic-box",
    val serverId: String = "srv-7f3a91",
    /** The server's clock (tests pass the virtual clock, so serverTime agrees). */
    val now: () -> Long = System::currentTimeMillis,
    val identity: HeldCertificate = newIdentity(name),
) : Closeable {
    val fingerprint: String = fingerprintOf(identity.certificate.encoded)

    class Device(
        val deviceId: String,
        val appMark: String,
        /** SHA-256 of its public key: what it is known by. */
        val key: String,
        @Volatile var certificatePin: String? = null,
    )

    /** One HTTP request as it arrived (the live socket's frames are in [FakeLive]). */
    class Seen(val method: String, val path: String, val headers: okhttp3.Headers, val body: ByteArray, val clientCertificate: String?, val key: String? = null)

    sealed interface Policy {
        /** Do it and answer (the default). */
        data object Answer : Policy
        /** Never answer (the deadline passes). */
        data object Hold : Policy
        /** The connection drops when the request arrives, before anything is done. */
        data object DropBeforeDoing : Policy
        /** Done and remembered, then the connection drops before the answer goes out. */
        data object DropAfterDoing : Policy
        /** Answered refused with this fixture (`http.refusal…`-shaped object), not remembered when busy/server_broke. */
        data class Refuse(val refusal: JsonObject) : Policy
    }

    // ---- state the tests set
    @Volatile var speaks: List<Int> = listOf(1)
    /** Whether a code is on display, and which: showing one begins its [CodeMillis] and the count of wrong ones anew (PROTOCOL.md §2.2). */
    @Volatile var codeShowing = true
        set(on) { field = on; if (on) shownNow() }
    @Volatile var code: String = newCode()
        set(shown) { field = shown; shownNow() }
    @Volatile private var codeShownAt = now()
    private val wrongCodes = AtomicInteger()
    private fun shownNow() { codeShownAt = now(); wrongCodes.set(0) }
    /** A fixed answer for `GET /v1/hello` (e.g. 302 for something else). */
    @Volatile var helloOverride: (() -> MockResponse)? = null
    /** Refusals `GET /v1/live` gives before its own checks, one per try, in order. */
    val liveRefusals = LinkedBlockingQueue<Pair<Int, JsonObject>>()
    /** Refusals `POST /v1/join` gives before its own checks, one per request, in order. */
    val pairRefusals = LinkedBlockingQueue<Pair<Int, JsonObject>>()
    /** The next request on this path is carried out, and the line breaks before its answer. */
    @Volatile var loseAnswerOf: String? = null
    /** Certificates are made out for this key instead of the one that asked. */
    @Volatile var answersForKey: java.security.PublicKey? = null
    /** Refusals `PUT`/`HEAD /v1/uploads/…` give, one per request, in order. */
    val uploadRefusals = LinkedBlockingQueue<Pair<Int, JsonObject>>()
    /** Refusals `POST /v1/certificate` gives, one per request, in order. */
    val certificateRefusals = LinkedBlockingQueue<Pair<Int, JsonObject>>()
    /** Device certificates' life (days) and renewal margin. */
    @Volatile var certificateDays = 180L
    @Volatile var renewDaysBefore = 60L
    /** Whether hello on `/v1/live` gets the snapshot at once. */
    @Volatile var autoSnapshot = true
    /** Edits each snapshot before it goes out. */
    @Volatile var snapshotEdit: (JsonObject) -> Unit = {}
    /** The direct addresses the server reports (`ServerFacts.addresses`). */
    @Volatile var reportedAddresses: List<Address> = emptyList()
    @Volatile var statedAddress: Address? = null
    /** What to do with each request on `/v1/live`. */
    @Volatile var policy: (JsonObject) -> Policy = { Policy.Answer }
    /** The `ok` part of each answer; default from the `<type>.answer` fixture. */
    @Volatile var answerOk: (JsonObject) -> JsonObject? = { req -> defaultOk(req) }
    /** Answers the app's ticks with a tick. */
    @Volatile var answerTicks = true
    /** Uploads: keep only this many bytes of the next PUT, then drop the connection (a cut mid-upload). */
    @Volatile var uploadKeepOnly: Long? = null

    // ---- the other routes
    /** Which route a [fault] is for. */
    enum class Way { File, View, AppFile, AppLog, Terminal }

    /** What a route does instead of answering normally, once each, in the order given. */
    sealed interface Fault {
        /** Refuses with this `http.refusal` body. */
        data class Refuse(val status: Int, val refusal: JsonObject, val retryAfter: Int? = null) : Fault
        /** Sends the headers and [afterBytes] of the body, then nothing more; the connection stays open (a stall). */
        data class Stall(val afterBytes: Long) : Fault
        /** Sends the headers and [afterBytes] of the body, then cuts the connection. */
        data class Cut(val afterBytes: Long) : Fault
        /** Sends [afterBytes] of the body, then the file becomes [to] (a new ETag) and the connection is cut. */
        data class ChangeHalfway(val afterBytes: Long, val to: ByteArray) : Fault
    }

    /** Files the server serves at `GET /v1/files/content?path=…`, by path. */
    val files = ConcurrentHashMap<String, ByteArray>()
    /** Paths the server's judgement refuses, with the `file.why` it gives (e.g. `private_place`, `swapped`, `gone`). */
    val refusedPaths = ConcurrentHashMap<String, String>()
    /** Pictures behind `files.view_private`, by the request's `name`; [defaultPicture] for any other name. */
    val pictures = ConcurrentHashMap<String, ByteArray>()
    @Volatile var defaultPicture: ByteArray = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A) + ByteArray(2000) { (it * 7).toByte() }
    /** The app file at `GET /v1/app.apk`; null = none on offer (404). */
    @Volatile var appFile: ByteArray? = ByteArray(300_000) { (it * 31 + 7).toByte() }
    /** Logs the apps sent: the device and the bytes as they came. */
    class AppLog(val deviceId: String, val bytes: ByteArray, val at: Long)
    val appLogs = CopyOnWriteArrayList<AppLog>()
    /** Terminals opened, oldest first. */
    val terminals = CopyOnWriteArrayList<FakeTerminal>()
    /** Takes spoken to the server, oldest first; the patch behind `sealed.patch.open`. */
    val speeches = CopyOnWriteArrayList<FakeSpeech>()
    /** Said instead of the patch's own sum. */
    @Volatile var patchSum: String? = null
    @Volatile var patch: ByteArray = "diff --git a/a b/a\n".toByteArray()
    private val speechPasses = ConcurrentHashMap<String, Pass>()
    private val faults = ConcurrentHashMap<Way, LinkedBlockingQueue<Fault>>()
    private class Ticket(val deviceId: String, val bytes: ByteArray, val expiresAt: Long)
    private class Pass(val deviceId: String, val expiresAt: Long)
    private val tickets = ConcurrentHashMap<String, Ticket>()

    /** The next request on [way] does [f] instead (several queue up, in order). */
    fun fault(way: Way, f: Fault) { faults.getOrPut(way) { LinkedBlockingQueue() }.add(f) }

    /**
     * Requests on `/v1/live` held back: each one [which] picks waits, unanswered, until the test lets it go
     * ([let]); then it is answered as [policy] would have answered it. The order of an answer and a press can so be made
     * the same every time.
     */
    inner class Held internal constructor(private val which: (JsonObject) -> Boolean) {
        private val waiting = CopyOnWriteArrayList<Pair<FakeLive, JsonObject>>()
        @Volatile internal var on = true
        /** How many have arrived and wait. */
        val count: Int get() = waiting.size
        // Under one lock with [let]: a request that comes in as it lets go is held and let go, or not held; never left waiting.
        internal fun takes(l: FakeLive, req: JsonObject): Boolean = synchronized(waiting) {
            if (!on || !which(req)) return false
            waiting += l to req; return true
        }
        /** Lets every request held so far go, answered as usual (or as [as] says); later ones aren't held. */
        fun let(`as`: Policy? = null) {
            val all = synchronized(waiting) { on = false; waiting.toList().also { waiting.clear() } }
            all.forEach { (l, req) -> carryOut(l, req, `as` ?: policy(req)) }
        }
    }
    @Volatile private var held: Held? = null

    /** Holds back the requests [which] picks until [Held.let]. */
    fun holdBack(which: (JsonObject) -> Boolean): Held = Held(which).also { held = it }

    /** Called on the server's own thread before an app log is taken: a test may hold it there. */
    @Volatile var beforeAppLog: (() -> Unit)? = null
    /** Called on the server's own thread when a terminal's channel was asked for, before it opens: a test may hold it there. */
    @Volatile var beforeTerminal: (() -> Unit)? = null

    /** Every HTTP request the server got on a path starting with [prefix]. */
    fun seenAt(prefix: String): List<Seen> = seen.filter { it.path.startsWith(prefix) }

    /** The strong ETag of a file's bytes (as the server hashes device, inode, size and time; here, the bytes). */
    fun etagOf(bytes: ByteArray): String = "\"" + MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }.take(24) + "\""

    /** The newest terminal, waiting up to [seconds] (real time) for it to open. */
    fun awaitTerminal(seconds: Long = 10, after: Int = 0): FakeTerminal = newest(terminals, "terminal opened", seconds, after) { it.open }

    /** The newest terminal asked for, open already or not. */
    fun awaitTerminalAsked(): FakeTerminal = newest(terminals, "terminal was asked for") { true }

    /** The newest of [all] but the first [after] that is [ready]; the test fails when there is none within [seconds] of real time. */
    private fun <T> newest(all: List<T>, what: String, seconds: Long = 10, after: Int = 0, ready: (T) -> Boolean): T {
        val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds)
        while (true) {
            all.drop(after).lastOrNull(ready)?.let { return it }
            if (System.nanoTime() >= until) throw AssertionError("no $what on $name (there are ${all.size}, $after of them known)")
            Thread.sleep(5)
        }
    }

    // ---- what happened
    val devices = CopyOnWriteArrayList<Device>()
    val seen = CopyOnWriteArrayList<Seen>()
    val lives = CopyOnWriteArrayList<FakeLive>()
    /** Requests actually carried out (first times only; repeats and drops-before-doing aren't here). */
    val done = CopyOnWriteArrayList<JsonObject>()
    /** Every request frame that arrived, from any connection. */
    val requests = CopyOnWriteArrayList<JsonObject>()
    val certificatesIssued = AtomicInteger()
    val uploads = ConcurrentHashMap<String, ByteArrayOutputStream>()
    private val remembered = ConcurrentHashMap<String, JsonObject>()
    private val messageIds = ConcurrentHashMap<String, JsonObject>()
    /** A code used up, with the key that used it ("" for one that ran out). */
    private val spent = ConcurrentHashMap<String, String>()
    private val ids = AtomicInteger()

    private val mws = MockWebServer().apply {
        useHttps(serverContext(identity).socketFactory)
        requestClientAuth()
        protocols = listOf(Protocol.HTTP_1_1)
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = handle(request)
        }
    }

    init { mws.start(InetAddress.getByName("127.0.0.1"), 0) }

    val port: Int get() = mws.port
    val gates = CopyOnWriteArrayList<Gate>()

    /** A new address for this server. */
    fun gate(): Gate = Gate(port).also { gates += it }

    /** The pairing link for these addresses (the first is the link's own authority), its parts in the contract's order. */
    fun link(addresses: List<Address>, paired: Address? = null, code: String = this.code, f: String = fingerprint, name: String = this.name): String {
        val first = addresses.firstOrNull() ?: paired!!
        val at = addresses.joinToString(",") { "${it.host}:${it.port}" }
        val p = paired?.let { "&paired=${it.host}:${it.port}" } ?: ""
        return "https://${first.host}:${first.port}/join#speaks=1&proof=$f&code=$code&at=$at$p&name=${java.net.URLEncoder.encode(name, "UTF-8").replace("+", "%20")}"
    }

    fun device(id: String): Device? = devices.firstOrNull { it.deviceId == id }
    fun openLinesOf(deviceId: String): List<FakeLive> = lives.filter { it.device.deviceId == deviceId && it.open }
    fun openLives(): List<FakeLive> = lives.filter { it.open }

    /** Removes a device: its live connections close with 4330 at once, and its key is unknown from now on. */
    fun removeDevice(id: String) {
        devices.removeIf { it.deviceId == id }
        lives.filter { it.device.deviceId == id }.forEach { it.close(4330) }
        terminals.filter { it.device.deviceId == id }.forEach { it.close(4330) }
        speeches.filter { it.device.deviceId == id }.forEach { it.close(4330) }
    }

    /** Does a [FakeLive.drop]; a bed with an app over it returns only when that app has seen its connection end. */
    @Volatile var dropping: (cut: () -> Unit) -> Unit = { it() }

    /** The newest live connection, waiting up to [seconds] (real time) for it to open and say hello. */
    fun awaitLive(seconds: Long = 10, after: Int = 0): FakeLive = newest(lives, "live connection", seconds, after) { it.greeted && it.open }

    // =================================================================================================================

    private fun handle(r: RecordedRequest): MockResponse {
        val path = r.target
        val certs = r.handshake?.peerCertificates.orEmpty()
        val shown = certs.firstOrNull() as? X509Certificate
        val clientFp = shown?.let { fingerprintOf(it.encoded) }
        val body = r.body?.toByteArray() ?: ByteArray(0)
        seen += Seen(r.method, path, r.headers, body, clientFp, shown?.let { fingerprintOf(it.publicKey.encoded) })
        return when {
            r.method == "GET" && path == "/v1/hello" -> helloOverride?.invoke() ?: json(200, hello())
            r.method == "POST" && path == "/v1/join" -> pair(body, shown).let { if (loseAnswerOf == path) { loseAnswerOf = null; lost() } else it }
            r.method == "POST" && path == "/v1/certificate" -> certificate(body, shown)
            r.method == "GET" && path == "/v1/live" -> live(r, clientFp)
            path.startsWith("/v1/uploads/") -> upload(r, clientFp, path.removePrefix("/v1/uploads/"), body)
            r.method == "GET" && path == "/v1/app.apk" -> appApk(r)
            r.method == "GET" && path.startsWith("/v1/files/content?") -> fileContent(r, clientFp)
            r.method == "GET" && path.startsWith("/v1/view/") -> view(r, clientFp, path.removePrefix("/v1/view/"))
            r.method == "POST" && path == "/v1/app-logs" -> appLog(r, clientFp, body)
            r.method == "GET" && path.startsWith("/v1/terminal?") -> terminal(r, clientFp)
            r.method == "GET" && path.startsWith("/v1/take?") -> speech(r, clientFp)
            else -> refusal(401, "http.refusal~certificate")
        }
    }

    /** Carried out, and the line ends before a word of the answer. */
    private fun lost() = MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build()
    private fun MockResponse.with(name: String, value: String) = newBuilder().addHeader(name, value).build()

    fun hello(): JsonObject = Fixtures.obj("http.hello.answer").also {
        it["speaks"] = jarr(*speaks.map { s -> jnum(s.toLong()) }.toTypedArray())
        it["name"] = jstr(name); it["serverId"] = jstr(serverId); it["pairing"] = jbool(codeShowing)
    }

    private fun pair(body: ByteArray, shown: X509Certificate?): MockResponse {
        pairRefusals.poll()?.let { (status, refusal) -> return json(status, refusal) }
        val req = (Interpreter.readPairRequest(String(body)) as? Decoded.Ok)?.value ?: return refusal(400, cause("invalid"))
        if (req.protocol != 1) return refusal(426, "http.refusal~version")
        val key = fingerprintOf((shown ?: return refusal(401, "http.refusal~certificate")).publicKey.encoded)
        // The key that used the code gets the same yes again, as long as the code would have been good.
        if (spent[String(req.code)] == key && codeShownAt + CodeMillis > now()) devices.firstOrNull { it.key == key }?.let { return yes(it, shown, null) }
        val lapsesIn = codeShownAt + CodeMillis - now()
        if (codeShowing && lapsesIn <= 0) { spent[code] = ""; codeShowing = false }
        if (codeShowing && wrongCodes.get() >= WrongCodes) {
            val left = (lapsesIn + 999) / 1000
            return refusal(429, Fixtures.obj("http.refusal").also { it["retryAfterSeconds"] = jnum(left) }).with("Retry-After", "$left")
        }
        if (!codeShowing) return refusal(409, cause("no_code_showing"))
        val given = String(req.code)
        if (spent.containsKey(given)) return refusal(410, "http.refusal~code-spent")
        if (given != code) { wrongCodes.incrementAndGet(); return refusal(403, cause("code_wrong")) }
        spent[given] = key
        codeShowing = false
        devices.firstOrNull { it.key == key }?.let { return yes(it, shown, it.deviceId) }
        val old = devices.firstOrNull { it.appMark == req.device.appMark.value }
        val d = Device("dev-" + "%06x".format(ids.incrementAndGet() * 7919), req.device.appMark.value, key)
        old?.let { o -> devices -= o; lives.filter { it.device === o }.forEach { it.close(4210) } }
        devices += d
        return yes(d, shown, old?.deviceId)
    }
    private fun yes(d: Device, shown: X509Certificate, replaced: String?) =
        json(200, issued(d, shown).also { it["serverId"] = jstr(serverId); it["name"] = jstr(name); it["deviceId"] = jstr(d.deviceId); it["replaced"] = replaced?.let { r -> jstr(r) } })

    private fun certificate(body: ByteArray, shown: X509Certificate?): MockResponse {
        certificateRefusals.poll()?.let { (status, refusal) -> return json(status, refusal) }
        if (body.isNotEmpty()) return refusal(400, cause("invalid"))
        if (shown == null) return refusal(401, "http.refusal~certificate")
        val d = byKey(shown) ?: return refusal(401, "http.refusal~device-unknown")
        return json(200, issued(d, shown))
    }
    private fun byKey(c: X509Certificate): Device? = fingerprintOf(c.publicKey.encoded).let { k -> devices.firstOrNull { it.key == k } }

    /** The next certificate for [d]'s key; the last one, and lines opened with it, are over with that. */
    private fun issued(d: Device, shown: X509Certificate): JsonObject {
        val t = now()
        val notAfter = t + certificateDays * 86_400_000L
        val held = HeldCertificate.Builder().keyPair(KeyPair(answersForKey ?: shown.publicKey, null)).signedBy(identity).commonName(d.deviceId)
            .validityInterval(t - 60_000, notAfter).build()
        val had = d.certificatePin != null
        d.certificatePin = fingerprintOf(held.certificate.encoded)
        if (had) lives.filter { it.device === d }.forEach { it.close(4210) }
        certificatesIssued.incrementAndGet()
        return jobj("certificate" to jstr(Base64.getEncoder().encodeToString(held.certificate.encoded)),
            "notAfter" to jnum(notAfter), "renewFrom" to jnum(notAfter - renewDaysBefore * 86_400_000L))
    }

    /** PROTOCOL.md §1.3, in its order. */
    private fun judge(r: RecordedRequest, clientFp: String?): Pair<Device?, MockResponse?> {
        val shown = r.handshake?.peerCertificates.orEmpty().firstOrNull() as? X509Certificate
            ?: return null to refusal(401, "http.refusal~certificate")
        val d = byKey(shown) ?: return null to refusal(401, "http.refusal~device-unknown")
        return if (d.certificatePin == clientFp && shown.notAfter.time > now()) d to null else null to refusal(401, "http.refusal~certificate")
    }

    private fun live(r: RecordedRequest, clientFp: String?): MockResponse {
        liveRefusals.poll()?.let { (status, refusal) -> return json(status, refusal) }
        val (d, refused) = judge(r, clientFp)
        if (refused != null) return refused
        val l = FakeLive(this, d!!)
        lives += l
        return MockResponse.Builder().webSocketUpgrade(l).build()
    }

    private fun upload(r: RecordedRequest, clientFp: String?, id: String, body: ByteArray): MockResponse {
        val (_, refused) = judge(r, clientFp)
        if (refused != null) return refused
        uploadRefusals.poll()?.let { (status, refusal) -> return json(status, refusal) }
        val buf = uploads.getOrPut(id) { ByteArrayOutputStream() }
        if (r.method == "HEAD") return MockResponse.Builder().code(200).addHeader("x-received", buf.size().toString()).build()
        if (r.method != "PUT") return refusal(400, cause("invalid"))
        val range = r.headers.get("content-range")
        val from = range?.let { Regex("bytes (\\d+)-(\\d+)/(\\d+)").find(it)?.groupValues?.get(1)?.toLong() } ?: 0L
        val total = range?.let { Regex("/(\\d+)").find(it)?.groupValues?.get(1)?.toLong() } ?: body.size.toLong()
        synchronized(buf) {
            if (from > buf.size()) return refusal(409, cause("invalid").also { it["field"] = jstr("content-range") }).with("x-received", buf.size().toString())
            if (from != buf.size().toLong()) {
                // A resume from elsewhere than where we are: keep what fits (the app asked HEAD first, so this is a repeat).
                val have = buf.toByteArray().copyOf(from.toInt().coerceAtMost(buf.size()))
                buf.reset(); buf.write(have)
            }
            val keep = uploadKeepOnly
            if (keep != null) {
                uploadKeepOnly = null
                buf.write(body, 0, keep.toInt().coerceAtMost(body.size))
                return lost()
            }
            buf.write(body)
            if (buf.size().toLong() < total) return MockResponse.Builder().code(202).addHeader("x-received", buf.size().toString()).build()
        }
        val name = java.net.URLDecoder.decode(r.headers.get("x-file-name") ?: "file", "UTF-8")
        return json(200, jobj("uploadId" to jstr(id), "name" to jstr(name), "size" to jnum(total), "keptUntil" to jnum(now() + 86_400_000), "picture" to jbool(false)))
    }

    // =================================================================================================================
    // The other routes

    private fun query(r: RecordedRequest, name: String): String? = r.url.queryParameter(name)

    private fun appApk(r: RecordedRequest): MockResponse {
        faults[Way.AppFile]?.poll()?.let { f -> if (f is Fault.Refuse) return json(f.status, f.refusal) else return ranged(r, appFile ?: ByteArray(0), appEtag(), "application/vnd.android.package-archive", null, f, null) }
        val bytes = appFile ?: return refusal(404, cause("gone"))
        return ranged(r, bytes, appEtag(), "application/vnd.android.package-archive", null, null, null)
    }

    private fun appEtag(): String = "\"" + MessageDigest.getInstance("SHA-256").digest(appFile ?: ByteArray(0)).joinToString("") { "%02x".format(it) } + "\""

    private fun fileContent(r: RecordedRequest, clientFp: String?): MockResponse {
        val (_, refused) = judge(r, clientFp)
        if (refused != null) return refused
        val path = query(r, "path") ?: return refusal(400, cause("invalid"))
        val fault = faults[Way.File]?.poll()
        if (fault is Fault.Refuse) return json(fault.status, fault.refusal).let { f -> fault.retryAfter?.let { f.with("Retry-After", it.toString()) } ?: f }
        refusedPaths[path]?.let { why -> return refusal(403, cause("file_refused").also { it["file"] = jobj("why" to jstr(why)) }) }
        val bytes = files[path] ?: return refusal(403, cause("file_refused").also { it["file"] = jobj("why" to jstr("gone")) })
        val fileName = path.substringAfterLast('/')
        return ranged(r, bytes, etagOf(bytes), "application/octet-stream",
            "attachment; filename*=UTF-8''" + java.net.URLEncoder.encode(fileName, "UTF-8").replace("+", "%20"), fault, path)
    }

    /** 200 with the whole, or 206 from a `Range` whose `If-Range` still matches, or 416; then [fault] applied to the body. */
    private fun ranged(r: RecordedRequest, bytes: ByteArray, etag: String, type: String, disposition: String?, fault: Fault?, path: String?): MockResponse {
        val range = r.headers.get("Range")?.let { Regex("^bytes=(\\d+)-$").find(it.trim())?.groupValues?.get(1)?.toLong() }
        val ifRange = r.headers.get("If-Range")
        val partial = range != null && (ifRange == null || ifRange == etag)
        val from = if (partial) range!! else 0L
        val res = MockResponse.Builder().addHeader("etag", etag).addHeader("accept-ranges", "bytes").addHeader("content-type", type).addHeader("cache-control", "no-store")
        if (disposition != null) res.addHeader("content-disposition", disposition)
        if (partial && from >= bytes.size) return res.code(416).addHeader("content-range", "bytes */${bytes.size}").build()
        val body = bytes.copyOfRange(from.toInt(), bytes.size)
        res.code(if (partial) 206 else 200)
        if (partial) res.addHeader("content-range", "bytes $from-${bytes.size - 1}/${bytes.size}")
        return withFault(res, body, fault, path)
    }

    private fun withFault(res: MockResponse.Builder, body: ByteArray, fault: Fault?, path: String?): MockResponse {
        val n = when (fault) {
            is Fault.Stall -> fault.afterBytes; is Fault.Cut -> fault.afterBytes; is Fault.ChangeHalfway -> fault.afterBytes
            else -> return res.body(okio.Buffer().write(body)).build()
        }.coerceAtMost(body.size.toLong()).toInt()
        res.body(okio.Buffer().write(body, 0, n))
        res.setHeader("Content-Length", body.size.toString())
        if (fault is Fault.ChangeHalfway && path != null) files[path] = fault.to
        if (fault !is Fault.Stall) res.onResponseEnd(SocketEffect.CloseSocket())
        return res.build()
    }

    private fun view(r: RecordedRequest, clientFp: String?, ticket: String): MockResponse {
        val (d, refused) = judge(r, clientFp)
        if (refused != null) return refused
        val fault = faults[Way.View]?.poll()
        if (fault is Fault.Refuse) return json(fault.status, fault.refusal)
        // Half a minute, once, this device only; no ranges.
        val t = tickets.remove(ticket)
        if (t == null || t.expiresAt < now() || t.deviceId != d!!.deviceId) return refusal(404, cause("gone"))
        val res = MockResponse.Builder().code(200).addHeader("content-type", "image/png").addHeader("content-disposition", "inline")
            .addHeader("cache-control", "no-store")
        return withFault(res, t.bytes, fault, null)
    }

    private fun appLog(r: RecordedRequest, clientFp: String?, body: ByteArray): MockResponse {
        val (d, refused) = judge(r, clientFp)
        if (refused != null) return refused
        val fault = faults[Way.AppLog]?.poll()
        if (fault is Fault.Refuse) return json(fault.status, fault.refusal).let { m -> fault.retryAfter?.let { m.with("Retry-After", it.toString()) } ?: m }
        beforeAppLog?.invoke()
        if (body.size > 5 * 1024 * 1024) return refusal(413, cause("too_large").also { it["limit"] = jnum(5L * 1024 * 1024); it["limitUnit"] = jstr("bytes"); it["size"] = jnum(body.size.toLong()) })
        val hour = appLogs.count { it.deviceId == d!!.deviceId && it.at > now() - 3_600_000 }
        if (hour >= 6) return refusal(429, cause("wait_first", retry = "later").also { it["retryAfterSeconds"] = jnum(600) }).with("Retry-After", "600")
        appLogs += AppLog(d!!.deviceId, body, now())
        val saved = jobj("savedAt" to jstr("/home/priya/.local/state/nebrio-host/app-logs/${d.deviceId}/${now()}-${appLogs.size}.log"), "size" to jnum(body.size.toLong()))
        return withFault(json(200, saved).newBuilder(), Json.write(saved).toByteArray(), fault, null)
    }

    private fun terminal(r: RecordedRequest, clientFp: String?): MockResponse {
        val (d, refused) = judge(r, clientFp)
        if (refused != null) return refused
        faults[Way.Terminal]?.poll()?.let { f -> if (f is Fault.Refuse) return json(f.status, f.refusal) }
        // The terminal of an agent's own sign-in has its attempt in place of a session.
        val of = query(r, "session") ?: query(r, "signin") ?: return refusal(400, cause("invalid"))
        beforeTerminal?.invoke()
        val t = FakeTerminal(this, d!!, of, query(r, "earlier")?.toInt() ?: 0)
        terminals += t
        return MockResponse.Builder().webSocketUpgrade(t).build()
    }

    /** By a pass: once, this device, in its time. */
    private fun speech(r: RecordedRequest, clientFp: String?): MockResponse {
        val (d, refused) = judge(r, clientFp)
        if (refused != null) return refused
        val p = query(r, "pass")?.let { speechPasses.remove(it) } ?: return refusal(404, cause("gone"))
        if (p.deviceId != d!!.deviceId || p.expiresAt < now()) return refusal(404, cause("gone"))
        val t = FakeSpeech(this, d)
        speeches += t
        return MockResponse.Builder().webSocketUpgrade(t).build()
    }

    /** The newest take, waiting up to [seconds] (real time) for it to have begun. */
    fun awaitSpeech(after: Int = 0, seconds: Long = 10): FakeSpeech = newest(speeches, "take begun", seconds, after) { it.started }

    /** `speech.pass` and `files.view_private` answers carry a fresh pass or ticket, for this device. */
    private fun issue(l: FakeLive, req: JsonObject, ok: JsonObject) {
        when (req.s("type")) {
            "speech.pass" -> {
                val pass = "sp_" + newSecret()
                speechPasses[pass] = Pass(l.device.deviceId, now() + 30_000)
                ok["pass"] = jstr(pass); ok["expiresAt"] = jnum(now() + 30_000)
            }
            "sealed.patch.open" -> {
                val ticket = "vt_" + newSecret()
                tickets[ticket] = Ticket(l.device.deviceId, patch, now() + 30_000)
                ok["ticket"] = jstr(ticket); ok["bytes"] = jnum(patch.size.toLong())
                ok["sha256"] = jstr(patchSum ?: MessageDigest.getInstance("SHA-256").digest(patch).joinToString("") { "%02x".format(it) })
            }
            "files.view_private" -> if (ok.members.containsKey("ticket")) {
                val ticket = "vt_" + newSecret()
                tickets[ticket] = Ticket(l.device.deviceId, pictures[req.s("name") ?: ""] ?: defaultPicture, now() + 30_000)
                ok["ticket"] = jstr(ticket)
            }
            // A picture's comparison has one ticket for each side, its bytes by [pictures]' "before" and "after".
            "changes.diff" -> if (ok.s("kind") == "picture") for (side in listOf("before", "after")) (ok.members[side] as? JsonObject)?.let { p ->
                val ticket = "vt_" + newSecret()
                tickets[ticket] = Ticket(l.device.deviceId, pictures[side] ?: defaultPicture, now() + 30_000)
                p["ticket"] = jstr(ticket)
            }
        }
    }

    // =================================================================================================================
    // Changes to the picture

    /** Changes kept: each later snapshot has them, in order. */
    private val changes = CopyOnWriteArrayList<JsonObject>()

    /**
     * A change to the server's picture: sent on every open live connection with that connection's next `seq`, and kept,
     * so every later snapshot already holds it. Nobody edits a sequence by hand.
     */
    fun change(event: JsonObject) {
        val e = event.copyDeep().also { it.members.remove("seq") }
        changes += e
        openLives().forEach { it.event(e.copyDeep()) }
    }

    /** [change] with a fixture event, edited. */
    fun change(fixture: String, edit: (JsonObject) -> Unit = {}) = change(Fixtures.obj(fixture).also(edit))

    private fun applyChange(s: JsonObject, e: JsonObject) {
        fun list(k: String) = (s.members[k] as? nebrio.model.wire.JsonArray)?.items ?: arrayListOf<nebrio.model.wire.JsonValue>().also { s[k] = nebrio.model.wire.JsonArray(it) }
        fun upsert(k: String, idKey: String, v: JsonObject) {
            val items = list(k); val id = v.s(idKey)
            val i = items.indexOfFirst { (it as? JsonObject)?.s(idKey) == id }
            if (i >= 0) items[i] = v else items.add(v)
        }
        when (e.s("type")) {
            "session_changed" -> upsert("sessions", "id", e.o("session"))
            "session_gone" -> { list("sessions").removeIf { (it as? JsonObject)?.s("id") == e.s("sessionId") }; (s.members["activity"] as? JsonObject)?.members?.remove(e.s("sessionId")) }
            "session_activity" -> (s.members["activity"] as? JsonObject)?.let { it[e.s("sessionId")!!] = e.members["activity"] }
            "agent_changed" -> upsert("agents", "agent", e.o("agent"))
            "ask_settled" -> list("sessions").forEach { x -> val o = x as JsonObject; if (o.s("id") == e.s("sessionId")) (o.members["asks"] as? nebrio.model.wire.JsonArray)?.items?.removeIf { (it as? JsonObject)?.s("id") == e.s("askId") } }
            else -> for (k in listOf("server", "settings", "devices", "appOffer", "serverUpdate", "serverLog", "providers", "signIn")) if (e.members.containsKey(k)) s[k] = e.members[k]
        }
    }

    // =================================================================================================================
    // Live

    /** The snapshot the server sends now: the fixture, made to fit this server and device. */
    fun snapshot(deviceId: String): JsonObject {
        val s = Household.snapshot()
        s["seq"] = jnum(1); s["serverTime"] = jnum(now()); s["deviceId"] = jstr(deviceId)
        val server = s.o("server")
        server["name"] = jstr(name); server["serverId"] = jstr(serverId)
        server["speaks"] = jarr(*speaks.map { jnum(it.toLong()) }.toTypedArray())
        val id = server.o("identity")
        id["fingerprint"] = jstr(fingerprint); id["successor"] = null
        server["addresses"] = jarr(*reportedAddresses.map { jobj("host" to jstr(it.host), "port" to jnum(it.port.toLong())) }.toTypedArray())
        server["statedAddress"] = statedAddress?.let { jobj("host" to jstr(it.host), "port" to jnum(it.port.toLong())) }
        changes.forEach { applyChange(s, it.copyDeep()) }
        snapshotEdit(s)
        return s
    }

    internal fun request(l: FakeLive, req: JsonObject) {
        requests += req
        val id = req.s("requestId") ?: return
        val type = req.s("type") ?: return
        remembered[id]?.let { prior -> l.answer(req, prior, repeat = true); return }
        if (held?.takes(l, req) == true) return
        carryOut(l, req, policy(req))
    }

    private fun carryOut(l: FakeLive, req: JsonObject, p: Policy) {
        val id = req.s("requestId") ?: return
        val type = req.s("type") ?: return
        when (p) {
            Policy.Hold -> return
            Policy.DropBeforeDoing -> { l.drop(); return }
            is Policy.Refuse -> {
                val outcome = jobj("refused" to p.refusal)
                val c = p.refusal.s("cause")
                if (c != "busy" && c != "server_broke") remembered[id] = outcome
                l.answer(req, outcome, repeat = false)
                return
            }
            Policy.Answer, Policy.DropAfterDoing -> {
                val outcome: JsonObject
                val mid = if (type == "message.send") req.s("messageId") else null
                val earlier = mid?.let { messageIds[it] }
                if (earlier != null) outcome = earlier
                else {
                    done += req
                    val ok = answerOk(req) ?: jobj()
                    issue(l, req, ok)
                    outcome = jobj("ok" to ok)
                    if (mid != null) messageIds[mid] = outcome
                }
                remembered[id] = outcome
                if (p == Policy.DropAfterDoing) { l.drop(); return }
                l.answer(req, outcome, repeat = false)
            }
        }
    }

    fun defaultOk(req: JsonObject): JsonObject? {
        val type = req.s("type") ?: return null
        if (type == "message.send") return jobj("delivered" to jstr("typed"), "sessionId" to req.members["sessionId"], "missing" to jarr())
        if (!Fixtures.exists("$type.answer")) return jobj()
        return Fixtures.obj("$type.answer").members["ok"] as? JsonObject
    }

    override fun close() {
        gates.forEach { it.close() }
        lives.forEach { it.drop() }
        terminals.forEach { it.drop() }
        speeches.forEach { it.drop() }
        try { mws.close() } catch (_: Exception) { }
    }

    companion object {
        fun cause(c: String, says: String = "Refused: $c.", retry: String = "no"): JsonObject = jobj("cause" to jstr(c), "says" to jstr(says), "retry" to jstr(retry))
        fun json(status: Int, body: JsonObject): MockResponse = MockResponse.Builder().code(status)
            .addHeader("content-type", "application/json").addHeader("cache-control", "no-store").body(Json.write(body)).build()
        fun refusal(status: Int, fixture: String): MockResponse = json(status, Fixtures.obj(fixture))
        fun refusal(status: Int, body: JsonObject): MockResponse = json(status, body)
        private val rnd = java.security.SecureRandom()
        /** So many wrong codes while one is on display, and no more are read until it lapses or another is shown (PROTOCOL.md §2.2, §9). */
        const val WrongCodes = 8
        const val CodeMillis = PairingLinks.CodeMinutes * 60_000L
        fun newCode(): String {
            val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
            return (0 until 5).joinToString("-") { (0 until 5).map { alphabet[rnd.nextInt(alphabet.length)] }.joinToString("") }
        }
        fun newSecret(): String = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also(rnd::nextBytes))
    }
}

/** One `/v1/live` connection, from the server's side. */
class FakeLive(val server: FakeServer, val device: FakeServer.Device) : WebSocketListener() {
    @Volatile var ws: WebSocket? = null
    @Volatile var open = false
    @Volatile var greeted = false
    @Volatile var closedWith: Int? = null
    /** Every frame the app sent, in order. */
    val frames = CopyOnWriteArrayList<JsonObject>()
    private var seq = 0L
    private val lock = Any()

    override fun onOpen(webSocket: WebSocket, response: Response) { ws = webSocket; open = true }

    override fun onMessage(webSocket: WebSocket, text: String) {
        val f = try { Json.parse(text) as JsonObject } catch (_: Exception) { return }
        frames += f
        when (f.s("type")) {
            "hello" -> { greeted = true; if (server.autoSnapshot) sendSnapshot() }
            "tick" -> if (server.answerTicks) tick()
            else -> server.request(this, f)
        }
    }

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { open = false; webSocket.close(1000, null) }
    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { open = false }
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { open = false }

    fun sendSnapshot(edit: (JsonObject) -> Unit = {}) = synchronized(lock) {
        seq = 1
        val s = server.snapshot(device.deviceId); edit(s)
        send(s)
    }

    /** An event with the next seq (or [seqOverride] to make a gap). */
    fun event(e: JsonObject, seqOverride: Long? = null) = synchronized(lock) {
        seq = seqOverride ?: (seq + 1)
        e["seq"] = jnum(seq)
        send(e)
    }

    /** A fixture event, edited. */
    fun event(fixture: String, edit: (JsonObject) -> Unit = {}) = event(Fixtures.obj(fixture).also(edit))

    fun answer(req: JsonObject, outcome: JsonObject, repeat: Boolean) = synchronized(lock) {
        val a = jobj("type" to jstr("answer"), "requestId" to req.members["requestId"], "to" to req.members["type"], "seq" to jnum(seq), "repeat" to jbool(repeat))
        outcome.members.forEach { (k, v) -> a[k] = v }
        send(a)
    }

    /** The server's own tick, for a test that keeps [FakeServer.answerTicks] off and says when it comes (within a second, PROTOCOL.md §3.1). */
    fun tick() = send(jobj("type" to jstr("tick"), "at" to jnum(server.now())))

    fun send(o: JsonObject) { ws?.send(Json.write(o)) }
    fun sendText(t: String) { ws?.send(t) }
    fun close(code: Int, says: String = "closed $code") { closedWith = code; open = false; ws?.close(code, says) }
    /** The connection drops without a word (its TCP connection cut at the gates; a server-side socket can't be cancelled). */
    fun drop() = server.dropping { open = false; server.gates.forEach { it.dropAll() } }

    fun requestsOf(type: String): List<JsonObject> = frames.filter { it.s("type") == type }
}
