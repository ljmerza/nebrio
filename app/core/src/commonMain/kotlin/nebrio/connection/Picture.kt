package nebrio.connection

import nebrio.model.common.At
import nebrio.model.common.ClockOffset
import nebrio.model.common.LocalAt
import nebrio.model.common.SessionId
import nebrio.model.connection.ServerPicture
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.AccountsChanged
import nebrio.model.wire.ChangesChanged
import nebrio.model.wire.CompanionsChanged
import nebrio.model.wire.IsolatedAnswersChanged
import nebrio.model.wire.IsolatedChoicesChanged
import nebrio.model.wire.Json
import nebrio.model.wire.JsonLimits
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.model.wire.JsonSyntaxError
import nebrio.model.wire.JsonValue
import nebrio.model.wire.RunsOnChanged
import nebrio.model.wire.SchedulesChanged
import nebrio.model.wire.SealedLineChanged
import nebrio.model.wire.SealedStatusChanged
import nebrio.model.wire.ServerEvent
import nebrio.model.wire.SpeechChanged
import nebrio.model.wire.ToolServerSignInChanged

/**
 * The picture of one server (DESIGN §2, PROTOCOL.md §3.2): replaced whole by each snapshot, changed one unit at a time
 * by each event. Pure functions; [ServerConnection] holds the result in a flow.
 */
object Pictures {
    /** [s] as the whole picture. A session in it that can't be read isn't taken for gone: its row from [before] stays, marked old. */
    fun begunFrom(s: ServerEvent.Snapshot, heardAt: LocalAt, clock: ClockOffset, before: ServerPicture? = null): ServerPicture {
        val old = s.sessionsUnread.mapNotNull { before?.sessions?.get(it) }.associateBy { it.id }
        return ServerPicture(
            facts = s.server, settings = s.settings, devices = s.devices, appOffer = s.appOffer, serverUpdate = s.serverUpdate,
            serverLog = s.serverLog, sessions = s.sessions.associateBy { it.id } + old, activity = s.activity, agents = s.agents.associateBy { it.agent },
            providers = s.providers, signIn = s.signIn, companions = s.companions, bootId = s.bootId, seq = s.seq, heardAt = heardAt, clock = clock,
            schedules = s.schedules, sealedStatus = s.sealedStatus, toolServerSignIn = s.toolServerSignIn,
            sealedLine = s.sealedLine, accounts = s.accounts, speech = s.speech, isolatedChoices = s.isolatedChoices,
            isolatedAnswers = s.isolatedAnswers, runsOn = s.runsOn, sessionsOld = old.keys,
        )
    }

    /** [e] applied to [p]. Applying the same event twice is harmless (whole units). */
    fun apply(p: ServerPicture, e: ServerEvent, heardAt: LocalAt): ServerPicture {
        val q = when (e) {
            is ServerEvent.Snapshot -> return begunFrom(e, heardAt, p.clock, p)
            is ServerEvent.ServerChanged -> p.copy(facts = e.server)
            is ServerEvent.SettingsChanged -> p.copy(settings = e.settings)
            is ServerEvent.DevicesChanged -> p.copy(devices = e.devices)
            is ServerEvent.AppOfferChanged -> p.copy(appOffer = e.appOffer)
            is ServerEvent.ServerUpdateChanged -> p.copy(serverUpdate = e.serverUpdate)
            is ServerEvent.ServerLogChanged -> p.copy(serverLog = e.serverLog)
            is ServerEvent.SessionChanged -> p.with(e.session).copy(sessionsOld = p.sessionsOld - e.session.id)
            is ServerEvent.SessionGone -> p.copy(sessions = p.sessions - e.sessionId, activity = p.activity - e.sessionId, sessionsOld = p.sessionsOld - e.sessionId)
            is ServerEvent.SessionActivityEvent -> p.copy(activity = p.activity + (e.sessionId to e.activity))
            is ServerEvent.AskSettled -> p.sessions[e.sessionId]?.let { s -> p.with(s.copy(asks = s.asks.filter { it.id != e.askId })) } ?: p
            is ServerEvent.AgentChanged -> p.copy(agents = p.agents + (e.agent.agent to e.agent))
            is ServerEvent.ProvidersChanged -> p.copy(providers = e.providers)
            is ServerEvent.SignInChanged -> p.copy(signIn = e.signIn)
            is SchedulesChanged -> p.copy(schedules = e.schedules, schedulesLost = e.lost)
            is SealedStatusChanged -> p.copy(sealedStatus = e.status)
            is ToolServerSignInChanged -> p.copy(toolServerSignIn = e.signIn)
            // Followed changes are held by [ChangesHub], beside the picture.
            is ChangesChanged -> p
            is SealedLineChanged -> p.copy(sealedLine = e.line)
            is AccountsChanged -> p.copy(accounts = e.accounts)
            is RunsOnChanged -> p.copy(runsOn = e.runsOn)
            is CompanionsChanged -> p.copy(companions = e.companions)
            is SpeechChanged -> p.copy(speech = e.speech)
            is IsolatedChoicesChanged -> p.copy(isolatedChoices = e.choices)
            is IsolatedAnswersChanged -> p.copy(isolatedAnswers = e.answers)
            is ServerEvent.MessageReturned, is ServerEvent.SideAnswer, is ServerEvent.ChatUpdate,
            is ServerEvent.SetupFilesChanged, is ServerEvent.Unrecognised -> p
        }
        return q.copy(seq = e.seq, heardAt = heardAt)
    }

    private fun ServerPicture.with(s: SessionSummary) = copy(sessions = sessions + (s.id to s))

    /** An event that couldn't be read ([lost]): only its number counts, and a session it was about is older than the server's. */
    internal fun unread(p: ServerPicture, lost: Unread, heardAt: LocalAt): ServerPicture =
        p.copy(seq = lost.seq, heardAt = heardAt, sessionsOld = if (lost.session != null && lost.session in p.sessions) p.sessionsOld + lost.session else p.sessionsOld)
}

/** What can still be told of an event that can't be read (PROTOCOL.md §1.6): its number, and the session it changes. */
internal class Unread(val seq: Long, val session: SessionId?) {
    companion object {
        fun of(text: String): Unread? {
            val o = try { Json.parse(text, JsonLimits.ServerFrame) as? JsonObject } catch (_: JsonSyntaxError) { null } ?: return null
            val type = (o["type"] as? JsonString)?.value ?: return null
            if (type == "answer" || type == "tick") return null
            val seq = (o["seq"] as? JsonNumber)?.toLongExactOrNull() ?: return null
            return Unread(seq, if (type == "session_changed") idOf(o["session"])?.let(::SessionId) else null)
        }

        fun idOf(session: JsonValue?): String? = ((session as? JsonObject)?.get("id") as? JsonString)?.value
    }
}

/**
 * The clock offset (PROTOCOL.md §1.4): server time − local receive time, smoothed as the median of the latest readings
 * (snapshot and ticks), so one slow frame doesn't move it.
 */
class ClockOffsets {
    /** Readings the middle is taken of: two slow ones among them don't move it. */
    private companion object { const val Kept = 5 }

    private val readings = ArrayDeque<Long>()
    fun reading(serverAt: At, localAt: LocalAt): ClockOffset = synchronized(this) {
        readings.addLast(serverAt - localAt)
        while (readings.size > Kept) readings.removeFirst()
        ClockOffset(readings.sorted()[readings.size / 2])
    }
    fun reset() = synchronized(this) { readings.clear() }
}
