/**
 * The facts about a server that every screen shares, as decoded from `snapshot` and its `*_changed` events
 * (PROTOCOL.md §3.3; `ts/connection.ts`). Owned by the server; the app only mirrors them.
 */
package nebrio.model.connection

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.DeviceId
import nebrio.model.common.Limits
import nebrio.model.common.ServerId

@Immutable
data class Address(val host: String, val port: Int)

enum class MachineKind(val wire: String) {
    Mac("mac"), Linux("linux"), LinuxUnderWindows("linux_under_windows"), Container("container"), CloudMachine("cloud_machine"), Other("other"), Unknown("");
    /** Wording: "your Mac" for [Mac], "your server" otherwise. */
    val isMac: Boolean get() = this == Mac
}

enum class Platform(val wire: String) { Android("android"), Desktop("desktop"), Unknown("") }

/** The certificate an app pins, and the one it will move to. */
@Immutable
data class WhoServes(
    /** Its certificate's fingerprint: the DER, hashed with SHA-256, in hex. */
    val fingerprint: String,
    val notAfter: At,
    /** Learnt only over an authenticated connection; added to the pins so trust carries over. */
    val successor: Successor?,
) {
    @Immutable data class Successor(val fingerprint: String, val notBefore: At, val notAfter: At)
}

/** The battery of a Mac or a Linux laptop. In [ServerFacts.battery], null = not read yet; [None] = no battery to speak of (say nothing). */
sealed interface Battery {
    data object None : Battery
    @Immutable
    data class Reading(val percent: Int, val power: Power, val enoughForMinutes: Int?, val readAt: At) : Battery {
        enum class Power(val wire: String) { Charging("charging"), OnBattery("on_battery"), PluggedNotCharging("plugged_not_charging"), Unknown("") }
        /** Only on battery. What was said is said again once the charge was above [Limits.BATTERY_ANEW]. */
        val runsShort: Boolean get() = power == Power.OnBattery && percent <= Limits.BATTERY_RUNS_SHORT
        val runsOut: Boolean get() = power == Power.OnBattery && percent <= Limits.BATTERY_RUNS_OUT
    }
    data class Unrecognised(val kind: String) : Battery
}

/** Named server features (PROTOCOL.md §7). A feature not listed is hidden, or explained as "the server needs updating". */
enum class Feature(val wire: String) {
    ActivityReport("activity_report"), AfterTurnPrompts("after_turn_prompts"), AgentSetup("agent_setup"), AgentUpdate("agent_update"),
    AgentUpkeep("agent_upkeep"), AllowedFolders("allowed_folders"), AppLogs("app_logs"), Codex("codex"), ContinueAfterSignIn("continue_after_signin"), Copilot("copilot"),
    EditQueued("edit_queued"), GoBack("go_back"), Health("health"), IsolatedBrowser("isolated_browser"),
    IsolatedByItself("isolated_by_itself"), IsolatedChoices("isolated_choices"), IsolatedInternet("isolated_internet"),
    IsolatedKept("isolated_kept"), IsolatedPush("isolated_push"), IsolatedRoom("isolated_room"), MoveAgent("move_agent"),
    MoveProvider("move_provider"), Providers("providers"), RefusedCalls("refused_calls"), RunsOn("runs_on"),
    ScheduledMessages("scheduled_messages"), Sealed("sealed"), SealedLess("sealed_less"), Search("search"), SelfUpdate("self_update"),
    ServerLog("server_log"), SideQuestions("side_questions"), Terminal("terminal"), WebPages("web_pages"), Unknown("")
}

/** What this machine can do, so nothing is offered and then refused. */
@Immutable
data class MachineCan(
    /** Whether somebody at the computer can finish a sign-in there, so that no code has to be carried over (`signin.on_computer`). */
    val signInOnScreen: Boolean,
    /** The computer may go to sleep by itself; null = not known. Lets an offline server read as "may be asleep". */
    val maySleep: Boolean?,
    /** null = the server doesn't know about sealed sessions. */
    val sealed: Sealed?,
) {
    sealed interface Sealed {
        data class Possible(val homeNetworkPossible: Boolean) : Sealed
        data class Impossible(val why: Why) : Sealed {
            enum class Why(val wire: String) { CannotIsolateNetwork("cannot_isolate_network"), Container("container"), NoContainerTool("no_container_tool"), NotLinux("not_linux"), TurnedOff("turned_off"), Unknown("") }
        }
    }
}

@Immutable
data class ServerFacts(
    val serverId: ServerId,
    /** Its latest name for itself; shown instead of the name from pairing once heard. */
    val name: String,
    val machine: MachineKind,
    val version: String,
    val speaks: List<Int>,
    val identity: WhoServes,
    val addresses: List<Address>,
    val statedAddress: Address?,
    /** null = not read yet. */
    val battery: Battery?,
    val features: Set<Feature>,
    val can: MachineCan,
    val projectsFolder: String,
    val startedAt: At,
    /** The server's IANA time zone, for schedules. null: not known. */
    val timeZone: String? = null,
)

/** One folder with a yes (PROTOCOL.md §6.7). [deviceName]: where the yes came from, by the name it had then. */
@Immutable
data class AllowedFolder(val folder: String, val since: At, val deviceName: String)

@Immutable
data class ServerSettings(
    /** Folders beside the projects folder that every paired device may look into, by the alphabet; a yes for each. */
    val allowedFolders: List<AllowedFolder>,
    /** null = the server doesn't know the switch: show "this server needs updating" in its place. */
    val continueAfterSignIn: Boolean?,
    val withCodex: Boolean?,
    /** null: not said. */
    val sealed: Boolean? = null,
    val sealedHomeNetwork: Boolean? = null,
    val sealedCommand: Boolean? = null,
    /** null: not said. */
    val sealedLimit: nebrio.model.sealed.SealedLimit? = null,
    /** What new sessions are told about isolated ones. null: not said. */
    val isolatedNote: nebrio.model.sealed.IsolatedNote? = null,
    /** With "always": the agent's own workflows. null: a server without `isolated_by_itself`. */
    val isolatedWorkflows: nebrio.model.sealed.IsolatedWorkflows? = null,
    /** null = the server doesn't know the switch. */
    val newestModel: Boolean? = null,
    /** Every isolated session an agent starts has no internet. null: the server doesn't know the switch. */
    val agentsNoInternet: Boolean? = null,
    /** Isolated sessions may reach more than their maker. null: the server doesn't know the switch, and each start chooses. */
    val isolatedInternet: Boolean? = null,
    /** null: a server without `isolated_room`. */
    val isolatedRoom: nebrio.model.sealed.RoomSettings? = null,
)

/** What the server found in one of its own files. Shown once, like the word that a device was paired. */
@Immutable
data class ServerNotice(/** `changed_outside`, `internet_off`, `newer_version`, `not_sent`, `set_aside`. */ val kind: String, val says: String, val at: At)

@Immutable
data class DeviceListing(
    val deviceId: DeviceId,
    val name: String,
    val model: String,
    val platform: Platform,
    val pairedAt: At,
    /** null = never connected since pairing. */
    val lastConnectedAt: At?,
    val connectedNow: Boolean,
    val thisDevice: Boolean,
)

/** The app on offer. In the picture, null = known: nothing on offer. [trial]: the build to try, an app of its own. */
@Immutable
data class AppOffer(val version: String, val versionCode: Long, val size: Long?, val sha256: String, val source: Source, val trial: Boolean = false) {
    /** Whether an app that is installed could be brought up to this one. Android takes the build to try for another app than the released one. */
    fun updates(trialInstalled: Boolean, installedCode: Long): Boolean = trial == trialInstalled && versionCode > installedCode

    enum class Source(val wire: String) { PlacedByOwner("placed_by_owner"), Release("release"), Unknown("") }
}

@Immutable
data class ServerUpdate(
    val switch: Switch,
    val now: Now,
    /** null = no update has gone in yet. */
    val last: Last?,
    /** null = nothing has gone wrong. */
    val failure: Failure?,
    val lastLookedAt: At?,
) {
    sealed interface Switch {
        data class Available(val on: Boolean) : Switch
        data class Impossible(val why: Why, val howToUpdate: String) : Switch {
            enum class Why(val wire: String) { Container("container"), Mac("mac"), NotAService("not_a_service"), NotPublished("not_published"), SourceCheckout("source_checkout"), SystemPackage("system_package"), Unknown("") }
        }
    }
    enum class Now(val wire: String) { Checking("checking"), Downloading("downloading"), Idle("idle"), Installing("installing"), PuttingBack("putting_back"), Restarting("restarting"), Unknown("") }
    @Immutable data class Last(val from: String, val to: String, val at: At)
    @Immutable
    data class Failure(/** null: the address of the releases is itself wrong. */ val release: String?, /** Nothing to do: `no_connection`, `bad_release`, `did_not_start`; to be mended at the computer: `no_room`, `not_permitted`, `computer_too_old`. */ val why: String, val says: String, val at: At, /** null = it has given up on this release. */ val nextTryAt: At?)
}

@Immutable
data class ServerLogState(val on: Boolean, val endsAt: At?, val size: Long)
