/**
 * Building blocks shared by every part of the app's model.
 *
 * Conventions used in every package under `nebrio.model`:
 * - Property names equal the JSON field names of PROTOCOL.md, so a class that mirrors a wire object reads field by field.
 *   Where a small nested wire object is flattened, the property joins the path in camel case (`project.folder` →
 *   `projectFolder`, `read.lines` → `readLines`, `cost.saidByAgent` → `costSaidByAgent`, `backgroundCommands.running` →
 *   `behindCount`), and a lone `text` collapses into its parent (`name.text` → `name`, `name.source` → `nameSource`,
 *   `provider.id` → `providerId`). The decoder in `nebrio.model.wire` is the only place that knows both shapes.
 * - A nullable property whose documentation says "null = not known" is absent on the wire; where the wire's `null`
 *   means "known to be none", the documentation says so. Unknown, none and no are never folded together.
 * - Every enum mirroring an open set of wire words has an `Unknown` entry; decoders map any word they don't know to it
 *   and keep the raw word in the neighbouring `…Raw` property where one exists. `Unknown` is never treated as
 *   permission, as "fine" or as "done".
 * - Every sealed hierarchy mirroring a wire union has an `Unrecognised` case holding the raw kind.
 * - Times are server-clock milliseconds ([At]); convert with the server's [ClockOffset] before comparing with the phone.
 */
package nebrio.model.common

import androidx.compose.runtime.Immutable

/** Milliseconds since 1970 UTC on the server's clock. */
typealias At = Long

/** Milliseconds since 1970 UTC on this device's clock. Kept apart from [At] by name; never mixed without [ClockOffset]. */
typealias LocalAt = Long

/** server time − local time, smoothed over the latest readings (snapshot and ticks). */
@JvmInline value class ClockOffset(val millis: Long)

/** The app's own key for a paired server. Made by the app at pairing; actions are bound to it, never to a claimed id. */
@JvmInline value class ServerKey(val value: String)

@JvmInline value class ServerId(val value: String)
@JvmInline value class DeviceId(val value: String)
@JvmInline value class AppMark(val value: String)
@JvmInline value class SessionId(val value: String)
@JvmInline value class AskId(val value: String)
@JvmInline value class ShowingId(val value: String)
@JvmInline value class MessageId(val value: String)
@JvmInline value class RequestId(val value: String)
@JvmInline value class UploadId(val value: String)
@JvmInline value class EntryId(val value: String)
@JvmInline value class HelperId(val value: String)
@JvmInline value class ProviderId(val value: String)
@JvmInline value class AttemptId(val value: String)

/** The agents. */
enum class AgentKind(val wire: String) { ClaudeCode("claude_code"), Codex("codex"), Unknown("") }

/**
 * Text already guarded by the server for showing away from a decision: secrets masked, hidden and direction-changing
 * characters made visible, then cut. The UI must make [cut] and [covered] visible.
 */
@Immutable
data class ShortText(val text: String, val cut: Boolean, val covered: Boolean, val cleaned: Boolean)

/** Money in millionths of a US dollar; exact. */
@JvmInline value class Money(val microUsd: Long)

/** Who settled an ask. */
enum class SettledBy(val wire: String) { Computer("computer"), Nobody("nobody"), OtherDevice("other_device"), Rule("rule"), ThisDevice("this_device"), Unknown("") }

enum class SettledOutcome(val wire: String) {
    AllowedAlways("allowed_always"), AllowedLookups("allowed_lookups"), AllowedOnce("allowed_once"), Answered("answered"),
    Declined("declined"), Gone("gone"), KeptPlanning("kept_planning"), PlanApproved("plan_approved"), Refused("refused"),
    StoppedUnanswered("stopped_unanswered"), Unknown("")
}

@Immutable
data class AskSettlement(val outcome: SettledOutcome, val by: SettledBy, val deviceName: String?, val at: At)

/** Where a conversation went. */
@Immutable
data class SessionMove(val to: SessionId, val how: How, val old: Old, val at: At) {
    enum class How(val wire: String) { Cleared("cleared"), Copied("copied"), MovedAccount("moved_account"), MovedAgent("moved_agent"), MovedProvider("moved_provider"), WentBack("went_back"), Unknown("") }
    enum class Old(val wire: String) { Finished("finished"), Gone("gone"), StillThere("still_there"), Unknown("") }
}

/** The agent's question about trusting a folder, with the digest that ties a yes to these very words. */
@Immutable
data class TrustQuestion(
    val id: String, val folder: String, val words: String, val digest: String,
    /** The new session whose card stands at this question; a no is `session.end` for it. */
    val sessionId: SessionId? = null,
)

/** Words found in a terminal's input box. */
@Immutable
data class TerminalWords(val text: String, val digest: String)

/** Why a file can't be opened. */
@Immutable
data class WontOpen(
    val why: Why,
    val allowIn: AllowIn?,
    val size: Long?,
    val limit: Long?,
    val keptDays: Int?,
) {
    /** A word only where the app draws something of its own for it (PROTOCOL.md §6.10); the rest is in the sentence. */
    enum class Why(val wire: String) {
        AskFirst("ask_first"), KeptShut("kept_shut"), InWords("in_words"), Unknown("")
    }
    enum class AllowIn(val wire: String) { FilesAndFolders("files_and_folders"), FullDiskAccess("full_disk_access"), Unknown("") }
}

/**
 * What stands at stake in one folder when a session stops asking (PROTOCOL.md §4.4). null: not known, and then named in [notKnown].
 * [signedIn]: programs by name whose sign-in lies open to a session there. [safer]: how the same work could run with less at stake.
 */
@Immutable
data class AtStake(
    val uncommittedFiles: Int?, val unpushedCommits: Int?, val noRepository: Boolean,
    val pushesTo: List<String>, val signedIn: List<String>, val notKnown: List<NotKnown>, val safer: List<Safer>,
) {
    enum class NotKnown(val wire: String) { Pushes("pushes"), Repository("repository"), SignIns("sign_ins"), Unknown("") }
    enum class Safer(val wire: String) { Copy("copy"), Isolated("isolated"), Unknown("") }
}

/** The server's demand for an explicit yes (PROTOCOL.md §4.4). */
@Immutable
data class Confirmation(
    val id: String,
    val kind: Kind,
    val kindRaw: String,
    /** Shown whole. */
    val says: String,
    /** The exact command or change, shown whole, never shortened. */
    val command: String?,
    /** Shown every time; can't be turned off. */
    val warning: String?,
    val atStake: AtStake?,
    val expiresAt: At,
) {
    enum class Kind(val wire: String) {
        AgentOwnUpdater("agent_own_updater"), AgentUpdate("agent_update"), AgentUpkeepOn("agent_upkeep_on"), AllowFolder("allow_folder"),
        BringWork("bring_work"),
        DiscardCopies("discard_copies"), DiscardWork("discard_work"), EndJob("end_job"), GoBack("go_back"),
        HandOver("hand_over"), InterruptWork("interrupt_work"), IsolatedAlways("isolated_always"), IsolatedInternetOn("isolated_internet_on"),
        IsolatedSignIn("isolated_signin"), IsolatedWider("isolated_wider"),
        OtherAccount("other_account"), OtherEntry("other_entry"), PaidModel("paid_model"), PaidProvider("paid_provider"), PushWork("push_work"),
        PutBackSealedFile("put_back_sealed_file"), RemoveAccount("remove_account"), RemoveProvider("remove_provider"),
        ReplaceAccount("replace_account"), RereadConversation("reread_conversation"), RestartOutdatedJobs("restart_outdated_jobs"),
        SealedCommandOn("sealed_command_on"), SealedHomeNetwork("sealed_home_network"), SealedNoLimit("sealed_no_limit"),
        SealedOn("sealed_on"), SealedPlaces("sealed_places"), SealedStart("sealed_start"), SealedWriteFolder("sealed_write_folder"),
        SetupRisky("setup_risky"), SignOutEverywhere("sign_out_everywhere"), SkipAskingMode("skip_asking_mode"),
        TakeOffRunningJob("take_off_running_job"), TurnOffQuestions("turn_off_questions"), UseAccount("use_account"), UseEntry("use_entry"), Unknown("")
    }
}

/** A refusal from the server (PROTOCOL.md §5). */
@Immutable
data class Refusal(
    val cause: Cause,
    val causeRaw: String,
    val says: String,
    val retry: Retry,
    val retryAfterSeconds: Int?,
    val limit: Long?,
    val limitUnit: String?,
    val size: Long?,
    val update: UpdateSide?,
    val settled: AskSettlement?,
    val moved: SessionMove?,
    val confirmation: Confirmation?,
    val trust: TrustQuestion?,
    val terminalWords: TerminalWords?,
    val howAtTerminal: String?,
    val file: WontOpen?,
    val field: String?,
    /** With `would_ask`: what would have been asked with nobody there. Null: not said. */
    val wouldAsk: String? = null,
    /** With `folder_changed`: how the real folder stands now. */
    val realFolder: RealFolder? = null,
) {
    @Immutable data class RealFolder(val state: nebrio.model.sealed.RealFolderNow.State, val files: List<String>)

    enum class Cause(val wire: String) {
        AlreadySettled("already_settled"), Busy("busy"), CertificateNeeded("certificate_needed"), CodeSpent("code_spent"),
        CodeWrong("code_wrong"), DeviceUnknown("device_unknown"), FeatureOff("feature_off"),
        FileRefused("file_refused"), FolderChanged("folder_changed"), FolderGone("folder_gone"), Forbidden("forbidden"), Gone("gone"),
        /** Isolated sessions have no internet on this server: a way to the switch stands beside it. */
        InternetOff("internet_off"), Invalid("invalid"), MachineCannot("machine_cannot"), MenuChanged("menu_changed"),
        Moved("moved"), MovedOn("moved_on"), NeedsConfirmation("needs_confirmation"), NeedsTrust("needs_trust"),
        NoCodeShowing("no_code_showing"),
        /** Too little free on the disk ([Refusal.field] null), or the session has written as much as it may (`disk`). */
        NoRoom("no_room"), NotControllable("not_controllable"), NotPushed("not_pushed"), NotShut("not_shut"),
        ServerBroke("server_broke"), ServerTooOld("server_too_old"), Stale("stale"), TerminalHasWords("terminal_has_words"),
        TooLarge("too_large"), TooManyCodes("too_many_codes"), VersionMismatch("version_mismatch"), WaitFirst("wait_first"),
        WouldAsk("would_ask"), Unknown("")
    }
    enum class Retry(val wire: String) { Later("later"), No("no"), Now("now"), Unknown("") }
    enum class UpdateSide(val wire: String) { App("app"), Server("server"), Unknown("") }

    /** "Try again" is offered only for these (and for the app's own "nothing answered" and "took too long"). */
    val offersRetry: Boolean get() = retry == Retry.Now || retry == Retry.Later
}

/**
 * What became of something the person asked for (PROTOCOL.md §4.3). [NotKnown] is real: the connection can drop after
 * the server acted and before it said so.
 */
sealed interface Outcome<out T> {
    data class Succeeded<T>(val value: T, val repeat: Boolean) : Outcome<T>
    data class Refused(val refusal: Refusal) : Outcome<Nothing>
    /** Nothing answered, or it took too long. */
    data class NotKnown(val why: Why) : Outcome<Nothing> {
        enum class Why { NothingAnswered, TookTooLong, AnswerUnreadable }
    }
}

/** The plain "it is done" result; [already] = it was already so. */
@Immutable
data class Done(
    val already: Boolean,
    /** `session.restart` only: the model it moved to. null: it stayed. */
    val modelNow: nebrio.model.accounts.ModelRef? = null,
    /** `session.restart` with another account only: the new session it goes on as. */
    val goesOnAs: SessionId? = null,
    /** `session.restart` with another account only: it went on from a text of what was said, not from the conversation. */
    val handedOver: Boolean = false,
)
