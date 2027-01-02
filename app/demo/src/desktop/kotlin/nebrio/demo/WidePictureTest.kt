package nebrio.demo

import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingFailure
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class WidePictureTest {
    private fun take(day: LocalDate, also: (WidePicture, Taken) -> Unit = { _, _ -> }): Taken = WidePicture(Pictures.morning(day)).use { w ->
        w.take().also { t ->
            assertEquals("the app asked for something the demo hasn't made up", emptyList<String>(), w.servers.flatMap { it.notMadeUp })
            also(w, t)
        }
    }

    @Test(timeout = 300_000) fun `the wide picture, on two days the same but for the times, and nobody but this computer is talked to`() {
        val today = LocalDate.now()
        val (first, talked) = OnlyHere.watch { take(today) { w, t -> t.save(Pictures.taken); saveWords("desktop", listOf(t)); saveFrames("desktop", w.servers) } }
        assertTrue("the watching saw the talk with the made-up computers", talked.isNotEmpty())
        assertEquals("talked to somebody else", emptyList<String>(), OnlyHere.elsewhere(talked))
        assertEquals("a name of the network is known", emptyList<String>(), OnlyHere.namesKnown())
        assertEquals(emptyList<String>(), TwoDays.beside(first, take(TwoDays.other(today))))
    }

    @Test(timeout = 300_000) fun `a computer is paired with by its code, which is on show once`() {
        val now = Pictures.morning()
        WidePicture(now).use { one -> WidePicture(now).use { two ->
            val link = one.servers[0].link
            assertTrue(one.pair(link) is PairingAttempt.Stage.Paired)
            assertEquals(PairingAttempt.Stage.Failed(PairingFailure.NoCodeShowing), two.pair(link))
            assertEquals(1, one.servers[0].fake.devices.size)
        } }
    }

    @Test(timeout = 300_000) fun `Approve is pressed in the app, and the made-up session goes on`() {
        WidePicture(Pictures.morning()).use { w ->
            w.take(press = nebrio.home.WordsHome.allow)
            assertEquals(emptyList<String>(), w.servers.flatMap { it.notMadeUp })
            assertTrue(w.servers[0].frames.any { it.first == "ask_settled" })
        }
    }
}
