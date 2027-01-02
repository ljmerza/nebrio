package nebrio.demo

import nebrio.phone.Limit
import nebrio.phone.uitest.createEmptyComposeRule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalDate

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w360dp-h800dp-port-xxhdpi")
class PhonePicturesTest {
    @get:Rule val limit = Limit(500)
    @get:Rule val ui = createEmptyComposeRule()

    private fun walk(day: LocalDate, also: (PhoneSession) -> Unit = {}): List<Taken> = PhoneSession(ui, Pictures.morning(day)).use { p ->
        p.walk()
        assertEquals("the app asked for something the demo hasn't made up", emptyList<String>(), p.servers.flatMap { it.notMadeUp })
        assertEquals("each computer was paired with once, by its code", listOf(1, 1), p.servers.map { it.fake.devices.size })
        also(p)
        p.taken
    }

    @Test fun `every picture of the phone, on two days the same but for the times, and nobody but this computer is talked to`() {
        val today = LocalDate.now()
        val (first, talked) = OnlyHere.watch { walk(today) { p ->
            // The whole window is the app's: the system keeps no bar of it, so nothing had to be cut off.
            assertEquals("no bar of the system's in the window", listOf(0, 0, 0, 0), p.bars())
            assertEquals("the window is the picture", listOf(Pictures.Width, Pictures.Height), p.window())
            p.taken.forEach { it.save(Pictures.taken) }
            saveWords("phone", p.taken); saveFrames("phone", p.servers)
            assertEquals("what was said is in the box, and nothing of it was sent", Listener.says, p.speak())
        } }
        assertTrue("the watching saw the talk with the made-up computers", talked.isNotEmpty())
        assertEquals("talked to somebody else", emptyList<String>(), OnlyHere.elsewhere(talked))
        assertEquals("a name of the network is known", emptyList<String>(), OnlyHere.namesKnown())

        assertEquals(Pictures.phone, first.map { it.name })
        val second = walk(TwoDays.other(today))
        assertEquals(emptyList<String>(), first.zip(second).flatMap { (a, b) -> TwoDays.beside(a, b) })
        assertTrue("the times go with the day", TwoDays.times(first, second) > 0)
    }
}
