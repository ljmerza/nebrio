package nebrio.news

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.Acted
import nebrio.manage.notRead
import nebrio.manage.ScreenMind
import nebrio.manage.ServerLink
import nebrio.manage.WordsCommon
import nebrio.manage.act
import nebrio.manage.local
import nebrio.manage.picture
import nebrio.manage.viewOrNull
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.updates.ReleaseNotes
import nebrio.model.wire.ReadReleaseNotes
import nebrio.platform.Outside
import nebrio.platform.Ticker
import nebrio.talk.Block
import nebrio.talk.LinkTarget
import nebrio.talk.Links
import nebrio.talk.Md
import nebrio.talk.Offer
import nebrio.talk.Visible
import java.time.ZoneId

/** One version. [blocks] is text: markup of a web page stays letters, a picture is never fetched (NS-26). */
@Immutable data class NoteLine(val version: String, val at: String?, val blocks: List<Block>, val cut: String?, val spoken: String)
/** A link pressed: its real address, whole, before anything opens. */
@Immutable data class NewsLink(val label: String, val address: String, val site: String, val opens: Boolean)
@Immutable data class WhatsNewPicture(val title: String, val whose: String, val notes: List<NoteLine>, val state: String?, val again: Offer, val link: NewsLink?, val spoken: String)

/** What's new in the server's or the app's versions after the one here, read before updating. */
class WhatsNewScreen internal constructor(private val link: ServerLink, val server: ServerKey, val app: Boolean, private val since: String?, private val outside: Outside, private val ticker: Ticker, private val zone: ZoneId, parent: CoroutineScope) : ScreenMind(parent) {
    private data class S(val got: ReleaseNotes? = null, val reading: Boolean = false, val problem: String? = null, val link: NewsLink? = null)
    private val st = MutableStateFlow(S())
    private val view = link.viewOrNull(server)
    private val turns = java.util.concurrent.atomic.AtomicLong()
    val picture: StateFlow<WhatsNewPicture> = scope.picture(st, view, ticker.now) { s, v, now -> draw(s, v, now) }
    init { read() }

    fun read() {
        val mine = turns.incrementAndGet()
        st.update { it.copy(reading = true, problem = null) }
        scope.launch {
            val r = link.act(server) { id, c -> ReadReleaseNotes(id, if (app) "app" else "server", since, c) }
            val n = view.value?.name ?: WordsCommon.theServer
            st.update { cur -> if (turns.get() != mine) cur else when (r) {
                is Acted.Ok -> cur.copy(got = r.value, reading = false)
                else -> cur.copy(reading = false, problem = r.notRead(n)?.says)
            } }
        }
    }

    private fun draw(s: S, v: ServerView?, now: LocalAt): WhatsNewPicture {
        val g = s.got
        val notes = g?.notes.orEmpty().map { n ->
            val blocks = Md.parse(Visible.reveal(n.markdown).text)
            val at = n.at?.let { WordsCommon.date(v?.local(it) ?: it, zone, now) }
            val title = WordsNews.version(Visible.line(n.version))
            NoteLine(title, at, blocks, if (n.cut) WordsNews.cut else null, listOfNotNull(title, at, Md.plainBlocks(blocks)).joinToString(". "))
        }
        val state = when {
            s.problem != null -> s.problem
            s.reading && g == null -> WordsNews.reading
            g?.unavailable != null -> if (notes.isEmpty()) WordsNews.nothingKept + " " + g.unavailable else WordsNews.kept(WordsCommon.ago(v?.local(g.readAt) ?: g.readAt, now), g.unavailable)
            g != null && notes.isEmpty() -> WordsNews.nothing
            else -> null
        }
        return WhatsNewPicture(WordsNews.title(app), WordsNews.whose, notes, state, if (s.reading) Offer(false, null) else if (v?.live != true) Offer.no(WordsCommon.notConnected(v?.name ?: WordsCommon.theServer)) else Offer.Yes, s.link,
            listOfNotNull(WordsNews.title(app), state, WordsCommon.plural(notes.size.toLong(), "version").takeIf { notes.isNotEmpty() }).joinToString(". "))
    }

    /** A link was pressed: its address is shown; nothing opens yet. */
    fun pressLink(label: String, url: String) {
        val t = Links.judge(url)
        st.update { it.copy(link = if (t is LinkTarget.Web) NewsLink(Visible.line(label), t.whole, t.site, true) else NewsLink(Visible.line(label), Visible.line(url), "", false)) }
    }
    fun openLink() { val l = st.value.link ?: return; st.update { it.copy(link = null) }; if (l.opens) outside.openWeb(l.address) }
    fun closeLink() = st.update { it.copy(link = null) }

    companion object {
        /** Offered once the server is known. */
        fun offer(v: ServerView?): Offer = when { v?.picture == null -> Offer(false, null); !v.live -> Offer.no(WordsCommon.notConnected(v.name)); else -> Offer.Yes }
    }
}
