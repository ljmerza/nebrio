/**
 * The app's servers: what it keeps to reach and trust each one (on disk), how each is doing now (in memory), and which
 * one is on screen. DESIGN.md §5 explains the life of each.
 */
package nebrio.model.connection

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.ClockOffset
import nebrio.model.common.DeviceId
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerId
import nebrio.model.common.ServerKey

/**
 * What the app keeps for one paired server, until it is forgotten (STORAGE.md §4.1). Enough to reach it after a
 * restart, be sure it is the right one, and be let in, without the person doing anything.
 */
@Immutable
data class ServerRecord(
    val key: ServerKey,
    /** The server's claimed id. A claim: two records may carry the same one (a stranger copying it); never used to decide sameness. */
    val serverId: ServerId,
    /** The name from pairing, shown until the server has been heard from. */
    val pairedName: String,
    /** The latest name the server gave; null until heard from. */
    val lastName: String?,
    val machine: MachineKind,
    /** Certificates accepted for this server. Sameness of computers is decided only by these. */
    val pins: List<Pin>,
    /** The last known direct addresses (from the server, never from elsewhere). */
    val directAddresses: List<Address>,
    /** The address from the link when different from the direct ones (e.g. a VPN name). */
    val pairedAddress: Address?,
    val deviceId: DeviceId,
    /** This device's certificate for this server (DER) and its end; an ended one still asks for the next. Its private key is the installation's one key. */
    val certificate: DeviceCertificate,
    val pairedAt: At,
    /** Order of pairing: the order servers are stepped through. */
    val ordinal: Int,
    /** Set when the server said this device isn't known any more. Only `device_unknown` and close code 4330 set it (4110 is a server that restarts). */
    val unpairedAt: LocalAt?,
    /** The person chose to disconnect; stays through restarts and updates until they connect again. null: not so. */
    val disconnectedAt: LocalAt?,
) {
    @Immutable data class Pin(val fingerprint: String, val notBefore: At?, val notAfter: At)
    @Immutable data class DeviceCertificate(val der: ByteArray, val notAfter: At, val renewFrom: At)
}

/**
 * Why the device's keychain gives nothing; each has a sentence and a way out of its own. None of them is ever "unpaired" or "lost".
 * [Locked]: open it, then try again. [Refused]: the person or the system said no to this app. [Silent]: it doesn't answer.
 * [Missing]: this computer has none; a file only the owner can read takes its place, which is said. [Lying]: it says "saved" and gives back something else.
 */
enum class KeychainTrouble { Locked, Refused, Silent, Missing, Lying }

/** The two ways to a server (PROTOCOL.md §1.2). */
enum class Route { Direct, PairedAddress }

/**
 * How a server is doing, answering "can I use it now, if not why not, and will it sort itself out".
 * What is said about the route is true of the connection open now.
 */
sealed interface Reachability {
    /** The first moments after opening, when nothing is known: looks like connecting, never like offline. */
    data object Connecting : Reachability
    data class Connected(val route: Route, val address: Address, val since: LocalAt) : Reachability
    /** No connection for less time than makes "offline" ([nebrio.model.common.Limits.OFFLINE_AFTER_MS]): still "reconnecting". */
    data class Reconnecting(val failures: Int, val nextTryAt: LocalAt) : Reachability
    /** No connection for [nebrio.model.common.Limits.OFFLINE_AFTER_MS] or longer. [nextTryAt] null = no countdown (e.g. the phone itself is offline). */
    data class Offline(val reason: OfflineReason, val perRoute: Map<Route, OfflineReason>, val nextTryAt: LocalAt?, val since: LocalAt) : Reachability
    /** The two sides can't talk; can't be put away. [offer] is the newer app on offer, if any. */
    data class VersionsApart(val update: PairingFailure.VersionsApart.Side, val offer: AppOffer?) : Reachability
    /** The server no longer recognises this device: whole screen, offer to pair again. Not "offline". */
    data object Unpaired : Reachability
    /** The keychain gives nothing ([ServerView.keychain] says why); neither unpaired nor lost. Offers try again, or give up on this server. */
    data object WaitingForKeychain : Reachability
    /** The person chose to disconnect: kept on disk, and quiet until the person connects again. */
    data object DisconnectedByPerson : Reachability
}

/**
 * Why a server is offline, in the order of what the person does about it (DESIGN.md §5.3): sees to the device; to the
 * computer or the network between; makes sure which computer it is. Where the ways differ, the last of these is the headline.
 */
enum class OfflineReason {
    PHONE_NO_NETWORK,
    /** "May be asleep" where the machine may sleep. */
    NO_ANSWER,
    NOT_RUNNING,
    /** Close code 4310: turned off at the computer. */
    WAY_IN_OFF,
    SERVER_TROUBLE,
    OTHER_IDENTITY,
}

/**
 * Everything the app knows about one server's present, from the last snapshot and the events since. Replaced whole by
 * each snapshot. Shown while offline, marked old with [heardAt].
 */
@Immutable
data class ServerPicture(
    val facts: ServerFacts,
    val settings: ServerSettings,
    val devices: List<DeviceListing>,
    val appOffer: AppOffer?,
    /** null = the server doesn't know the feature (no switch shown). */
    val serverUpdate: ServerUpdate?,
    val serverLog: ServerLogState?,
    val sessions: Map<nebrio.model.common.SessionId, nebrio.model.sessions.SessionSummary>,
    val activity: Map<nebrio.model.common.SessionId, nebrio.model.sessions.SessionActivity>,
    val agents: Map<nebrio.model.common.AgentKind, nebrio.model.accounts.AgentOnServer>,
    /** null = the server doesn't know providers. */
    val providers: List<nebrio.model.accounts.Provider>?,
    val signIn: nebrio.model.accounts.SignIn?,
    /** Programs only kept current. null = the server doesn't know the feature. */
    val companions: List<nebrio.model.accounts.CompanionStatus>?,
    /** null here and below = not said: the server doesn't know the feature, and nothing is said of it, never "none". */
    val schedules: List<nebrio.model.schedules.Schedule>? = null,
    /** From `schedules_changed`: how many were lost with a damaged file; 0 = some, and it can't tell how many; null = none. */
    val schedulesLost: Int? = null,
    val sealedStatus: nebrio.model.sealed.SealedStatus? = null,
    val sealedLine: nebrio.model.sealed.SealedLineState? = null,
    val isolatedChoices: nebrio.model.sealed.IsolatedChoices? = null,
    val isolatedAnswers: List<nebrio.model.sealed.OwnAnswers>? = null,
    /** null = no sign-in to an MCP server under way. */
    val toolServerSignIn: nebrio.model.setup.ToolServerSignIn? = null,
    val accounts: List<nebrio.model.accounts.AccountsOfAgent>? = null,
    /** null: a server without `runs_on`, or without Claude Code. */
    val runsOn: nebrio.model.accounts.RunsOn? = null,
    val speech: nebrio.model.speech.SpeechStatus? = null,
    /** Sessions whose latest state this app couldn't read: the row they had stays, marked "May be out of date" (PROTOCOL.md §1.6). */
    val sessionsOld: Set<nebrio.model.common.SessionId> = emptySet(),
    val bootId: String,
    /** The `seq` of the last event applied; a gap means reconnect. */
    val seq: Long,
    /** When the picture was last known true (local clock): the moment the connection was last alive. */
    val heardAt: LocalAt,
    val clock: ClockOffset,
)

/** One server as the app holds it while running. */
@Immutable
data class ServerView(val record: ServerRecord, val reachability: Reachability, val picture: ServerPicture?, /** null: it gives what it holds. */ val keychain: KeychainTrouble? = null) {
    /** The name to show: its latest, else the one from pairing. */
    val name: String get() = picture?.facts?.name ?: record.lastName ?: record.pairedName
    /** Whether the picture is live. When false, everything shown is marked old and nothing can be answered or changed. */
    val live: Boolean get() = reachability is Reachability.Connected && picture != null
}

/** What is on screen: one server, or all of them together (remembered). */
sealed interface Scope {
    data class OneServer(val key: ServerKey) : Scope
    /** The combined view. [visiting] is the server of a session opened from it, for as long as that visit lasts. */
    data class AllServers(val lastChosen: ServerKey, val visiting: ServerKey?) : Scope
}
