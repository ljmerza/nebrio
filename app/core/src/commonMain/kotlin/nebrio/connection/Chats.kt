package nebrio.connection

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.model.chat.ChatCopy
import nebrio.model.chat.ChatCursor
import nebrio.model.chat.ChatEntry
import nebrio.model.chat.ConversationRef
import nebrio.model.chat.Output
import nebrio.model.common.EntryId
import nebrio.model.common.MessageId
import nebrio.model.common.Outcome
import nebrio.model.common.ServerKey
import nebrio.model.wire.ChatPage
import nebrio.model.wire.FollowChat
import nebrio.model.wire.ServerEvent
import nebrio.model.wire.UnfollowChat
import nebrio.sending.RequestIds
import java.util.concurrent.ConcurrentHashMap

/**
 * Following chats and catching up (PROTOCOL.md §3.4), for one server. Pages and live changes join by `order` and merge
 * by `id`; a gap in `revision`, an append that doesn't fit, or a new connection follows again with the cursor held, so
 * nothing jumps (C-12). Drawing isn't here. Copies are kept in memory for the life of the app.
 */
class Chats internal constructor(private val server: ServerKey, private val conn: ServerConnection, private val scope: CoroutineScope) {
    companion object {
        const val PageSize = nebrio.model.common.Limits.CHAT_PAGE
        /** Ids kept for an outbox that hears them late: more than a page of a chat can hold. */
        private const val SeenAhead = 256
    }

    /**
     * One chat held. Its copy and cursor change together, and only under `synchronized(held)`: a follow's answer, a live
     * update and an older page never overwrite one another.
     */
    private class Held(val flow: MutableStateFlow<ChatCopy>) {
        @Volatile var followed = false
        /** The follow in progress; updates arriving meanwhile wait in [waiting]. */
        @Volatile var following: Job? = null
        /** Updates that came while a follow was being answered; replayed after it (those it already holds are skipped). */
        val waiting = ArrayList<ServerEvent.ChatUpdate>()
    }

    private val held = ConcurrentHashMap<ConversationRef, Held>()
    @Volatile private var serverLive = conn.view.value.live
    private val messagesSeen = MutableSharedFlow<MessageId>(extraBufferCapacity = SeenAhead)

    /** Every person's entry that arrives with a `messageId`, so the outbox knows a kept message is in the chat. */
    val messageIdsSeen: SharedFlow<MessageId> get() = messagesSeen

    init {
        // Marked not live in the same step the server stops being shown live, before it; a copy is made live
        // only by a follow answered while the server is shown live.
        conn.onGoingDown { serverLive = false; held.values.forEach { h -> synchronized(h) { h.flow.value = h.flow.value.copy(live = false) } } }
        conn.onGoingUp { serverLive = true }
        scope.launch {
            var lastSession: Long? = null
            conn.live.collect { s ->
                if (s == null) {
                    held.values.forEach { h -> synchronized(h) { h.flow.value = h.flow.value.copy(live = false) } }
                } else if (s.id != lastSession) {
                    lastSession = s.id
                    held.values.filter { it.followed }.forEach { h -> refollow(h) }
                }
            }
        }
        // Listening at once (news isn't kept for those who come later).
        scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
            conn.news.collect { n -> if (n is News.Event && n.event is ServerEvent.ChatUpdate) update(n.event) }
        }
    }

    /**
     * Opens a chat: follows it (latest page and live changes) and returns its copy. A copy kept from before ([saved],
     * e.g. one the chat screens stored) is the starting point when the chat isn't held yet: following then asks only
     * for what changed since its cursor.
     */
    fun follow(ref: ConversationRef, saved: ChatCopy? = null): StateFlow<ChatCopy> {
        val h = held.getOrPut(ref) {
            val start = saved?.takeIf { it.ref == ref && it.server == server }?.copy(live = false)
                ?: ChatCopy(server, ref, emptyList(), false, null, false, ChatCopy.State.Fetching)
            Held(MutableStateFlow(start))
        }
        h.followed = true
        refollow(h)
        return h.flow
    }

    /** Follows a chat from its newest page, as if it had never been held: no cursor is said. */
    fun followNewest(ref: ConversationRef): StateFlow<ChatCopy> {
        held.remove(ref)?.let { h -> h.followed = false; synchronized(h) { h.following?.cancel(); h.following = null; h.waiting.clear() } }
        return follow(ref, null)
    }

    /** Closes a chat: stops following; its copy stays readable, marked not live. */
    fun unfollow(ref: ConversationRef) {
        val h = held[ref] ?: return
        h.followed = false
        synchronized(h) {
            h.following?.cancel(); h.following = null; h.waiting.clear()
            h.flow.value = h.flow.value.copy(live = false)
        }
        scope.launch { conn.requests.send(UnfollowChat(RequestIds.next(), ref)) }
    }

    fun copy(ref: ConversationRef): StateFlow<ChatCopy>? = held[ref]?.flow

    /**
     * A chat that couldn't be fetched is asked for again: its copy says "fetching" from this moment (so a
     * failure after it is news, not the same value again), and it is followed afresh.
     */
    fun tryAgain(ref: ConversationRef, saved: ChatCopy? = null): StateFlow<ChatCopy> {
        val h = held[ref] ?: return follow(ref, saved)
        synchronized(h) { if (h.flow.value.state == ChatCopy.State.CouldNotFetch) h.flow.value = h.flow.value.copy(state = ChatCopy.State.Fetching) }
        h.followed = true
        refollow(h)
        return h.flow
    }

    /** Older entries, before the lowest held (`chat.page`). */
    suspend fun olderPage(ref: ConversationRef): Outcome<ChatPage.Result> {
        val h = held[ref] ?: return Outcome.NotKnown(Outcome.NotKnown.Why.NothingAnswered)
        val lowest = h.flow.value.entries.minOfOrNull { it.order } ?: Long.MAX_VALUE
        val o = conn.requests.sendUntilKnown(ChatPage(RequestIds.next(), ref, lowest, PageSize))
        if (o is Outcome.Succeeded) {
            synchronized(h) {
                val c = h.flow.value
                h.flow.value = c.copy(entries = merge(c.entries, o.value.entries, emptyList()), reachedStart = o.value.reachedStart)
            }
            note(o.value.entries)
        }
        return o
    }

    internal fun clear() { held.values.forEach { it.following?.cancel() }; held.clear() }

    private fun refollow(h: Held) {
        if (!h.followed) return
        val job = synchronized(h) {
            h.following?.cancel()
            h.waiting.clear()
            val job = scope.launch(start = kotlinx.coroutines.CoroutineStart.LAZY) {
                val before = synchronized(h) { h.flow.value }
                val o = conn.requests.sendUntilKnown(FollowChat(RequestIds.next(), before.ref, before.cursor))
                val seen = synchronized(h) {
                    // A newer follow replaced this one: its answer is dropped (that one brings its own).
                    if (h.following !== coroutineContext[Job]) return@launch
                    h.following = null
                    when (o) {
                        is Outcome.Succeeded -> {
                            apply(h, o.value)
                            // The updates that came meanwhile, in order, in the same step as the answer.
                            val later = h.waiting.toList(); h.waiting.clear()
                            later.forEach { updateLocked(h, it) }
                            o.value.entries
                        }
                        else -> {
                            h.waiting.clear()
                            h.flow.value = h.flow.value.copy(live = false, state = if (h.flow.value.entries.isEmpty()) ChatCopy.State.CouldNotFetch else h.flow.value.state)
                            emptyList()
                        }
                    }
                }
                note(seen)
            }
            h.following = job
            job
        }
        job.start()
    }

    /** Under `synchronized(h)`. */
    private fun apply(h: Held, r: FollowChat.Result) {
        val c = h.flow.value
        val entries = if (r.reset) r.entries.sortedBy { it.order } else merge(c.entries, r.entries, r.removed)
        val lastOrder = entries.maxOfOrNull { it.order } ?: 0
        h.flow.value = c.copy(
            entries = entries,
            reachedStart = if (r.reset) r.reachedStart else c.reachedStart || r.reachedStart,
            cursor = ChatCursor(r.epoch, r.revision, lastOrder), live = serverLive, state = ChatCopy.State.Ready,
        )
    }

    private fun update(u: ServerEvent.ChatUpdate) {
        val h = held[u.conversation] ?: return
        if (!h.followed) return
        synchronized(h) {
            if (h.following != null) { h.waiting.add(u); return }
            updateLocked(h, u)
        }
        note(u.upserts)
    }

    /** One live update applied to the copy and its cursor together; under `synchronized(h)`. */
    private fun updateLocked(h: Held, u: ServerEvent.ChatUpdate) {
        val c = h.flow.value
        val cursor = c.cursor ?: return refollow(h)
        if (u.epoch != cursor.epoch) {
            // A different epoch: the app drops its copy of that chat and follows again from the start.
            h.flow.value = c.copy(entries = emptyList(), cursor = null, reachedStart = false, state = ChatCopy.State.Fetching)
            return refollow(h)
        }
        if (u.revision <= cursor.revision) return
        if (u.revision != cursor.revision + 1) return refollow(h)
        var entries = merge(c.entries, u.upserts, u.removed)
        for (a in u.appends) {
            val i = entries.indexOfFirst { it.id == a.id }
            if (i < 0) return refollow(h)
            entries = entries.toMutableList().also { list -> list[i] = appended(list[i], a) ?: return refollow(h) }
        }
        h.flow.value = c.copy(entries = entries, cursor = ChatCursor(u.epoch, u.revision, maxOf(cursor.lastOrder, entries.maxOfOrNull { it.order } ?: 0)))
    }

    private fun note(entries: List<ChatEntry>) {
        for (e in entries) if (e is ChatEntry.Person) e.messageId?.let { messagesSeen.tryEmit(it) }
    }

    /** Text added to an entry still being written; null when the copy's length differs from `from` (follow again). */
    private fun appended(e: ChatEntry, a: ServerEvent.ChatUpdate.Append): ChatEntry? {
        fun out(o: Output?): Output? = if ((o?.text?.length ?: 0) != a.from) null else (o ?: Output("", false, null)).copy(text = (o?.text ?: "") + a.text)
        return when (e) {
            is ChatEntry.Command -> out(e.output)?.let { e.copy(output = it) }
            is ChatEntry.Reply -> if (e.markdown.length != a.from) null else e.copy(markdown = e.markdown + a.text)
            is ChatEntry.Shell -> out(e.output)?.let { e.copy(output = it) }
            is ChatEntry.Tool -> out(e.output)?.let { e.copy(output = it) }
            else -> null
        }
    }

    private fun merge(old: List<ChatEntry>, upserts: List<ChatEntry>, removed: List<EntryId>): List<ChatEntry> {
        val byId = LinkedHashMap<EntryId, ChatEntry>()
        for (e in old) byId[e.id] = e
        for (id in removed) byId.remove(id)
        for (e in upserts) byId[e.id] = e
        return byId.values.sortedBy { it.order }
    }
}
