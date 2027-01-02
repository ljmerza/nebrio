package nebrio.testing

import org.junit.Assert.assertEquals
import org.junit.Test
import java.net.URI
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection

/** The tests' own server answers each request by what stands in that one; else a pairing fails when a second address is tried beside it. */
class FakeServerTest : Base() {
    @Test(timeout = 60_000) fun `requests that come at once don't get one another's bodies`() {
        val s = FakeServer().closing().also { it.codeShowing = false }
        // As a device that isn't paired yet: it shows a certificate it made itself.
        val tls = okhttp3.tls.HandshakeCertificates.Builder().heldCertificate(newIdentity("lantern")).addTrustedCertificate(s.identity.certificate).build().sslSocketFactory()
        fun ask(path: String, body: String?): Int {
            val c = URI("https://127.0.0.1:${s.port}$path").toURL().openConnection() as HttpsURLConnection
            c.sslSocketFactory = tls; c.setHostnameVerifier { _, _ -> true }
            if (body != null) { c.doOutput = true; c.outputStream.use { it.write(body.toByteArray()) } }
            val status = c.responseCode
            (if (status < 400) c.inputStream else c.errorStream)?.use { it.readBytes() }
            return status
        }
        // A pairing whose body is read is refused because no code is showing (409); one whose body is lost, as unreadable (400).
        val body = """{"protocol":1,"code":"0123456789abcdef","device":{"appMark":"app-0123456789abcdef","name":"n","model":"m","platform":"android"}}"""
        assertEquals(409, ask("/v1/join", body))
        val pool = Executors.newFixedThreadPool(8)
        try {
            val pairings = (1..4000).map { i -> pool.submit(Callable { if (i % 2 == 0) ask("/v1/join", body) else { ask("/v1/hello", null); null } }) }.mapNotNull { it.get(50, TimeUnit.SECONDS) }
            assertEquals("each as it is answered alone", mapOf(409 to 2000), pairings.groupingBy { it }.eachCount())
        } finally { pool.shutdownNow() }
    }
}
