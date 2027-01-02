package nebrio.phone

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import nebrio.home.Shortcut
import nebrio.home.Widget
import nebrio.home.WidgetRowView
import nebrio.home.WidgetView

/**
 * The home screen widget, kept current without waking the phone: Android never updates it
 * on a timer (`updatePeriodMillis` 0); the app draws it whenever the core's picture changes, and asks Android (with a
 * non-waking alarm, which comes only when the phone is awake anyway) to draw it again once the picture is old
 * ([Widget.OLD_AFTER_MILLIS]), so that it says of when it is. Drawn with the app not running, it is drawn from the picture the core kept.
 *
 * What can be pressed carries an intent only this app can make (CS-29). A row leads into its session by an arrival of
 * the core's; Approve and Deny go through [AnswerReceiver] to [nebrio.home.Widget.press], where all is checked that is
 * checked elsewhere.
 */
class WidgetDrawer(private val context: Context, private val phone: Phone?) {
    private val manager get() = AppWidgetManager.getInstance(context)

    fun ids(): IntArray = try { manager.getAppWidgetIds(ComponentName(context, WidgetProvider::class.java)) } catch (_: Exception) { IntArray(0) }

    /** Draws [view] on every widget of the app's. */
    fun draw(view: WidgetView, ids: IntArray = ids()) {
        if (ids.isEmpty()) return
        val rv = views(view)
        try { manager.updateAppWidget(ids, rv) } catch (_: Exception) { }
        if (!view.old && view.servers.isNotEmpty()) againWhenOld()
    }

    /** Draws the picture the core kept, without starting the app (a widget added, Android asking, the picture grown old). */
    fun drawKept(ids: IntArray = ids()) {
        val p = phone ?: return
        val view = if (p.startedApp()) p.app.home.widget.picture.value else {
            val kept = p.app.home.store.value.widget
            p.app.home.widget.view(kept, p.parts.clock.now(), kept != null && kept.servers.isNotEmpty(), p.parts.device.locked.value)
        }
        draw(view, ids)
    }

    fun views(view: WidgetView): RemoteViews {
        val rv = part(R.layout.widget)
        // Android keeps what was drawn before and adds to it.
        rv.removeAllViews(R.id.widget_rows)
        rv.setContentDescription(R.id.widget_root, view.spoken)
        rv.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(context, 0, PhoneActivity.plain(context), Notifier.Immutable))
        // Who is at work stands under it: "Nothing needs input" alone reads as if all were done.
        text(rv, R.id.widget_message, listOfNotNull(view.invite ?: view.empty, view.atWork).joinToString("\n"))
        var room = MaxRows
        for (server in view.servers) {
            if (room == 0) break
            // One computer that answers needs no name over its rows.
            if (view.servers.size > 1 || server.note != null) rv.addView(R.id.widget_rows, part(R.layout.widget_server).apply { setTextViewText(R.id.widget_server, server.note ?: server.name) })
            val shown = server.rows.take(room)
            for (r in shown) rv.addView(R.id.widget_rows, row(r))
            room -= shown.size
        }
        return rv
    }

    private fun part(layout: Int) = RemoteViews(context.packageName, layout)

    /** One session that waits: what it is called, who under it wants it, what is asked, and the two answers where the core gives them. */
    private fun row(r: WidgetRowView): RemoteViews = part(R.layout.widget_row).apply {
        setTextViewText(R.id.row_title, r.title)
        text(this, R.id.row_whose, r.whose)
        setTextViewText(R.id.row_short, if (r.short.cut) r.short.text.trimEnd() + "…" else r.short.text)
        text(this, R.id.row_more, listOfNotNull(r.state, r.others).joinToString(" · "))
        setContentDescription(R.id.row_root, r.spoken)
        setOnClickPendingIntent(R.id.row_root, PendingIntent.getActivity(context, 0, PhoneActivity.arrival(context, r.opens), Notifier.Immutable))
        val ask = r.askId
        val answered = ask != null && r.buttons.size == 2
        setViewVisibility(R.id.row_buttons, if (answered) View.VISIBLE else View.GONE)
        if (ask != null && answered) listOf(R.id.row_allow, R.id.row_refuse).zip(r.buttons) { id, button ->
            setTextViewText(id, button.label)
            setOnClickPendingIntent(id, PendingIntent.getBroadcast(context, 0, AnswerReceiver.widget(context, r.server, r.sessionId, ask, button.press), Notifier.Immutable))
        }
    }

    private fun text(rv: RemoteViews, id: Int, s: String?) {
        rv.setViewVisibility(id, if (s.isNullOrEmpty()) View.GONE else View.VISIBLE)
        rv.setTextViewText(id, s ?: "")
    }

    /** A non-waking alarm a little after the kept picture grows old: the widget is drawn again then, as what was. */
    private fun againWhenOld() {
        val p = phone ?: return
        val left = (p.app.home.store.value.widget?.takenAt ?: p.parts.clock.now()) + Widget.OLD_AFTER_MILLIS - p.parts.clock.now()
        val am = context.getSystemService(AlarmManager::class.java) ?: return
        val pi = PendingIntent.getBroadcast(context, 0, WidgetProvider.redraw(context), Notifier.Immutable)
        try { am.set(AlarmManager.RTC, System.currentTimeMillis() + left.coerceAtLeast(0) + AfterMillis, pi) } catch (_: SecurityException) { }
    }

    companion object {
        /** What a widget pulled to twice the height it begins with has room for; a launcher cuts off the rest without a word. */
        const val MaxRows = 4
        /** Past the moment, never on it. */
        private const val AfterMillis = 1_000L
    }
}

/** The widget as Android knows it: told when one is added or resized, or when the app's alarm says the picture is old. */
class WidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        Phone.of(context).widgets.drawKept(ids)
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ActionRedraw) { Phone.of(context).widgets.drawKept(); return }
        super.onReceive(context, intent)
    }

    companion object {
        const val ActionRedraw = "nebrio.phone.WIDGET_REDRAW"
        fun redraw(context: Context): Intent = Intent(context, WidgetProvider::class.java).setAction(ActionRedraw).setPackage(context.packageName)
    }
}

/**
 * The shortcuts on the app's icon (long press): the sessions that wait for the person, then the latest, each opening through an
 * arrival the core issued (CS-29). Issued again at each start; an old one only opens the app. Each is known to the launcher by
 * its session, so one the person pinned to the home screen never comes to mean another.
 */
class Shortcuts(private val context: Context) {
    @Volatile var shown: List<Shortcut> = emptyList()
        private set

    fun set(list: List<Shortcut>) {
        if (list == shown) return
        val max = try { ShortcutManagerCompat.getMaxShortcutCountPerActivity(context) } catch (_: Exception) { Most }.coerceAtLeast(1)
        val infos = list.take(minOf(max, Most)).mapIndexed { i, s ->
            ShortcutInfoCompat.Builder(context, idOf(s))
                .setShortLabel(fitting(s.label, ShortLongest)).setLongLabel(fitting(s.label, LongLongest))
                .setIcon(IconCompat.createWithResource(context, R.mipmap.ic_launcher))
                .setIntent(PhoneActivity.arrival(context, s.id))
                .setRank(i)
                .build()
        }
        // Android takes only so many changes from an app nobody looks at: one it didn't take goes with the next.
        if (try { ShortcutManagerCompat.setDynamicShortcuts(context, infos) } catch (_: Exception) { false }) shown = list
    }

    companion object {
        /** Android's launchers show four. */
        const val Most = 4
        /** The lengths Android advises for a shortcut's two names; the launcher takes the long one where it has the room. */
        const val ShortLongest = 10
        const val LongLongest = 25

        /** [label] in [most] letters: whole words where that leaves more than half of them, and a sign that there is more. */
        fun fitting(label: String, most: Int): String {
            if (label.length <= most) return label
            val room = label.take(most - 1).let { if (it.last().isHighSurrogate()) it.dropLast(1) else it }
            val words = if (label[room.length].isWhitespace()) room else room.substringBeforeLast(' ', "")
            return (if (words.length > most / 2) words else room).trimEnd() + "\u2026"
        }

        /** The same session, the same id; the launcher is told its name, and never where it is. */
        fun idOf(s: Shortcut): String = "nebrio-phone-session-" + java.security.MessageDigest.getInstance("SHA-256")
            .digest("${s.server.value}\n${s.session.value}".toByteArray()).take(8).joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }
}
