/**
 * Updating the phone app from the owner's own server. The server offers; the app checks the file is
 * a newer Nebrio; Android confirms every time and enforces the signature. The desktop never updates itself.
 */
package nebrio.model.updates

import androidx.compose.runtime.Immutable
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.connection.AppOffer

/** Several servers may have an app to offer; this is the newest of them. It goes when its server is forgotten. */
@Immutable
data class UpdateOffer(val from: ServerKey, val offer: AppOffer)

/** One update, as the person goes through it. Pressing twice doesn't start two. */
@Immutable
data class AppUpdate(val offer: UpdateOffer, val stage: Stage, val startedAt: LocalAt) {
    sealed interface Stage {
        /** Android needs permission for this app to install apps: explain, open the page, carry on when granted. */
        data object NeedsInstallPermission : Stage
        /** [size] null = not known; progress shows bytes. */
        data class Downloading(val received: Long, val size: Long?) : Stage
        /** Checking: same application id, newer version code, SHA-256 equal to the offer's. */
        data object Checking : Stage
        /** Android's own question is up (STATUS_PENDING_USER_ACTION); if the person wandered off, it waits for them. */
        data object WaitingForAndroid : Stage
        data class Installed(val version: String) : Stage
        /** The person said no to Android, or cancelled before: the file stays ready (a day at most). */
        data class Ready(val file: String) : Stage
        data class Failed(val why: Why, val androidStatus: Int?) : Stage
    }
    /** By what the person does: tries again; makes room; sees to it at the computer; changes the phone's rules; removes the app and installs it afresh. */
    enum class Why {
        BrokeOff, NoRoom,
        /** The server has no such file any more; or the file is no newer Nebrio, or isn't the one that was offered. */
        NoFile, NotUsable,
        /** The phone's rules forbid installing apps. */
        NotPermitted,
        /** Signed by another key. The only way loses this phone's pairings, which is said before. */
        OtherSigner;
        /** The app on the phone is as it was: said with every one of them. */
        val nothingChanged: Boolean get() = true
    }
}
