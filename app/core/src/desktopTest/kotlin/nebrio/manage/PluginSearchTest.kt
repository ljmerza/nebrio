package nebrio.manage

import nebrio.manage.testing.Bed
import nebrio.model.common.AgentKind
import nebrio.testing.Base
import nebrio.testing.eventually
import nebrio.testing.jarr
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Looking for a plugin on an agent's setup page, through every state its button has. */
class PluginSearchTest : Base() {
    @Test fun `looking for plugins - waiting, found, empty, refused, offline and old`() {
        val b = Bed().closing()
        val st = b.m.setup(b.key, AgentKind.ClaudeCode)
        eventually("read") { st.picture.value.rows.isNotEmpty() }
        val idle = st.picture.value.plugins!!
        assertTrue(idle.can); assertTrue(idle.found.isEmpty()); assertNull(idle.empty)
        val held = b.s.holdBack { it.s("type") == "setup.find_plugins" }
        st.findPlugins("lint")
        eventually("asked") { held.count == 1 }
        eventually("waiting") { st.picture.value.plugins!!.press == Press.OnItsWay }
        assertEquals("lint", st.picture.value.plugins!!.query)
        assertEquals("lint", b.requestsOf("setup.find_plugins").single().s("query"))
        held.let()
        eventually("found") { st.picture.value.plugins!!.found.size == 1 }
        val p = st.picture.value.plugins!!.found.single()
        assertEquals("Lint sub-agent", p.name); assertEquals("community", p.marketplace); assertEquals("Runs your linter after edits", p.description)
        assertEquals(Press.Ready, st.picture.value.plugins!!.press)
        assertEquals(listOf("Lint sub-agent: Runs your linter after edits"), st.picture.value.found)
        // Nothing found.
        b.answer("setup.find_plugins") { jobj("plugins" to jarr()) }
        st.findPlugins("zzz")
        eventually("empty") { st.picture.value.plugins!!.empty != null }
        assertTrue(st.picture.value.plugins!!.found.isEmpty())
        // Refused: in the computer's words; the found list isn't left from before.
        b.refuse("setup.find_plugins") { jobj("cause" to jstr("busy"), "says" to jstr("The marketplaces are being read."), "retry" to jstr("later")) }
        st.findPlugins("lint")
        eventually("refused") { st.picture.value.plugins!!.press is Press.Refused }
        assertEquals("The marketplaces are being read.", (st.picture.value.plugins!!.press as Press.Refused).says)
        // Too old: the computer needs updating; nothing more can be searched.
        b.refuse("setup.find_plugins") { jobj("cause" to jstr("server_too_old"), "says" to jstr(""), "retry" to jstr("no")) }
        st.findPlugins("lint")
        // (While on its way it can't be pressed either: wait for the reason, not only for "can't".)
        eventually("old") { st.picture.value.plugins!!.why != null }
        assertFalse(st.picture.value.plugins!!.can)
        assertEquals(WordsCommon.needsUpdating(st.picture.value.serverName), st.picture.value.plugins!!.why)
        st.findPlugins("lint")
        never("sent to a computer too old") { b.requestsOf("setup.find_plugins").size > 4 }
        // Offline: nothing is sent, and it says why.
        val st2 = b.m.setup(b.key, AgentKind.ClaudeCode)
        eventually("read") { st2.picture.value.rows.isNotEmpty() }
        b.g.refuse(); b.live.drop()
        eventually("offline") { st2.picture.value.plugins?.can == false }
        val n = b.requestsOf("setup.find_plugins").size
        st2.findPlugins("lint")
        never("sent") { b.requestsOf("setup.find_plugins").size > n }
        assertFalse(st2.picture.value.plugins!!.why.isNullOrBlank())
    }
}
