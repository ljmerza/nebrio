package nebrio.screens.manage

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import atlas.FontChoice
import kotlin.test.Test
import kotlin.test.assertTrue
import nebrio.model.device.LastScreen
import nebrio.screens.Room
import nebrio.testing.s
import org.junit.After

/**
 * Writes `gallery/manage/<page>.png` for every page (at the phone's width; long pages
 * drawn tall so the whole page shows), plus a few states and the two side-by-side widths.
 */
class GalleryTest {
    /** They make pictures to look at and hardly judge them: only when asked for. */
    @org.junit.Before fun asked() = org.junit.Assume.assumeTrue("pictures only with NEBRIO_EVERY_SIZE=1", nebrio.screens.uitest.everySize)

    private val benches = ArrayList<Bench>()
    @After fun close() { benches.forEach { it.close() } }

    private val tall = setOf("setup", "setup-settings", "setup-rules", "setup-env", "setup-tool-servers", "setup-plugins", "agents-claude",
        "usage", "providers", "provider-new", "provider-change", "report", "settings", "file-markdown", "server")

    /** Draws the pane opened at [place], waiting for the core's pictures to arrive. */
    private fun shoot(b: Bench, name: String, place: Place, width: Int = 360, height: Int = if (name in tall) 1800 else 800,
                      font: FontChoice = FontChoice.Jakarta, scale: Float = 1f, before: (ManageHost) -> Unit = {}) {
        nebrio.screens.Hosts.last = null
        var opened = 0L
        val f = gallery(name, width, height, ready = {
            val h = nebrio.screens.Hosts.last?.takeIf { nebrio.screens.Hosts.lastApp === b.app } ?: return@gallery false
            if (opened == 0L) { before(h); h.go(place); opened = System.currentTimeMillis() }
            System.currentTimeMillis() - opened > 2500
        }) { Pane(b, font, scale) }
        assertTrue(f.length() > 1000, "$name drawn")
    }

    @Composable
    private fun Pane(b: Bench, font: FontChoice, scale: Float) {
        Themed(font, scale) { Box(Modifier.fillMaxSize()) { nebrio.screens.ManagePane(b.app, b.where, LastScreen.Screen.Settings, Modifier.fillMaxSize()) } }
    }

    @Test fun everyPage() {
        val b = Bench().stock().also { benches += it }
        for ((name, place) in b.places()) shoot(b, name, place)
    }

    @Test fun aPageAtAComputer() {
        val b = Bench(room = Room.SideBySide, desktop = true).stock().also { benches += it }
        b.w.parts.outside.run { hasBrowser = true; browserBegins = nebrio.platform.PageInBrowser.State.Open }
        shoot(b, "web-computer-1100", Place.Web(b.key, nebrio.model.wire.OpenWeb.Target.Folder("$Choirbook/site")), width = 1100, height = 760)
        assertTrue(b.w.parts.outside.inBrowser.single().state.value == nebrio.platform.PageInBrowser.State.Open)
    }

    @Test fun states() {
        // Choosing how to sign in (no sign-in running).
        val c = Bench(edit = { it.members["signIn"] = nebrio.testing.jnull }).stock().also { benches += it }
        shoot(c, "sign-in-choose", Place.SigningIn(c.key))
        // Text at 200% in the narrowest width; and the settings in the two other fonts of words.
        val b = Bench().stock().also { benches += it }
        shoot(b, "agents-320-200pc", Place.Agents(b.key, nebrio.model.common.AgentKind.ClaudeCode), width = 320, scale = 2f)
        for (f in listOf(FontChoice.Atkinson, FontChoice.Noto)) shoot(b, "settings-${f.name.lowercase()}", Place.Settings, height = 1400, font = f)
        // The server gone before the folder was read: it says so.
        val o = Bench().stock().also { benches += it }
        shoot(o, "folder-offline", Place.Folder(o.key, Choirbook, null), before = { o.goAway() })
    }

    @Test fun answers() {
        // A folder with nothing in it, and one still being read (its answer held back).
        val e = Bench().stock().also { benches += it }
        e.answer("files.list") { e.ok("files.list.answer").also { it.members["entries"] = nebrio.testing.jarr() } }
        shoot(e, "folder-empty", Place.Folder(e.key, Choirbook, null))
        val w = Bench().stock().also { benches += it }
        w.answer("files.list") { Thread.sleep(6_000); w.ok("files.list.answer") }
        shoot(w, "folder-waiting", Place.Folder(w.key, Choirbook, null))
        // A file that can't be shown, and the server's reasons for keeping one closed.
        val f = Bench().stock().also { benches += it }
        f.answer("files.open") { req -> if (req.s("path")!!.endsWith(".iso")) f.ok("files.open.answer~cannot-show") else null }
        f.refuse("files.open") { req ->
            val p = req.s("path")!!
            when {
                p.endsWith("old.png") -> f.refused("files.open.answer~not-kept")
                p.startsWith("/etc") -> f.refused("files.open.answer~out-of-reach")
                p.contains("Documents") -> f.refused("files.open.answer~mac-switch-off")
                else -> null
            }
        }
        shoot(f, "file-cant-show", Place.File(f.key, "$Choirbook/disk.iso"))
        shoot(f, "file-expired", Place.File(f.key, "$Choirbook/old.png"))
        shoot(f, "file-outside", Place.File(f.key, "/etc/hosts"))
        // A folder beside the projects: the question at the first look.
        f.refuse("files.list") { f.refused("files.list.answer~ask-first") }
        f.refuse("folders.allow") { f.refused("folders.allow.answer~needs-confirmation") }
        shoot(f, "folder-asks", Place.Folder(f.key, "/home/priya/songs", null))
        shoot(f, "file-privacy", Place.File(f.key, "/Users/priya/Documents/notes.txt"))
    }

    @Test fun nextToEachOther() {
        val b = Bench(room = Room.SideBySide, desktop = true).stock().also { benches += it }
        shoot(b, "side-1100-folder-file", Place.File(b.key, "$Choirbook/README.md"), width = 1100, height = 760,
            before = { h -> h.go(Place.Folder(b.key, Choirbook, null)) })
        shoot(b, "side-1600-accounts-setup", Place.Setup(b.key, nebrio.model.common.AgentKind.ClaudeCode), width = 1600, height = 900,
            before = { h -> h.go(Place.Agents(b.key, nebrio.model.common.AgentKind.ClaudeCode)) })
    }
}
