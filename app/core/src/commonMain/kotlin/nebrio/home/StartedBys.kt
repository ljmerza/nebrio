package nebrio.home

import nebrio.model.common.SessionId
import nebrio.model.schedules.Schedule
import nebrio.model.sealed.StartedBy
import nebrio.model.sessions.SessionSummary

/** Who started a session, read in one place. */
object StartedBys {
    /** The session that started [s], when one did and is known. */
    fun session(s: SessionSummary): SessionId? = when (val b = s.startedBy) {
        is StartedBy.Session -> b.sessionId
        null, is StartedBy.Device, StartedBy.Computer, is StartedBy.Schedule, is StartedBy.Unrecognised -> null
    }

    /** In words, for anything but a session (that one is named and leads there); null: not known, or a session. */
    fun words(s: SessionSummary, schedules: List<Schedule>?): String? = when (val b = s.startedBy) {
        null, is StartedBy.Session -> null
        is StartedBy.Device -> if (b.deviceName.isBlank()) "Started on another device" else "Started on ${nebrio.talk.Visible.line(b.deviceName)}"
        StartedBy.Computer -> "Started at the computer"
        is StartedBy.Schedule -> schedules?.firstOrNull { it.id == b.scheduleId }?.let { "By schedule: ${nebrio.later.WordsLater.often(it.`when`)}" } ?: "Started by a schedule"
        is StartedBy.Unrecognised -> WordsHome.newer
    }
}
