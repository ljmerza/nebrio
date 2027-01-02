package nebrio.desktop

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.app.App
import nebrio.connection.DeviceCredential
import nebrio.connection.PrivateOnlyDns
import nebrio.connection.Tls
import nebrio.connection.certificateFromDer
import nebrio.model.common.ServerKey
import nebrio.model.connection.Reachability
import nebrio.model.connection.ServerView
import nebrio.platform.AppPlatform
import nebrio.platform.Clock
import nebrio.platform.KeychainException
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import javax.net.ssl.SSLSocket

/**
 * The web pages of the servers, each shown in the person's browser through a [WebDoor] of its own (DESIGN.md §10.9). A door
 * closes after three hours, with the connection to its server, with the app, or when the person says so.
 */
class WebPages(private val app: App, private val platform: AppPlatform, private val scope: CoroutineScope, private val browse: (String) -> Boolean,
    private val clock: Clock = platform.clock) {
    /** One page open in the browser. */
    class Page internal constructor(val server: ServerKey, /** The server's name, for the person. */ val name: String, internal val door: WebDoor)

    private val flow = MutableStateFlow<List<Page>>(emptyList())
    /** The pages open now, the newest last. */
    val open: StateFlow<List<Page>> get() = flow

    /** Whether [url] is a link to a page of a server that is connected now. */
    fun knows(url: String): Boolean = DoorAddress.of(url)?.let(::servers)?.isNotEmpty() == true

    /** Opens the page of [url] in the browser. Null when it can't be, and then nothing is left open. */
    suspend fun open(url: String): Page? {
        val link = DoorAddress.of(url) ?: return null
        for (v in servers(link)) {
            // Several servers may share a computer: the one meant is the one that shows the certificate it was paired with.
            val connect = try { connector(v, link)?.also { it().close() } } catch (_: IOException) { null } catch (_: KeychainException) { null } ?: continue
            val page = Page(v.record.key, v.name, WebDoor(link, connect))
            flow.update { it + page }
            val watch = watch(page)
            if (browse(page.door.url)) return page
            watch.cancel(); close(page)
            return null
        }
        return null
    }

    fun close(page: Page) { flow.update { it - page }; page.door.close() }
    fun closeAll() = flow.value.forEach(::close)

    private fun watch(page: Page): Job = scope.launch {
        coroutineScope {
            val time = launch { clock.delayUntil(clock.now() + WebDoor.OpenMillis) }
            val gone = launch { app.connections.views.first { all -> all.none { it.record.key == page.server && it.live } } }
            time.invokeOnCompletion { gone.cancel() }
            gone.invokeOnCompletion { time.cancel() }
        }
        close(page)
    }

    /** The connected servers that are known to stand at the link's address (SAFETY.md CS-37: nobody else gets the certificate). */
    private fun servers(link: DoorAddress): List<ServerView> = app.connections.views.value.filter { v ->
        val now = (v.reachability as? Reachability.Connected)?.address
        v.live && (v.record.directAddresses + listOfNotNull(now, v.record.pairedAddress)).any { it.host.trim('[', ']').equals(link.host.trim('[', ']'), true) }
    }

    /** Connections to the link's server as the app itself makes them: its pin checked each time, then the device's certificate. */
    private suspend fun connector(v: ServerView, link: DoorAddress): (() -> Socket)? {
        val key = platform.keys.existing(platform.identity.keyAlias) ?: return null
        val certificate = v.record.certificate?.let { certificateFromDer(it.der) }?.takeIf { it.publicKey == key.publicKey } ?: return null
        val credential = DeviceCredential(certificate, key.privateKey)
        val dns = PrivateOnlyDns(platform.resolver)
        val tls = Tls.client({ app.connections.view(v.record.key)?.value?.record?.pins.orEmpty() }, { credential }, platform.clock, dns)
        return {
            val plain = Socket()
            try {
                plain.connect(InetSocketAddress(dns.lookup(link.host.trim('[', ']')).first(), link.port), AnswerMillis)
                (tls.http.sslSocketFactory.createSocket(plain, link.host, link.port, true) as SSLSocket).apply {
                    enabledProtocols = arrayOf("TLSv1.3", "TLSv1.2")
                    soTimeout = AnswerMillis
                    startHandshake()
                    soTimeout = 0   // a page may take its time
                }
            } catch (e: IOException) { plain.close(); throw e }
        }
    }

    private companion object {
        /** Its server is connected and near: one that hasn't answered by now isn't going to. */
        const val AnswerMillis = 10_000
    }
}
