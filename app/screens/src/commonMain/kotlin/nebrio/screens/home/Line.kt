package nebrio.screens.home

import nebrio.home.HangingRow
import nebrio.home.HomePicture
import nebrio.isolated.WordsIsolated
import nebrio.manage.Press
import nebrio.manage.WordsCommon
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.sealed.SealedWaiting
import nebrio.model.sessions.HangingLine
import nebrio.home.WordsHomeFrame
import nebrio.talk.Offer

/** One start in a server's line: [row] as the core words it where it is on Home's list; [about]: for how long it may run, and where. */
data class LineEntry(val waitId: String, val row: HangingRow, val about: String)

/** One server's line of isolated sessions: how many run, and what waits, in the order it will begin. */
data class LinePart(val server: ServerKey, val name: String, val places: String, val rows: List<LineEntry>)

/**
 * The lines of every server, also of one Home doesn't show now: the core's picture of Home has only those of the servers
 * on screen, spread under the sessions that asked. Pure. A row Home has is taken from it, with what became of a press.
 */
fun linesOf(views: List<ServerView>, home: HomePicture): List<LinePart> {
    val known = (home.line.flatMap { it.rows } + home.groups.flatMap { it.cards }.flatMap { it.hanging?.rows.orEmpty() })
        .mapNotNull { r -> (r.line.opens as? HangingLine.Opens.LineEntry)?.let { (r.server to it.waitId) to r } }.toMap()
    return views.mapNotNull { v ->
        val line = v.picture?.sealedLine?.takeIf { it.waiting.isNotEmpty() } ?: return@mapNotNull null
        LinePart(v.record.key, v.name, WordsIsolated.places(line.running, v.picture?.settings?.sealedLimit),
            line.waiting.map { e -> LineEntry(e.waitId, known[v.record.key to e.waitId] ?: rowOf(v, e), WordsHomeFrame.runs(e.minutes, e.folder, e.onCopy)) })
    }
}

private fun rowOf(v: ServerView, e: SealedWaiting): HangingRow {
    val st = e.state
    val state = when (st) {
        SealedWaiting.State.Waiting -> WordsIsolated.waits(e.place)
        is SealedWaiting.State.WaitingFor -> WordsIsolated.waitsFor(st.what, e.place)
        is SealedWaiting.State.Starting -> WordsIsolated.beginning
        is SealedWaiting.State.CouldNotStart -> WordsIsolated.couldNotStart(st.why)
        is SealedWaiting.State.Unrecognised -> WordsIsolated.lineUnknown
    }
    val opens = (st as? SealedWaiting.State.Starting)?.sessionId?.takeIf { it in v.picture?.sessions.orEmpty() }
        ?.let { HangingLine.Opens.SessionPage(it) } ?: HangingLine.Opens.LineEntry(e.waitId)
    val remove = when {
        st is SealedWaiting.State.Starting -> Offer(false, null)
        !v.live -> Offer(false, WordsCommon.notConnected(v.name))
        else -> Offer(true, null)
    }
    val why = (st as? SealedWaiting.State.CouldNotStart)?.says?.takeIf { it.isNotBlank() }
    val says = if (st is SealedWaiting.State.Unrecognised) HangingLine.Says.NotKnown else HangingLine.Says.WaitingForPlace
    val marks = WordsIsolated.parts(e.less)
    return HangingRow(v.record.key, HangingLine(e.name, says, opens), 0, false, state, marks, why, remove, WordsIsolated.takeOut, Press.Ready,
        WordsCommon.sentences(listOf(e.name.text, state) + marks + why))
}
