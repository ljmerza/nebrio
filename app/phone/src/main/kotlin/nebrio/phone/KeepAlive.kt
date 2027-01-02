package nebrio.phone

import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import nebrio.home.KeepAlive as Notice
import nebrio.home.WordsAlerts

/**
 * Holds the connections while the app is closed. Android lets an app do that only as a foreground service, with a
 * notice that stays; what the notice says is the core's choice among seven lines ([nebrio.home.Alerts.keepAlive],
 * DESIGN §10.29). No notice, no service: that is so when nothing is paired, the setting is off, or the person pressed
 * Disconnect, the notice's only button. A tap on it leads to what it tells of.
 *
 * What Android demands:
 * - From 14 on, a **type**. Ours is `specialUse`, as no other is meant for a line to one's own computers; `dataSync`
 * would come nearest, but Android 15 ends it after six hours of a day. 10 to 13 don't ask.
 * - From 12 on, a **good moment**. It allows the start with the app in view, after the phone has started and after an
 * update of the app, and throws [ForegroundServiceStartNotAllowedException] otherwise. Then the next good moment has to
 * do.
 * - [StartAgainReceiver] is there for two of those moments: it wakes the app, and the app decides.
 */
class KeepAlive(private val context: Context, private val phone: Phone) {
    @Volatile var notice: Notice? = null
        private set
    @Volatile var running = false
        internal set
    /** Why it last couldn't start (a test, the debug log). */
    @Volatile var refused: String? = null
        private set

    fun follow(n: Notice?) {
        notice = n
        if (n == null) { if (running) context.stopService(Intent(context, KeepAliveService::class.java)); running = false; return }
        if (running) { KeepAliveService.redraw(context, this); return }
        try {
            ContextCompat.startForegroundService(context, Intent(context, KeepAliveService::class.java))
            running = true
            refused = null
        } catch (e: IllegalStateException) {
            // Android 12 (API 31)+: ForegroundServiceStartNotAllowedException (an IllegalStateException) from the background.
            refused = if (Build.VERSION.SDK_INT >= 31 && e is ForegroundServiceStartNotAllowedException) "not allowed now" else e.message
        } catch (e: SecurityException) { refused = e.message }
    }

    fun notification(): Notification {
        val n = notice
        val open = PendingIntent.getActivity(context, 0, PhoneActivity.standing(context), Notifier.Immutable)
        val b = NotificationCompat.Builder(context, Notifier.ChannelKeepAlive)
            // In the order of what the person has of it: where a press leads, who can read it, how loud it is, how long it stays, how it looks.
            .setContentIntent(open)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setSilent(true).setPriority(NotificationCompat.PRIORITY_LOW)
            // Android 12 (API 31)+ may hold a service's notice back ten seconds; this one is the reason it runs.
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setOngoing(true).setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setSmallIcon(R.drawable.ic_notify).setColor(Colours.go).setShowWhen(false)
        if (n == null) return b.setContentTitle(WordsAlerts.channelKeepAlive).build()
        val disconnect = PendingIntent.getBroadcast(context, 1, AnswerReceiver.disconnect(context), Notifier.Immutable)
        // The first line is read without unfolding anything; the allowance stands small beside it.
        return b.setContentTitle(n.words).setContentText(n.allowance)
            .setStyle(NotificationCompat.BigTextStyle().setBigContentTitle(n.words).bigText(n.allowance))
            .addAction(NotificationCompat.Action.Builder(0, n.disconnect, disconnect).build())
            .build()
    }
}

/** The service that holds the app's process while it stays connected; all it does is show the core's notice. */
class KeepAliveService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val phone = Phone.of(this).start()
        val k = phone.keepAlive
        // Android 14 (API 34)+ wants the type said; before it, the manifest's is used and none is asked.
        val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        try {
            ServiceCompat.startForeground(this, Notifier.KeepAliveId, k.notification(), type)
            k.running = true
        } catch (e: Exception) {
            // Android 12 (API 31)+: not allowed now (ForegroundServiceStartNotAllowedException); started again later.
            k.running = false
            stopSelf(startId)
            return START_NOT_STICKY
        }
        // Started by Android after the process was killed: once the core has read its servers, stop if there's no notice.
        Scope.launch {
            // Nothing paired (the servers are read when the app starts): nothing to hold.
            val n = if (phone.app.connections.views.value.isEmpty()) null
                else withTimeoutOrNull(NoticeMillis) { phone.app.home.alerts.keepAlive.first { it != null } }
            if (n == null && phone.app.home.alerts.keepAlive.value == null) { k.running = false; stopSelf() }
        }
        return START_STICKY
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        // Android 15 (API 35)+ times out some types (not specialUse); if it ever does, stop as asked.
        Phone.from(this)?.keepAlive?.running = false
        stopSelf(startId)
    }

    override fun onDestroy() {
        Phone.from(this)?.keepAlive?.running = false
        super.onDestroy()
    }

    companion object {
        private val Scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        /** The core has its notice as soon as it has read its servers. A slow phone just started takes seconds for that; after this there is none to come. */
        private const val NoticeMillis = 20_000L

        fun redraw(context: Context, k: KeepAlive) {
            try { NotificationManagerCompat.from(context).notify(Notifier.KeepAliveId, k.notification()) } catch (_: SecurityException) { }
        }
    }
}

/**
 * After the phone restarts and after the app is updated (both exempt from Android 12+'s start limits): the app starts,
 * and with it the background connection if it should run. Not exported; Android's own broadcasts reach it.
 */
class StartAgainReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val phone = Phone.of(context).start()
        // Held until the core has read its servers and said whether to stay connected (within the exemption's time).
        val done = goAsync()
        Scope.launch {
            try { withTimeoutOrNull(AnswerReceiver.HoldMillis) { phone.app.home.alerts.keepAlive.first { it != null } } } finally { done.finish() }
        }
    }

    private companion object { val Scope = CoroutineScope(SupervisorJob() + Dispatchers.Default) }
}
