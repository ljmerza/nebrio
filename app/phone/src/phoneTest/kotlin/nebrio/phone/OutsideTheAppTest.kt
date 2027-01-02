package nebrio.phone

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonObject
import nebrio.platform.Microphone
import nebrio.speaking.WordsSpeaking
import nebrio.testing.*
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** What a notification, the lasting notice and the widget show and take, and what holding Send does, where the phone itself decides what is possible. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class OutsideTheAppTest {
    @get:Rule val limit = Limit()
    private val context get() = Kit.context
    private val nm get() = context.getSystemService(NotificationManager::class.java)
    private val book = SessionId("6b1f0e2a-choirbook")
    private lateinit var phone: Phone
    private lateinit var p: Paired
    @After fun end() { p.close(); Kit.end() }

    private fun start(locked: Boolean = false) { phone = Kit.phone(); p = Paired(phone); lock(locked) }
    private val clock get() = phone.parts.clock as nebrio.platform.VirtualClock
    private fun idle() = shadowOf(Looper.getMainLooper()).idle()
    private fun lock(locked: Boolean) { shadowOf(context.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(locked); phone.parts.device.recheckLock() }
    private fun fire(pi: PendingIntent) { context.sendBroadcast(shadowOf(pi).savedIntent); idle() }
    private fun shown(what: (Notification) -> Boolean): Notification? = nm.activeNotifications.filter { it.id == Notifier.ItemId }.map { it.notification }.firstOrNull(what)
    private fun Notification.names() = actions?.map { it.title.toString() }.orEmpty()
    private fun Notification.action(name: String) = actions.single { it.title.toString() == name }
    /** Every word Android was given with it, for the person, the lock screen and a screen reader. */
    private fun Notification.words(): String = (extras.keySet().mapNotNull { @Suppress("DEPRECATION") extras.get(it)?.toString() } + tickerText?.toString().orEmpty() + (publicVersion?.words() ?: "")).joinToString("\n")
    private fun session(sample: String, edit: (JsonObject) -> Unit = {}) = p.server.change(sample) { it["seq"] = null; edit(it.o("session")) }

    // ---- Work that wants out

    private fun outside(): Notification {
        session("session_changed~outside-docker")
        eventually("told") { shown { "Deny" in it.names() } != null }
        return shown { "Deny" in it.names() }!!
    }

    @Test fun `TS-126 what wants to run outside an isolated session can be refused or opened, and nothing there allows it`() {
        start(); val n = outside()
        assertEquals(listOf("Deny", "Open"), n.names())
        assertTrue("Open is the app's screen, where the whole is read", shadowOf(n.action("Open").actionIntent).isActivity)
        fire(n.action("Deny").actionIntent)
        eventually("refused") { p.requests("ask.answer").size == 1 }
        p.requests("ask.answer").single().let { a -> assertEquals("refuse", a.o("reply").s("kind")); assertEquals("notification", a.s("via")) }
    }

    @Test fun `TS-126 a press that says to allow it, however it came, sends nothing`() {
        start(); outside()
        val item = phone.app.home.alerts.notifications.value.first { it.openButton != null }
        context.sendBroadcast(AnswerReceiver.answer(context, item.opens, item.id, nebrio.home.Press.Allow)); idle()
        never("allowed") { p.requests("ask.answer").isNotEmpty() }
    }

    @Test fun `TS-126 a locked phone offers only to refuse it`() {
        start(locked = true); assertEquals(listOf("Deny"), outside().names())
    }

    // ---- The question that was shown, and no other

    @Test fun `NS-13 a press on a notification whose question is gone answers nothing`() {
        start(); p.ask()
        eventually("told") { shown { "Approve" in it.names() } != null }
        val allow = shown { "Approve" in it.names() }!!.action("Approve").actionIntent
        p.settle()
        eventually("taken back") { shown { "Approve" in it.names() } == null }
        fire(allow)
        never("sent") { p.requests("ask.answer").isNotEmpty() }
    }

    private fun finished(): Notification {
        eventually("heard") { phone.app.home.alerts.notifications.value.any { it.id.startsWith("wait|") } }
        val spokes = Household.session("spokes").also { it["lastReadableAt"] = jnum(FixtureNow + 1000); it["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")) }
        p.server.change(jobj("type" to jstr("session_changed"), "session" to spokes))
        eventually("completed") { phone.app.home.inputs.value.view(p.key)?.picture?.sessions?.values?.first { it.id.value.endsWith("spokes") }?.state is nebrio.model.sessions.SessionState.Resting }
        // The quiet moment before it is told passes in small steps, so that the line doesn't seem dead meanwhile.
        eventually("told", 40) { shown { "Reply" in it.names() } != null || run { clock.advanceBy(500); Thread.sleep(200); false } }
        return shown { "Reply" in it.names() }!!
    }

    @Test fun `NS-13 a reply to an agent that has said more since comes back to its box, and is said`() {
        start(); val n = finished()
        val no = Fixtures.obj("message.send.answer~moved-on").o("refused")
        p.server.policy = { if (it.s("type") == "message.send") FakeServer.Policy.Refuse(no) else FakeServer.Policy.Answer }
        val reply = n.action("Reply")
        val i = Intent(shadowOf(reply.actionIntent).savedIntent)
        android.app.RemoteInput.addResultsToIntent(reply.remoteInputs, i, android.os.Bundle().apply { putCharSequence(reply.remoteInputs.single().resultKey, "Then ship it") })
        context.sendBroadcast(i); idle()
        eventually("back in the box") { phone.app.connections.server(p.key)!!.outbox.returned.value.any { it.text == "Then ship it" } }
        eventually("said on it") { shown { no.s("says")!! in it.words() } != null }
        assertEquals("never tried again", 1, p.server.requests.count { it.s("type") == "message.send" })
    }

    // ---- What is waited for

    private fun texts(v: View): List<String> = when (v) {
        is TextView -> if (v.visibility == View.VISIBLE) listOf(v.text.toString()) else emptyList()
        is ViewGroup -> if (v.visibility != View.VISIBLE) emptyList() else (0 until v.childCount).flatMap { texts(v.getChildAt(it)) }
        else -> emptyList()
    }

    @Test fun `TS-141 what a script calls its work stands nowhere outside the app, and all places say the one sentence`() {
        val look = "Nothing needs input. Tap to allow."
        // This one session and an account that can work: whatever needs the person would be said first.
        phone = Kit.phone(); p = Paired(phone) { s -> s.a("sessions").items.removeIf { (it as JsonObject).s("id") != book.value }; (s.a("agents").items.first() as JsonObject)["account"] = jobj("state" to jstr("fine"), "via" to jstr("plan")) }; lock(false)
        val widgets = AppWidgetManager.getInstance(context)
        val id = shadowOf(widgets).createWidget(WidgetProvider::class.java, R.layout.widget)
        session("session_changed~waits-for-several") { s ->
            val a = s.o("awaited"); a["alsoRuns"] = jarr(); a["name"] = jstr(look); a["counted"] = jarr(jobj("kind" to jstr("announced"), "count" to jnum(1), "name" to jstr(look)))
        }
        val says = "Waits for 1 piece of work"
        eventually("the lasting notice") { says in phone.app.home.alerts.keepAlive.value?.says.orEmpty() }
        val service = org.robolectric.Robolectric.buildService(KeepAliveService::class.java).create().startCommand(0, 1).get()
        val notice = shadowOf(service).lastForegroundNotification
        assertTrue(notice.words(), says in notice.words())
        eventually("the widget") { texts(shadowOf(widgets).getViewFor(id)).any { says in it } }
        val everywhere = texts(shadowOf(widgets).getViewFor(id)) + shadowOf(widgets).getViewFor(id).contentDescription + notice.words() + nm.activeNotifications.map { it.notification.words() }
        assertEquals(emptyList<String>(), everywhere.map { it.toString() }.filter { look in it })
    }

    // ---- Holding Send

    @Test fun `TS-122 holding Send where the microphone is forbidden says so, and sends and changes nothing`() {
        phone = Kit.phone(); p = Paired(phone) { everything()(it); it.o("speech")["languages"] = jarr() }; lock(false)
        shadowOf(context.packageManager).setSystemFeature(android.content.pm.PackageManager.FEATURE_MICROPHONE, true)
        phone.parts.own.write("microphone.json", """{"asked":true}""".toByteArray())
        shadowOf(context).denyPermissions(android.Manifest.permission.RECORD_AUDIO)
        phone.parts.microphone.recheck()
        assertEquals(Microphone.State.Refused, phone.parts.microphone.state.value)
        phone.app.home.store.update { it.copy(speech = nebrio.model.device.SpeechPrefs(nebrio.model.speech.SpeechChoice.SessionServer, nebrio.model.device.HoldSend.SPEAK)) }
        val box = phone.app.session(p.key, book).box
        box.type("Please"); box.hold()
        fun picture() = phone.app.session(p.key, book).picture.value.box
        eventually("said") { picture().speaking?.says == WordsSpeaking.microphoneRefused }
        assertEquals("Please", picture().text)
        never("sent or listening") { p.requests("message.send").isNotEmpty() || p.requests("speech.pass").isNotEmpty() }
        // An empty box says it too, also where holding is set to sending later: there is nothing that could go later.
        phone.app.home.store.update { it.copy(speech = it.speech.copy(holdSend = nebrio.model.device.HoldSend.SEND_LATER)) }
        box.type(""); box.pressedEmpty(); eventually("empty, and pressed") { picture().text.isEmpty() && picture().speaking?.says == WordsSpeaking.pressedEmpty }
        box.hold(); eventually("said again") { picture().speaking?.says == WordsSpeaking.microphoneRefused }; assertFalse(picture().laterChoices)
        never("listening") { p.requests("speech.pass").isNotEmpty() }
        assertTrue(phone.app.connections.server(p.key)!!.outbox.messages.value.isEmpty())
    }
}
