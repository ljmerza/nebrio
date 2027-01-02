package nebrio.home

import org.junit.Assert.*
import org.junit.Test

/** Words that name the device they stand on, and words the core took over from the screens. */
class DeviceWordsTest {
    @Test fun `what is said of the device names it, a phone on a phone and a computer on a computer`() {
        val said: List<(Boolean) -> String> = listOf({ WordsHome.serverGone(it) }, { WordsHome.diskFull(it) }, { WordsHome.searchedPhoneOnly(it) }, { WordsServers.basicPage(it) }, { WordsServers.lostPhone(it) }, { WordsAlerts.unlockFirst(it) })
        for (w in said) { assertTrue(w(false), "his phone" in w(false)); assertTrue(w(true), "his computer" in w(true)); assertFalse(w(true), "phone" in w(true)) }
        assertTrue("Double-tap" in WordsHome.topSpoken("attic-box", "Connected", 0, 0, desktop = false)); assertFalse("Double-tap" in WordsHome.topSpoken("attic-box", "Connected", 0, 0, desktop = true))
        assertFalse("Double-tap" in WordsPairing.pairingSpoken("attic-box", desktop = true))
    }

    @Test fun `the words of what waits, of a server's settings and of the switches are the core's`() {
        assertEquals("Settings of this computer", WordsServers.serverSettings)
        assertEquals("On a copy of choirbook, for 45 minutes at most", WordsHomeFrame.runs(45, "choirbook", copy = true)); assertEquals("In choirbook itself, for 45 minutes at most", WordsHomeFrame.runs(45, "choirbook", copy = false)); assertEquals("In choirbook itself, with no time limit", WordsHomeFrame.runs(null, "choirbook", copy = false))
        assertEquals(listOf("Scheduled", "Loading…", "In the lists"), listOf(WordsHomeFrame.laterTitle, WordsHomeFrame.askingWhatWaits, WordsHomeFrame.inLists))
        assertEquals(listOf("Messages held back", "Something you wrote needs your attention before it is sent."), listOf(WordsAlerts.waitsForYou, WordsAlerts.waitsForYouSub))
    }

    @Test fun `on a computer a sentence about both computers says which is which`() {
        assertEquals("Time on this computer.", nebrio.talk.Words.laterNote(desktop = true))
        assertEquals("Time on this phone.", nebrio.talk.Words.laterNote(desktop = false))
        assertTrue(nebrio.speaking.WordsSpeaking.hands(true).startsWith("If the computer your agents run on can't, this computer's")); assertTrue(nebrio.speaking.WordsSpeaking.hands(false).startsWith("If the computer can't, this phone's"))
    }
}
