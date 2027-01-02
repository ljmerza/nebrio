package nebrio.connection

import nebrio.model.connection.OfflineReason
import nebrio.model.connection.ServerRecord
import nebrio.model.connection.TryResult
import nebrio.platform.Clock
import okhttp3.ConnectionPool
import okhttp3.ConnectionSpec
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.TlsVersion
import java.io.ByteArrayInputStream
import java.net.ConnectException
import java.net.InetAddress
import java.net.NoRouteToHostException
import java.net.Proxy
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.net.UnknownServiceException
import java.security.Principal
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.Collections
import java.util.WeakHashMap
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLException
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.X509ExtendedKeyManager
import javax.net.ssl.X509ExtendedTrustManager

/** The server's certificate isn't one pinned for it: another machine (CS-1). */
class PinMismatchException : CertificateException("certificate not pinned")

/** The pinned certificate is outside its dates (CS-1). */
class CertificateDatesException : CertificateException("certificate outside its dates")

/**
 * Knows a server by one thing: its certificate's DER hashes to what was pinned for it (CS-1), and today lies within the
 * certificate's dates (PROTOCOL.md §1.1). What it calls itself, where it is reached and who vouches for it play no
 * part. A match is noted for that handshake; without the note [DeviceKeyManager] keeps the device's own certificate
 * back (CS-3).
 */
class PinnedTrustManager(private val pins: () -> List<ServerRecord.Pin>, private val clock: Clock) : X509ExtendedTrustManager() {
    /** Each handshake under way or done (its socket or engine) with the fingerprint that matched; gone with it. */
    private val proved: MutableMap<Any, String> = Collections.synchronizedMap(WeakHashMap())

    private fun check(chain: Array<out X509Certificate>?): String {
        val certificate = chain?.firstOrNull() ?: throw CertificateException("no certificate")
        val fingerprint = fingerprintOf(certificate.encoded)
        val pin = pins().firstOrNull { it.fingerprint.equals(fingerprint, ignoreCase = true) } ?: throw PinMismatchException()
        // The pin's own dates count too: a successor may be told of before it is to be used (DESIGN.md §5.1).
        val now = clock.now()
        val ownDates = certificate.notBefore.time..certificate.notAfter.time
        val pinDates = (pin.notBefore ?: Long.MIN_VALUE)..pin.notAfter
        if (now !in ownDates || now !in pinDates) throw CertificateDatesException()
        lastProvedNotAfter = certificate.notAfter.time
        return fingerprint
    }

    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) {
        val fp = check(chain)
        if (socket != null) proved[socket] = fp
    }

    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?, engine: SSLEngine?) {
        val fp = check(chain)
        if (engine != null) proved[engine] = fp
    }

    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) { check(chain) }

    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) = throw CertificateException("client side only")
    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?, engine: SSLEngine?) = throw CertificateException("client side only")
    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = throw CertificateException("client side only")
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()

    /** The end of the last certificate that matched its pin (pairing keeps it with the pin). */
    @Volatile var lastProvedNotAfter: Long? = null
        private set

    fun provedFor(handshake: Any?): String? = handshake?.let { proved[it] }
}

/** The device's certificate and key, as offered in a handshake. */
class DeviceCredential(val certificate: X509Certificate, val key: PrivateKey)

fun certificateFromDer(der: ByteArray): X509Certificate =
    CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(der)) as X509Certificate

/**
 * Offers the device certificate only on a handshake whose server certificate already matched the pin (CS-3): a stranger
 * asking for a client certificate gets none.
 */
class DeviceKeyManager(private val trust: PinnedTrustManager, private val credential: () -> DeviceCredential?) : X509ExtendedKeyManager() {
    @Volatile var offered = 0
        private set

    private fun choose(keyTypes: Array<out String>?, handshake: Any?): String? {
        if (trust.provedFor(handshake) == null) return null
        val c = credential() ?: return null
        if (keyTypes != null && keyTypes.none { it.equals("EC", true) || it.startsWith("EC", true) }) return null
        offered++
        return ALIAS.also { lastOffered = c }
    }

    @Volatile private var lastOffered: DeviceCredential? = null

    override fun chooseClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?): String? = choose(keyType, socket)
    override fun chooseEngineClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, engine: SSLEngine?): String? = choose(keyType, engine)
    override fun getCertificateChain(alias: String?): Array<X509Certificate>? = if (alias == ALIAS) (lastOffered ?: credential())?.let { arrayOf(it.certificate) } else null
    override fun getPrivateKey(alias: String?): PrivateKey? = if (alias == ALIAS) (lastOffered ?: credential())?.key else null
    override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? = null
    override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? = null
    override fun chooseServerAlias(keyType: String?, issuers: Array<out Principal>?, socket: Socket?): String? = null

    private companion object { const val ALIAS = "device" }
}

/** One server's HTTPS client: pinned, mutual, no proxy, no redirects, no cache, no plain HTTP (CS-1…CS-4). */
class TlsClient(val http: OkHttpClient, val trust: PinnedTrustManager, val keys: DeviceKeyManager) {
    /**
     * The same without the connections it kept: what is asked next begins with a handshake, so the pin and the certificates' dates are
     * checked before anything of it is sent, and a machine that took the address meanwhile is seen.
     */
    fun fresh(): TlsClient { http.connectionPool.evictAll(); return this }

    fun close() {
        fresh()
        http.dispatcher.executorService.shutdown()
    }
}

object Tls {
    /** TLS 1.2 or 1.3 only; no cleartext spec at all, so an `http://` URL is refused before connecting (CS-4). */
    private val spec = ConnectionSpec.Builder(ConnectionSpec.MODERN_TLS).tlsVersions(TlsVersion.TLS_1_3, TlsVersion.TLS_1_2).build()

    fun client(
        pins: () -> List<ServerRecord.Pin>,
        credential: () -> DeviceCredential?,
        clock: Clock,
        dns: Dns,
    ): TlsClient {
        val trust = PinnedTrustManager(pins, clock)
        val keys = DeviceKeyManager(trust, credential)
        val http = OkHttpClient.Builder()
            .sslSocketFactory(FreshSessionSocketFactory(keys, trust), trust)
            .hostnameVerifier { _, _ -> true }   // CS-1: [trust] has compared the certificate itself with the pairing's by now
            .connectionSpecs(listOf(spec))
            .proxy(Proxy.NO_PROXY)
            .followRedirects(false)
            .followSslRedirects(false)
            .cache(null)
            .retryOnConnectionFailure(false)
            // A name with several addresses: the next is tried beside one that stays silent, a quarter of a second on. Only the plain connection races;
            // one of them does the handshake, and the pin is compared there as for any other.
            .fastFallback(true)
            .protocols(listOf(Protocol.HTTP_1_1))
            .dns(dns)
            // Pairing asks all addresses of a link at once and goes on over the connection that answered (PROTOCOL.md §2.2): that
            // one must not be the one dropped. Half a minute is ample for its next step, and a connection that long idle is worth little.
            .connectionPool(ConnectionPool(PairingLinks.MaxAddresses + 1, 30, TimeUnit.SECONDS))
            // Backstops only: the waits that matter are on this piece's clock.
            .connectTimeout(60, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .build()
        return TlsClient(http, trust, keys)
    }
}

/**
 * Makes every TLS connection with a context of its own, so no session is ever resumed: each handshake checks the pin and
 * the certificate's dates again, and the device certificate is offered only after that check (CS-1, CS-3). A resumed
 * session would skip both.
 */
class FreshSessionSocketFactory(private val keys: DeviceKeyManager, private val trust: PinnedTrustManager) : SSLSocketFactory() {
    private fun fresh(): SSLSocketFactory = SSLContext.getInstance("TLS").apply { init(arrayOf(keys), arrayOf(trust), SecureRandom()) }.socketFactory
    private val base by lazy { fresh() }

    override fun getDefaultCipherSuites(): Array<String> = base.defaultCipherSuites
    override fun getSupportedCipherSuites(): Array<String> = base.supportedCipherSuites
    override fun createSocket(s: Socket?, host: String?, port: Int, autoClose: Boolean): Socket = fresh().createSocket(s, host, port, autoClose)
    override fun createSocket(): Socket = fresh().createSocket()
    override fun createSocket(host: String?, port: Int): Socket = fresh().createSocket(host, port)
    override fun createSocket(host: String?, port: Int, localHost: InetAddress?, localPort: Int): Socket = fresh().createSocket(host, port, localHost, localPort)
    override fun createSocket(host: InetAddress?, port: Int): Socket = fresh().createSocket(host, port)
    override fun createSocket(address: InetAddress?, port: Int, localAddress: InetAddress?, localPort: Int): Socket = fresh().createSocket(address, port, localAddress, localPort)
}

/** What one try at one address came to, from what the network and TLS said. */
object Failures {
    /** [e] and what lay beneath it, the outermost first. Bounded: a cause may name itself. */
    private fun causes(e: Throwable): Sequence<Throwable> = generateSequence(e) { it.cause }.take(16)

    /** What an error says by itself; null when only one beneath it can. */
    private fun said(e: Throwable): TryResult? = when (e) {
        is PinMismatchException -> TryResult.OtherCertificate
        is CertificateDatesException, is UnknownServiceException -> TryResult.SecureConnectionFailed
        is UnknownHostException -> TryResult.NameNotFound
        is ConnectException -> TryResult.NothingListening
        is NoRouteToHostException, is SocketTimeoutException -> TryResult.NoAnswer
        else -> null
    }

    fun classify(e: Throwable): TryResult = causes(e).firstNotNullOfOrNull(::said)
        // TLS wraps what the checks above threw, so it speaks only when none of them did.
        ?: if (causes(e).any { it is SSLException }) TryResult.SecureConnectionFailed else TryResult.NoAnswer

    internal fun of(e: Throwable) = HttpResult.Failed(classify(e), detail(e))

    fun reasonOf(r: TryResult): OfflineReason = when (r) {
        TryResult.NoNetwork -> OfflineReason.PHONE_NO_NETWORK
        TryResult.NoAnswer, TryResult.NameNotFound, TryResult.Connected, TryResult.GivenUp -> OfflineReason.NO_ANSWER
        TryResult.NothingListening, TryResult.NotNebrio -> OfflineReason.NOT_RUNNING
        TryResult.WayInOff -> OfflineReason.WAY_IN_OFF
        TryResult.ServerTrouble, TryResult.SecureConnectionFailed, TryResult.VersionsApart, TryResult.DeviceUnknown -> OfflineReason.SERVER_TROUBLE
        TryResult.OtherCertificate -> OfflineReason.OTHER_IDENTITY
    }

    /** Where the ways failed differently: the last in the order of [OfflineReason], found by the way that got furthest (DESIGN.md §5.3). */
    fun overall(reasons: Collection<OfflineReason>): OfflineReason = reasons.maxOrNull() ?: OfflineReason.NO_ANSWER

    /** The connection log's detail: the name of what lay beneath, cleaned and cut, never a message (DESIGN §6.6). */
    fun detail(e: Throwable): String =
        causes(e).last().javaClass.simpleName.ifEmpty { "Error" }.filter { it.isLetterOrDigit() }.take(ConnectionLog.MaxDetail)
}
