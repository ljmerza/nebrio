package nebrio.phone

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Looper
import android.service.notification.StatusBarNotification
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import nebrio.app.AppConfig
import nebrio.home.WelcomePicture
import nebrio.home.WordsPairing
import nebrio.model.device.LastScreen
import nebrio.phone.uitest.createEmptyComposeRule
import nebrio.platform.SystemClock
import nebrio.talk.WordsTalkFrame
import nebrio.together.Host
import nebrio.together.obj
import nebrio.together.play
import nebrio.together.say
import nebrio.together.turn
import nebrio.testing.eventually
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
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
 * The phone's app on Robolectric (its real activity, its service, its notifications) with the real server: started and paired by the real link, one
 * session, the app put away with its service holding the line, the session's ask answered from its notification, and the end by the notice's Disconnect.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class TogetherTest {
    @get:Rule val limit = Limit(240)
    @get:Rule val ui = createEmptyComposeRule()
    private val context get() = Kit.context
    private val nm get() = context.getSystemService(NotificationManager::class.java)
    private var screen: ActivityController<PhoneActivity>? = null
    private var host: Host? = null

    @After fun end() {
        runCatching { screen?.pause()?.stop() }; runCatching { screen?.destroy() }
        Kit.end()
        host?.let { h -> val faults = if (h.running) h.faults() else emptyList(); h.close(); assertEquals(emptyList<String>(), faults) }
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()
    @Volatile private var seen: () -> String = { "" }
    private fun until(what: String, seconds: Long = 30, cond: () -> Boolean) = try {
        eventually(what, seconds) { idle(); runCatching(cond).getOrDefault(false) }
    } catch (e: Throwable) { throw AssertionError("$what: ${seen()}", e) }
    private fun shows(words: String) = ui.onAllNodes(hasText(words, substring = true), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun press(words: String) {
        ui.waitForIdle()
        val all = ui.onAllNodes(hasText(words), useUnmergedTree = true)
        all[all.fetchSemanticsNodes().size - 1].performClick()
        ui.waitForIdle()
    }
    private fun fire(pi: PendingIntent) { context.sendBroadcast(shadowOf(pi).savedIntent); idle() }
    private fun asks(): List<StatusBarNotification> = nm.activeNotifications.filter { it.id == Notifier.ItemId && it.tag.orEmpty().startsWith("ask|") }
    private fun notice(): Notification = nm.activeNotifications.single { it.id == Notifier.KeepAliveId }.notification

    @Test fun `the phone pairs by the real link, starts a session, and answers its question from the notification while its service holds the line`() {
        val h = Host().also { host = it }
        h.project("shop")
        h.play("claude", play(turn("begin", obj("until" to "away"), obj("tool" to "Bash", "input" to obj("command" to "touch one.txt", "description" to "Makes a file"), "ask" to obj(), "output" to "ok"), say("The file is there."))))
        h.start()

        Phone.reset()
        val phone = Phone(Kit.parts(SystemClock), AppConfig())
        Phone.maker = { phone }
        shadowOf(context.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(false)
        phone.parts.device.recheckLock()
        seen = { "screen ${phone.app.screen.value}; pairing ${phone.app.connections.pairing.attempt.value?.stage}; sheet ${phone.app.talk.sheet.picture.value}; notifications ${nm.activeNotifications.map { it.tag to it.notification.extras.getString(Notification.EXTRA_TITLE) }}; alerts ${phone.app.home.alerts.notifications.value}; banner ${phone.app.home.alerts.banner.value}; onScreen ${phone.parts.device.onScreen.value}; asks ${phone.app.connections.views.value.map { v -> v.picture?.sessions?.values?.map { x -> x.asks } }}; ${h.screens()}" }

        // Started cold by the link, asked, and paired on the screen.
        val link = Intent(Intent.ACTION_VIEW, Uri.parse("nebrio://join#" + h.link().substringAfter("#")))
        val s = Robolectric.buildActivity(PhoneActivity::class.java, link).also { screen = it }
        ReflectionHelpers.setField(s.get(), "mReferrer", null)
        s.create().start().postCreate(null).resume().visible(); idle()
        until("asked") { shows(WordsPairing.questionTitle) }
        until("Pair armed") { (phone.app.home.welcome.picture.value.showing as? WelcomePicture.Showing.Question)?.canAgree == true }
        press(WordsPairing.agree)
        until("paired and live") { phone.app.connections.views.value.singleOrNull()?.let { it.name == "attic-box" && it.live } == true }
        phone.app.home.welcome.close()
        val key = phone.app.connections.views.value.single().record.key

        // One session, started on the screen.
        phone.app.talk.newSessions.begin(key, "${h.projects}/shop", "begin", emptyList())
        until("a start that can be pressed") { phone.app.talk.sheet.picture.value?.start?.can == true && shows(WordsTalkFrame.start) }
        press(WordsTalkFrame.start)
        until("on the session", 60) { phone.app.screen.value is LastScreen.Screen.Session && shows("begin") }

        // The app is put away; its service stands in the foreground with the core's notice.
        s.pause().stop(); idle()
        until("away") { !phone.app.inFront.value }
        until("the service asked for") { phone.keepAlive.running }
        val started = generateSequence { shadowOf(context).nextStartedService }.first { it.component?.className == KeepAliveService::class.java.name }
        val service = Robolectric.buildService(KeepAliveService::class.java, started).create().startCommand(0, 1).get()
        assertEquals(Notifier.KeepAliveId, shadowOf(service).lastForegroundNotificationId)

        // The agent asks: it is told by a notification, and Allow there reaches the agent.
        h.open("away")
        until("the ask told") { asks().singleOrNull()?.notification?.actions?.any { it.title.toString() == "Approve" } == true }
        assertTrue(asks().single().notification.extras.toString(), asks().single().notification.extras.getCharSequence(Notification.EXTRA_TEXT).toString().contains("touch one.txt"))
        until("the notice says so") { notice().extras.getString(Notification.EXTRA_TITLE) == phone.app.home.alerts.keepAlive.value!!.says }
        fire(asks().single().notification.actions.first { it.title.toString() == "Approve" }.actionIntent)
        until("taken back") { asks().isEmpty() }
        until("the agent went on") { h.screens().any { it.contains("The file is there.") } }
        until("finished told") { nm.activeNotifications.any { it.id == Notifier.ItemId && it.notification.extras.getCharSequence(Notification.EXTRA_TEXT).toString().contains("The file is there.") } }

        // Back in the app: the conversation as it went.
        s.restart().resume(); idle()
        until("the answer on the screen") { shows("The file is there.") && shows("Approved") }

        // The end: Disconnect in the notice; the service goes, the session stays at the computer.
        s.pause().stop(); idle()
        until("away again") { !phone.app.inFront.value }
        fire(notice().actions.last().actionIntent)
        until("the service gone") { !phone.keepAlive.running && phone.app.home.alerts.keepAlive.value == null }
        until("disconnected") { phone.app.connections.views.value.none { it.live } }
        assertTrue(h.screens().any { it.contains("The file is there.") })
    }
}
