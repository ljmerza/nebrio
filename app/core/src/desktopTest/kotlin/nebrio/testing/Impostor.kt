package nebrio.testing

import nebrio.model.connection.Address
import okhttp3.tls.HeldCertificate
import java.io.Closeable
import java.io.IOException
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.security.KeyStore
import java.security.cert.X509Certificate
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager

/** Accepts any client certificate; the fake server judges at the HTTP layer, like the real one (PROTOCOL.md §1.1). */
object AcceptAnyClient : X509TrustManager {
    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

fun serverContext(held: HeldCertificate, chain: List<X509Certificate> = listOf(held.certificate)): SSLContext {
    val ks = KeyStore.getInstance("PKCS12").apply { load(null, null) }
    ks.setKeyEntry("server", held.keyPair.private, CharArray(0), chain.toTypedArray())
    val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(ks, CharArray(0)) }
    return SSLContext.getInstance("TLS").apply { init(kmf.keyManagers, arrayOf(AcceptAnyClient), null) }
}

/**
 * Another machine on the network (CS-1…CS-3): a raw TLS listener with a certificate of its own that asks for a client
 * certificate and records, decrypted, exactly what arrives after the handshake: whether a client certificate was offered
 * and how many bytes of anything else.
 */
class Impostor(held: HeldCertificate = newIdentity("attic-box"), chain: List<X509Certificate> = listOf(held.certificate)) : Closeable {
    data class Seen(val handshakeCompleted: Boolean, val clientCertificates: Int, val bytesAfterHandshake: Int)

    private val server = serverContext(held, chain).serverSocketFactory.createServerSocket(0, 50, InetAddress.getByName("127.0.0.1")) as SSLServerSocket
    val address = Address("127.0.0.1", server.localPort)
    val seen = CopyOnWriteArrayList<Seen>()
    val connections = AtomicInteger()

    init {
        server.wantClientAuth = true
        Thread {
            while (!server.isClosed) {
                val s = try { server.accept() as SSLSocket } catch (_: IOException) { break }
                connections.incrementAndGet()
                Thread {
                    var completed = false
                    var certs = 0
                    var bytes = 0
                    try {
                        s.soTimeout = 3000
                        s.startHandshake()
                        completed = true
                        certs = try { s.session.peerCertificates.size } catch (_: Exception) { 0 }
                        val buf = ByteArray(4096)
                        while (true) {
                            val n = try { s.inputStream.read(buf) } catch (_: SocketTimeoutException) { -1 }
                            if (n < 0) break
                            bytes += n
                        }
                    } catch (_: Exception) {
                    } finally {
                        seen.add(Seen(completed, certs, bytes))
                        try { s.close() } catch (_: IOException) { }
                    }
                }.apply { isDaemon = true }.start()
            }
        }.apply { isDaemon = true }.start()
    }

    override fun close() { server.close() }
}

/**
 * A server identity: EC P-256, valid from ten days before [WorldStart] for twenty years. The app checks the dates by the
 * test's clock, which starts at [WorldStart]; by the computer's own time every pairing would fail once that is ten days past.
 */
fun newIdentity(name: String, notBefore: Long = WorldStart - 10L * 86_400_000, notAfter: Long = WorldStart + 20L * 365 * 86_400_000): HeldCertificate =
    HeldCertificate.Builder().commonName(name).validityInterval(notBefore, notAfter).build()
