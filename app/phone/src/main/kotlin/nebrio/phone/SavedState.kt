package nebrio.phone

import android.os.Bundle
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.platform.SavedState
import java.io.ByteArrayOutputStream
import java.util.zip.Deflater
import java.util.zip.DeflaterOutputStream
import java.util.zip.InflaterInputStream

/**
 * The core's drafts (every session's box, the new session's sheet, a share waiting to be placed) in Android's saved
 * instance state: Android keeps it while the app's task stands among the recent ones, gives it back when it ended the
 * process meanwhile, and neither backs it up nor keeps it over a restart of the phone (CS-36). It is written nowhere else.
 */
class PhoneSavedState : SavedState {
    private val back = MutableStateFlow<ByteArray?>(null)
    override val restored: StateFlow<ByteArray?> get() = back
    @Volatile private var latest: ByteArray? = null
    private var asked = false

    override fun keep(bytes: ByteArray) { latest = bytes }

    /** Android asks what to keep. */
    fun into(out: Bundle) { latest?.let(::pack)?.let { out.putByteArray(Key, it) } }

    /**
     * The process's first screen came with [b]. Only that one: a screen made again in a process that lived on brings an older
     * state than the core still has.
     */
    fun from(b: Bundle?) = synchronized(this) {
        if (asked) return@synchronized
        asked = true
        b?.getByteArray(Key)?.let(::unpack)?.let { back.value = it }
    }

    companion object {
        private const val Key = "nebrio.drafts"

        /**
         * All saved state of an app goes through one buffer of 1 MB that its other calls share; more than fits ends the app.
         * A quarter of it holds, pressed together, some 600,000 characters of prose. Beyond that nothing is kept, since a
         * part of a draft would pass for the whole.
         */
        const val Longest = 256 * 1024
        /** What is given back is unpacked no further: more than the core reads of it. */
        private const val LongestUnpacked = 4 * 1024 * 1024

        fun pack(bytes: ByteArray): ByteArray? {
            val out = ByteArrayOutputStream()
            DeflaterOutputStream(out, Deflater(Deflater.BEST_SPEED)).use { it.write(bytes) }
            return out.toByteArray().takeIf { it.size <= Longest }
        }

        fun unpack(bytes: ByteArray): ByteArray? = try {
            InflaterInputStream(bytes.inputStream()).use { s ->
                val out = ByteArrayOutputStream(); val part = ByteArray(8 * 1024)
                while (true) { val n = s.read(part); if (n < 0) break; out.write(part, 0, n); if (out.size() > LongestUnpacked) return null }
                out.toByteArray()
            }
        } catch (_: java.io.IOException) { null }
    }
}
