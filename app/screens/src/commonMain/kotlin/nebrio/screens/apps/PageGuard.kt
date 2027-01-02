package nebrio.screens.apps

import nebrio.connection.certificateFromDer
import nebrio.connection.fingerprintOf
import nebrio.manage.Navigation
import nebrio.manage.WebPageScreen
import nebrio.manage.WordsFiles
import nebrio.model.connection.ServerRecord
import java.net.URI
import java.security.cert.X509Certificate

/**
 * The rules a server's page lives by inside an app (CS-37, VS-28, VS-29), apart from any viewer so each can be tried. The
 * phone shows pages inside itself; the desktop opens them in the browser.
 *
 * - **Where it may go**: as the core judges it ([WebPageScreen.judge]). It stays on its own server and scheme. Another site
 *   opens in the browser, a place, a mail, a message or a number in its own app, each only after the person saw it whole
 *   and tapped. Nothing else opens (`file:`, `content:`, `javascript:`, `intent:`), nor a window the page opens by itself.
 * - **Whose certificate**: the viewer trusts no authority for the app, so every page's certificate is checked here. It must
 *   be one pinned for a paired server, at the page's own host and port.
 * - **To whom the device's certificate**: only the page's own host and port, and only a server whose pin it matched.
 * - **What the page may use**: nothing of the device's: no files, no location, no camera or microphone.
 */
class PageGuard(val page: String, private val records: () -> List<ServerRecord>, private val now: () -> Long = System::currentTimeMillis) {
    private val home: URI? = runCatching { URI(page) }.getOrNull()
    @Volatile private var trusted: ServerRecord? = null

    /** A navigation the page asked for; [byTap]: the person tapped (no page may go elsewhere by itself). */
    fun navigate(url: String, byTap: Boolean, newWindow: Boolean = false): Navigation {
        if (newWindow) return Navigation.Refuse(WordsFiles.windowRefused())
        val n = WebPageScreen.judge(page, url)
        if (n is Navigation.OnceAgreed && !byTap) return Navigation.Refuse(WordsFiles.windowRefused())
        return n
    }

    /** The server's certificate [der] for [url]: accepted only when pinned for a paired server, on the page's own host. */
    fun trust(url: String, der: ByteArray?): Boolean {
        if (der == null || !sameSite(url)) return false
        val f = fingerprintOf(der)
        val t = now()
        val r = records().firstOrNull { r -> r.pins.any { it.fingerprint.equals(f, true) && it.notAfter > t && (it.notBefore ?: 0) <= t } } ?: return false
        trusted = r
        return true
    }

    /** Whether the device's certificate may be shown to [host]:[port]: the page's own, after its certificate was trusted. */
    fun showCertificateTo(host: String?, port: Int): Boolean {
        val h = home ?: return false
        return trusted != null && host != null && h.host.equals(host, true) && portOf(h) == (if (port == -1) 443 else port)
    }

    /** The device's certificate for the trusted server (its DER), if it has one. */
    fun certificate(): X509Certificate? = trusted?.certificate?.der?.let { runCatching { certificateFromDer(it) }.getOrNull() }

    /** Only `https:` (and `http:` under an `http:` page): never mixed in. */
    fun mayLoad(url: String): Boolean = WebPageScreen.scheme(url) == "https" || (WebPageScreen.scheme(url) == "http" && WebPageScreen.scheme(page) == "http")

    private fun sameSite(url: String): Boolean {
        val h = home ?: return false
        val u = runCatching { URI(url) }.getOrNull() ?: return false
        return u.scheme.equals(h.scheme, true) && u.host != null && u.host.equals(h.host, true) && portOf(u) == portOf(h)
    }

    private fun portOf(u: URI) = if (u.port != -1) u.port else if (u.scheme.equals("https", true)) 443 else 80
}
