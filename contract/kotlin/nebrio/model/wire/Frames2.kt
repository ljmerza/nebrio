/**
 * More requests and events (PROTOCOL.md §10; `ts/frames.ts`). A request with a [Request2.feature] is sent only to a
 * server whose `features` announce it; the `when`s over [Request] dispatch every
 * [Request2] to `resultOf2` (Read2.kt) and `writeRequest2` (Writing2.kt), whose own `when`s are exhaustive.
 */
package nebrio.model.wire

import androidx.compose.runtime.Immutable
import nebrio.model.accounts.CompanionStatus
import nebrio.model.accounts.KeptCurrent
import nebrio.model.changes.ChangesTarget
import nebrio.model.changes.ChangesView
import nebrio.model.changes.DiffSide
import nebrio.model.changes.DiffView
import nebrio.model.common.AgentKind
import nebrio.model.common.SessionId
import nebrio.model.connection.Feature
import nebrio.model.schedules.Schedule
import nebrio.model.schedules.ScheduleRun
import nebrio.model.schedules.ScheduleWhat
import nebrio.model.schedules.ScheduleWhen
import nebrio.model.sealed.SealedStatus
import nebrio.model.setup.ToolServerDetails
import nebrio.model.setup.ToolServerSignIn
import nebrio.model.updates.ReleaseNotes

sealed interface Request2<T> : Request<T> { // [Request3], Frames3.kt, is one of these
    /** The feature a server must announce before this is sent. null: every server serves it. */
    val feature: Feature? get() = null
}

// ---- what changed
data class FollowChanges(override val requestId: ReqId, val target: ChangesTarget, override val confirmed: Confirms = emptyList()) : Request2<ChangesView> {
    override val type = "changes.follow"
}
data class UnfollowChanges(override val requestId: ReqId, val target: ChangesTarget, override val confirmed: Confirms = emptyList()) : Request2<DoneResult> {
    override val type = "changes.unfollow"
}
data class ReadDiff(override val requestId: ReqId, val target: ChangesTarget, val folder: String, val path: String, val side: DiffSide, override val confirmed: Confirms = emptyList()) : Request2<DiffView> {
    override val type = "changes.diff"
}

// ---- later
/** [scheduleId] is made when the person first opens the form; [basedOn] is the revision a change starts from. */
data class PutSchedule(
    override val requestId: ReqId, val scheduleId: String, val what: ScheduleWhat, val `when`: ScheduleWhen, val basedOn: String?, val paused: Boolean?,
    override val confirmed: Confirms = emptyList(),
) : Request2<PutSchedule.Result> {
    override val type = "schedule.put"
    @Immutable data class Result(val schedule: Schedule)
}
data class PauseSchedule(override val requestId: ReqId, val scheduleId: String, val paused: Boolean, override val confirmed: Confirms = emptyList()) : Request2<DoneResult> {
    override val type = "schedule.pause"
}
data class RemoveSchedule(override val requestId: ReqId, val scheduleId: String, override val confirmed: Confirms = emptyList()) : Request2<DoneResult> {
    override val type = "schedule.remove"
}
data class RunScheduleNow(override val requestId: ReqId, val scheduleId: String, override val confirmed: Confirms = emptyList()) : Request2<RunScheduleNow.Result> {
    override val type = "schedule.run_now"
    @Immutable data class Result(val run: ScheduleRun)
}

// ---- sealed sessions
data class ReadSealedStatus(override val requestId: ReqId, val refresh: Boolean, override val confirmed: Confirms = emptyList()) : Request2<SealedStatus> {
    override val type = "sealed.status"
}
/** [image]: which of the two; null: the one a start takes when it names none. */
data class BuildSealedImage(override val requestId: ReqId, override val confirmed: Confirms = emptyList(), val image: nebrio.model.sealed.SealedImage? = null) : Request2<DoneResult> {
    override val type = "sealed.image.build"
}

// ---- MCP servers
data class ReadToolServerDetails(override val requestId: ReqId, val agent: AgentKind, val name: String, val folder: String?, val sessionId: SessionId?, override val confirmed: Confirms = emptyList()) : Request2<ToolServerDetails> {
    override val type = "toolserver.details"
}
data class StartToolServerSignIn(override val requestId: ReqId, val agent: AgentKind, val name: String, val folder: String?, override val confirmed: Confirms = emptyList()) : Request2<ToolServerSignIn> {
    override val type = "toolserver.signin.start"
}
/** [address]: where the browser ended, pasted or caught by the app's viewer. */
data class FinishToolServerSignIn(override val requestId: ReqId, val attemptId: String, val address: String, override val confirmed: Confirms = emptyList()) : Request2<ToolServerSignIn> {
    override val type = "toolserver.signin.finish"
    /** The address carries the sign-in's code: never in a log. */
    override fun toString() = "FinishToolServerSignIn(requestId=$requestId)"
}
data class CancelToolServerSignIn(override val requestId: ReqId, val attemptId: String, override val confirmed: Confirms = emptyList()) : Request2<DoneResult> {
    override val type = "toolserver.signin.cancel"
}
data class SwitchSessionToolServer(override val requestId: ReqId, val sessionId: SessionId, val name: String, val on: Boolean, val keepForNewSessions: Boolean, override val confirmed: Confirms = emptyList()) : Request2<DoneResult> {
    override val type = "session.tool_server.switch"
}

// ---- keeping the agents current
/** The switch "keep it current". Turning it on asks for a yes. */
data class SwitchAgentUpkeep(override val requestId: ReqId, val agent: KeptCurrent, val on: Boolean, override val confirmed: Confirms = emptyList()) : Request2<DoneResult> {
    override val type = "agent.update.switch"; override val feature = Feature.AgentUpkeep
}
/** The agent's own updater, off or on again. */
data class SwitchOwnUpdater(override val requestId: ReqId, val agent: KeptCurrent, val on: Boolean, override val confirmed: Confirms = emptyList()) : Request2<DoneResult> {
    override val type = "agent.update.own"; override val feature = Feature.AgentUpkeep
}

// ---- what's new
/** [of]: `server` or `app`. */
data class ReadReleaseNotes(override val requestId: ReqId, val of: String, val since: String?, override val confirmed: Confirms = emptyList()) : Request2<ReleaseNotes> {
    override val type = "release.notes"
}

// =====================================================================================================================
// Events. Subtypes of [ServerEvent] (same package); read by `readEventBody2`.

/** The whole view of a followed target. */
data class ChangesChanged(override val seq: Long, val target: ChangesTarget, val view: ChangesView) : ServerEvent
/** Every schedule, in the order they will go. [lost]: the list was damaged; so many are gone, 0: it can't tell how many. */
data class SchedulesChanged(override val seq: Long, val schedules: List<Schedule>, val lost: Int? = null) : ServerEvent
data class SealedStatusChanged(override val seq: Long, val status: SealedStatus) : ServerEvent
/** null: no sign-in under way. */
data class ToolServerSignInChanged(override val seq: Long, val signIn: ToolServerSignIn?) : ServerEvent
/** Every one of them. */
data class CompanionsChanged(override val seq: Long, val companions: List<CompanionStatus>) : ServerEvent
