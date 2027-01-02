/** Writing the requests of Frames2.kt (called from `writeRequest`, Writing.kt). */
package nebrio.model.wire

import nebrio.model.changes.ChangesTarget
import nebrio.model.changes.DiffSide
import nebrio.model.schedules.ScheduleWhat
import nebrio.model.schedules.ScheduleWhen
import nebrio.model.setup.ToolServerForm

private fun JsonOut.target(t: ChangesTarget) = objField("target") {
    when (t) {
        is ChangesTarget.Session -> { str("kind", "session"); str("sessionId", t.sessionId.value) }
        is ChangesTarget.Folder -> { str("kind", "folder"); str("folder", t.folder) }
        is ChangesTarget.Unrecognised -> throw WireWriteException("a target of a kind only a newer server knows can't be sent")
    }
}

private fun JsonOut.side(s: DiffSide) = objField("side") {
    when (s) {
        DiffSide.Session -> str("kind", "session")
        DiffSide.Uncommitted -> str("kind", "uncommitted")
        is DiffSide.Commit -> { str("kind", "commit"); str("commit", s.commit) }
    }
}

private fun JsonOut.scheduleWhen(w: ScheduleWhen) = objField("when") {
    when (w) {
        is ScheduleWhen.AtTime -> { str("kind", "at"); num("at", w.at) }
        is ScheduleWhen.LimitLifts -> {
            if (w.agent == nebrio.model.common.AgentKind.Unknown) throw WireWriteException("a schedule can't name an agent only a newer server knows")
            str("kind", "limit_lifts"); str("agent", w.agent.wire)
        }
        is ScheduleWhen.Daily -> { str("kind", "daily"); str("time", w.time) }
        is ScheduleWhen.Weekdays -> { str("kind", "weekdays"); str("time", w.time) }
        is ScheduleWhen.Days -> { str("kind", "days"); arrField("days") { for (d in w.days) { item(); sb.append(d) } }; str("time", w.time) }
        is ScheduleWhen.Unrecognised -> throw WireWriteException("a 'when' of a kind only a newer server knows can't be sent")
    }
}

private fun JsonOut.attachmentList(name: String, list: List<nebrio.model.sessions.AttachmentRef>) = arrField(name) { for (a in list) { item(); attachment(a) } }

private fun JsonOut.scheduleWhat(w: ScheduleWhat) = objField("what") {
    when (w) {
        is ScheduleWhat.Message -> { str("kind", "message"); str("sessionId", w.sessionId.value); str("text", w.text); attachmentList("attachments", w.attachments) }
        is ScheduleWhat.Start -> {
            if (w.agent == nebrio.model.common.AgentKind.Unknown) throw WireWriteException("a schedule can't name an agent only a newer server knows")
            if (w.caution == nebrio.model.accounts.Caution.Unknown) throw WireWriteException("a schedule can't name a caution only a newer server knows")
            if (w.sealed?.notAllKnown == true) throw WireWriteException("a schedule whose isolated start wasn't wholly understood can't be written back")
            str("kind", "start"); str("folder", w.folder); str("agent", w.agent.wire); str("caution", w.caution.wire)
            opt("providerId", w.providerId); opt("runsOn", w.runsOn); opt("model", w.model); opt("effort", w.effort)
            objField("firstMessage") { str("text", w.firstText); attachmentList("attachments", w.firstAttachments) }
            w.sealed?.let { s ->
                objField("sealed") { str("network", s.network); strings("readFolders", s.readFolders); if (s.writeFolders.isNotEmpty()) strings("writeFolders", s.writeFolders); if (s.onCopy) bool("onCopy", true); sealedLess(s.network, s.less); sealedStartMore(s.more) }
            }
        }
        is ScheduleWhat.Unrecognised -> throw WireWriteException("a 'what' of a kind only a newer server knows can't be sent")
    }
}

/** An MCP server's form; its values are written and never kept by the app after sending. */
internal fun JsonOut.toolServerForm(f: ToolServerForm) = objField("form") {
    fun pairs(name: String, list: List<Pair<String, String>>) = arrField(name) { for ((k, v) in list) { item(); obj { str("name", k); str("value", v) } } }
    when (f) {
        is ToolServerForm.Address -> { str("kind", "address"); str("url", f.url); str("transport", f.transport); pairs("headers", f.headers) }
        is ToolServerForm.Command -> { str("kind", "command"); str("command", f.command); strings("args", f.args); pairs("env", f.env) }
    }
}

private fun agent2(a: nebrio.model.common.AgentKind): String {
    if (a == nebrio.model.common.AgentKind.Unknown) throw WireWriteException("a request can't name an agent only a newer server knows")
    return a.wire
}

internal fun JsonOut.writeRequest2(r: Request2<*>) {
    when (r) {
        is FollowChanges -> target(r.target)
        is UnfollowChanges -> target(r.target)
        is ReadDiff -> { target(r.target); str("folder", r.folder); str("path", r.path); side(r.side) }
        is PutSchedule -> { str("scheduleId", r.scheduleId); scheduleWhat(r.what); scheduleWhen(r.`when`); opt("basedOn", r.basedOn); opt("paused", r.paused) }
        is PauseSchedule -> { str("scheduleId", r.scheduleId); bool("paused", r.paused) }
        is RemoveSchedule -> str("scheduleId", r.scheduleId)
        is RunScheduleNow -> str("scheduleId", r.scheduleId)
        is ReadSealedStatus -> bool("refresh", r.refresh)
        is BuildSealedImage -> r.image?.let { str("image", imageWord(it)) }
        is ReadToolServerDetails -> { str("agent", agent2(r.agent)); str("name", r.name); opt("folder", r.folder); opt("sessionId", r.sessionId?.value) }
        is StartToolServerSignIn -> { str("agent", agent2(r.agent)); str("name", r.name); opt("folder", r.folder) }
        is FinishToolServerSignIn -> { str("attemptId", r.attemptId); str("address", r.address) }
        is CancelToolServerSignIn -> str("attemptId", r.attemptId)
        is SwitchSessionToolServer -> { str("sessionId", r.sessionId.value); str("name", r.name); bool("on", r.on); bool("keepForNewSessions", r.keepForNewSessions) }
        is SwitchAgentUpkeep -> { str("agent", keptWord(r.agent)); bool("on", r.on) }
        is SwitchOwnUpdater -> { str("agent", keptWord(r.agent)); bool("on", r.on) }
        is ReadReleaseNotes -> { str("of", r.of); opt("since", r.since) }
        is Request3<*> -> writeRequest3(r) // Writing3.kt
    }
}
