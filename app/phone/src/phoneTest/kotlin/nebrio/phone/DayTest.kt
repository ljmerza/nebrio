package nebrio.phone

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Looper
import android.service.notification.StatusBarNotification
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import nebrio.phone.uitest.createEmptyComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import nebrio.app.AppConfig
import nebrio.home.WelcomePicture
import nebrio.home.WordsPairing
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingAttempt
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.platform.VirtualClock
import nebrio.screens.talk.BoxTags
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s
import nebrio.testing.set
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers

/**
 * The phone app as a person meets it, on Robolectric with its real activity, its notifications and the drawn
 * screens pressed: started cold, paired by a link from the browser, a second computer by its link too, a day's work (a
 * question answered from its notification, a message typed and sent, a question answered at the computer and taken
 * back), the phone asleep and locked while a question comes, a computer gone and back, the app put away and the
 * connection put down, the process ended by Android, and the app started again in the same place with both computers.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class DayTest {
    @get:Rule val limit = Limit(240)
    @get:Rule val ui = createEmptyComposeRule()
    private val context get() = Kit.context
    private val nm get() = context.getSystemService(NotificationManager::class.java)
    private val controllers = mutableListOf<ActivityController<PhoneActivity>>()
    /** The phone's clock, the same across the process ending (the made-up servers keep its time). */
    private val time = VirtualClock(FixtureNow)
    private val attic = FakeServer(name = "attic-box", now = time::now)
    private val vestry = FakeServer(name = "vestry-mac", serverId = "srv-2b8c44", now = time::now)
    private val ga = attic.gate().also { attic.reportedAddresses = listOf(it.address) }
    private val gb = vestry.gate().also { vestry.reportedAddresses = listOf(it.address) }

    @After fun end() {
        controllers.forEach { runCatching { it.pause().stop().destroy() } }
        listOf(ga, gb).forEach { runCatching { it.close() } }
        listOf(attic, vestry).forEach { runCatching { it.close() } }
        Kit.end()
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()
    private fun posted(tag: String): StatusBarNotification? = nm.activeNotifications.firstOrNull { it.tag == tag && it.id == Notifier.ItemId }
    private fun lock(phone: Phone, locked: Boolean) {
        shadowOf(context.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(locked)
        phone.parts.device.recheckLock()
    }
    private fun fire(pi: PendingIntent) {
        val i = shadowOf(pi).savedIntent
        if (shadowOf(pi).isBroadcast) context.sendBroadcast(i) else context.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        idle()
    }
    private fun open(i: Intent, from: String?, saved: Bundle? = null): ActivityController<PhoneActivity> {
        val c = Robolectric.buildActivity(PhoneActivity::class.java, i)
        controllers += c
        if (from != null) ReflectionHelpers.setField(c.get(), "mReferrer", from)
        c.create(saved).start().postCreate(saved).resume().visible()
        idle()
        return c
    }
    private fun main() = Intent(Intent.ACTION_MAIN).setClass(context, PhoneActivity::class.java)
    private fun linkOf(server: FakeServer, gate: nebrio.testing.Gate) =
        Intent(Intent.ACTION_VIEW, Uri.parse("nebrio://join#" + server.link(listOf(gate.address)).substringAfter("#")))
    /** Presses the last thing saying [words] (a sheet is drawn after the screen under it). */
    private fun press(words: String) {
        ui.waitForIdle()
        val all = ui.onAllNodes(hasText(words), useUnmergedTree = true)
        all[all.fetchSemanticsNodes().size - 1].performClick()
        ui.waitForIdle()
    }
    private fun shows(words: String) = ui.onAllNodes(hasText(words, substring = true), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    /** Waits on the app's own threads and the phone's main thread together. */
    private fun until(what: String, seconds: Long = 20, cond: () -> Boolean) = try {
        eventually(what, seconds) { idle(); runCatching(cond).getOrDefault(false) }
    } catch (e: Throwable) { throw AssertionError("$what: ${seen()}", e) }
    /** What there was when a wait failed. */
    @Volatile private var seen: () -> String = { "" }

    private fun FakeServer.asked(type: String) = requests.count { it.s("type") == type }
    private fun Phone.key(name: String): ServerKey = app.connections.views.value.first { it.name == name }.record.key
    private fun Phone.live(k: ServerKey) = app.connections.view(k)?.value?.live == true
    private fun session(id: String, only: String? = null) = nebrio.testing.Household.session(id)
        .also { s -> if (only != null) s.a("asks").items.removeIf { (it as JsonObject).s("id") != only } }
    private fun FakeServer.changed(s: JsonObject) = change(jobj("type" to jstr("session_changed"), "session" to s))

    /** The phone's process, as [Phone.of] hands it out, over the test's network and clock. */
    private fun process(network: InMemoryNetwork): Phone {
        Phone.reset()
        val p = Phone(Kit.parts(time, network), AppConfig())
        Phone.maker = { p }
        return Phone.of(context)
    }

    @Test fun `a day with the phone app, asleep, put away, ended by Android and started again where it was`() {
        listOf(attic, vestry).forEach { s -> s.snapshotEdit = { snap -> snap.a("sessions").items.forEach { (it as JsonObject)["asks"] = JsonArray(arrayListOf()) } } }
        val network = InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8")))
        val phone = process(network)
        lock(phone, false)
        seen = {
            val p = Phone.of(context)
            "screen ${p.app.screen.value}; pairing ${p.app.connections.pairing.attempt.value?.stage} question ${p.app.connections.pairing.question.value}; " +
                "welcome ${p.app.home.welcome.picture.value.showing}; attic ${attic.requests.map { it.s("type") }}; vestry ${vestry.requests.map { it.s("type") }}; " +
                "notifications ${nm.activeNotifications.map { it.tag }}"
        }

        // ---- Started cold: the welcome, nothing paired.
        val began = System.nanoTime()
        val screen = open(main(), null)
        until("the welcome") { phone.app.home.welcome.picture.value.showing !is WelcomePicture.Showing.Nothing && shows(WordsPairing.title) }
        println("NUMBERS the phone's screen from its start to its first words, under Robolectric: ${(System.nanoTime() - began) / 1_000_000} ms")

        // ---- Paired by a link from the browser: asked first, Pair pressed on the screen.
        screen.newIntent(linkOf(attic, ga)); idle()
        until("asked") { phone.app.connections.pairing.question.value != null && shows(WordsPairing.questionTitle) }
        // The button sleeps for a blink when the question comes up, so that no tap already on its way can pair.
        time.advanceBy(1_000)
        until("Pair armed") { (phone.app.home.welcome.picture.value.showing as? WelcomePicture.Showing.Question)?.canAgree == true }
        press(WordsPairing.agree)
        until("paired", 30) { phone.app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
        phone.app.home.welcome.close()
        val ka = phone.key("attic-box")
        // The second computer by its link as well.
        screen.newIntent(linkOf(vestry, gb)); idle()
        until("asked again") { phone.app.connections.pairing.question.value != null && shows(WordsPairing.questionTitle) }
        time.advanceBy(1_000)
        until("Pair armed again") { (phone.app.home.welcome.picture.value.showing as? WelcomePicture.Showing.Question)?.canAgree == true }
        press(WordsPairing.agree)
        until("second paired", 30) { phone.app.connections.views.value.size == 2 && phone.app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
        phone.app.home.welcome.close()
        val kb = phone.key("vestry-mac")
        until("both live", 30) { phone.live(ka) && phone.live(kb) }

        // ---- A message typed in choirbook's box and sent.
        val choirbook = SessionId("6b1f0e2a-choirbook")
        phone.app.home.nav.open(LastScreen.Screen.Session(ka, choirbook))
        until("the session") { ui.onAllNodes(hasTestTag("session:" + choirbook.value), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        ui.onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(BoxTags.field)), useUnmergedTree = true).performTextInput("Skip blank lines too")
        ui.onNode(hasTestTag(BoxTags.send)).performClick()
        until("sent", 30) { attic.asked("message.send") == 1 }

        // ---- Put away for a while (staying connected, as it is unless changed): questions come as notifications now.
        screen.pause().stop(); idle()
        until("away") { !phone.app.inFront.value }
        // ---- A question on attic-box, answered from its notification's button.
        attic.changed(session("6b1f0e2a-choirbook", only = "asked-7b"))
        val first = "ask|${ka.value}|asked-7b"
        until("posted") { posted(first)?.notification?.actions?.size == 2 }
        fire(posted(first)!!.notification.actions.first { it.title.toString() == "Approve" }.actionIntent)
        until("answered") { attic.asked("ask.answer") == 1 }
        attic.change(Fixtures.obj("ask_settled").also { it["askId"] = nebrio.testing.jstr("asked-7b"); it["settled"] = jobj("outcome" to jstr("allowed_once"), "by" to jstr("this_device"), "at" to jnum(time.now())) })
        until("taken back") { posted(first) == null }

        // ---- A question answered at the computer: its notification goes without a press.
        vestry.changed(session("e0a3f5c2-tariffs", only = "ask-8e2"))
        val plan = "ask|${kb.value}|ask-8e2"
        until("the plan's question posted") { posted(plan) != null }
        vestry.change(jobj("type" to jstr("ask_settled"), "sessionId" to jstr("e0a3f5c2-tariffs"), "askId" to jstr("ask-8e2"),
            "settled" to jobj("outcome" to jstr("allowed_once"), "by" to jstr("computer"), "at" to jnum(time.now()))))
        until("taken back when answered elsewhere") { posted(plan) == null }
        assertEquals(0, vestry.asked("ask.answer"))

        // ---- The phone asleep and locked: a question shows who needs the person only, with no buttons; unlocked, all.
        lock(phone, true)
        network.update { it.copy(asleep = true) }
        attic.changed(session("c91d4b77-ferry", only = "ask-7d0"))
        val ferry = "ask|${ka.value}|ask-7d0"
        until("posted while locked") { posted(ferry) != null }
        assertEquals("Needs input on attic-box", posted(ferry)!!.notification.extras.getString(Notification.EXTRA_TITLE))
        assertNull(posted(ferry)!!.notification.actions)
        time.advanceBy(60 * 60_000L)
        network.update { it.copy(asleep = false) }
        lock(phone, false)
        until("the full words once unlocked") { posted(ferry)?.notification?.extras?.getString(Notification.EXTRA_TITLE) != "Needs input on attic-box" }
        until("both live after the sleep", 60) { phone.live(ka) && phone.live(kb) }
        // Back in the app.
        screen.restart().resume(); idle()
        until("in front again") { phone.app.inFront.value }

        // ---- vestry-mac goes and comes back; attic-box stays.
        gb.refuse(); vestry.openLives().forEach { it.drop() }
        until("vestry-mac away", 30) { !phone.live(kb) }
        until("attic-box live", 60) { phone.live(ka) }
        // (Seen: after the hour asleep on the app's clock, attic-box's connection is found stale about here and made again.)
        gb.reopen(); phone.app.connections.retryNow(kb)
        until("vestry-mac back", 60) { phone.live(kb) }

        // ---- The last place before it is put away: the spokes on vestry-mac.
        val spokes = SessionId("77aa01c4-spokes")
        phone.app.home.nav.open(LastScreen.Screen.Session(kb, spokes))
        until("spokes") { ui.onAllNodes(hasTestTag("session:" + spokes.value), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }

        // ---- Put away, not staying connected: after a while away the connections are put down.
        phone.app.home.alerts.prefs { it.copy(holdsLine = false) }
        val saved = Bundle()
        screen.pause().saveInstanceState(saved).stop()
        until("put down while away", 30) { time.advanceBy(500); phone.app.connections.views.value.none { it.live } }
        until("the place kept") { phone.app.home.store.value.lastScreen?.screen == LastScreen.Screen.Session(kb, spokes) }

        // ---- Ended by Android: the process goes without a word; a new one starts the screen with what it saved.
        screen.destroy()
        controllers.remove(screen)
        val again = process(network)
        open(main(), null, saved)
        until("both live again", 60) { again.live(ka) && again.live(kb) }
        until("at the spokes again") { again.app.screen.value == LastScreen.Screen.Session(kb, spokes) &&
            ui.onAllNodes(hasTestTag("session:" + spokes.value), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        assertEquals("nothing sent twice", 1, attic.asked("message.send"))
        repeat(3) { System.gc(); Thread.sleep(200) }
        println("NUMBERS the phone's test after the day, Robolectric and both servers among it: ${Runtime.getRuntime().let { it.totalMemory() - it.freeMemory() } / 1_048_576} MB")
    }
}
