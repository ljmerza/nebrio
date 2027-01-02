package nebrio.sealing

import androidx.compose.runtime.Immutable
import nebrio.manage.WordsCommon
import nebrio.model.common.LocalAt
import nebrio.model.sealed.Finding
import nebrio.model.sealed.SealedLook
import nebrio.model.sessions.SessionSummary
import nebrio.talk.Visible

/** [says] are the server's fixed words. [fileId]: one set aside, which can be put back from the session's page. */
@Immutable data class FindingLine(val kind: Finding.Kind, val title: String, val path: String, val says: String, val fileId: String?, val spoken: String,
    /** Nebrio could do nothing about it: [fileId] says that the person has dealt with it, in place of putting anything back. */ val toDealWith: Boolean = false)
/**
 * What an isolated session left. [state] is what a screen colours by: only [State.Clean] is good news, and it is said only when
 * the server looked at everything (NS-19, NS-20).
 */
@Immutable data class LookPicture(val title: String, val state: State, val says: String, val findings: List<FindingLine>, val at: String?, val spoken: String) {
    enum class State { NotLooked, Looking, Clean, Found, Unfinished, NotShown }
}

object Looks {
    /** Null: not an isolated session, or one of a server that doesn't look. [ended]: at rest or gone, so a missing look is said. */
    fun of(s: SessionSummary.Sealed?, tells: Boolean, now: LocalAt, local: (Long) -> LocalAt): LookPicture? {
        if (s == null || !tells) return null
        fun lines(f: List<Finding>) = f.map { FindingLine(it.kind, WordsSealing.finding(it.kind), Visible.line(it.path), Visible.line(it.says), it.fileId, "${WordsSealing.finding(it.kind)}: ${Visible.line(it.path)}. ${it.says}", it.toDealWith) }
        fun make(state: LookPicture.State, says: String, f: List<Finding> = emptyList(), at: Long? = null): LookPicture {
            val l = lines(f)
            return LookPicture(WordsSealing.lookTitle, state, says, l, at?.let { WordsCommon.ago(local(it), now) }, (listOf(WordsSealing.lookTitle, says) + l.map { it.spoken }).joinToString(". "))
        }
        return when (val l = s.look) {
            null -> make(LookPicture.State.NotLooked, WordsSealing.notLooked)
            is SealedLook.Looking -> make(LookPicture.State.Looking, WordsSealing.looking)
            // "Found" with an empty list is a contradiction: never read as clean.
            is SealedLook.Found -> if (l.findings.isEmpty()) make(LookPicture.State.NotShown, WordsSealing.lookUnknown, at = l.at) else make(LookPicture.State.Found, WordsSealing.foundSome, l.findings, l.at)
            is SealedLook.NothingFound -> make(LookPicture.State.Clean, WordsSealing.nothingFound, at = l.at)
            is SealedLook.Incomplete -> make(LookPicture.State.Unfinished, WordsSealing.incomplete(l.why, l.findings.isNotEmpty()), l.findings, l.at)
            is SealedLook.Unrecognised -> make(LookPicture.State.NotShown, WordsSealing.lookUnknown)
        }
    }
}
