package nebrio.phone

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import nebrio.platform.FileStore
import nebrio.screens.apps.Kept

/**
 * The way from the app's parts to the screen in front. Android puts its questions and opens its own screens (the pickers, the
 * camera app, "save as", the installer's question) only for an activity, and answers that activity; the parts have none.
 * So [PhoneActivity] lends itself while it is there, and a part that asks waits here for the answer.
 *
 * One question at a time, until it is answered: what is on the screen stays there though whoever asked has gone, and its
 * answer mustn't be taken for the next one's. With no screen, or one that goes before the answer, nobody has answered.
 */
class ActivityBridge {
    private val permissions = Way(ActivityResultContracts.RequestPermission())
    private val screens = Way(ActivityResultContracts.StartActivityForResult())
    private val one = Mutex()

    @Volatile var activity: ComponentActivity? = null
        private set

    /** Called in the activity's onCreate: Android takes such a loan only before the activity starts. */
    fun attach(a: ComponentActivity) {
        activity = a
        permissions.openTo(a); screens.openTo(a)
    }

    fun detach(a: ComponentActivity) {
        if (activity !== a) return
        activity = null
        permissions.close(); screens.close()
    }

    /** The person's answer to Android's question for [permission], a yes at once where they have said it before; null when nobody answered. */
    suspend fun permission(permission: String): Boolean? = activity?.let { a ->
        if (ContextCompat.checkSelfPermission(a, permission) == PackageManager.PERMISSION_GRANTED) true else asked(permissions, permission)
    }

    /** What one of the system's screens gave back; cancelled when nothing could open it, or it was left. */
    suspend fun result(intent: Intent): ActivityResult = asked(screens, intent) ?: ActivityResult(Activity.RESULT_CANCELED, null)

    private suspend fun <I, O> asked(way: Way<I, O>, what: I): O? = one.withLock { withContext(NonCancellable + Dispatchers.Main.immediate) { way.ask(what) } }

    /** Starts a screen of the system's from the activity in front; false when there is none or nothing takes it. */
    fun start(intent: Intent): Boolean {
        val a = activity ?: return false
        return try { a.startActivity(intent); true } catch (_: ActivityNotFoundException) { false } catch (_: SecurityException) { false }
    }

    /** Android asks the person this one thing for us. All four steps, from borrowing it to closing it, happen on the main thread. */
    private class Way<I, O>(private val kind: ActivityResultContract<I, O>) {
        private var launcher: ActivityResultLauncher<I>? = null
        private var waiting: CompletableDeferred<O?>? = null

        fun openTo(a: ComponentActivity) { close(); launcher = a.registerForActivityResult(kind, ::answer) }
        fun close() { launcher = null; answer(null) }
        private fun answer(with: O?) { waiting?.complete(with); waiting = null }

        suspend fun ask(what: I): O? {
            val to = launcher ?: return null
            val answer = CompletableDeferred<O?>().also { waiting = it }
            // Nothing on this phone opens it, or Android won't let the app: as good as no answer.
            try { to.launch(what) } catch (_: ActivityNotFoundException) { answer(null) } catch (_: SecurityException) { answer(null) }
            return answer.await()
        }
    }
}

/**
 * One of the permissions a person is asked for. Android says whether it is given, and nowhere whether it was ever asked
 * for, which is what tells "not yet" from "no". So that is kept, in [file] among the phone's own; only a question the
 * person answered counts.
 */
class Permission(private val context: Context, private val bridge: ActivityBridge, private val own: FileStore, private val name: String, private val file: String) {
    val given: Boolean get() = ContextCompat.checkSelfPermission(context, name) == PackageManager.PERMISSION_GRANTED
    val refused: Boolean get() = !given && Kept.read(own, file)?.let { Kept.bool(it, "asked") } == true

    /** Whether the person says yes. */
    suspend fun ask(): Boolean {
        val answer = bridge.permission(name) ?: return false
        Kept.write(own, file, mapOf("asked" to true))
        return answer
    }
}
