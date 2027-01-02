package nebrio.phone

import android.app.Notification
import android.content.Intent
import android.os.Looper
import nebrio.testing.eventually
import nebrio.testing.never
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Staying connected with the app closed, its notice, and stopping when the person says. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class KeepAliveTest {
    @get:Rule val limit = Limit()
    private val context get() = Kit.context
    private val shadowApp get() = shadowOf(context)
    private var paired: Paired? = null
    @After fun end() { paired?.close(); Kit.end() }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    @Test fun `with nothing paired it doesn't run`() {
        val phone = Kit.phone().start()
        Thread.sleep(300)
        assertNull(phone.app.home.alerts.keepAlive.value)
        assertFalse(phone.keepAlive.running)
        assertNull(shadowApp.nextStartedService)
    }

    @Test fun `paired, it runs as a foreground service showing the core's notice, and its Disconnect stops it`() {
        val phone = Kit.phone()
        paired = Paired(phone)
        // Past "Connecting…": what it says then stays while the service takes it.
        eventually("a notice") { phone.app.home.alerts.keepAlive.value?.says?.let { "need" in it && "input on attic-box" in it } == true }
        eventually("started") { phone.keepAlive.running }
        val started = shadowApp.nextStartedService
        assertEquals(KeepAliveService::class.java.name, started.component!!.className)
        // Android starts it; it goes to the foreground at once with the notice.
        val service = Robolectric.buildService(KeepAliveService::class.java, started).create().startCommand(0, 1).get()
        val shadow = shadowOf(service)
        assertEquals(Notifier.KeepAliveId, shadow.lastForegroundNotificationId)
        // The service takes each new word a moment after the core says it.
        fun notice() = context.getSystemService(android.app.NotificationManager::class.java).activeNotifications.single { it.id == Notifier.KeepAliveId }.notification
        eventually("the notice's words") { notice().extras.getString(Notification.EXTRA_TITLE) == phone.app.home.alerts.keepAlive.value!!.words }
        val n = notice()
        assertEquals(Notifier.ChannelKeepAlive, n.channelId)
        assertEquals(phone.app.home.alerts.keepAlive.value!!.words, n.extras.getString(Notification.EXTRA_TITLE))
        assertTrue("lasting", n.flags and Notification.FLAG_ONGOING_EVENT != 0)
        assertEquals("its one button", listOf(phone.app.home.alerts.keepAlive.value!!.disconnect), n.actions.map { it.title.toString() })
        assertTrue("no sound", n.sound == null && n.vibrate == null)
        // A tap opens what the line speaks of, wherever the app was left.
        val tap = shadowOf(n.contentIntent).savedIntent
        assertEquals(PhoneActivity.ActionStanding, tap.action); assertEquals("it says nothing of where to", null, tap.extras)
        phone.app.home.nav.open(nebrio.model.device.LastScreen.Screen.Settings)
        Robolectric.buildActivity(PhoneActivity::class.java, tap).use { it.create(); assertEquals(phone.app.home.alerts.keepAlive.value!!.opens, phone.app.home.nav.now.value) }
        val disconnect = n.actions.single()
        // The person disconnects: the notice goes, and so does the service.
        context.sendBroadcast(shadowOf(disconnect.actionIntent).savedIntent)
        idle()
        eventually("no notice") { phone.app.home.alerts.keepAlive.value == null }
        eventually("stopped") { !phone.keepAlive.running }
        assertEquals(KeepAliveService::class.java.name, shadowApp.nextStoppedService.component!!.className)
    }

    @Test fun `staying connected switched off stops it, and leaving the app then disconnects`() {
        val phone = Kit.phone()
        paired = Paired(phone)
        eventually("started") { phone.keepAlive.running }
        phone.app.home.alerts.prefs { it.copy(holdsLine = false) }
        eventually("stopped") { !phone.keepAlive.running }
        // The app in front, then left: after a moment the connection is put down.
        phone.parts.device.activityStarted()
        eventually("in front") { phone.app.inFront.value }
        phone.parts.device.activityStopped()
        val clock = phone.parts.clock as nebrio.platform.VirtualClock
        // Coming into view the app tries the line, and what it learns takes real time: hence many short steps.
        repeat(20) { clock.advanceBy(500); Thread.sleep(20) }
        never("put down after a glance elsewhere") { !phone.app.connections.views.value.single().live }
        eventually("disconnected") { clock.advanceBy(500); phone.app.connections.views.value.single().live.not() }
    }

    @Test fun `a phone switched on again and an app just updated both have the line back without anybody opening the app`() {
        Kit.phone()
        for (action in listOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)) {
            Kit.phone()
            context.sendBroadcast(Intent(action).setClass(context, StartAgainReceiver::class.java))
            idle()
            assertTrue(action, Phone.from(context)!!.startedApp())
        }
        // Anything else sent its way does nothing.
        val p = Kit.phone()
        context.sendBroadcast(Intent("nebrio.phone.SOMETHING").setClass(context, StartAgainReceiver::class.java))
        idle()
        assertFalse(p.startedApp())
    }

    @Test fun `started by Android with no notice to show, it stops`() {
        val phone = Kit.phone()
        val service = Robolectric.buildService(KeepAliveService::class.java).create().startCommand(0, 1).get()
        assertNotNull(shadowOf(service).lastForegroundNotification)
        assertEquals(nebrio.home.WordsAlerts.channelKeepAlive, shadowOf(service).lastForegroundNotification.extras.getString(Notification.EXTRA_TITLE))
        assertTrue(phone.startedApp())
        eventually("stopped itself", seconds = 30) { shadowOf(service).isStoppedBySelf }
    }
}
