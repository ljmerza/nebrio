package nebrio.phone

import android.app.AlarmManager
import android.app.KeyguardManager
import android.appwidget.AppWidgetManager
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import nebrio.home.AlertButton
import nebrio.home.Press
import nebrio.home.Shown
import nebrio.home.WidgetRowView
import nebrio.home.WidgetServerView
import nebrio.home.WidgetView
import nebrio.home.WordsAlerts
import nebrio.model.common.AskId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.testing.eventually
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The widget, drawn from the core's picture, kept current without waking the phone. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class WidgetTest {
    @get:Rule val limit = Limit()
    private val context get() = Kit.context
    private val manager get() = AppWidgetManager.getInstance(context)
    private var paired: Paired? = null
    @After fun end() { paired?.close(); Kit.end() }

    private fun texts(v: View): List<String> = when (v) {
        is TextView -> if (v.visibility == View.VISIBLE && v.text.isNotEmpty()) listOf(v.text.toString()) else emptyList()
        is android.view.ViewGroup -> if (v.visibility != View.VISIBLE) emptyList() else (0 until v.childCount).flatMap { texts(v.getChildAt(it)) }
        else -> emptyList()
    }
    private fun drawn(view: WidgetView, drawer: WidgetDrawer): View = drawer.views(view).apply(context, FrameLayout(context))

    private fun row(buttons: Boolean, cut: Boolean = false) = WidgetRowView(ServerKey("s1"), SessionId("choirbook"), AskId("asked-7b"), "tune the tide clock",
        Shown("rm -rf build/", cut, false), "and 1 more waiting", if (buttons) listOf(AlertButton("Approve", Press.Allow), AlertButton("Deny", Press.Refuse)) else emptyList(),
        null, "a-1", "spoken row")

    @Test fun `rows with their buttons, a cut row only opens, a computer out of reach is named as that`() {
        val drawer = WidgetDrawer(context, null)
        val fresh = WidgetView(false, listOf(WidgetServerView(ServerKey("s1"), "attic-box", null, listOf(row(true)))), null, null, "all spoken")
        val v = drawn(fresh, drawer)
        assertEquals(listOf("tune the tide clock", "rm -rf build/", "and 1 more waiting", "Approve", "Deny"), texts(v))
        assertEquals("all spoken", v.contentDescription)
        val cut = drawn(fresh.copy(servers = listOf(WidgetServerView(ServerKey("s1"), "attic-box", null, listOf(row(false, cut = true))))), drawer)
        assertEquals(listOf("tune the tide clock", "rm -rf build/…", "and 1 more waiting"), texts(cut))
        val away = drawn(WidgetView(true, listOf(WidgetServerView(ServerKey("s1"), "attic-box", "attic-box can't be reached", listOf(row(false)))), null, null, "s"), drawer)
        assertEquals("attic-box can't be reached", texts(away).first())
        // Many rows: four at most.
        val many = WidgetView(false, listOf(WidgetServerView(ServerKey("s1"), "attic-box", null, List(7) { row(false) })), null, null, "s")
        assertEquals(WidgetDrawer.MaxRows, texts(drawn(many, drawer)).count { it == "tune the tide clock" })
    }

    @Test fun `what one below a session wants stands on the session's own row, with a line that says who`() {
        val drawer = WidgetDrawer(context, null)
        fun shown(r: WidgetRowView) = texts(drawn(WidgetView(false, listOf(WidgetServerView(ServerKey("s1"), "attic-box", null, listOf(r))), null, null, "s"), drawer))
        assertEquals(listOf("tune the tide clock", "Sub-agent: read the tides", "rm -rf build/", "and 1 more waiting", "Approve", "Deny"), shown(row(true).copy(whose = "Sub-agent: read the tides")))
        // Drawn over what stood there: the line goes with the one who wanted it.
        assertEquals("rm -rf build/", shown(row(true))[1])
    }

    @Test fun `a yes and a no on the widget are as large under a finger as in the app`() {
        val v = drawn(WidgetView(false, listOf(WidgetServerView(ServerKey("s1"), "attic-box", null, listOf(row(true)))), null, null, "s"), WidgetDrawer(context, null))
        val least = 48 * context.resources.displayMetrics.density
        for (id in listOf(R.id.row_allow, R.id.row_refuse)) assertTrue(v.findViewById<View>(id).layoutParams.height >= least)
    }

    @Test fun `with nothing paired it invites pairing, drawn without starting the app`() {
        val phone = Kit.phone()
        val id = shadowOf(manager).createWidget(WidgetProvider::class.java, R.layout.widget)
        phone.widgets.drawKept()
        assertTrue(texts(shadowOf(manager).getViewFor(id)).contains(WordsAlerts.widgetPair))
        assertTrue("drawn cold", !phone.startedApp())
    }

    @Test fun `CS-33 an ask on the widget is answered there, for once, and an alarm that wakes nothing draws it again when it is old`() {
        val phone = Kit.phone()
        val id = shadowOf(manager).createWidget(WidgetProvider::class.java, R.layout.widget)
        val p = Paired(phone).also { paired = it }
        shadowOf(context.getSystemService(KeyguardManager::class.java)).setKeyguardLocked(false)
        phone.parts.device.recheckLock()
        p.ask()
        eventually("drawn with buttons") { texts(shadowOf(manager).getViewFor(id)).contains("Approve") }
        val alarm = shadowOf(context.getSystemService(AlarmManager::class.java)).scheduledAlarms.last()
        assertEquals("never wakes the phone", AlarmManager.RTC, alarm.getType())
        val r = phone.app.home.widget.picture.value.servers.single().rows.first { it.askId?.value == "asked-7b" }
        context.sendBroadcast(AnswerReceiver.widget(context, r.server, r.sessionId, r.askId!!, Press.Allow))
        shadowOf(Looper.getMainLooper()).idle()
        eventually("answered") { p.requests("ask.answer").size == 1 }
    }

    @Test fun `the alarm's redraw and Android's update draw the kept picture`() {
        val phone = Kit.phone()
        val id = shadowOf(manager).createWidget(WidgetProvider::class.java, R.layout.widget)
        context.sendBroadcast(WidgetProvider.redraw(context))
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(texts(shadowOf(manager).getViewFor(id)).contains(WordsAlerts.widgetPair))
        assertTrue(!phone.startedApp())
    }

    @Test fun `the alarm is set for when the kept picture grows old, however late it is drawn, and wakes nothing`() {
        val phone = Kit.phone()
        shadowOf(manager).createWidget(WidgetProvider::class.java, R.layout.widget)
        paired = Paired(phone)
        eventually("kept") { phone.app.home.store.value.widget?.servers?.isNotEmpty() == true && java.io.File(phone.parts.folders.files, "home.json").let { it.isFile && "takenAt" in it.readText() } }
        // Android ends the app, and draws the widget two minutes on, from the picture kept.
        val clock = phone.parts.clock as nebrio.platform.VirtualClock
        val later = Kit.phone(clock = clock)
        clock.advanceTo(later.app.home.store.value.widget!!.takenAt + 2 * 60_000)
        val alarms = shadowOf(context.getSystemService(AlarmManager::class.java))
        val before = System.currentTimeMillis()
        later.widgets.drawKept()
        assertTrue("without starting the app", !later.startedApp())
        val alarm = alarms.scheduledAlarms.single()
        assertEquals(AlarmManager.RTC, alarm.getType())
        val left = nebrio.home.Widget.OLD_AFTER_MILLIS - 2 * 60_000
        assertTrue("${alarm.triggerAtMs - before} ms", alarm.triggerAtMs - before in left..left + 30_000)
    }

    @Test fun `who is at work stands beside nothing needing the person`() {
        val v = drawn(WidgetView(false, emptyList(), WordsAlerts.widgetNothing, null, "s", atWork = "1 at work. Waits for 3 agents"), WidgetDrawer(context, null))
        assertEquals(listOf(WordsAlerts.widgetNothing + "\n1 at work. Waits for 3 agents"), texts(v))
    }

    @Test fun `a shortcut's name fits both of a launcher's lengths, cut between words where it can be and never through a sign`() {
        val f = Shortcuts.Companion::fitting
        assertEquals("spokes", f("spokes", 10)); assertEquals("ten signs!", f("ten signs!", 10))
        assertEquals("true the\u2026", f("true the wheel", 10))
        assertEquals("Build a wheel for the\u2026", f("Build a wheel for the touring bicycle", 25))
        assertEquals("one long word is cut where it must be", "Speichenn\u2026", f("Speichennippel", 10))
        assertEquals("a pair of halves stays whole or goes", "wheels:)\u2026", f("wheels:)\uD83D\uDEB2 today", 10))
        for (n in listOf(Shortcuts.ShortLongest, Shortcuts.LongLongest)) for (l in listOf("x".repeat(60), "a b c d e f g h i j k l m n o p", "\uD83D\uDEB2".repeat(30)))
            f(l, n).let { assertTrue(it, it.length <= n && it.last() == '\u2026' && !it[it.length - 2].isHighSurrogate()) }
    }
}
