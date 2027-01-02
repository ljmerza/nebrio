package nebrio.connection

import nebrio.connection.DerWriter.Kind
import nebrio.platform.DeviceKey
import java.security.Signature
import java.security.cert.X509Certificate

/**
 * The certificate this device makes itself, to come to a computer for the first time (PROTOCOL.md §1.3): TLS shows a key only inside a
 * certificate, and the computer's own is given for the key it has seen. Nobody vouches for it and nothing in it is believed but the key, whose
 * holder the handshake proves; so its name says what it is for and nothing about the device or its person, and its dates are the same in all of them.
 */
object OwnCertificate {
    const val Name = "a device asking to be let in"
    private const val SignedWith = "SHA256withECDSA"
    private const val From = "260101000000Z"
    private const val To = "491231235959Z"
    /** 2.5.4.3, a common name (X.520). */
    private val commonName = byteArrayOf(0x55, 0x04, 0x03)
    /** 1.2.840.10045.4.3.2, ECDSA with SHA-256 (RFC 5758 §3.2). */
    private val ecdsaSha256 = byteArrayOf(0x2a, 0x86.toByte(), 0x48, 0xce.toByte(), 0x3d, 0x04, 0x03, 0x02)

    fun of(key: DeviceKey): DeviceCredential = DeviceCredential(certificate(key), key.privateKey)

    private fun certificate(key: DeviceKey): X509Certificate {
        val says = says(key)
        val proof = Signature.getInstance(SignedWith).run { initSign(key.privateKey); update(says); sign() }
        return certificateFromDer(DerWriter().apply {
            around(Kind.Sequence) {
                around(Kind.Bits) { raw(proof); raw(byteArrayOf(0)) }
                signedWith()
                raw(says)
            }
        }.written())
    }

    /** The part that is signed (RFC 5280 §4.1.2), its last field first. */
    private fun says(key: DeviceKey) = DerWriter().apply {
        around(Kind.Sequence) {
            raw(key.publicKey.encoded) // a key's own encoding is DER already
            name()
            around(Kind.Sequence) { around(Kind.Time) { raw(To.toByteArray()) }; around(Kind.Time) { raw(From.toByteArray()) } }
            name()
            signedWith()
            around(Kind.WholeNumber) { raw(byteArrayOf(1)) }
            around(Kind.Version) { around(Kind.WholeNumber) { raw(byteArrayOf(2)) } }
        }
    }.written()

    private fun DerWriter.signedWith() = around(Kind.Sequence) { around(Kind.Name) { raw(ecdsaSha256) } }

    private fun DerWriter.name() = around(Kind.Sequence) { around(Kind.Set) { around(Kind.Sequence) {
        around(Kind.Text) { raw(Name.toByteArray()) }
        around(Kind.Name) { raw(commonName) }
    } } }
}
