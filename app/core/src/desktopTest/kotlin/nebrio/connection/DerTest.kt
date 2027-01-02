package nebrio.connection

import kotlinx.coroutines.runBlocking
import nebrio.platform.SoftwareDeviceKeys
import nebrio.testing.WorldStart
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import java.math.BigInteger
import java.util.Date
import javax.security.auth.x500.X500Principal

/** The certificate a device makes itself to pair with, held against how the JDK reads one. */
class DerTest {
    private val key = runBlocking { SoftwareDeviceKeys().keyPair("a") }
    private val own = OwnCertificate.of(key)

    @Test fun `it shows the device's key, signed with that very key`() {
        assertEquals(key.publicKey, own.certificate.publicKey)
        assertEquals(key.privateKey, own.key)
        own.certificate.verify(key.publicKey)
        assertEquals("SHA256withECDSA", own.certificate.sigAlgName)
        assertEquals(3, own.certificate.version)
        own.certificate.checkValidity(Date(WorldStart))
    }

    @Test fun `it tells whoever sees it nothing about the device or its person, and claims no rights`() {
        assertEquals(X500Principal("CN=${OwnCertificate.Name}"), own.certificate.subjectX500Principal)
        assertEquals(own.certificate.subjectX500Principal, own.certificate.issuerX500Principal)
        assertEquals("no certificate to sign others with", -1, own.certificate.basicConstraints)
        assertNull(own.certificate.extendedKeyUsage)
        val other = OwnCertificate.of(runBlocking { SoftwareDeviceKeys().keyPair("b") }).certificate
        assertEquals("the same dates and number in everybody's", listOf(own.certificate.notBefore, own.certificate.notAfter, own.certificate.serialNumber), listOf(other.notBefore, other.notAfter, other.serialNumber))
        assertFalse(other.publicKey == own.certificate.publicKey)
    }

    @Test fun `a value of any length gets its length right`() {
        for (n in listOf(0, 1, 127, 128, 255, 256, 65_535, 65_536, 200_000)) {
            val der = DerWriter(8).apply { around(DerWriter.Kind.Text) { raw(ByteArray(n) { 'x'.code.toByte() }) } }.written()
            val digits = (der[1].toInt() and 0xff).let { if (it < 128) 0 else it - 128 }
            val said = if (digits == 0) der[1].toInt() else BigInteger(1, der.copyOfRange(2, 2 + digits)).toInt()
            assertEquals("$n", n, said)
            assertEquals("$n", 2 + digits + n, der.size)
        }
    }
}
