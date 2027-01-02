package nebrio.phone

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.IntentCompat
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import nebrio.platform.InstallEnd
import nebrio.platform.InstalledApp
import nebrio.platform.Installer

/**
 * Installing the app's own update through Android's installer, after the core checked it (CS-49, CS-50):
 * the core has the file, checked its digest and that it is this app at a newer version ([inspect]); this hands it to a
 * [PackageInstaller] session that asks the person every time (USER_ACTION_REQUIRED, Android 12+), shows Android's
 * question from the screen in front (or the next time the app is), and says how it ended.
 */
class PhoneInstaller(private val context: Context, private val bridge: ActivityBridge, private val folders: PhoneFolders) : Installer {
    override val applicationId: String get() = context.packageName

    /** Android's question waits for the app to be in front: the update's page says so. */
    override val waitingForFront: StateFlow<Boolean> get() = WaitsForFront

    override fun canInstallApps(): Boolean = context.packageManager.canRequestPackageInstalls()

    override fun openPermissionPage() {
        val i = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
        if (!bridge.start(i)) try { context.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) { }
    }

    override fun inspect(blob: String): InstalledApp? {
        val f = folders.blob(blob) ?: return null
        val info = try { context.packageManager.getPackageArchiveInfo(f.path, 0) } catch (_: Exception) { null } ?: return null
        return InstalledApp(info.packageName, info.longVersionCode, info.versionName ?: "")
    }

    override suspend fun install(blob: String): InstallEnd = withContext(Dispatchers.IO) {
        val f = folders.blob(blob) ?: return@withContext InstallEnd.Failed(InstallEnd.Failed.Why.NotAnApp, null)
        val pi = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(f.length())
            // CS-50. From Android 12 (API 31) an app that installed itself could otherwise replace itself without a question.
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
        }
        val id = try { pi.createSession(params) } catch (e: Exception) { return@withContext InstallEnd.Failed(InstallEnd.Failed.Why.Other, null) }
        val ended = CompletableDeferred<InstallEnd>()
        Waiting[id] = ended
        try {
            pi.openSession(id).use { s ->
                s.openWrite("app.apk", 0, f.length()).use { out -> f.inputStream().use { it.copyTo(out) }; s.fsync(out) }
                val back = Intent(context, InstallReceiver::class.java).setPackage(context.packageName).putExtra(InstallReceiver.Session, id)
                // How it went comes back as extras of this very intent, so Android has to be able to write into it; it names our own receiver.
                val pending = PendingIntent.getBroadcast(context, id, back, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
                s.commit(pending.intentSender)
            }
        } catch (e: java.io.IOException) {
            Waiting.remove(id); try { pi.abandonSession(id) } catch (_: Exception) { }
            return@withContext InstallEnd.Failed(if (nebrio.platform.FullTellingFileStore.isFull(e, File(folders.root.path).usableSpace)) InstallEnd.Failed.Why.NoRoom else InstallEnd.Failed.Why.Other, null)
        } catch (e: SecurityException) {
            Waiting.remove(id); try { pi.abandonSession(id) } catch (_: Exception) { }
            return@withContext InstallEnd.Failed(InstallEnd.Failed.Why.Forbidden, null)
        }
        try { ended.await() } finally { Waiting.remove(id); if (Waiting.isEmpty()) { Question = null; WaitsForFront.value = false } }
    }

    /** Puts Android's question on the screen if one is held; without a screen in front it stays held. */
    fun showWaitingQuestion() {
        val q = Question ?: return
        // From behind, Android drops it without a word: it waits until the app's screen is really in front.
        val front = bridge.activity?.lifecycle?.currentState?.isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED) == true
        if (front && bridge.start(q)) Question = null
        WaitsForFront.value = Question != null
    }

    companion object {
        internal val Waiting = ConcurrentHashMap<Int, CompletableDeferred<InstallEnd>>()
        @Volatile internal var Question: Intent? = null
        internal val WaitsForFront = MutableStateFlow(false)

        /** PackageInstaller's status, sorted for the core. */
        fun endOf(status: Int): InstallEnd? = when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> null
            PackageInstaller.STATUS_SUCCESS -> InstallEnd.Installed
            PackageInstaller.STATUS_FAILURE_ABORTED -> InstallEnd.Declined
            PackageInstaller.STATUS_FAILURE_CONFLICT -> InstallEnd.Failed(InstallEnd.Failed.Why.OtherSigner, status)
            PackageInstaller.STATUS_FAILURE_STORAGE -> InstallEnd.Failed(InstallEnd.Failed.Why.NoRoom, status)
            PackageInstaller.STATUS_FAILURE_BLOCKED -> InstallEnd.Failed(InstallEnd.Failed.Why.Forbidden, status)
            PackageInstaller.STATUS_FAILURE_INVALID, PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> InstallEnd.Failed(InstallEnd.Failed.Why.NotAnApp, status)
            else -> InstallEnd.Failed(InstallEnd.Failed.Why.Other, status)
        }
    }
}

/**
 * Where Android's installer says how a session went (not exported: only the app's own PendingIntent reaches it). Asking
 * the person (STATUS_PENDING_USER_ACTION) shows Android's question from the app's screen, or when it is next in front.
 */
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra(Session, -1)
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val end = PhoneInstaller.endOf(status)
        if (end == null) {
            val question = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java) ?: return
            PhoneInstaller.Question = question
            PhoneInstaller.WaitsForFront.value = true
            Phone.from(context)?.installer?.showWaitingQuestion()
            return
        }
        PhoneInstaller.Waiting[id]?.complete(end)
    }

    companion object { const val Session = "nebrio.phone.session" }
}
