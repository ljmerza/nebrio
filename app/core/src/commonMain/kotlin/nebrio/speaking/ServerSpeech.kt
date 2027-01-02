package nebrio.speaking

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import nebrio.manage.*
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.speech.SpeechStatus
import nebrio.model.wire.CheckSpeech
import nebrio.model.wire.FetchSpeech
import nebrio.model.wire.RemoveSpeech
import nebrio.model.wire.StopFetchingSpeech
import nebrio.talk.Offer
import nebrio.talk.Visible

/** [says]: how it stands, in the app's words; [why]: the server's own sentence beside it. [progress]: 0 to 1 while it is fetched. */
@Immutable data class ServerSpeechPicture(val title: String, val serverName: String, val state: String?, val says: String, val why: String?, val progress: Float?, val listens: Boolean, val fetch: Offer, val fetchLabel: String, val stop: Offer, val remove: Offer, val removeLabel: String, val check: Offer, val press: Press, val question: YesQuestion?, val spoken: String, /** Who made the server's own recogniser and under which licence, whole; null where neither fetching nor taking it away is spoken of. */ val credit: String? = null)

/** One server's recogniser: looking for one, fetching its own, stopping that, taking it away. */
class ServerSpeechScreen internal constructor(private val link: ServerLink, val server: ServerKey, parent: CoroutineScope) : ScreenMind(parent) {
    private val doing = Doing(scope, link, server)
    private val view = link.viewOrNull(server)
    val picture: StateFlow<ServerSpeechPicture> = scope.picture(view, doing.presses, doing.question) { v, _, q -> draw(v, q) }
    private fun status() = view.value?.picture?.speech
    private fun ask(title: String) = { _: nebrio.model.common.Confirmation -> Triple(title, title, WordsCommon.keepAsIs) }

    fun check() { if (picture.value.check.can) doing.go<SpeechStatus>("do", { WordsSpeaking.looked }, ask(WordsCommon.lookOnceMore)) { c -> link.act(server, c) { id, y -> CheckSpeech(id, y) } } }
    /** Fetches what was shown with its size; another size by now is refused and shown anew. */
    fun fetch() { val bytes = bytes(status()?.state) ?: return; if (picture.value.fetch.can) doing.go("do", { WordsSpeaking.fetching }, ask(WordsSpeaking.fetch)) { c -> link.act(server, c) { id, y -> FetchSpeech(id, bytes, y) } } }
    fun stop() { if (picture.value.stop.can) doing.go("do", { WordsSpeaking.fetchStopped }, ask(WordsSpeaking.stop)) { c -> link.act(server, c) { id, y -> StopFetchingSpeech(id, y) } } }
    fun remove() {
        val own = status()?.ownBytes ?: return; if (!picture.value.remove.can) return
        doing.keeper.onceAgreed(YesQuestion(WordsSpeaking.removeTitle, WordsSpeaking.removeSays(doing.serverName, own), null, null, emptyList(), WordsSpeaking.remove, WordsSpeaking.keep)) { doing.go("do", { WordsSpeaking.gone }, ask(WordsSpeaking.remove)) { c -> link.act(server, c) { id, y -> RemoveSpeech(id, y) } } }
    }
    fun yes() = doing.yes()
    fun no() = doing.no()
    private fun bytes(s: SpeechStatus.State?): Long? = when (s) { is SpeechStatus.State.CanFetch -> s.bytes; is SpeechStatus.State.Failed -> s.bytes; else -> null }

    private fun draw(v: ServerView?, q: YesQuestion?): ServerSpeechPicture {
        val doing = doing.still()
        val name = v?.name ?: WordsCommon.theServer; val s = v?.picture?.speech; val live = v?.live == true; val none = Offer(false, null)
        val act = if (s == null || doing.of("do").busy) none else if (!live) Offer.no(WordsCommon.notConnected(name)) else Offer.Yes
        val st = s?.state; val size = bytes(st); val says = WordsSpeaking.standing(s, name)
        val why = when (st) { is SpeechStatus.State.Failed -> st.says; is SpeechStatus.State.Cannot -> st.says; else -> null }?.takeIf { it.isNotBlank() }?.let(Visible::line)
        return ServerSpeechPicture(WordsSpeaking.on(name), name, if (v == null) WordsCommon.forgotten() else if (s == null) WordsCommon.needsUpdating(name) else if (!live) WordsCommon.notConnected(name) else null, says, why, (st as? SpeechStatus.State.Fetching)?.let { (it.got.toDouble() / it.bytes).coerceIn(0.0, 1.0).toFloat() }, s?.canListen == true,
            if (size == null) none else act, size?.let { WordsSpeaking.fetchLabel(it, st is SpeechStatus.State.Failed) } ?: "", if (st is SpeechStatus.State.Fetching) act else none, if (s?.ownBytes == null || st is SpeechStatus.State.Fetching) none else act, s?.ownBytes?.let { WordsSpeaking.removeLabel(it) } ?: "", act, doing.of("do"), q, listOfNotNull(says, why).joinToString(" "),
            s?.credit?.takeIf { size != null || st is SpeechStatus.State.Fetching || s.ownBytes != null }?.lines()?.joinToString("\n", transform = Visible::line))
    }
}
