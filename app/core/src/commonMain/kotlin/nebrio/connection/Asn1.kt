package nebrio.connection

import java.security.MessageDigest

/**
 * Writes DER (X.690 §10) from the back to the front. What stands around a value begins with its length, and in this direction the length is
 * known by the time it is written: nothing is measured beforehand and nothing is copied. So the last part of a sequence is put first.
 */
internal class DerWriter(room: Int = 512) {
    private var bytes = ByteArray(room)
    private var from = room

    fun written(): ByteArray = bytes.copyOfRange(from, bytes.size)

    /** Bytes that are DER already, or the content of a value. */
    fun raw(b: ByteArray) {
        if (from < b.size) { val more = ByteArray(bytes.size * 2 + b.size); val at = more.size - (bytes.size - from); bytes.copyInto(more, at, from); bytes = more; from = at }
        from -= b.size
        b.copyInto(bytes, from)
    }

    /** A value of kind [kind] around everything [content] puts. */
    fun around(kind: Kind, content: DerWriter.() -> Unit) {
        val end = bytes.size - from
        content()
        val length = bytes.size - from - end
        if (length < 128) raw(byteArrayOf(length.toByte()))
        else { val digits = java.math.BigInteger.valueOf(length.toLong()).toByteArray().dropWhile { it == 0.toByte() }.toByteArray(); raw(digits); raw(byteArrayOf((128 + digits.size).toByte())) }
        raw(byteArrayOf(kind.octet.toByte()))
    }

    enum class Kind(val octet: Int) { WholeNumber(0x02), Bits(0x03), Name(0x06), Text(0x0c), Time(0x17), Sequence(0x30), Set(0x31), Version(0xa0) }
}

/** The fingerprint everybody is known by here (CS-1): a certificate's DER hashed with SHA-256, in small hex letters. */
fun fingerprintOf(der: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(der).joinToString("") { "%02x".format(it.toInt() and 0xff) }
