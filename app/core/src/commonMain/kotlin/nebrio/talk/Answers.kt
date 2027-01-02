package nebrio.talk

import nebrio.platform.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.model.asks.AnswerKind
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.Ask
import nebrio.model.asks.AskReply
import nebrio.model.common.AskId
import nebrio.model.common.AskSettlement
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.wire.AnswerAsk
import nebrio.sending.RequestIds

/**
 * The one way every ask is answered, in its chat or from outside it ([AskReplies]). An answer goes only to the
 * server the ask was shown for (CS-61), only while that server is connected (CS-62), only while the very ask the person
 * saw still stands with the same digest (VS-4), and never twice by itself: a lost answer is shown as not having got
 * through and the buttons return (VS-1, PROTOCOL.md §4.3). Silence, a lost connection and an unknown answer are never a
 * yes.
 */
class Answers internal constructor(private val talk: Talk) : AskReplies {
    private val flow = MutableStateFlow<Map<AskId, AnswerState>>(emptyMap())
    private val endsFlow = MutableStateFlow<Map<AskId, AnswerEnd>>(emptyMap())

    override val onTheWay: StateFlow<Map<AskId, AnswerState>> get() = flow
    /** How each latest answer ended, for the screens that show the same ask. */
    val ends: StateFlow<Map<AskId, AnswerEnd>> get() = endsFlow

    internal fun start() {
        // A press that didn't get through is forgotten once its ask has gone from every picture.
        talk.scope.launch {
            talk.connections.views.collect { views ->
                val open = views.flatMap { v -> v.picture?.sessions?.values?.flatMap { s -> s.asks.map { it.id } } ?: emptyList() }.toSet()
                // One change: a press marked "on its way" meanwhile isn't wiped by a list made before it.
                flow.update { m -> m.filter { (id, st) -> st == AnswerState.OnItsWay || id in open }.takeIf { it.size != m.size } ?: m }
            }
        }
    }

    /** From outside the chat: Home's card, a notification, the widget, the desktop's card. */
    override suspend fun answer(server: ServerKey, shown: Ask, reply: AskReply, from: AnsweredVia): AnswerEnd {
        val local = outsideRule(shown, reply, from)
        if (local != null) return end(shown.id, AnswerEnd.Refused(local))
        return send(server, shown, reply, from)
    }

    /**
     * Where the short form is shown (a card, a notification, the widget): allowing is offered only beside the complete text
     * of what would run, a lasting permission never, and questions and plans open the app (CS-32, CS-33, VS-2).
     */
    internal fun outsideRule(shown: Ask, reply: AskReply, from: AnsweredVia): String? = OutsideAnswers.refusal(shown, reply, from)

    /** Sends one answer (any via): every rule that doesn't depend on where it was pressed. */
    internal suspend fun send(server: ServerKey, shown: Ask, reply: AskReply, from: AnsweredVia): AnswerEnd {
        val view = talk.view(server) ?: return end(shown.id, AnswerEnd.Refused(Words.serverForgotten(desktop = talk.platform.device.desktop)))
        if (!view.live) return end(shown.id, AnswerEnd.Refused(Words.notConnectedNothingSent(view.name)))
        val open = view.picture?.sessions?.get(shown.sessionId)?.asks?.firstOrNull { it.id == shown.id }
        if (open == null || open.digest != shown.digest) return end(shown.id, AnswerEnd.Refused(Words.askMovedOn()))
        val kind = answerKind(reply)
        if (shown is Ask.Unrecognised || kind !in shown.answers) return end(shown.id, AnswerEnd.Refused(Words.answerNotOffered()))
        if (reply is AskReply.AllowLookups && (shown !is Ask.Tool || shown.looksIn == null)) return end(shown.id, AnswerEnd.Refused(Words.answerNotOffered()))
        if ((reply is AskReply.AllowOnce || reply is AskReply.AllowAlways || reply is AskReply.AllowLookups) &&
            (shown is Ask.Tool && !shown.whole || shown is Ask.Outside && !shown.whole))
            return end(shown.id, AnswerEnd.Refused(Words.notWholeCantAllow()))
        // The check and the mark in one step: the notification's and the widget's presses at once can't
        // both pass, so one answer is sent, not two.
        var already = false
        flow.update { m -> already = m[shown.id] == AnswerState.OnItsWay; if (already) m else m + (shown.id to AnswerState.OnItsWay) }
        if (already) return AnswerEnd.Refused(Words.alreadyOnItsWay())
        talk.log.note("ask.answer", "via" to from.ordinal.toLong())
        val sent = talk.send(server, AnswerAsk(RequestIds.next(), shown.sessionId, shown.id, shown.digest, reply, from))
        val e = when (sent) {
            is Sent.Ok -> AnswerEnd.Done
            is Sent.Refused -> when (sent.refusal.cause) {
                Refusal.Cause.AlreadySettled -> AnswerEnd.SettledElsewhere.also { sent.refusal.settled?.let { s -> talk.notes.say(Words.settledElsewhere(s, talk.platform.device.desktop)) } }
                Refusal.Cause.Gone -> AnswerEnd.Refused(Words.askGone())
                Refusal.Cause.Invalid -> AnswerEnd.Refused(Words.askMovedOn())
                else -> AnswerEnd.Refused(Words.refusal(sent.refusal))
            }
            is Sent.NotKnown -> AnswerEnd.NotKnown(Words.answerNotKnown())
            is Sent.NotSent -> AnswerEnd.Refused(if (sent.why == NotSentWhy.Forgotten) Words.serverForgotten(desktop = talk.platform.device.desktop) else Words.notConnectedNothingSent(view.name))
        }
        flow.update { if (e is AnswerEnd.NotKnown) it + (shown.id to AnswerState.DidntGetThrough) else it - shown.id }
        talk.log.note("ask.answered", "end" to endCode(e))
        return end(shown.id, e)
    }

    private fun end(id: AskId, e: AnswerEnd): AnswerEnd { endsFlow.update { it + (id to e) }; return e }

    /** Clears what is remembered about an ask's last answer (a new press begins). */
    internal fun forget(id: AskId) { endsFlow.update { it - id } }

    private fun endCode(e: AnswerEnd): Long = when (e) { AnswerEnd.Done -> 0; AnswerEnd.SettledElsewhere -> 1; is AnswerEnd.NotKnown -> 2; is AnswerEnd.Refused -> 3 }

    companion object {
        fun answerKind(r: AskReply): AnswerKind = when (r) {
            AskReply.AllowOnce -> AnswerKind.AllowOnce
            is AskReply.Refuse -> AnswerKind.Refuse
            is AskReply.AllowAlways -> AnswerKind.AllowAlways
            AskReply.AllowLookups -> AnswerKind.AllowLookups
            is AskReply.Answers -> AnswerKind.Answer
            AskReply.Decline -> AnswerKind.Decline
            AskReply.PlanIsGood -> AnswerKind.PlanIsGood
            is AskReply.PlanOn -> AnswerKind.PlanOn
        }
    }
}

/** Where an ask's settlement came from, for the words. */
internal fun AskSettlement.elsewhere(): Boolean = by != nebrio.model.common.SettledBy.ThisDevice

internal fun SessionId.short(): String = value.take(8)

/**
 * The rule for answers from outside the chat, in one place: [Answers] keeps to it, and whoever offers buttons
 * outside (a notification, the widget, Home's card) offers only what it allows, so nothing offered is then refused.
 * Allowing is offered only beside the complete text of what would run, a lasting permission never, and questions and
 * plans open the app (CS-32, CS-33, VS-2). A notification also gives one choice of at most [MaxOptions] without own
 * words, approves a plan, or keeps planning without a note (NS-11). Work on the computer itself is only refused from
 * outside (PROTOCOL.md §10.5), and nothing lasting ever goes from there.
 */
object OutsideAnswers {
    /** Why [reply] to [shown] can't be given from [from]; null = it can. */
    fun refusal(shown: Ask, reply: AskReply, from: AnsweredVia): String? {
        val allows = reply is AskReply.AllowOnce || reply is AskReply.AllowAlways || reply is AskReply.AllowLookups
        if (from == AnsweredVia.App) return null
        if (reply is AskReply.AllowAlways || reply is AskReply.AllowLookups) return Words.lastingNotHere()
        if (from == AnsweredVia.Notification && shortEnough(shown, reply)) return null
        if (shown !is Ask.Tool) return if (reply is AskReply.Refuse) null else Words.openToAnswer()
        if (!allows) return null
        if (!shown.whole) return Words.notWholeCantAllow()
        if (from == AnsweredVia.Desktop && (shown.cleaned || shown.short.cut || shown.short.covered)) return Words.desktopOpenToAllow()
        return null
    }

    /** Whether [reply] may be given to [shown] from [from]: allowed by this rule and among the ask's own answers. */
    fun may(shown: Ask, reply: AskReply, from: AnsweredVia): Boolean =
        refusal(shown, reply, from) == null && shown !is Ask.Unrecognised && Answers.answerKind(reply) in shown.answers

    /** At most this many choices are offered on a notification (PROTOCOL.md §10.5). */
    const val MaxOptions = 3

    private fun shortEnough(shown: Ask, reply: AskReply): Boolean = when (reply) {
        is AskReply.Answers -> {
            val q = (shown as? Ask.Questions)?.questions?.singleOrNull()
            val a = reply.answers.singleOrNull()
            q != null && a != null && !q.multiple && q.options.size in 1..MaxOptions && a.questionId == q.id && a.freeWords == null && a.chosen.singleOrNull() in q.options.indices
        }
        AskReply.PlanIsGood -> shown is Ask.Plan
        is AskReply.PlanOn -> shown is Ask.Plan && reply.note == null
        else -> false
    }
}
