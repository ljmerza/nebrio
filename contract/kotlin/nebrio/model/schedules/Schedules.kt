/**
 * Things set to go later (`ts/schedules.ts`; PROTOCOL.md §10.2). Owned by the server; times of day are
 * in the server's time zone (`ServerFacts.timeZone`). At most [nebrio.model.common.Limits.SCHEDULES] on one server.
 */
package nebrio.model.schedules

import androidx.compose.runtime.Immutable
import nebrio.model.accounts.Caution
import nebrio.model.common.AgentKind
import nebrio.model.common.At
import nebrio.model.common.DeviceId
import nebrio.model.common.MessageId
import nebrio.model.common.SessionId
import nebrio.model.sessions.AttachmentRef

sealed interface ScheduleWhen {
    data class AtTime(val at: At) : ScheduleWhen
    data class LimitLifts(val agent: AgentKind) : ScheduleWhen
    /** [time] is `HH:MM`. */
    data class Daily(val time: String) : ScheduleWhen
    data class Weekdays(val time: String) : ScheduleWhen
    /** [days]: 1 Monday … 7 Sunday. */
    data class Days(val days: List<Int>, val time: String) : ScheduleWhen
    data class Unrecognised(val kind: String) : ScheduleWhen
}

sealed interface ScheduleWhat {
    data class Message(val sessionId: SessionId, val text: String, val attachments: List<AttachmentRef>) : ScheduleWhat
    data class Start(
        val folder: String, val agent: AgentKind, val caution: Caution, val providerId: String?, val model: String?, val effort: String?,
        val firstText: String, val firstAttachments: List<AttachmentRef>, val sealed: Sealed?,
        /** The entry it runs on; only to servers with `runs_on`. */
        val runsOn: String? = null,
    ) : ScheduleWhat {
        @Immutable data class Sealed(val network: String, val readFolders: List<String>, val writeFolders: List<String>, val onCopy: Boolean = false, val less: nebrio.model.sealed.SealedLess? = null, val more: nebrio.model.sealed.SealedStartMore? = null, /** It holds a field or a word only a newer server knows. Said so, and never written back: a limit would be lost without a word. */ val notAllKnown: Boolean = false)
    }
    data class Unrecognised(val kind: String) : ScheduleWhat
}

@Immutable
data class ScheduleRun(val at: At, val result: Result, val says: String?, val sessionId: SessionId?, val messageId: MessageId?) {
    enum class Result(val wire: String) {
        Failed("failed"), Sent("sent"), SentLate("sent_late"), SkippedMissed("skipped_missed"),
        SkippedPreviousWaiting("skipped_previous_waiting"), Started("started"), Unknown("")
    }
}

sealed interface ScheduleState {
    data object Waiting : ScheduleState
    data class Due(val since: At, val waitingFor: WaitingFor) : ScheduleState {
        enum class WaitingFor(val wire: String) { AgentNotReady("agent_not_ready"), AskOpen("ask_open"), Limit("limit"), Memory("memory"), SessionBusy("session_busy"), WordsInTerminal("words_in_terminal"), Unknown("") }
    }
    data class Stopped(val why: Why, val at: At, val says: String) : ScheduleState {
        enum class Why(val wire: String) { Failures("failures"), FilesGone("files_gone"), /** Set again by the server once the internet is on. */ InternetOff("internet_off"), SetterRemoved("setter_removed"), Unknown("") }
    }
    data class Ended(val why: Why, val at: At, val says: String) : ScheduleState {
        enum class Why(val wire: String) { Done("done"), FolderGone("folder_gone"), SessionGone("session_gone"), Unknown("") }
    }
    data class Unrecognised(val kind: String) : ScheduleState
}

@Immutable
data class Schedule(
    val id: String,
    val revision: String,
    val what: ScheduleWhat,
    val `when`: ScheduleWhen,
    val paused: Boolean,
    val nextAt: At?,
    val state: ScheduleState,
    val last: ScheduleRun?,
    val failuresInRow: Int,
    val setByDeviceId: DeviceId,
    val setByDeviceName: String,
    val setAt: At,
)
