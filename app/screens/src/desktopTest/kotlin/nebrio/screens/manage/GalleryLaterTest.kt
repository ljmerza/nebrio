package nebrio.screens.manage

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import atlas.FontChoice
import kotlin.test.Test
import kotlin.test.assertTrue
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.screens.Room
import org.junit.After

/** The pictures of the second and third part's pages: `gallery/manage/<page>.png`, as [GalleryTest]'s are. */
class GalleryLaterTest {
    /** They make pictures to look at and hardly judge them: only when asked for. */
    @org.junit.Before fun asked() = org.junit.Assume.assumeTrue("pictures only with NEBRIO_EVERY_SIZE=1", nebrio.screens.uitest.everySize)

    private val benches = ArrayList<Bench>()
    @After fun close() { benches.forEach { it.close() } }

    private val tall = setOf("sealed", "later-tool-servers", "later-plugins", "later-skills", "tool-server", "speaking", "presets", "preset-change", "list-change", "kept", "later-agents", "later-settings", "whats-new", "tool-add", "preset-new")

    private fun shoot(b: Bench, name: String, place: Place, width: Int = 360, height: Int = if (name in tall) 1800 else 800, font: FontChoice = FontChoice.Jakarta, scale: Float = 1f, before: (ManageHost) -> Unit = {}) {
        nebrio.screens.Hosts.last = null
        var opened = 0L
        val f = gallery(name, width, height, ready = {
            val h = nebrio.screens.Hosts.last?.takeIf { nebrio.screens.Hosts.lastApp === b.app } ?: return@gallery false
            if (opened == 0L) { before(h); h.go(place); opened = System.currentTimeMillis() }
            System.currentTimeMillis() - opened > 1800
        }) { Themed(font, scale) { Box(Modifier.fillMaxSize()) { nebrio.screens.ManagePane(b.app, b.where, LastScreen.Screen.Settings, Modifier.fillMaxSize()) } } }
        assertTrue(f.length() > 1000, "$name drawn")
    }

    @Test fun everyLaterPage() {
        val b = thirdBench().told().also { benches += it }
        for ((name, place) in b.laterPlaces()) shoot(b, name, place)
    }

    /** An agent's accounts, at every step of a sign-in and for every reason why not. */
    @Test fun accounts() {
        val claude = nebrio.model.common.AgentKind.ClaudeCode; val codex = nebrio.model.common.AgentKind.Codex
        val b = thirdBench().told().also { benches += it }
        shoot(b, "accounts-page", Place.Accounts(b.key, claude), height = 1500)
        shoot(b, "accounts-codex", Place.Accounts(b.key, codex))
        shoot(b, "accounts-page-320-200pc", Place.Accounts(b.key, claude), 320, 2400, scale = 2f)
        for (f in listOf("sign-in-begun", "in-its-terminal", "checking", "sign-in-timed-out", "not-allowed", "sign-in-failed", "not-known", "unknown-words", "isolated-signing-in")) {
            b.live.event(b.fx("accounts_changed~$f")); Thread.sleep(300)
            shoot(b, "accounts-$f", Place.Accounts(b.key, claude), height = 1500)
        }
        b.live.event(b.fx("accounts_changed~not-installed")); Thread.sleep(300); shoot(b, "accounts-not-installed", Place.Accounts(b.key, codex))
        val g = thirdBench().told().also { benches += it }
        shoot(g, "accounts-offline", Place.Accounts(g.key, claude), height = 1500) { it.go(Place.Accounts(g.key, claude)); Thread.sleep(800); g.goAway(); Thread.sleep(600) }
    }

    @Test fun wideAndLarge() {
        val b = thirdBench(room = Room.SideBySide, desktop = true).told().also { benches += it }
        shoot(b, "side-1600-sealed-presets", Place.Presets(b.key), 1600, 900) { it.go(Place.Sealed(b.key)) }
        shoot(b, "side-1100-settings-speaking", Place.Speaking, 1100, 760)
        shoot(b, "side-1600-tools", Place.ToolServer(b.key, nebrio.model.common.AgentKind.ClaudeCode, "linear"), 1600, 900) { it.go(Place.Setup(b.key, nebrio.model.common.AgentKind.ClaudeCode, nebrio.manage.SetupRow.Section.ToolServers)) }
        val n = thirdBench().told().also { benches += it }
        shoot(n, "sealed-320-200pc", Place.Sealed(n.key), 320, 2400, scale = 2f)
    }

    @Test fun beforeTheServerHasSaid() {
        val b = Bench(name = "heron", edit = { snap -> later()(snap); for (part in listOf("speech", "isolatedChoices")) snap.members.remove(part) }).stock().also { benches += it }
        shoot(b, "server-speech-not-said", Place.ServerSpeech(b.key))
        shoot(b, "presets-not-said", Place.Presets(b.key))
        // A server that offers little of it.
        val o = Bench().stock().also { benches += it }
        shoot(o, "on-server-little", Place.OnServer(o.key))
        // Gone away: what was read stays, said to be old, and nothing can be pressed.
        val g = thirdBench().told().also { benches += it }
        shoot(g, "sealed-offline", Place.Sealed(g.key), height = 1800) { it.go(Place.Sealed(g.key)); Thread.sleep(800); g.goAway(); Thread.sleep(600) }
    }

    @Test fun moreStates() {
        val claude = nebrio.model.common.AgentKind.ClaudeCode
        val b = thirdBench().told().also { benches += it }
        // What isolated sessions need: being made, couldn't be made, and a program too old for it.
        b.live.event(b.fx("sealed_status_changed"))
        shoot(b, "sealed-building", Place.Sealed(b.key), height = 1800)
        for ((fixture, name) in listOf("sealed.status.answer~failed" to "sealed-failed", "sealed.status.answer~too-old" to "sealed-too-old")) {
            b.live.event(b.fx("sealed_status_changed") { it.members["status"] = b.fx(fixture).members["ok"]!! })
            shoot(b, name, Place.Sealed(b.key), height = 1800)
        }
        for (state in listOf("can-fetch", "fetching", "failed-disk-full", "cannot")) {
            b.live.event(b.fx("speech_changed~$state")); Thread.sleep(300)
            shoot(b, "server-speech-$state", Place.ServerSpeech(b.key))
        }
        // Agents have no internet: presets and lists aren't theirs. Nothing kept, nothing told.
        val n = thirdBench(settings = { it.members["agentsNoInternet"] = nebrio.testing.jbool(true) }).told(choices = "isolated_choices_changed~as-it-begins").also { benches += it }
        n.answer("sealed.kept.read") { n.ok("sealed.kept.read.answer~none") }
        n.answer("release.notes") { n.fx("release.notes.answer~unavailable").members["ok"] as? JsonObject }
        n.answer("toolserver.details") { n.ok("toolserver.details.answer~not-known") }
        shoot(n, "presets-as-it-begins", Place.Presets(n.key), height = 1800)
        shoot(n, "kept-none", Place.Kept(n.key))
        shoot(n, "whats-new-unavailable", Place.WhatsNew(n.key, false))
        shoot(n, "tool-server-not-known", Place.ToolServer(n.key, claude, "linear"))
        // Names as long as they go, somebody else's among them, at the narrowest.
        val long = "A name that is forty characters long 1234"
        val l = thirdBench(name = "the-computer-under-the-stairs-in-the-old-choirbook-house.example").told().also { benches += it }
        l.live.event(l.fx("isolated_choices_changed") { e -> ((e.members["choices"] as JsonObject).members["presets"] as JsonArray).items.forEach { (it as JsonObject).members["name"] = nebrio.testing.jstr(long.replace(" ", "_").take(40)) } })
        shoot(l, "long-presets-320", Place.Presets(l.key), 320, 1800)
        shoot(l, "long-settings-320", Place.OnServer(l.key), 320, 800)
    }

}
