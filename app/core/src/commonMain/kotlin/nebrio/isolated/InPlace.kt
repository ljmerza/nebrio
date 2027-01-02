package nebrio.isolated

import androidx.compose.runtime.Immutable
import nebrio.manage.Press
import nebrio.manage.WordsCommon
import nebrio.manage.local
import nebrio.model.common.LocalAt
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.connection.ServerView
import nebrio.model.sealed.InPlaceOf
import nebrio.model.sealed.StartedBy
import nebrio.model.sealed.TurnedInto
import nebrio.model.sealed.TurnedOutcome
import nebrio.model.sessions.SessionSummary
import nebrio.talk.Offer
import nebrio.talk.Visible
import java.time.ZoneId

/**
 * What a session's page says when it does the work an agent asked a helper for. [askedAs] are the agent's own words, drawn as such.
 * [done]: it came to its end by itself; nothing else is ever drawn as done.
 */
@Immutable data class AsHelperPicture(val title: String, val askedAs: ShortText, val asker: String, /** null: the agent named none. */ val helperType: String?,
    /** For whom it runs, where that has to be said. */ val runsFor: String?, val nobodyWaits: Boolean, val keep: Offer, val keepLabel: String, val keepPress: Press, val stop: Offer, val stopLabel: String, val stopPress: Press,
    /** What the agent that asked was told, and when. */ val given: String?, val givenAt: String?, val done: Boolean, /** The small helper said something else; or the agent hears of it later. */ val beside: String?, val spoken: String)

/** What a helper's entry in a chat says when its work went to an isolated session. [session] null: there is none, and [says] says why. */
@Immutable data class TurnedHelper(val session: SessionId?, val says: String, val state: String, val done: Boolean)

/** Pure: helpers that became isolated sessions, in the app's words. */
object AsHelper {
    /** For whom it runs, where that has to be said, on its page and its card alike. [clock]: a moment of the server's as a time of day. */
    internal fun runsFor(s: SessionSummary, i: InPlaceOf, clock: (Long) -> String): String? = when (val w = i.waits) {
        null, InPlaceOf.Waits.Asker -> null
        // While it asks and the agent that called for it still follows, nobody has gone on yet.
        is InPlaceOf.Waits.Person -> WordsIsolated.runsForYou.takeIf { i.given?.outcome == TurnedOutcome.Asks || s.asks.isEmpty() }
        is InPlaceOf.Waits.Nobody -> WordsIsolated.nobodyWaitsAny(clock(w.endsAt))
        is InPlaceOf.Waits.Unrecognised -> WordsIsolated.runsForUnknown
    }

    internal fun of(s: SessionSummary, i: InPlaceOf, v: ServerView, now: LocalAt, zone: ZoneId, keep: Offer, keepPress: Press, stop: Offer, stopPress: Press): AsHelperPicture {
        val from = (s.startedBy as? StartedBy.Session)?.sessionId?.let { v.picture?.sessions?.get(it) }?.name?.text?.let(Visible::line)
        val asker = WordsIsolated.asker(from, i.askedBy != null)
        val type = i.helperType?.let { WordsIsolated.helperType(Visible.line(it)) }
        val nobody = i.waits as? InPlaceOf.Waits.Nobody
        val runsFor = runsFor(s, i) { WordsCommon.clock(v.local(it), zone) }
        val given = i.given?.let { WordsIsolated.given(it.outcome) }
        val at = i.given?.let { WordsCommon.moment(v.local(it.at), now, zone) }
        val beside = when (i.given?.how) { null, InPlaceOf.How.InPlace -> null; InPlaceOf.How.Beside -> WordsIsolated.beside; InPlaceOf.How.ToCome -> WordsIsolated.toCome; InPlaceOf.How.Unknown -> WordsIsolated.givenHowUnknown }
        val none = Offer(false, null)
        return AsHelperPicture(WordsIsolated.inPlaceTitle, i.askedAs, asker, type, runsFor, nobody != null, if (nobody != null) keep else none, WordsIsolated.keepRunning, keepPress, if (nobody != null) stop else none, WordsIsolated.stop, stopPress,
            given, at, i.given?.outcome == TurnedOutcome.Finished, beside, WordsCommon.sentences(WordsIsolated.inPlaceTitle, i.askedAs.text, asker, type, runsFor, given, at, beside))
    }

    /** [working]: the server's word for the entry says that it runs. */
    fun entry(t: TurnedInto, working: Boolean): TurnedHelper = TurnedHelper(t.sessionId, WordsIsolated.turnedSays(t), WordsIsolated.turnedState(t.outcome, working), t.outcome == TurnedOutcome.Finished)
}
