package nebrio.phone

import androidx.compose.ui.graphics.toArgb
import atlas.Palette
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import nebrio.home.AlertButton
import nebrio.home.PhoneNotification
import nebrio.home.ReplyField
import nebrio.home.Press
import nebrio.home.PressResult
import nebrio.home.WordsAlerts
import nebrio.model.common.AskId
import nebrio.home.MoreTimeButton
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId

/**
 * Puts what the core wants told (`app.home.alerts`) into Android's notifications, and what the person does there back
 * into the core.
 *
 * - A thing has one notification, tagged with its id. News about it changes that one; the core dropping it removes
 * it. Some may still hang there from before the app was last ended: they are left until all servers are connected and
 * it is known which still hold. Pressed before that, the core answers from what it had shown.
 * - It makes itself heard once for each new [PhoneNotification.announcement]. A change is silent.
 * - The kinds are channels ([channels]), so that Android's settings can quiet one and leave the rest. Two or more from
 * one server get a summary over them.
 * - On a locked phone (CS-34, VS-18) one reads whose turn it is and no more, with only such buttons as let nothing be
 * done (NS-12). Android gets the same as its public version, since the screen goes dark a little before the lock.
 * Unlocking brings the whole back without a sound.
 * - A button is an immutable intent to [AnswerReceiver] alone, which nobody outside can call, and carries the arrival
 * the core made for it (CS-29). Letting an agent act wants the phone unlocked: Android sees to it from 12 on
 * (`setAuthenticationRequired`), and the core checks for itself. Where the answer must be given in the app there is
 * "Open", next to the no if that is all that may be said here (work outside an isolated session, PROTOCOL §10.5).
 * - Words written into Reply are the core's to send or to keep (NS-13).
 * - The warning before an isolated session ends has a button for more time (TS-69), there only while the phone is
 * unlocked.
 * - Swiped away means the person has seen it: the core is told ([nebrio.home.Alerts.swipedAway]).
 */
class Notifier(private val context: Context, private val phone: Phone) {
    private val nm = NotificationManagerCompat.from(context)
    private val lock = Any()
    private val posted = HashSet<String>()
    private val played = HashMap<String, Long>()
    private val summaries = HashSet<String>()
    /** Put away by the person, not yet gone from the core's list: never posted again meanwhile. */
    private val away = HashSet<String>()
    @Volatile private var leftoversGone = false
    private var last: Pair<List<PhoneNotification>, Boolean> = emptyList<PhoneNotification>() to true

    /** Makes the channels (again is harmless: Android keeps the person's changes). */
    fun channels() {
        val list = listOf(
            NotificationChannel(ChannelAsks, WordsAlerts.channelAsks, NotificationManager.IMPORTANCE_HIGH).apply { description = WordsAlerts.channelAsksAbout },
            NotificationChannel(ChannelWaiting, WordsAlerts.channelWaiting, NotificationManager.IMPORTANCE_DEFAULT).apply { description = WordsAlerts.channelWaitingAbout },
            NotificationChannel(ChannelNews, WordsAlerts.channelNews, NotificationManager.IMPORTANCE_DEFAULT).apply { description = WordsAlerts.channelNewsAbout },
            NotificationChannel(ChannelAccounts, WordsAlerts.channelAccounts, NotificationManager.IMPORTANCE_DEFAULT).apply { description = WordsAlerts.channelAccountsAbout },
            NotificationChannel(ChannelUpdates, WordsAlerts.channelUpdates, NotificationManager.IMPORTANCE_DEFAULT).apply { description = WordsAlerts.channelUpdatesAbout },
            NotificationChannel(ChannelKeepAlive, WordsAlerts.channelKeepAlive, NotificationManager.IMPORTANCE_LOW).apply {
                description = WordsAlerts.channelKeepAliveAbout; setShowBadge(false); setSound(null, null); enableVibration(false)
            },
        )
        list.forEach { it.lockscreenVisibility = NotificationCompat.VISIBILITY_PRIVATE }
        context.getSystemService(NotificationManager::class.java).createNotificationChannels(list)
    }

    /** Posts [list] as it is now: new ones added, changed ones updated, missing ones taken back. */
    fun post(list: List<PhoneNotification>, locked: Boolean) = synchronized(lock) {
        last = list to locked
        val now = list.map { it.id }.toSet()
        for (id in posted - now) { cancel(id); played.remove(id) }
        posted.retainAll(now)
        away.retainAll(now)
        for (n in list) {
            if (n.id in away) continue
            val fresh = n.announcement != 0L && played[n.id] != n.announcement
            if (fresh) played[n.id] = n.announcement
            notify(n.id, ItemId, build(n, locked, alert = fresh && !n.quiet))
            posted += n.id
        }
        // Groups: a summary for each server with two or more.
        val byServer = list.groupBy { it.server.value }
        for ((server, items) in byServer) {
            val tag = "summary|$server"
            if (items.size >= 2) { notify(tag, SummaryId, summary(items, locked)); summaries += tag }
            else if (summaries.remove(tag)) cancel(tag, SummaryId)
        }
        summaries.filter { it.removePrefix("summary|") !in byServer.keys }.forEach { cancel(it, SummaryId); summaries.remove(it) }
    }

    /** The same list once more: after a reply Android shows that it is sending until the app posts something under that id. */
    fun again() = synchronized(lock) { post(last.first, last.second) }

    /**
     * The person swiped [id] away: it stays away while the core takes it off its list. It is taken off the phone too: a
     * change that came between the swipe and this has posted it again, and nothing would take that one back.
     */
    fun putAway(id: String) = synchronized(lock) { away += id; posted -= id; cancel(id) }

    /** What an earlier run of the app posted and this one hasn't: taken back once the core knows again. */
    fun dropLeftovers(): Unit = synchronized(lock) {
        if (leftoversGone) return
        leftoversGone = true
        val active = try { context.getSystemService(NotificationManager::class.java).activeNotifications.toList() } catch (_: Exception) { emptyList() }
        active.filter { it.id == ItemId && it.tag != null && it.tag !in posted }.forEach { cancel(it.tag) }
        active.filter { it.id == SummaryId && it.tag != null && it.tag !in summaries }.forEach { cancel(it.tag, SummaryId) }
    }

    private fun build(n: PhoneNotification, locked: Boolean, alert: Boolean): android.app.Notification {
        val channel = channelOf(n)
        val opens = PendingIntent.getActivity(context, code("open", n.id), PhoneActivity.arrival(context, n.opens), Immutable)
        val putAway = PendingIntent.getBroadcast(context, code("away", n.id), AnswerReceiver.putAway(context, n.id), Immutable)
        // What lets nothing be done can be pressed on the lock screen too, beside the words that say only who asks.
        val harmless = n.buttons.filter { !it.needsUnlock }
        val public = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notify).setContentTitle(n.locked).setContentIntent(opens)
            .setGroup(group(n)).apply { harmless.forEach { addAction(action(n, it)) } }.build()
        val b = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notify)
            .setColor(Colours.go)
            .setContentIntent(opens)
            .setDeleteIntent(putAway)
            .setAutoCancel(n.kind != PhoneNotification.Kind.Ask)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setGroup(group(n))
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .setCategory(if (n.kind == PhoneNotification.Kind.Ask || n.kind == PhoneNotification.Kind.YoursNow) NotificationCompat.CATEGORY_REMINDER else NotificationCompat.CATEGORY_STATUS)
            .setPriority(if (channel == ChannelAsks) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .setOnlyAlertOnce(!alert)
            .setSilent(!alert)
        if (locked) {
            b.setContentTitle(n.locked).setTicker(n.locked)
            harmless.forEach { b.addAction(action(n, it)) }
        } else {
            val text = listOfNotNull(n.state, n.text.takeIf { it.isNotBlank() }).joinToString("\n")
            b.setContentTitle(n.title).setContentText(n.state ?: n.text).setTicker(n.spoken)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            n.buttons.forEach { b.addAction(action(n, it)) }
            n.moreTime?.let { b.addAction(moreTime(n, it)) }
            n.openButton?.let { b.addAction(NotificationCompat.Action.Builder(0, it, opens).setShowsUserInterface(true).build()) }
            n.reply?.let { b.addAction(reply(n, it)) }
        }
        return b.build()
    }

    private fun action(n: PhoneNotification, button: AlertButton): NotificationCompat.Action {
        val press = PendingIntent.getBroadcast(context, code("press:${pressCode(button.press)}", n.id),
            AnswerReceiver.answer(context, n.opens, n.id, button.press), Immutable)
        return NotificationCompat.Action.Builder(0, button.label, press)
            // Android 12 (API 31)+: the press waits for the phone to be unlocked (CS-34).
            .setAuthenticationRequired(button.needsUnlock)
            .setShowsUserInterface(false)
            .build()
    }

    private fun moreTime(n: PhoneNotification, button: MoreTimeButton): NotificationCompat.Action =
        NotificationCompat.Action.Builder(0, button.label, PendingIntent.getBroadcast(context, code("more", n.id), AnswerReceiver.moreTime(context, n.opens, n.id), Immutable))
            .setAuthenticationRequired(button.needsUnlock).setShowsUserInterface(false).build()

    /** Where the person writes the next words. Android puts them into the intent, so this one alone can be changed; it names its receiver. */
    private fun reply(n: PhoneNotification, field: ReplyField): NotificationCompat.Action {
        val send = PendingIntent.getBroadcast(context, code("reply", n.id), AnswerReceiver.reply(context, n.opens, n.id), Mutable)
        // First what keeps the person's and the agent's words where they belong, so that a line missing there is seen; then what the button is, and its field.
        return NotificationCompat.Action.Builder(0, field.label, send)
            .setAuthenticationRequired(field.needsUnlock)
            // The agent's words aren't read to propose answers.
            .setAllowGeneratedReplies(false)
            .setShowsUserInterface(false)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
            .addRemoteInput(RemoteInput.Builder(AnswerReceiver.ExtraWords).setLabel(field.hint).build())
            .build()
    }

    private fun summary(items: List<PhoneNotification>, locked: Boolean): android.app.Notification {
        val first = items.first()
        val title = if (locked) first.locked else WordsAlerts.together(items)
        return NotificationCompat.Builder(context, channelOf(first))
            .setSmallIcon(R.drawable.ic_notify).setColor(Colours.go)
            .setContentTitle(title)
            .setGroup(group(first)).setGroupSummary(true)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(NotificationCompat.Builder(context, channelOf(first)).setSmallIcon(R.drawable.ic_notify).setContentTitle(first.locked).build())
            .setSilent(true)
            .build()
    }

    private fun notify(tag: String, id: Int, n: android.app.Notification) {
        if (!nm.areNotificationsEnabled()) return
        try { nm.notify(tag, id, n) } catch (_: SecurityException) { /* Android 13+: permission withdrawn meanwhile */ }
    }

    private fun cancel(tag: String, id: Int = ItemId) = nm.cancel(tag, id)

    private fun group(n: PhoneNotification) = "server|${n.server.value}"

    private fun code(what: String, id: String): Int = "$what|$id".hashCode()

    companion object {
        /** Android remembers a channel by its id, with what the person set there: every one of the app's begins so. */
        const val ChannelPrefix = "nebrio-phone-"
        const val ChannelAsks = ChannelPrefix + "asks"
        const val ChannelWaiting = ChannelPrefix + "waiting"
        const val ChannelNews = ChannelPrefix + "news"
        const val ChannelAccounts = ChannelPrefix + "accounts"
        const val ChannelUpdates = ChannelPrefix + "updates"
        const val ChannelKeepAlive = ChannelPrefix + "connected"
        const val ItemId = 1
        const val SummaryId = 2
        const val KeepAliveId = 3
        val Immutable = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

        /** Only for a reply's words: Android writes them into it. Its intent names the app's own receiver, so nobody else can take it. */
        val Mutable = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0

        fun channelOf(n: PhoneNotification): String = when (n.channel) { PhoneNotification.Channel.WaitingForYou -> ChannelWaiting; null -> channelOf(n.kind) }

        fun channelOf(kind: PhoneNotification.Kind): String = when (kind) {
            PhoneNotification.Kind.Ask, PhoneNotification.Kind.YoursNow, PhoneNotification.Kind.ReadyForTap -> ChannelAsks
            PhoneNotification.Kind.Finished, PhoneNotification.Kind.Failed, PhoneNotification.Kind.WaitingForWords -> ChannelNews
            PhoneNotification.Kind.Account, PhoneNotification.Kind.Limit, PhoneNotification.Kind.Provider, PhoneNotification.Kind.CreditBack -> ChannelAccounts
            PhoneNotification.Kind.Battery, PhoneNotification.Kind.AgentUpdate, PhoneNotification.Kind.AppUpdate, PhoneNotification.Kind.ServerUpdate, PhoneNotification.Kind.DevicePaired -> ChannelUpdates
        }

        /** A question's options have buttons only up to three (PROTOCOL §10.5). */
        private const val MostOptions = 3

        fun pressCode(p: Press): String = when (p) {
            Press.Allow -> "allow"; Press.Refuse -> "refuse"; Press.Approve -> "approve"; Press.PlanOn -> "keep-planning"
            is Press.Choose -> "choose:${p.option}"
        }

        fun pressOf(code: String?): Press? = when {
            code == "allow" -> Press.Allow; code == "refuse" -> Press.Refuse; code == "approve" -> Press.Approve
            code == "keep-planning" -> Press.PlanOn
            code != null && code.startsWith("choose:") -> code.removePrefix("choose:").toIntOrNull()?.takeIf { it in 0 until MostOptions }?.let(Press::Choose)
            else -> null
        }
    }
}

/** The look's colours as Android's ints. */
object Colours {
    private val p = Palette()
    val page: Int = p.page.toArgb()
    val words: Int = p.words.toArgb()
    val quiet: Int = p.quiet.toArgb()
    val go: Int = p.go.toArgb()
    val yoursNow: Int = p.yoursNow.toArgb()
    val stop: Int = p.stop.toArgb()
    val hairline: Int = p.hairline.toArgb()
}

/**
 * Presses on the app's own notifications, its keep-alive notice and its widget (CS-29: not exported, so only the app's
 * own PendingIntents reach it). Each starts the app if it isn't running. What a press may do is the core's to say, also for
 * a notification posted before the app last stopped: the core kept which arrival it carried and what it showed. The receiver
 * only holds the process awake while the core is at it, as long as Android lets a press take ([HoldMillis]).
 */
class AnswerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val phone = Phone.of(context).start()
        if (intent.action == ActionPutAway) intent.getStringExtra(ExtraNotification)?.let(phone.notifier::putAway)
        val done = goAsync()
        Scope.launch {
            try { withTimeoutOrNull(HoldMillis) { handle(context, phone, intent) } } finally { done.finish() }
        }
    }

    private suspend fun handle(context: Context, phone: Phone, intent: Intent) {
        val alerts = phone.app.home.alerts
        when (intent.action) {
            ActionAnswer -> {
                val press = Notifier.pressOf(intent.getStringExtra(ExtraPress)) ?: return
                pressed(context, phone, intent) { alerts.press(it, press) }
            }
            ActionReply -> {
                val arrival = intent.getStringExtra(ExtraArrival) ?: return
                val id = intent.getStringExtra(ExtraNotification) ?: return
                val words = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(ExtraWords)?.toString().orEmpty()
                when (alerts.reply(arrival, words)) {
                    PressResult.Sent -> alerts.notifications.first { l -> l.none { it.id == id && it.state == WordsAlerts.replyWaits } }
                    PressResult.NeedsUnlock -> { phone.notifier.again(); say(context, WordsAlerts.unlockFirst(desktop = false)) }
                    else -> phone.notifier.again()
                }
            }
            ActionMoreTime -> pressed(context, phone, intent, alerts::moreTime)
            ActionPutAway -> intent.getStringExtra(ExtraNotification)?.let(alerts::swipedAway)
            ActionDisconnect -> alerts.disconnect()
            ActionWidget -> {
                val press = Notifier.pressOf(intent.getStringExtra(ExtraPress)) ?: return
                val server = ServerKey(intent.getStringExtra(ExtraServer) ?: return)
                val session = SessionId(intent.getStringExtra(ExtraSession) ?: return)
                val ask = AskId(intent.getStringExtra(ExtraAsk) ?: return)
                phone.waitLive(server)
                val r = phone.app.home.widget.press(server, session, ask, press)
                if (r == PressResult.NeedsUnlock) say(context, WordsAlerts.unlockFirst(desktop = false))
            }
        }
    }

    /** One press on a notification's button; said when the phone must be unlocked first, tried once more when the line comes back in time. */
    private suspend fun pressed(context: Context, phone: Phone, intent: Intent, press: (String) -> PressResult) {
        val alerts = phone.app.home.alerts
        val id = intent.getStringExtra(ExtraNotification) ?: return
        val arrival = intent.getStringExtra(ExtraArrival) ?: return
        var r = press(arrival)
        if (r == PressResult.NotConnected) {
            // The line may be back in a moment (the press woke the app): then the core lists it again, by the same arrival.
            val n = withTimeoutOrNull(LiveMillis) { alerts.notifications.first { l -> l.any { it.id == id } }.first { it.id == id } }
            if (n != null && phone.waitLive(n.server)) r = press(arrival)
        }
        when (r) {
            PressResult.NeedsUnlock -> say(context, WordsAlerts.unlockFirst(desktop = false))
            PressResult.Sent, PressResult.Waiting -> alerts.notifications.first { l -> l.none { it.id == id && onTheWay(phone, it) } }
            else -> {}
        }
    }

    /** The core is at it still: the answer is on its way, or waits for the computer to be reached. */
    private fun onTheWay(phone: Phone, n: PhoneNotification) = n.state == WordsAlerts.onItsWay ||
        n.state == WordsAlerts.waitingFor(phone.app.connections.server(n.server)?.view?.value?.name.orEmpty())

    private suspend fun say(context: Context, words: String) = withContext(Dispatchers.Main) {
        try { Toast.makeText(context, words, Toast.LENGTH_LONG).show() } catch (_: Exception) { }
    }

    companion object {
        /**
         * Android takes a receiver for stuck after 10 seconds when the person is looking (60 otherwise) and ends the app.
         * Half a second of that is left to say it is done.
         */
        const val HoldMillis = 9_500L
        /**
         * How long a press waits for a line that is down: what [HoldMillis] leaves for the answer itself. That goes there and back once. Where a packet of it is
         * lost each way, a new line sends each again after a second (RFC 6298, 2.1), and half a second is for the way and the server.
         */
        const val LiveMillis = HoldMillis - 2_500L
        const val ActionAnswer = "nebrio.phone.ANSWER"
        const val ActionReply = "nebrio.phone.REPLY"
        const val ActionMoreTime = "nebrio.phone.MORE_TIME"
        const val ExtraWords = "words"
        const val ActionPutAway = "nebrio.phone.PUT_AWAY"
        const val ActionDisconnect = "nebrio.phone.DISCONNECT"
        const val ActionWidget = "nebrio.phone.WIDGET"
        const val ExtraArrival = "arrival"
        const val ExtraNotification = "notification"
        const val ExtraPress = "press"
        const val ExtraServer = "server"
        const val ExtraSession = "session"
        const val ExtraAsk = "ask"
        private val Scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

        /** Each its own address, so Android never takes two for one PendingIntent (extras don't count for that). */
        private fun of(context: Context, action: String, vararg about: String) = Intent(context, AnswerReceiver::class.java).setAction(action)
            .setPackage(context.packageName).setData(android.net.Uri.fromParts("nebrio", (listOf(action) + about).joinToString("|"), null))

        fun answer(context: Context, arrival: String, notification: String, press: Press): Intent =
            of(context, ActionAnswer, notification, Notifier.pressCode(press)).putExtra(ExtraArrival, arrival).putExtra(ExtraNotification, notification).putExtra(ExtraPress, Notifier.pressCode(press))

        fun putAway(context: Context, notification: String): Intent = of(context, ActionPutAway, notification).putExtra(ExtraNotification, notification)

        fun reply(context: Context, arrival: String, notification: String): Intent =
            of(context, ActionReply, notification).putExtra(ExtraArrival, arrival).putExtra(ExtraNotification, notification)

        fun moreTime(context: Context, arrival: String, notification: String): Intent =
            of(context, ActionMoreTime, notification).putExtra(ExtraArrival, arrival).putExtra(ExtraNotification, notification)

        fun disconnect(context: Context): Intent = of(context, ActionDisconnect)

        fun widget(context: Context, server: ServerKey, session: SessionId, ask: AskId, press: Press): Intent =
            of(context, ActionWidget, server.value, session.value, ask.value, Notifier.pressCode(press)).putExtra(ExtraServer, server.value).putExtra(ExtraSession, session.value).putExtra(ExtraAsk, ask.value).putExtra(ExtraPress, Notifier.pressCode(press))
    }
}
