package nebrio.phone

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Looper
import android.service.notification.StatusBarNotification
import nebrio.home.AlertButton
import nebrio.home.PhoneNotification
import nebrio.home.Press
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.never
import nebrio.testing.s
import nebrio.testing.set
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The core's notifications as Android's, over the real App and a made-up server. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class NotifierTest {
    @get:Rule val limit = Limit()
    private val context get() = Kit.context
    private val nm get() = context.getSystemService(NotificationManager::class.java)
    private var paired: Paired? = null
    @After fun end() { paired?.close(); Kit.end() }

    private fun posted(tag: String): StatusBarNotification? = nm.activeNotifications.firstOrNull { it.tag == tag && it.id == Notifier.ItemId }
    private fun idle() = shadowOf(Looper.getMainLooper()).idle()
    private fun lock(phone: Phone, locked: Boolean) {
        shadowOf(context.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(locked)
        phone.parts.device.recheckLock()
    }
    /** Sends what a PendingIntent of the app's would send, as Android would. */
    private fun fire(pi: PendingIntent) {
        val i = shadowOf(pi).savedIntent
        if (shadowOf(pi).isBroadcast) context.sendBroadcast(i) else context.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        idle()
    }

    @Test fun `the channels are made, each for what it is about`() {
        Kit.phone().start()
        val asks = nm.getNotificationChannel(Notifier.ChannelAsks)!!
        assertEquals(NotificationManager.IMPORTANCE_HIGH, asks.importance)
        assertEquals(Notification.VISIBILITY_PRIVATE, asks.lockscreenVisibility)
        assertEquals(NotificationManager.IMPORTANCE_LOW, nm.getNotificationChannel(Notifier.ChannelKeepAlive)!!.importance)
        for (c in listOf(Notifier.ChannelNews, Notifier.ChannelAccounts, Notifier.ChannelUpdates)) assertNotNull(nm.getNotificationChannel(c))
        assertEquals(Notifier.ChannelAsks, Notifier.channelOf(PhoneNotification.Kind.Ask))
        assertEquals(Notifier.ChannelNews, Notifier.channelOf(PhoneNotification.Kind.Finished))
        assertEquals(Notifier.ChannelAccounts, Notifier.channelOf(PhoneNotification.Kind.Limit))
        assertEquals(Notifier.ChannelUpdates, Notifier.channelOf(PhoneNotification.Kind.AppUpdate))
    }

    @Test fun `CS-34 NS-12 an ask is posted, answered from its button once unlocked, and taken back when settled`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        lock(phone, false)
        p.ask()
        eventually("posted") { posted(p.askNotification) != null }
        val n = posted(p.askNotification)!!.notification
        assertEquals(Notifier.ChannelAsks, n.channelId)
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        assertEquals("Needs input on attic-box", n.publicVersion.extras.getString(Notification.EXTRA_TITLE))
        assertEquals(listOf("Approve", "Deny"), n.actions.map { it.title.toString() })
        assertEquals("saying no is possible on the locked phone, saying yes isn't (NS-12)", listOf(true, false), n.actions.map { it.isAuthenticationRequired })
        assertTrue("the actions go to the app's own receiver", n.actions.all { shadowOf(it.actionIntent).isBroadcast && shadowOf(it.actionIntent).savedIntent.component!!.className == AnswerReceiver::class.java.name })
        assertTrue(n.actions.all { it.actionIntent.isImmutable })
        // Allow pressed.
        fire(n.actions[0].actionIntent)
        eventually("answer sent") { p.requests("ask.answer").size == 1 }
        p.settle()
        eventually("taken back") { posted(p.askNotification) == null }
    }

    @Test fun `VS-18 a locked phone shows only who needs the person, refuses from there, and the full one comes back unlocked`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        lock(phone, true)
        p.ask()
        eventually("posted") { posted(p.askNotification) != null }
        val n = posted(p.askNotification)!!.notification
        assertEquals("Needs input on attic-box", n.extras.getString(Notification.EXTRA_TITLE))
        for (x in listOf(n, n.publicVersion)) assertEquals("nothing that lets it act", listOf("Deny"), x.actions.map { it.title.toString() })
        assertFalse(n.actions[0].isAuthenticationRequired)
        lock(phone, false)
        eventually("full again") { posted(p.askNotification)!!.notification.actions?.size == 2 }
        assertTrue("posted again silently", posted(p.askNotification)!!.notification.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
    }

    @Test fun `CS-34 VS-5 NS-12 a press while locked sends nothing, says to unlock, and the notification stays`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        lock(phone, false)
        p.ask()
        eventually("posted") { posted(p.askNotification) != null }
        val allow = posted(p.askNotification)!!.notification.actions[0].actionIntent
        lock(phone, true)
        fire(allow)
        never("sent while locked") { p.requests("ask.answer").isNotEmpty() }
        idle()
        assertEquals(nebrio.home.WordsAlerts.unlockFirst(desktop = false), org.robolectric.shadows.ShadowToast.getTextOfLatestToast())
        assertNotNull(posted(p.askNotification))
    }

    @Test fun `NS-12 Turn down is sent from the lock screen`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        lock(phone, true)
        p.ask()
        eventually("posted") { posted(p.askNotification) != null }
        fire(posted(p.askNotification)!!.notification.actions.single().actionIntent)
        eventually("refused") { p.requests("ask.answer").size == 1 }
        assertTrue("refuse" in nebrio.model.wire.Json.write(p.requests("ask.answer").single()))
    }

    @Test fun `NS-12 NS-13 what is finished takes a reply, only unlocked, and its words go to that session once`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        lock(phone, false)
        val rested = nebrio.testing.Household.session("spokes").also { s ->
            s["lastReadableAt"] = nebrio.testing.jnum(FixtureNow + 1000)
            s["state"] = nebrio.testing.jobj("kind" to nebrio.testing.jstr("at_rest"), "outcome" to nebrio.testing.jstr("done"))
        }
        eventually("at work") { phone.app.connections.view(p.key)!!.value.picture!!.let { x -> x.sessions.values.any { it.state is nebrio.model.sessions.SessionState.Working } } }
        // The alerts have taken that picture in: they tell of what changes from it.
        eventually("heard by the alerts") { phone.app.home.alerts.notifications.value.any { it.id.startsWith("wait|") } }
        p.server.change(nebrio.testing.jobj("type" to nebrio.testing.jstr("session_changed"), "session" to rested))
        val clock = phone.parts.clock as nebrio.platform.VirtualClock
        fun done() = nm.activeNotifications.firstOrNull { x -> x.notification.actions?.any { it.title == "Reply" } == true }
        eventually("completed") { phone.app.home.inputs.value.view(p.key)?.picture?.sessions?.values?.first { it.id.value.endsWith("spokes") }?.state is nebrio.model.sessions.SessionState.Resting }
        // The quiet moment before "finished": slowly, so it doesn't pass before the alerts have begun it, and never so far that the line would seem dead.
        var steps = 0
        try { eventually("finished") { if (done() == null) { steps++; clock.advanceBy(500); Thread.sleep(300) }; done() != null } }
        catch (e: AssertionError) {
            throw AssertionError("${e.message}; core ${phone.app.home.alerts.notifications.value.map { "${it.id} ${it.kind} reply=${it.reply != null}" }}; banner ${phone.app.home.alerts.banner.value?.id}; " +
                "phone ${nm.activeNotifications.map { "${it.id} ${it.tag} ${it.notification.actions?.map { a -> a.title }}" }}; live ${phone.app.connections.view(p.key)?.value?.live}; steps $steps; locked ${phone.parts.device.locked.value}", e)
        }
        val n = done()!!.notification
        val reply = n.actions.single { it.title == "Reply" }
        assertTrue(reply.isAuthenticationRequired)
        assertFalse("no words of the agent's read for proposals", reply.allowGeneratedReplies)
        val input = reply.remoteInputs.single()
        assertEquals("A message to the agent", input.label)
        val i = Intent(shadowOf(reply.actionIntent).savedIntent)
        assertEquals("only the app's own receiver", AnswerReceiver::class.java.name, i.component!!.className)
        android.app.RemoteInput.addResultsToIntent(reply.remoteInputs, i, android.os.Bundle().apply { putCharSequence(input.resultKey, "and the tests?") })
        lock(phone, true)
        context.sendBroadcast(i); idle()
        never("sent while locked") { p.requests("message.send").isNotEmpty() }
        lock(phone, false)
        context.sendBroadcast(i); idle()
        eventually("sent") { p.requests("message.send").size == 1 }
        assertEquals("and the tests?", p.requests("message.send").single().s("text"))
        context.sendBroadcast(i); idle()
        never("twice") { p.requests("message.send").size > 1 }
    }

    @Test fun `what can't be a button is Open, and what waits for the person has its own channel`() {
        val phone = Kit.phone()
        phone.notifier.channels()
        phone.notifier.post(listOf(item("choice").copy(buttons = emptyList(), openButton = "Open"), item("held").copy(channel = PhoneNotification.Channel.WaitingForYou)), locked = false)
        val open = posted("choice")!!.notification.actions.single()
        assertEquals("Open", open.title); assertTrue(shadowOf(open.actionIntent).isActivity)
        assertEquals(Notifier.ChannelWaiting, posted("held")!!.notification.channelId)
        assertEquals("Message held back", nm.getNotificationChannel(Notifier.ChannelWaiting)!!.name)
        phone.notifier.post(listOf(item("choice").copy(buttons = emptyList(), openButton = "Open", announcement = 1)), locked = true)
        assertNull(posted("choice")!!.notification.actions)
    }

    @Test fun `CS-29 an answer only from the app's own notification`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        lock(phone, false)
        p.ask()
        eventually("posted") { posted(p.askNotification) != null }
        // A made-up arrival, and the activity sent the receiver's action: nothing.
        context.sendBroadcast(AnswerReceiver.answer(context, "a-000000000000000000", "ask|nope|x", Press.Allow))
        idle()
        context.startActivity(Intent(AnswerReceiver.ActionAnswer).setClassName(context, PhoneActivity::class.java.name)
            .putExtra(AnswerReceiver.ExtraArrival, "a-1").putExtra(AnswerReceiver.ExtraPress, "allow").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        idle()
        never("nothing sent") { p.requests("ask.answer").isNotEmpty() }
    }

    @Test fun `CS-29 a notification from before Android ended the app is still answered, once`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        lock(phone, false)
        p.ask()
        eventually("posted") { posted(p.askNotification) != null }
        val old = posted(p.askNotification)!!.notification.actions[0].actionIntent
        // The process ends; Android keeps the notification, and the press starts another.
        val again = Kit.phone(clock = phone.parts.clock as nebrio.platform.VirtualClock)
        lock(again, false)
        assertNotNull("still on the phone", posted(p.askNotification)); assertFalse(again.startedApp())
        fire(old)
        eventually("answer sent") { p.requests("ask.answer").size == 1 }
        assertTrue("allow_once" in nebrio.model.wire.Json.write(p.requests("ask.answer").single()))
        never("twice") { p.requests("ask.answer").size > 1 }
    }

    @Test fun `swiped away is told to the core, and it isn't posted again`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        lock(phone, false)
        p.ask()
        eventually("posted") { posted(p.askNotification) != null }
        val n = posted(p.askNotification)!!.notification
        // Android sends the put-away intent as it takes the notification off.
        fire(n.deleteIntent)
        nm.cancel(p.askNotification, Notifier.ItemId)
        eventually("the core knows") { phone.app.home.alerts.notifications.value.none { it.id == p.askNotification } }
        assertNull(posted(p.askNotification))
    }

    @Test fun `a tap opens the app at what it is about, through the arrival the core issued`() {
        val phone = Kit.phone()
        val p = Paired(phone).also { paired = it }
        lock(phone, false)
        p.ask()
        eventually("posted") { posted(p.askNotification) != null }
        val tap = posted(p.askNotification)!!.notification.contentIntent
        assertFalse(shadowOf(tap).isBroadcast)
        val i = shadowOf(tap).savedIntent
        assertEquals(PhoneActivity::class.java.name, i.component!!.className)
        assertEquals(PhoneActivity.ActionArrive, i.action)
        val opens = phone.app.home.alerts.notifications.value.first { it.id == p.askNotification }.opens
        assertEquals(opens, i.getStringExtra(PhoneActivity.ExtraArrival))
    }

    private fun item(id: String, server: String = "s1", announcement: Long = 1, kind: PhoneNotification.Kind = PhoneNotification.Kind.Finished) =
        PhoneNotification(id, ServerKey(server), SessionId("x"), kind, "Title $id", "Text", false, false, "Needs input on $server",
            listOf(AlertButton("Approve", Press.Allow)), "a-$id", announcement > 0, false, null, "spoken", announcement)

    @Test fun `a sound only for an announcement not played yet, groups by server, and what goes is taken back`() {
        val phone = Kit.phone()
        val notifier = phone.notifier
        notifier.channels()
        notifier.post(listOf(item("one")), locked = false)
        assertEquals(0, posted("one")!!.notification.flags and Notification.FLAG_ONLY_ALERT_ONCE)
        notifier.post(listOf(item("one")), locked = false)
        assertTrue("the same announcement again: silent", posted("one")!!.notification.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
        notifier.post(listOf(item("one", announcement = 2)), locked = false)
        assertEquals("a new announcement: heard", 0, posted("one")!!.notification.flags and Notification.FLAG_ONLY_ALERT_ONCE)
        // Two from one server: grouped, with a summary.
        notifier.post(listOf(item("one", announcement = 2), item("two")), locked = false)
        assertEquals("server|s1", posted("two")!!.notification.group)
        fun summary() = nm.activeNotifications.firstOrNull { it.tag == "summary|s1" && it.id == Notifier.SummaryId }?.notification?.extras?.getString(Notification.EXTRA_TITLE)
        // It says no more than is so of all of them: a turn that ended holds nothing up.
        assertEquals("2 notices", summary())
        notifier.post(listOf(item("one", announcement = 2, kind = PhoneNotification.Kind.Ask), item("two", kind = PhoneNotification.Kind.Ask).copy(sessionId = SessionId("y"))), locked = false)
        assertEquals("2 sessions need input", summary())
        // One gone: taken back, and the summary with it.
        notifier.post(listOf(item("two")), locked = false)
        assertNull(posted("one"))
        assertNull(nm.activeNotifications.firstOrNull { it.tag == "summary|s1" })
        // A quiet one never sounds.
        notifier.post(listOf(item("q", announcement = 5).copy(quiet = true)), locked = false)
        assertTrue(posted("q")!!.notification.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0)
    }

    @Test fun `left over from an earlier run, taken back once the core knows again`() {
        val phone = Kit.phone()
        phone.notifier.channels()
        nm.notify("ask|gone|x", Notifier.ItemId, Notification.Builder(context, Notifier.ChannelAsks).setSmallIcon(R.drawable.ic_notify).build())
        phone.notifier.post(listOf(item("kept")), locked = false)
        assertNotNull("not before", posted("ask|gone|x"))
        phone.notifier.dropLeftovers()
        assertNull(posted("ask|gone|x"))
        assertNotNull(posted("kept"))
    }

    @Test fun `CS-33 NS-11 presses are written and read back, and none is lasting or wide`() {
        for (p in listOf(Press.Allow, Press.Refuse, Press.Approve, Press.PlanOn, Press.Choose(2)))
            assertEquals(p, Notifier.pressOf(Notifier.pressCode(p)))
        assertNull(Notifier.pressOf("choose:-1"))
        assertEquals(Press.Choose(2), Notifier.pressOf("choose:2")); assertNull("a fourth option has no button", Notifier.pressOf("choose:3"))
        for (wide in listOf("always", "allow_always", "allow_lookups")) assertNull(Notifier.pressOf(wide))
        assertNull(Notifier.pressOf(null))
    }
}
