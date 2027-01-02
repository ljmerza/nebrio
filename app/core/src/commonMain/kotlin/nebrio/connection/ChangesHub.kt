package nebrio.connection

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.model.changes.ChangesTarget
import nebrio.model.changes.ChangesView
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.wire.ChangesChanged
import nebrio.model.wire.FollowChanges
import nebrio.model.wire.UnfollowChanges
import nebrio.sending.RequestIds
import nebrio.sending.Sent

/** The changes of one target as held now. [live] false: as they were last heard ([view]'s own `readAt` says when). */
data class ChangesCopy(val target: ChangesTarget, val view: ChangesView?, val live: Boolean, val state: State, val refusal: Refusal? = null) {
    enum class State {
        /** Asked for; nothing has come yet. */
        Reading,
        Ready,
        /** Not followed any more: nobody looks at it, or a newer one took its place ([ChangesHub.MaxFollowed]). */
        Resting,
        /** The server refused ([refusal]) or couldn't be understood; [ChangesHub.tryAgain] asks again. */
        CouldNot,
    }
}

/**
 * What agents changed (PROTOCOL.md §10.1), followed for one server: the answer to a follow is the whole view,
 * each `changes_changed` another whole one. At most [MaxFollowed] at once (the server refuses more), so the one looked at
 * longest ago rests when a fifth is opened. Follows and unfollows leave one at a time, in order, so a page closed and
 * opened again at once can never end unfollowed; after a reconnect everything still wanted is followed again by itself.
 */
class ChangesHub internal constructor(private val conn: ServerConnection, private val scope: CoroutineScope) {
    companion object { /** The server's most for one connection (PROTOCOL.md §10.1). */ const val MaxFollowed = 4 }

    private class Held(target: ChangesTarget) {
        val flow = MutableStateFlow(ChangesCopy(target, null, false, ChangesCopy.State.Reading))
        /** How many pages show it; followed while one does. */
        var lookers = 0
        /** The latest looked at has the highest. */
        var turn = 0L
        /** The connection it was refused, or not answered, on: not asked again there by itself. */
        var failedOn: Long? = null
        /** Views that came while a follow was being answered. */
        val waiting = ArrayList<ChangesView>()
    }

    private val lock = Any()
    private val held = HashMap<ChangesTarget, Held>()
    private var turns = 0L
    /** Followed on the server, on connection [activeOn]. */
    private val active = HashSet<ChangesTarget>()
    private var activeOn: Long? = null
    private var asking: ChangesTarget? = null
    private val wake = Channel<Unit>(Channel.CONFLATED)

    init {
        conn.onGoingDown { synchronized(lock) { active.clear(); activeOn = null; held.values.forEach { it.flow.value = it.flow.value.copy(live = false) } } }
        scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
            conn.news.collect { n -> ((n as? News.Event)?.event as? ChangesChanged)?.let(::changed) }
        }
        scope.launch { conn.live.collect { wake.trySend(Unit) } }
        scope.launch { for (x in wake) while (step()) { /* until nothing is left to ask */ } }
    }

    /** Opens [target]: follows it while at least one page shows it (each [follow] has its [unfollow]). */
    fun follow(target: ChangesTarget): StateFlow<ChangesCopy> {
        val h = synchronized(lock) {
            held.getOrPut(target) { Held(target) }.also { h ->
                h.lookers++; h.turn = ++turns; h.failedOn = null
                if (h.flow.value.state != ChangesCopy.State.Ready || !h.flow.value.live) h.flow.value = h.flow.value.copy(state = ChangesCopy.State.Reading, refusal = null)
            }
        }
        wake.trySend(Unit)
        return h.flow
    }

    /** A page showing [target] closed. The last view stays readable for the next time it is opened. */
    fun unfollow(target: ChangesTarget) {
        synchronized(lock) { held[target]?.let { h -> if (h.lookers > 0) h.lookers-- } }
        wake.trySend(Unit)
    }

    /** Asks again for one that couldn't be read, or that rests while a page shows it. */
    fun tryAgain(target: ChangesTarget) {
        synchronized(lock) {
            val h = held[target]?.takeIf { it.lookers > 0 } ?: return
            h.turn = ++turns; h.failedOn = null
            if (h.flow.value.state != ChangesCopy.State.Ready) h.flow.value = h.flow.value.copy(state = ChangesCopy.State.Reading, refusal = null)
        }
        wake.trySend(Unit)
    }

    private sealed interface Step { val target: ChangesTarget
        class Follow(override val target: ChangesTarget) : Step
        class Unfollow(override val target: ChangesTarget) : Step }

    /** One request, answered before the next is chosen; false when nothing is left to ask now. */
    private suspend fun step(): Boolean {
        val on = conn.live.value?.id ?: return false
        val s = synchronized(lock) {
            if (activeOn != on) { active.clear(); activeOn = on }
            val wanted = held.entries.filter { it.value.lookers > 0 }.sortedByDescending { it.value.turn }.take(MaxFollowed).map { it.key }.toSet()
            for ((t, h) in held) if (t !in wanted && h.flow.value.state != ChangesCopy.State.Resting) h.flow.value = h.flow.value.copy(live = false, state = ChangesCopy.State.Resting)
            val gone = active.firstOrNull { it !in wanted }
            when {
                gone != null -> { active -= gone; Step.Unfollow(gone) }
                else -> held.entries.filter { it.key in wanted && it.key !in active && it.value.failedOn != on }.maxByOrNull { it.value.turn }
                    ?.let { (t, h) -> asking = t; h.waiting.clear(); Step.Follow(t) }
            }
        } ?: return false
        when (s) {
            is Step.Unfollow -> conn.requests.trySend(UnfollowChanges(RequestIds.next(), s.target))
            is Step.Follow -> {
                val sent = conn.requests.trySend(FollowChanges(RequestIds.next(), s.target))
                synchronized(lock) {
                    val h = held.getValue(s.target)
                    val came = h.waiting.toList(); h.waiting.clear(); asking = null
                    // Another connection meanwhile: what this one said no longer counts; the next step asks there.
                    if (activeOn != on || conn.live.value?.id != on) return true
                    val o = (sent as? Sent.Answered)?.outcome
                    when (o) {
                        is Outcome.Succeeded -> {
                            active += s.target
                            // Views that came before the answer count only if read later than it.
                            val v = came.lastOrNull { it.readAt >= o.value.readAt } ?: o.value
                            h.flow.value = h.flow.value.copy(view = v, live = true, state = ChangesCopy.State.Ready, refusal = null)
                        }
                        else -> {
                            h.failedOn = on
                            // It may be followed there all the same (an answer that was lost): let go of before the page goes.
                            if (o is Outcome.NotKnown) active += s.target
                            h.flow.value = h.flow.value.copy(live = false, state = ChangesCopy.State.CouldNot, refusal = (o as? Outcome.Refused)?.refusal)
                        }
                    }
                }
            }
        }
        return true
    }

    private fun changed(e: ChangesChanged) {
        synchronized(lock) {
            val h = held[e.target]
            when {
                h == null -> Unit
                asking == e.target -> h.waiting.add(e.view)
                e.target in active && h.lookers > 0 -> h.flow.value = h.flow.value.copy(view = e.view, live = true, state = ChangesCopy.State.Ready, refusal = null)
            }
        }
    }
}
