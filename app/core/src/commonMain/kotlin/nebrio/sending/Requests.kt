package nebrio.sending

import nebrio.platform.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.selects.select
import nebrio.model.common.LocalAt
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.RequestId
import nebrio.model.wire.LiveFrame
import nebrio.model.wire.Request
import nebrio.model.wire.Interpreter
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap

/** One live connection as the sending side sees it: frames go out on it, and it ends. */
interface LiveChannel {
    /** Distinct per connection, so a repeat can wait for the *next* one. */
    val id: Long
    /** False when the connection is already gone (nothing was sent). */
    fun send(text: String): Boolean
    /** Completes when this connection has ended. */
    val ended: CompletableDeferred<Unit>
}

/**
 * Whether a request left this app. [NotSent]: nothing went anywhere (not connected, or the connection ended
 * before the frame was handed to it), so nothing can have been done and the person may simply press again.
 * [Answered]: the frame left; its [Outcome] ([Outcome.NotKnown] means it may have been done).
 */
sealed interface Sent<out T> {
    data object NotSent : Sent<Nothing>
    data class Answered<T>(val outcome: Outcome<T>) : Sent<T>

    /** For whoever needs no difference: [NotSent] as "nothing answered". */
    fun orNotKnown(): Outcome<T> = when (this) {
        is Answered -> outcome
        NotSent -> Outcome.NotKnown(Outcome.NotKnown.Why.NothingAnswered)
    }
}

/** What to do with a request whose connection dropped before its answer (PROTOCOL.md §4.3). */
enum class WhenLost {
    /** A change that is safe to repeat: sent again, with the very same frame and requestId, when the connection returns (messages, settings, going on). */
    RepeatSameId,
    /** Only reads: sent again with the same requestId when the connection returns. */
    Reread,
    /** Answers to asks and menu presses: never repeated by themselves; the buttons are shown again (by then the question may be different). */
    ShowAgain,
    /** Every other action: "not known whether it got there"; the person may repeat it, and a repeat uses the same requestId. */
    SayNotKnown,
}

object RequestPolicies {
    /** Messages, going on, and settings: each names what it changes, so done twice it is as done once. */
    private val repeat = setOf(
        "accounts.rename", "accounts.set_main", "accounts.signin.stop", "agent.update.own", "agent.update.switch", "changes.unfollow",
        "chat.unfollow", "folders.take_back", "isolated_choices.change", "isolated_note.set", "message.send", "queue.change", "queue.hold",
        "queue.release", "queue.remove", "schedule.pause", "schedule.put", "schedule.remove", "sealed.limit.set", "sealed.line.remove", "sealed.more_time",
        "server_log.switch", "session.awaited.count", "session.go_on", "session.rename", "session.set_caution", "session.set_model",
        "settings.change", "speech.fetch.stop", "toolserver.signin.cancel",
    )
    /** Asking to stop a call isn't among them: it types into the session, so only the person asks a second time; nor is what gives a pass. */
    private val reads = setOf(
        "account.check", "activity.report", "agent.update.check", "agent.update.output", "allowance.refresh", "changes.diff",
        "changes.follow", "chat.follow", "chat.page", "commands.list", "files.list", "files.open", "folders.suggest", "health.read", "history.page",
        "models.list", "provider.credit", "refused.list", "release.notes", "runs_on.services", "sealed.kept.read", "sealed.status", "sealed.work.diff",
        "sealed.work.proposal", "sealed.work.read", "search.history", "session.awaited", "session.background_commands", "session.board",
        "session.go_back.preview", "session.lookup", "session.rules", "session.tool_calls", "session.tool_servers",
        "session.use", "setup.find_plugins", "setup.read", "setup.text", "speech.check", "toolserver.details",
    )
    private val showAgain = setOf("ask.allow_many", "ask.answer", "menu.choose")
    /** What waits for an agent, a provider or a look through much (PROTOCOL.md §4.3). */
    private val long = setOf(
        "accounts.add", "accounts.remove", "accounts.signin", "accounts.use", "activity.report", "allowance.refresh", "health.read", "models.list",
        "provider.check", "provider.save", "runs_on.use", "session.clear", "session.go_back", "session.move_to", "session.pick_up", "session.restart", "session.start", "signin.code",
    )

    fun whenLost(type: String): WhenLost = when (type) {
        in repeat -> WhenLost.RepeatSameId
        in reads -> WhenLost.Reread
        in showAgain -> WhenLost.ShowAgain
        else -> WhenLost.SayNotKnown
    }

    /** How long an answer is waited for (PROTOCOL.md §4.3). */
    const val DeadlineMillis = 10_000L
    const val LongDeadlineMillis = 40_000L
    /** A push and its pull request take their own time, and the way there. */
    const val PushDeadlineMillis = 110_000L
    fun deadlineMillis(type: String): Long = when (type) { "sealed.work.push" -> PushDeadlineMillis; in long -> LongDeadlineMillis; else -> DeadlineMillis }

    /**
     * After so long nothing is repeated blindly any more: a day less than the server remembers its answers, so that a slow last try is still
     * recognised (PROTOCOL.md §4.2).
     */
    const val RepeatWindowMillis = 7 * 24 * 60 * 60_000L
}

/** Request ids: made once when the person acts, kept with the action, reused verbatim on every repeat (PROTOCOL §4.2). */
object RequestIds {
    private val random = SecureRandom()
    fun next(): RequestId = RequestId("r-" + random.hex(12))
}

/**
 * The requests in flight on one server (PROTOCOL.md §4): each frame sent with its id, its answer matched by id only (a
 * late answer never lands on what came next), a deadline, and "not known" when the connection ends first.
 */
class Requests(
    private val clock: Clock,
    /** The live connection when its snapshot has arrived, else null. */
    private val live: StateFlow<LiveChannel?>,
    /** Told of every refusal (the connection watches for `device_unknown`). */
    private val onRefusal: (Refusal) -> Unit = {},
    /** What the server announced ([Announced]); null: not known, nothing is held back. */
    private val announced: () -> Set<nebrio.model.connection.Feature>? = { null },
) {
    /** One request on its way: the connection it went out on and how long its frame was, for [tooLargeOn]. */
    private class Pending(val channel: LiveChannel, val bytes: Long) {
        val deferred = CompletableDeferred<LiveFrame.Answer?>()
        @Volatile var overLimit = false
    }

    private val pending = ConcurrentHashMap<RequestId, Pending>()

    companion object {
        /** After "took too long" on a connection still up, how long before the same frame goes again: three deadlines, so a slow server isn't pressed. */
        const val SlowRepeatMillis = 30_000L

        /** The answer to a frame the server closed the connection for, in the app's own words. */
        internal fun frameTooLarge(bytes: Long) = Refusal(Refusal.Cause.TooLarge, Refusal.Cause.TooLarge.wire, "This is more than one message can hold. Shorten it, or attach it as a file.", Refusal.Retry.No,
            null, null, null, bytes, null, null, null, null, null, null, null, null, null)
    }

    /** Requests waiting for their answer now. */
    fun onTheirWay(): Int = pending.size

    /** Called by the connection for each answer frame. An answer for an id not waiting is dropped. */
    fun answer(frame: LiveFrame.Answer) { pending[frame.requestId]?.deferred?.complete(frame) }

    /**
     * The server closed [channel] because a frame was over the limit (1009, PROTOCOL.md §3.6). It can't say which, since
     * it never read it: the longest one still without an answer is it. That one is answered here as `too_large`, so its
     * words stay with the person and nothing sends it again; what else was under way isn't known, as after any end.
     * To be called before the channel is seen to end.
     */
    fun tooLargeOn(channel: LiveChannel) {
        pending.values.filter { it.channel === channel && !it.deferred.isCompleted }.maxByOrNull { it.bytes }?.let { it.overLimit = true; it.deferred.complete(null) }
    }

    /**
     * Sends [request] once on the live connection and waits for its answer. Not connected → [Outcome.NotKnown]
     * (`NothingAnswered`) without sending; the connection ending first → `NothingAnswered`; the deadline → `TookTooLong`;
     * an answer that can't be read → `AnswerUnreadable`.
     *
     * It folds "nothing left" into `NotKnown`; [trySend] tells the two apart: a press that never left is never "not known".
     */
    suspend fun <T> send(request: Request<T>): Outcome<T> = trySend(request).orNotKnown()

    /**
     * Sends [request] once on the live connection and waits for its answer: [Sent.NotSent] when nothing left this app
     * (no live connection, or it ended before the frame was handed to it), else [Sent.Answered] with the outcome, which
     * is [Outcome.NotKnown] only when the frame did leave.
     */
    suspend fun <T> trySend(request: Request<T>): Sent<T> {
        val channel = live.value ?: return Sent.NotSent
        return sendOn(channel, request)
    }

    private suspend fun <T> sendOn(channel: LiveChannel, request: Request<T>): Sent<T> {
        // Nothing a server didn't announce is asked of it; the answer is given here, and nothing leaves.
        Announced.needsAll(request).takeIf { it.isNotEmpty() }?.let { needed -> announced()?.let { if (!it.containsAll(needed)) return Sent.Answered(Outcome.Refused(Announced.refusal())) } }
        val text = Interpreter.write(request)
        val p = Pending(channel, text.encodeToByteArray().size.toLong())
        pending[request.requestId] = p
        try {
            if (!channel.send(text)) return Sent.NotSent
            val deadline = clock.now() + RequestPolicies.deadlineMillis(request.type)
            val answer: LiveFrame.Answer? = coroutineScope {
                val timer = async { clock.delayUntil(deadline); 0 }
                val r = select<LiveFrame.Answer?> {
                    p.deferred.onAwait { it }
                    channel.ended.onAwait { null }
                    timer.onAwait { null }
                }
                timer.cancel()
                r
            }
            if (p.overLimit) return Sent.Answered(Outcome.Refused(frameTooLarge(p.bytes)))
            if (answer == null) {
                val why = if (channel.ended.isCompleted) Outcome.NotKnown.Why.NothingAnswered else Outcome.NotKnown.Why.TookTooLong
                return Sent.Answered(Outcome.NotKnown(why))
            }
            val outcome = answer.outcome(request)
            if (outcome is Outcome.Refused) onRefusal(outcome.refusal)
            return Sent.Answered(outcome)
        } finally {
            pending.remove(request.requestId, p)
        }
    }

    /**
     * Sends [request] until its outcome is known, for the kinds that are safe to repeat ([WhenLost.RepeatSameId],
     * [WhenLost.Reread]): after a drop it waits for the next connection and sends the very same frame again (same
     * requestId; the server answers a repeat with the remembered outcome). Gives up with "not known" once
     * [RequestPolicies.RepeatWindowMillis] have passed since the first send. Other kinds are sent once.
     * [trySendUntilKnown] says [Sent.NotSent] when the frame never left at all.
     */
    suspend fun <T> sendUntilKnown(request: Request<T>, firstSentAt: LocalAt = clock.now()): Outcome<T> =
        trySendUntilKnown(request, firstSentAt).orNotKnown()

    /** [sendUntilKnown], saying [Sent.NotSent] when the frame never left on any connection before giving up. */
    suspend fun <T> trySendUntilKnown(request: Request<T>, firstSentAt: LocalAt = clock.now()): Sent<T> {
        val policy = RequestPolicies.whenLost(request.type)
        if (policy != WhenLost.RepeatSameId && policy != WhenLost.Reread) return trySend(request)
        var lastChannel: Long? = null
        var left = false
        val giveUpAt = firstSentAt + RequestPolicies.RepeatWindowMillis
        while (true) {
            // Until it has left once, it waits no longer than for an answer: the person sees that nothing went, and may press again.
            val channel = nextChannel(lastChannel, if (left) giveUpAt else minOf(giveUpAt, firstSentAt + RequestPolicies.deadlineMillis(request.type)))
                ?: return if (left) Sent.Answered(Outcome.NotKnown(Outcome.NotKnown.Why.NothingAnswered)) else Sent.NotSent
            lastChannel = channel.id
            val sent = sendOn(channel, request)
            if (sent !is Sent.Answered) continue      // that connection ended before the frame went: wait for the next
            left = true
            val outcome = sent.outcome
            if (outcome !is Outcome.NotKnown || outcome.why == Outcome.NotKnown.Why.AnswerUnreadable) return sent
            if (clock.now() >= giveUpAt) return sent
            if (outcome.why == Outcome.NotKnown.Why.TookTooLong) {
                // Slow, not gone: wait for the connection to end, or half a minute, then send the same frame again.
                val ended = coroutineScope {
                    val at = minOf(clock.now() + SlowRepeatMillis, giveUpAt)
                    val timer = async { clock.delayUntil(at); false }
                    val r = select<Boolean> { channel.ended.onAwait { true }; timer.onAwait { it } }
                    timer.cancel(); r
                }
                if (!ended) lastChannel = null
            }
        }
    }

    /** The next live connection other than [after], or null when [giveUpAt] comes first. */
    private suspend fun nextChannel(after: Long?, giveUpAt: LocalAt): LiveChannel? = coroutineScope {
        val ch = async { live.first { it != null && it.id != after && !it.ended.isCompleted } }
        val timer = async { clock.delayUntil(giveUpAt); null }
        val r = select<LiveChannel?> {
            ch.onAwait { it }
            timer.onAwait { null }
        }
        ch.cancel(); timer.cancel()
        r
    }
}
