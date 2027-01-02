package nebrio.screens.apps

import nebrio.connection.fingerprintOf
import nebrio.manage.Navigation
import nebrio.manage.WordsFiles
import nebrio.model.connection.Address
import nebrio.model.connection.ServerRecord
import okhttp3.tls.HeldCertificate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The page viewer's rules, the same for any app that shows a server's page inside itself. */
class PageGuardTest {
    private val own = "https://10.61.4.9:6327"
    private val page = "$own/view/k3w?t=9"
    private val serverCert = HeldCertificate.Builder().commonName("attic-box").build()
    private val otherCert = HeldCertificate.Builder().commonName("next-door").build()
    private val now = 1_797_238_800_000L
    private var records = listOf(record(fingerprintOf(serverCert.certificate.encoded)))
    private val guard get() = PageGuard(page, { records }, { now })

    private fun record(fp: String, notAfter: Long = now + 86_400_000) = ServerRecord(
        nebrio.model.common.ServerKey("s-attic"), nebrio.model.common.ServerId("srv-attic"), "attic-box", null, nebrio.model.connection.MachineKind.entries.first(),
        listOf(ServerRecord.Pin(fp, null, notAfter)), listOf(Address("10.61.4.9", 6327)), null, nebrio.model.common.DeviceId("d-lantern"),
        ServerRecord.DeviceCertificate(ByteArray(3), Long.MAX_VALUE, Long.MAX_VALUE), now, 0, null, null)

    // An address is judged as it is read, from the left: its kind, who stands before the @, the host, the port; what follows is the server's own affair.

    @Test fun `CS-37 of its kind - the page's own loads, another app's opens by a tap, the rest never`() {
        val g = guard
        for (tap in listOf(true, false)) assertEquals(Navigation.Allow, g.navigate("$own/view/k3w/next?sheet=2#bar-7", byTap = tap))
        for (app in listOf("mailto:priya@quaver.example", "tel:+441632960018", "geo:55.9,-3.2", "sms:+441632960018")) {
            assertTrue(g.navigate(app, byTap = true) is Navigation.OnceAgreed, app)
            assertTrue(g.navigate(app, byTap = false) is Navigation.Refuse, app)
        }
        // What reads the phone, runs a script, writes a page of its own, starts any app by name, or begins a pairing.
        for (never in listOf("content://media/external/images/7", "file:///sdcard/Download/keys.txt", "javascript:fetch('/v1/devices')", "data:text/html;base64,PGI+",
            "blob:$own/9c2", "about:srcdoc", "intent:#Intent;component=org.other/.Open;end", "market://search?q=tides", "nebrio://join#speaks=1", "ftp://10.61.4.9/", "no address", " "))
            assertTrue(g.navigate(never, byTap = true) is Navigation.Refuse, never)
    }

    @Test fun `CS-37 VS-28 anywhere else is asked about with its whole address, and only after a tap`() {
        val g = guard
        val elsewhere = "https://tides.harbour.example/tables/2027?port=leith#june"
        assertEquals(elsewhere, assertIs<Navigation.OnceAgreed>(g.navigate(elsewhere, byTap = true)).address.whole)
        assertEquals(WordsFiles.windowRefused(), assertIs<Navigation.Refuse>(g.navigate(elsewhere, byTap = false)).words)
        // Each differs from the page's own in one part alone, and looks like it at a glance.
        for ((part, looksOwn) in listOf(
            "its kind" to "http://10.61.4.9:6327/view/k3w", "before the @" to "https://10.61.4.9:6327@harbour.example/view/k3w",
            "a longer host" to "https://10.61.4.9.harbour.example:6327/view/k3w", "the neighbour" to "https://10.61.4.90:6327/view/k3w",
            "its port" to "https://10.61.4.9:52818/view/k3w", "no port" to "https://10.61.4.9/view/k3w",
        )) assertIs<Navigation.OnceAgreed>(g.navigate(looksOwn, byTap = true), part)
        assertIs<Navigation.Refuse>(g.navigate("$own/view/k3w", byTap = true, newWindow = true), "a window the page opens by itself")
    }

    @Test fun `CS-37 nothing is loaded into the page in the clear`() {
        for ((url, may) in listOf("$own/draw.wasm" to true, "http://10.61.4.9:6327/draw.wasm" to false, "ws://10.61.4.9:6327/live" to false)) assertEquals(may, guard.mayLoad(url), url)
    }

    @Test fun `CS-37 only a pinned certificate on the page's own host is trusted, and only then is the device's shown`() {
        val g = guard
        val pinned = serverCert.certificate.encoded
        // Nothing, another's, or the right one somewhere else.
        for ((url, der) in listOf(page to null, page to otherCert.certificate.encoded, "https://harbour.example:6327/" to pinned, "https://10.61.4.9:52818/" to pinned)) assertFalse(g.trust(url, der), url)
        assertFalse(g.showCertificateTo("10.61.4.9", 6327), "nobody is trusted yet")
        assertTrue(g.trust(page, pinned))
        assertEquals(listOf(true, false, false, false), listOf("10.61.4.9" to 6327, "10.61.4.9" to -1, "10.61.4.90" to 6327, null to 6327).map { (host, port) -> g.showCertificateTo(host, port) })
        assertNull(g.certificate())   // the made-up record has no device certificate
        records = listOf(record(fingerprintOf(pinned), notAfter = now - 1))
        assertFalse(guard.trust(page, pinned), "a pin past its time")
    }
}
