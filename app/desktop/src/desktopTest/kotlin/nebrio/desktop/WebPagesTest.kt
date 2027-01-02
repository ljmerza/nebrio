package nebrio.desktop

import nebrio.window.WordsDesktop
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import nebrio.model.common.ServerKey
import nebrio.model.connection.NetworkSeen
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.platform.VirtualClock
import nebrio.testing.FakeServer
import nebrio.testing.LoopbackResolver
import nebrio.testing.eventually
import nebrio.testing.never
import nebrio.testing.newIdentity
import nebrio.testing.serverContext
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.Socket
import java.net.URI
import java.security.cert.X509Certificate
import java.util.concurrent.CopyOnWriteArrayList

/** Pages of a paired server in the browser (DESIGN.md §10.9, SAFETY.md TS-146): the real app, its real pinned connection, a made-up browser. */
class WebPagesTest {
    private val s = Substitutes().apply { secretTool(); script("xdg-open", "exit 0") }
    private val server = FakeServer(name = "attic-box")
    private val gate = server.gate().also { server.reportedAddresses = listOf(it.address) }
    private val seen = CopyOnWriteArrayList<Pair<String, String?>>()
    private val second = web(server.identity)
    private val door = DesktopHostTest.Door()
    private val host: DesktopHost = run {
        val programs = s.programs(SystemKind.Linux)
        val folders = AppFolders(File(s.root, "data").toPath()).prepare(SystemKind.Linux, programs)
        DesktopHost(DesktopParts(SystemKind.Linux, folders, programs, SecretToolKeychain(programs, 5_000), false, DesktopClipboard { null },
            network = { InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8"))) },
            resolver = LoopbackResolver, downloads = File(s.root, "Downloads").toPath(), env = mapOf("HOSTNAME" to "test-desk")), door, null, quitAll = { })
    }

    /** The server's second port: it asks for the device's certificate and writes down whose it was. */
    private fun web(identity: HeldCertificate) = MockWebServer().apply {
        useHttps(serverContext(identity).socketFactory); requestClientAuth()
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                seen += request.target to (request.handshake?.peerCertificates?.firstOrNull() as? X509Certificate)?.let { nebrio.connection.fingerprintOf(it.encoded) }
                return MockResponse(body = "a page of attic-box")
            }
        }
        start(InetAddress.getByName("127.0.0.1"), 0)
    }

    @After fun end() { host.quit(); runCatching { second.close() }; runCatching { gate.close() }; server.close(); s.close() }

    private fun link(port: Int = second.port, token: String = "wl_7Hk2Pq9Xz") = "https://127.0.0.1:$port/w/$token/"
    private fun paired(): ServerKey {
        host.start(); host.onScreen(true)
        host.app.home.welcome.type(server.link(listOf(gate.address))); host.app.home.welcome.submit()
        eventually("live") { host.app.connections.views.value.any { it.live } }
        host.app.home.welcome.close()
        return host.app.connections.views.value.single().record.key
    }
    private fun opened(n: Int = 1): String { eventually("the browser asked to open it") { s.calls("xdg-open").size == n }; return s.calls("xdg-open").last() }
    private fun fetch(url: String) = (URI(url).toURL().openConnection() as HttpURLConnection).run { connectTimeout = 5_000; readTimeout = 10_000; responseCode to runCatching { inputStream.readBytes().decodeToString() }.getOrDefault("") }
    private fun answers(url: String) = try { Socket("127.0.0.1", URI(url).port).close(); true } catch (_: ConnectException) { false }
    private fun note() = host.app.home.notes.now.value

    @Test(timeout = 120_000) fun `TS-146 a page opens in the browser over the pinned connection with the device's certificate, is said, and Close it ends it`() {
        val k = paired()
        host.parts.outside.openInApp(link())
        val url = opened()
        assertTrue("the browser is given the door, not the server: $url", Regex("http://127\\.0\\.0\\.1:\\d+/w/wl_7Hk2Pq9Xz/").matches(url))
        assertEquals(200 to "a page of attic-box", fetch(url))
        val mine = nebrio.connection.fingerprintOf(host.app.connections.view(k)!!.value.record.certificate!!.der)
        assertEquals("/w/wl_7Hk2Pq9Xz/" to mine, seen.last())
        eventually("said") { note()?.let { it.words == WordsDesktop.pageOpened && it.action == WordsDesktop.closePage } == true }
        // The note passes; coming back to the window brings it again while the page is open.
        host.app.home.notes.dismiss(); host.onScreen(false); host.onScreen(true)
        eventually("said again") { note()?.action == WordsDesktop.closePage }
        host.app.home.notes.act()
        assertFalse("nobody answers", answers(url)); assertTrue(host.pages.open.value.isEmpty())
        host.onScreen(true); never("said of a closed one") { note()?.action == WordsDesktop.closePage }
        // The link is in no log and no file.
        assertTrue(nebrio.testing.filesIn(host.parts.folders.root.toFile()).values.none { "wl_7Hk2Pq9Xz" in it })
        assertFalse(host.app.connections.log.entries.value.toString().contains("wl_7Hk2Pq9Xz"))
    }

    @Test(timeout = 120_000) fun `TS-146 each link has its own door, and one's link opens nothing at another`() {
        paired()
        host.parts.outside.openInApp(link()); val a = opened(1)
        host.parts.outside.openInApp(link(token = "wl_another0")); val b = opened(2)
        assertEquals(200, fetch(b).first)
        assertEquals(404, fetch("http://127.0.0.1:${URI(b).port}/w/wl_7Hk2Pq9Xz/").first)
        eventually("both open") { host.pages.open.value.size == 2 }
        host.quit()
        assertFalse("closed with the app", answers(a) || answers(b))
    }

    @Test(timeout = 120_000) fun `TS-146 the door closes with the connection to its server`() {
        paired()
        host.parts.outside.openInApp(link()); val url = opened()
        assertTrue(answers(url))
        gate.refuse(); server.openLives().forEach { it.drop() }
        eventually("closed") { !answers(url) && host.pages.open.value.isEmpty() }
    }

    @Test(timeout = 120_000) fun `TS-146 the door closes after three hours`() {
        paired()
        val clock = VirtualClock(); val scope = CoroutineScope(Dispatchers.Default)
        val urls = CopyOnWriteArrayList<String>()
        val pages = WebPages(host.app, host.parts.platform, scope, { urls += it; true }, clock)
        try {
            assertNotNull(runBlocking { pages.open(link()) })
            // The wait has begun when the clock is moved: it counts from the opening, whenever that is.
            eventually("waiting") { clock.advanceBy(0); pages.open.value.size == 1 }
            Thread.sleep(200)
            clock.advanceBy(3 * 3_600_000L - 1)
            never("closed early") { !answers(urls.single()) }
            clock.advanceBy(1)
            eventually("closed") { !answers(urls.single()) && pages.open.value.isEmpty() }
        } finally { pages.closeAll(); scope.cancel() }
    }

    @Test(timeout = 120_000) fun `TS-146 another machine at the address is told nothing, and it is said that the page didn't open`() {
        val other = web(newIdentity("attic-box"))
        try {
            paired()
            host.parts.outside.openInApp(link(other.port))
            eventually("said") { note()?.words == WordsDesktop.pageCantOpen }
            assertTrue("no request and no certificate reached it", seen.isEmpty())
            assertTrue(s.calls("xdg-open").isEmpty()); assertTrue(host.pages.open.value.isEmpty())
            // An address of no server of this app's is no page of a server.
            assertFalse(host.takePage("https://192.0.2.9:6328/w/wl_7Hk2Pq9Xz/")); assertFalse(host.takePage("https://example.org/"))
        } finally { other.close() }
    }

    @Test(timeout = 120_000) fun `a browser that can't be started leaves no door open`() {
        s.script("xdg-open", "exit 3")
        paired()
        host.parts.outside.openInApp(link())
        eventually("said") { note()?.words == WordsDesktop.pageCantOpen }
        assertTrue(host.pages.open.value.isEmpty()); assertFalse(answers(s.calls("xdg-open").single()))
    }
}
