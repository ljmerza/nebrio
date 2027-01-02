/**
 * The connection log: what the app did to reach each computer, newest first. An entry has a time, the computer's name as the person
 * knows it, and one of the events below, whose fields are numbers, words of a fixed list and short lines the app has cleaned. Two events were made at an
 * address, and each has a field for its host and one for its port. There is no field for the rest of an address or for the link it came in, so none of
 * that can be in a log somebody pastes for others to read (SAFETY.md CS-56). The device keeps the latest [Limits.CONNECTION_LOG] entries
 * (STORAGE.md §4.3), until the person clears them.
 */
package nebrio.model.connection

import androidx.compose.runtime.Immutable
import nebrio.model.common.Limits
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey

@Immutable
data class ConnectionLogEntry(
    val at: LocalAt,
    val server: ServerKey,
    /** The server's name as shown at the time. */
    val serverName: String,
    /** Tries that belong together (one connection attempt across both ways) share a group. */
    val group: Long,
    val what: What,
)

/** What the network was. No network names (SSIDs), only its kind and whether a VPN was up. */
@Immutable
data class NetworkSeen(val kind: Kind, val vpn: Boolean, val phoneIsHotspot: Boolean) {
    enum class Kind { None, Wifi, Mobile, Ethernet, Other }
}

sealed interface What {
    data class OtherNetwork(val network: NetworkSeen) : What
    /** One try at one address. [detail] is a fixed word or a cut, cleaned error class name; never a raw message. */
    data class Tried(val route: Route, val host: String, val port: Int, val result: TryResult, val tookMillis: Long, val detail: String?) : What
    /**
     * Connected from here on. [clockAheadMillis]: how far the computer's clock is ahead of this device's (behind: less than 0), so that whoever lays
     * this log beside the server's knows which lines of the two belong together.
     */
    data class Settled(val route: Route, val host: String, val port: Int, val clockAheadMillis: Long) : What
    data class Ended(val why: EndReason, val closeCode: Int?, val livedMillis: Long) : What
    data class Waiting(val millis: Long, val cutShortBy: String?) : What
    data class AddressesChanged(val count: Int) : What
    data class VersionChanged(val from: String, val to: String) : What
    data object CertificateRenewed : What
}

/** How one try ended: finer than [OfflineReason], for whoever reads the log. */
enum class TryResult {
    Connected,
    /** The device has no network. */
    NoNetwork,
    NoAnswer, NameNotFound,
    /** The computer refused the port, or something answered that isn't Nebrio. */
    NothingListening, NotNebrio,
    WayInOff, ServerTrouble, SecureConnectionFailed,
    OtherCertificate,
    VersionsApart, DeviceUnknown,
    /** Another way was quicker. */
    GivenUp,
}

enum class EndReason { SilenceTimeout, ClosedByServer, NetworkLost, AppClosed, PersonDisconnected, SwitchedRoute, Removed, CredentialReplaced, /** A frame was missing in the count. */ Gap, /** The first picture couldn't be read. */ Unreadable }
