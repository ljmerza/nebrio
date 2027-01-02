package nebrio.phone

import android.os.Bundle
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.random.Random

/** What isn't sent yet, in the state Android keeps for the app's screen. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class SavedStateTest {
    private val draft = "Skip the empty lines, and é 🎼 too. ".repeat(200).toByteArray()
    private fun kept(bytes: ByteArray) = Bundle().also { b -> PhoneSavedState().apply { keep(bytes) }.into(b) }

    @Test fun `it comes back as it was, smaller on the way`() {
        val b = kept(draft)
        val back = PhoneSavedState(); assertNull(back.restored.value); back.from(b)
        assertArrayEquals(draft, back.restored.value)
        assertTrue(b.keySet().sumOf { b.getByteArray(it)!!.size } < draft.size / 4)
    }

    @Test fun `only the first screen of a process gives it back, later ones bring what is older than the app has`() {
        val s = PhoneSavedState(); s.from(null); s.from(kept(draft))
        assertNull(s.restored.value)
    }

    @Test fun `more than Android lets an app keep is not kept at all, rather than a part or a crash`() {
        assertTrue(kept(Random(1).nextBytes(PhoneSavedState.Longest + 1)).isEmpty)
        assertTrue(!kept(Random(1).nextBytes(PhoneSavedState.Longest / 2)).isEmpty)
    }

    @Test fun `bytes that aren't such a state give nothing`() {
        assertNull(PhoneSavedState.unpack("no state".toByteArray()))
        assertNull(PhoneSavedState.unpack(PhoneSavedState.pack(draft)!!.copyOf(20)))
        // Small on the way, endless when unpacked.
        assertNull(PhoneSavedState.unpack(PhoneSavedState.pack(ByteArray(8 * 1024 * 1024))!!))
    }
}
