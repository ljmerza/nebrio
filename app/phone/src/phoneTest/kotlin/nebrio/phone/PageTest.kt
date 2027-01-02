package nebrio.phone

import android.net.http.SslCertificate
import android.net.http.SslError
import android.os.Looper
import android.webkit.ClientCertRequest
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import nebrio.connection.fingerprintOf
import nebrio.model.connection.Address
import nebrio.model.connection.ServerRecord
import nebrio.screens.apps.PageGuard
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.X509Certificate

/**
 * A server's page in the app's own viewer, and each of its rules tried until it breaks. The rules
 * themselves, apart from the WebView, are the shared `PageGuard`'s and tried in `screens`' `PageGuardTest`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class PageTest {
    private val page = "https://172.26.3.20:6327/view/k3w?t=9"
    private val serverCert = HeldCertificate.Builder().commonName("attic-box").build()
    private val otherCert = HeldCertificate.Builder().commonName("impostor").build()
    private val now = 1_797_238_800_000L
    private var records = listOf(record(fingerprintOf(serverCert.certificate.encoded)))
    private val guard get() = PageGuard(page, { records }, { now })
    @After fun end() = Kit.end()

    private fun record(fp: String, notAfter: Long = now + 86_400_000) = ServerRecord(
        nebrio.model.common.ServerKey("s1"), nebrio.model.common.ServerId("srv-attic"), "attic-box", null, nebrio.model.connection.MachineKind.entries.first(),
        listOf(ServerRecord.Pin(fp, null, notAfter)), listOf(Address("172.26.3.20", 6327)), null, nebrio.model.common.DeviceId("d-lantern"),
        ServerRecord.DeviceCertificate(ByteArray(3), Long.MAX_VALUE, Long.MAX_VALUE), now, 0, null, null)

    private fun sslError(url: String, cert: X509Certificate) = SslError(SslError.SSL_UNTRUSTED, SslCertificate(cert), url)
    private fun handler(): SslErrorHandler = ReflectionHelpers.callConstructor(SslErrorHandler::class.java)

    private val ends = mutableListOf<nebrio.screens.PageEnd>()
    private fun view(): ServerPageView {
        val phone = Kit.phone()
        return ServerPageView(Kit.context, PageGuard(page, { records }, { now }), phone) { ends += it }
    }

    @Test fun `CS-37 the viewer reads no files, opens no windows and mixes nothing in`() {
        val v = view()
        val s = v.settings
        assertFalse(s.allowFileAccess)
        assertFalse(s.allowContentAccess)
        assertEquals(WebSettings.MIXED_CONTENT_NEVER_ALLOW, s.mixedContentMode)
        assertFalse(s.supportMultipleWindows())
        assertFalse(s.javaScriptCanOpenWindowsAutomatically)
        assertTrue(s.javaScriptEnabled)
    }

    @Test fun `CS-37 the page's own links load, others are stopped in the viewer`() {
        val v = view()
        val client = shadowOf(v).webViewClient
        fun req(url: String, gesture: Boolean, main: Boolean = true) = object : WebResourceRequest {
            override fun getUrl() = android.net.Uri.parse(url)
            override fun isForMainFrame() = main
            override fun isRedirect() = false
            override fun hasGesture() = gesture
            override fun getMethod() = "GET"
            override fun getRequestHeaders() = emptyMap<String, String>()
        }
        assertFalse(client.shouldOverrideUrlLoading(v, req("https://172.26.3.20:6327/next", true)))
        assertTrue(client.shouldOverrideUrlLoading(v, req("javascript:alert(1)", true)))
        assertTrue(client.shouldOverrideUrlLoading(v, req("file:///etc/hosts", false)))
        assertTrue("asked first, not loaded", client.shouldOverrideUrlLoading(v, req("https://elsewhere.example/", true)))
        assertTrue("by itself: refused", client.shouldOverrideUrlLoading(v, req("https://elsewhere.example/", false)))
        assertTrue("a frame in plain http", client.shouldOverrideUrlLoading(v, req("http://172.26.3.20:6327/frame", false, main = false)))
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test fun `CS-37 the server's certificate is accepted only when pinned, on the page's own host`() {
        val g = guard
        assertTrue(g.trust("https://172.26.3.20:6327/view/abc", serverCert.certificate.encoded))
        assertFalse("not pinned", guard.trust("https://172.26.3.20:6327/view/abc", otherCert.certificate.encoded))
        assertFalse("pinned, but another host", guard.trust("https://172.26.3.91:6327/", serverCert.certificate.encoded))
        assertFalse("pinned, but another port", guard.trust("https://172.26.3.20:443/", serverCert.certificate.encoded))
        assertFalse(guard.trust("https://172.26.3.20:6327/", null))
        records = listOf(record(fingerprintOf(serverCert.certificate.encoded), notAfter = now - 1))
        assertFalse("the pin has ended", guard.trust("https://172.26.3.20:6327/", serverCert.certificate.encoded))
    }

    @Test fun `an untrusted certificate is cancelled, a pinned one proceeds`() {
        val v = view()
        val client = shadowOf(v).webViewClient
        val bad = handler()
        client.onReceivedSslError(v, bad, sslError("https://172.26.3.20:6327/view/abc", otherCert.certificate))
        assertTrue(shadowOf(bad).wasCancelCalled())
        assertFalse(shadowOf(bad).wasProceedCalled())
        assertEquals(listOf(nebrio.screens.PageEnd.WrongCertificate), ends)
        val good = handler()
        client.onReceivedSslError(v, good, sslError("https://172.26.3.20:6327/view/abc", serverCert.certificate))
        assertTrue(shadowOf(good).wasProceedCalled())
        val elsewhere = handler()
        client.onReceivedSslError(v, elsewhere, sslError("https://evil.example/", serverCert.certificate))
        assertTrue(shadowOf(elsewhere).wasCancelCalled())
    }

    @Test fun `a page that doesn't load says so, a part of it that doesn't is let be`() {
        val v = view()
        val client = shadowOf(v).webViewClient
        fun req(main: Boolean) = object : WebResourceRequest {
            override fun getUrl() = android.net.Uri.parse(page)
            override fun isForMainFrame() = main
            override fun isRedirect() = false
            override fun hasGesture() = false
            override fun getMethod() = "GET"
            override fun getRequestHeaders() = emptyMap<String, String>()
        }
        val error = android.webkit.MadeUpLoadFailure()
        client.onReceivedError(v, req(main = false), error)
        assertTrue(ends.isEmpty())
        client.onReceivedError(v, req(main = true), error)
        assertEquals(listOf(nebrio.screens.PageEnd.NotLoaded), ends)
    }

    private class CertRequest(private val h: String, private val p: Int) : ClientCertRequest() {
        var ignored = false; var proceeded = false
        override fun getKeyTypes(): Array<String>? = null
        override fun getPrincipals(): Array<Principal>? = null
        override fun getHost() = h
        override fun getPort() = p
        override fun proceed(privateKey: PrivateKey?, chain: Array<out X509Certificate>?) { proceeded = true }
        override fun ignore() { ignored = true }
        override fun cancel() { ignored = true }
    }

    @Test fun `CS-3 the phone's certificate is shown only to the recognised server`() {
        val g = guard
        assertFalse("not before its certificate was recognised", g.showCertificateTo("172.26.3.20", 6327))
        g.trust("https://172.26.3.20:6327/", serverCert.certificate.encoded)
        assertTrue(g.showCertificateTo("172.26.3.20", 6327))
        assertFalse(g.showCertificateTo("evil.example", 6327))
        assertFalse(g.showCertificateTo("172.26.3.20", 443))
        assertFalse(g.showCertificateTo(null, 6327))
        // In the viewer: a request from elsewhere is ignored.
        val v = view()
        val r = CertRequest("evil.example", 443)
        shadowOf(v).webViewClient.onReceivedClientCertRequest(v, r)
        assertTrue(r.ignored)
        assertFalse(r.proceeded)
    }

    @Test fun `CS-37 no windows, no location, no camera or microphone, no files from the page`() {
        val v = view()
        val chrome = shadowOf(v).webChromeClient
        assertFalse(chrome.onCreateWindow(v, false, true, android.os.Message()))
        var allowed: Boolean? = null
        chrome.onGeolocationPermissionsShowPrompt("https://172.26.3.20:6327", GeolocationPermissions.Callback { _, allow, _ -> allowed = allow })
        assertEquals(false, allowed)
        var denied = false
        chrome.onPermissionRequest(object : PermissionRequest() {
            override fun getOrigin() = android.net.Uri.parse(page)
            override fun getResources() = arrayOf(RESOURCE_VIDEO_CAPTURE, RESOURCE_AUDIO_CAPTURE)
            override fun grant(resources: Array<out String>?) = throw AssertionError("granted")
            override fun deny() { denied = true }
        })
        assertTrue(denied)
        var files: Array<android.net.Uri>? = arrayOf()
        val params = object : android.webkit.WebChromeClient.FileChooserParams() {
            override fun getMode() = MODE_OPEN_MULTIPLE
            override fun getAcceptTypes() = arrayOf("*/*")
            override fun isCaptureEnabled() = false
            override fun getTitle(): CharSequence? = null
            override fun getFilenameHint(): String? = null
            override fun createIntent() = android.content.Intent(android.content.Intent.ACTION_GET_CONTENT)
        }
        assertTrue(chrome.onShowFileChooser(v, { files = it }, params))
        assertNull(files)
    }

    private val dialog get() = org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog()?.takeIf { it.isShowing }
    private fun said() = shadowOf(dialog).message.toString()
    private fun press(which: Int) { dialog!!.getButton(which).performClick(); shadowOf(Looper.getMainLooper()).idle() }
    private val nextApp get() = shadowOf(Kit.context).nextStartedActivity

    @Test fun `CS-37 a place, a mail, a message or a number goes to its app only by a tap and a yes, with the whole of it shown`() {
        val v = view()
        for ((address, action) in mapOf("geo:51.5,0.1?q=Choir hall" to "VIEW", "mailto:priya@example.org?subject=Scores&bcc=x@example.org" to "SENDTO", "sms:+441632960001?body=Yes" to "SENDTO", "TEL:+441632960001" to "DIAL")) {
            assertTrue(v.decide(address, byTap = false)); assertNull("$address by itself", dialog)
            assertTrue(v.decide(address, byTap = true, newWindow = true)); assertNull("$address in a window of its own", dialog)
            assertTrue(v.decide(address, byTap = true)); assertTrue(said(), address in said())
            press(android.content.DialogInterface.BUTTON_NEGATIVE); assertNull("kept here", nextApp)
            v.decide(address, byTap = true); press(android.content.DialogInterface.BUTTON_POSITIVE)
            val i = nextApp!!
            assertEquals("android.intent.action.$action", i.action); assertEquals(address.lowercase(), i.dataString!!.lowercase())
        }
    }

    @Test fun `CS-37 every other kind of address does nothing, tapped or not`() {
        val v = view()
        for (address in listOf("nebrio://join#code=x", "intent://x#Intent;scheme=tel;end", "file:///etc/hosts", "javascript:alert(1)", "content://x/y", "market://details?id=x", "data:text/html,x", "mms:+441632960001"))
            for (tap in listOf(true, false)) { assertTrue(address, v.decide(address, byTap = tap)); assertNull(address, dialog); assertNull(address, nextApp) }
        // Asked of what opens them as well: only the four kinds and the web.
        assertFalse(Phone.of(Kit.context).parts.outside.openFromPage("intent://x#Intent;end"))
    }

    @Test fun `VS-28 a link elsewhere is asked about with the whole address, one question at a time`() {
        val v = view(); val first = "https://elsewhere.example/a?b=c"
        v.decide(first, byTap = true); val open = dialog; assertTrue(said(), first in said())
        v.decide("https://other.example/", byTap = true); assertTrue("the question being read stays", dialog === open)
        press(android.content.DialogInterface.BUTTON_POSITIVE); assertEquals(first, nextApp!!.dataString)
    }

    @Test fun `an address no app takes is said`() {
        val v = view(); shadowOf(Kit.context).checkActivities(true)
        v.decide("sms:+441632960001", byTap = true); press(android.content.DialogInterface.BUTTON_POSITIVE)
        assertEquals(nebrio.manage.WordsFiles.nothingOpens(desktop = false), Phone.of(Kit.context).app.home.notes.now.value?.words)
    }
}
