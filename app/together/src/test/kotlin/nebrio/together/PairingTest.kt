package nebrio.together

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingTest : Bed() {
    @Test fun `the link pasted on the first page pairs, and the server's picture is in`() {
        val h = host()
        val p = phone()
        val key = p.pair(h)
        assertEquals("attic-box", p.view(key).name)
        assertEquals(1, p.picture(key).devices.size)
    }

    @Test fun `seven months in a drawer - the certificate has run out, the key hasn't, and the phone is in again as the same device`() {
        val h = host(); val p = phone(); val key = p.pair(h)
        val before = p.picture(key).devices.single().deviceId
        p.close()
        val away = 210L * 24 * 3_600_000; h.later(away); p.clock.putOn(away)
        p.restart(); p.connected(key)
        assertTrue(p.story(), "safe connection renewed" in p.story())
        assertEquals("nobody paired again", before, p.picture(key).devices.single().deviceId)
    }
}
