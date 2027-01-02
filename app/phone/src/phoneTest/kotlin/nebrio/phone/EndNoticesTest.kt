package nebrio.phone

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.os.Looper
import android.service.notification.StatusBarNotification
import nebrio.model.wire.JsonObject
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.jarr
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowNotificationManager

/** The word before an isolated session's end on the phone, over the real App and a made-up server (T-8.1, T-12.3, TS-68, TS-69). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class EndNoticesTest {
    @get:Rule val limit = Limit()
    private val context get() = Kit.context
    private val nm get() = context.getSystemService(NotificationManager::class.java)
    private lateinit var phone: Phone
    private lateinit var p: Paired
    @After fun end() { p.close(); Kit.end() }

    private fun shown(): StatusBarNotification? = nm.activeNotifications.firstOrNull { it.id == Notifier.ItemId && it.tag.startsWith("end|") }
    private fun title(n: Notification) = n.extras.getString(Notification.EXTRA_TITLE)
    private fun lock(locked: Boolean) {
        shadowOf(context.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(locked)
        phone.parts.device.recheckLock()
    }
    private fun fire(pi: PendingIntent) { context.sendBroadcast(shadowOf(pi).savedIntent); shadowOf(Looper.getMainLooper()).idle() }

    /** A session of the server's told that it ends in nine minutes, with [more] minutes that can still be given. */
    private fun told(more: Long = 210, locked: Boolean = false) {
        phone = Kit.phone(); p = Paired(phone); lock(locked)
        val before = p.server.snapshotEdit
        p.server.snapshotEdit = { s ->
            before(s)
            for (f in listOf("sealed", "sealed_many", "isolated_choices")) s.o("server").a("features").items.add(jstr(f))
            val spokes = s.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith("spokes") }
            spokes["sealed"] = jobj("network" to jstr("internet_only"), "setAside" to jarr(), "endsAt" to jnum(FixtureNow + 9 * 60_000), "endToldAt" to jnum(FixtureNow), "moreMinutes" to jnum(more))
        }
        val l = p.server.awaitLive(); l.event(p.server.snapshot(l.device.deviceId))
        eventually("posted") { shown() != null }
    }
    private fun requests() = p.server.requests.filter { it.s("type") == "sealed.more_time" }

    private fun text(n: Notification) = n.extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()

    /** Every notification posted, in order: a silent one may follow the one that was heard before a test looks. */
    @Implements(NotificationManager::class)
    class Posts : ShadowNotificationManager() {
        @Implementation override fun notify(tag: String?, id: Int, notification: Notification) {
            if (tag?.startsWith("end|") == true) all += notification
            super.notify(tag, id, notification)
        }
        companion object { val all = java.util.concurrent.CopyOnWriteArrayList<Notification>() }
    }

    @Config(sdk = [35], shadows = [Posts::class])
    @Test fun `it is heard once, says when, and its button gives time once, for the end that was shown`() {
        Posts.all.clear()
        told()
        // Posted again before anyone looks, as the core does when it has written down that it was said.
        phone.notifier.again()
        val n = shown()!!.notification
        assertTrue(title(n)!!.contains("Night rides")); assertEquals(Notifier.ChannelNews, n.channelId)
        assertEquals("Something new on attic-box", title(n.publicVersion))
        assertTrue(text(n), text(n).startsWith("Ends in 9 min"))
        val more = n.actions.single()
        assertEquals("15 more minutes", more.title); assertTrue(more.isAuthenticationRequired)
        val held = p.server.holdBack { it.s("type") == "sealed.more_time" }
        fire(more.actionIntent); fire(more.actionIntent)
        eventually("on its way") { held.count == 1 }
        eventually("said, without the button, silently") { shown()!!.notification.let { it.actions == null && it.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0 } }
        assertEquals(1, requests().size)
        assertEquals("notification", requests().single().s("via"))
        assertEquals(FixtureNow + 9 * 60_000, (requests().single().members["endsAt"] as nebrio.model.wire.JsonNumber).toLongExactOrNull())
        held.let()
        eventually("given, and said") { text(shown()!!.notification).contains("Now it ends at") }
        assertNull(shown()!!.notification.actions)
        assertEquals("heard first, and never again", listOf(0), Posts.all.indices.filter { Posts.all[it].flags and Notification.FLAG_ONLY_ALERT_ONCE == 0 })
    }

    @Test fun `TS-69 a locked phone shows only that there is news, and gives no time`() {
        told()
        val more = shown()!!.notification.actions.single().actionIntent
        lock(true)
        eventually("only news") { title(shown()!!.notification) == "Something new on attic-box" }
        assertEquals("", text(shown()!!.notification)); assertNull(shown()!!.notification.actions)
        // One that was still on the screen as the phone was locked.
        fire(more)
        never("sent while locked") { requests().isNotEmpty() }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(nebrio.home.WordsAlerts.unlockFirst(desktop = false), org.robolectric.shadows.ShadowToast.getTextOfLatestToast())
        lock(false)
        eventually("in full") { title(shown()!!.notification)!!.contains("Night rides") }
    }

    @Test fun `what the server refuses is said in it, and there is no button where there is no time to give`() {
        told(more = 5)
        assertEquals("5 more minutes", shown()!!.notification.actions.single().title)
        val no = Fixtures.obj("sealed.more_time.answer~no-more").members["refused"] as JsonObject
        p.server.policy = { if (it.s("type") == "sealed.more_time") FakeServer.Policy.Refuse(no) else FakeServer.Policy.Answer }
        fire(shown()!!.notification.actions.single().actionIntent)
        eventually("said") { text(shown()!!.notification).contains("It has had 240 minutes") }
        assertNull(shown()!!.notification.actions)
    }

    @Test fun `put away just as a change posts it again, it goes all the same`() {
        told()
        val n = shown()!!
        nm.cancel(n.tag, Notifier.ItemId)
        // The change comes before the app hears of the swipe.
        phone.notifier.again(); assertTrue(shown() != null)
        fire(n.notification.deleteIntent)
        eventually("gone") { shown() == null }
        never("back") { shown() != null }
    }

    @Test fun `put away it doesn't come back, and a made-up press does nothing`() {
        told()
        context.sendBroadcast(AnswerReceiver.moreTime(context, "a-000000000000000000", "end|x|y")); shadowOf(Looper.getMainLooper()).idle()
        val n = shown()!!
        nm.cancel(n.tag, Notifier.ItemId); fire(n.notification.deleteIntent)
        eventually("gone") { shown() == null }
        val l = p.server.awaitLive(); l.event(p.server.snapshot(l.device.deviceId))
        never("back") { shown() != null }
        assertTrue(requests().isEmpty())
    }
}
