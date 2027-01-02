package nebrio.manage

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.connection.Feature
import nebrio.model.connection.ServerView
import nebrio.model.wire.OpenWeb
import nebrio.window.WordsDesktop
import java.net.URI

/**
 * What the in-app viewer must be (CS-37), for the platform to set on its WebView: no file access, no location, no
 * windows opened by the page itself. What a page may load, and whose certificate it may show, is the viewer's guard's (`screens`, `PageGuard`).
 */
object WebRules {
    const val fileAccess = false
    const val geolocation = false
    const val multipleWindows = false
    const val javascript = true
    /** Addresses that open a form in another app, where the person still presses to send or call; only from such a page, only tapped (LISTS §17). */
    val otherApps = listOf("geo", "mailto", "sms", "tel")
}

/** The whole address of a link, with the real site made plain (VS-28 for links followed from the page). */
data class AddressShown(val whole: String, val site: String, val warning: String?)

/** What to do with a navigation the page asks for. */
sealed interface Navigation {
    /** Stays in the viewer (the page's own site). */
    data object Allow : Navigation
    /** An ordinary web address elsewhere, or one of [WebRules.otherApps]: opened outside only after the person has seen it whole. */
    data class OnceAgreed(val address: AddressShown, val words: String) : Navigation
    /** Anything else does nothing, and [words] say so. */
    data class Refuse(val words: String) : Navigation
}

data class WebPicture(
    val server: String,
    /** The address to load; null while opening, after it ran out, or when refused. */
    val url: String?,
    val note: String?,
    val expired: Boolean,
    val canReopen: Boolean,
    /** A link waiting for the person to agree, shown whole. */
    val pendingLink: AddressShown?,
    val spoken: String,
    /** The page's title in the viewer's bar. */
    val title: String = "",
    /** The viewer's close button. */
    val close: String = nebrio.home.WordsHomeFrame.iconClose,
    /** The page asks to go elsewhere: the question, with its two answers ([WebPageScreen.answer]). Null when nothing asks. */
    val question: PageQuestion? = null,
    /** On a computer: the page stands in the browser, and is closed there from here. Null: it is shown in the app, or not at all. */
    val inBrowser: PageInBrowserLine? = null,
    /** Its folder waits for a yes: a press asks for it. */
    val asks: Boolean = false,
    val folderQuestion: YesQuestion? = null,
)

/** "Opened in your browser", how long it lasts, and the button that ends it ([WebPageScreen.closeInBrowser]). */
data class PageInBrowserLine(val words: String, val sub: String, val close: String)

/**
 * A page wants to go to an address elsewhere: [words] and the [address] shown whole; [open]
 * opens it outside the app, [stay] stays on the page ([WebPageScreen.answer]). One picture for the phone's and the
 * desktop's viewers.
 */
data class PageQuestion(val words: String, val address: AddressShown, val open: String, val stay: String, val spoken: String)

/**
 * A web page in a folder, or a development site on the computer, opened inside the app (connection-and-shell.md 6.3, PROTOCOL.md
 * §6.9). The link lasts as long as the server says; after that the page says to open it again from the app. Links to ordinary
 * web addresses, and to the few of other apps, open outside after the person sees the whole address; anything else is refused (CS-37). On
 * a computer the page stands in the browser ([PageInBrowser]).
 */
class WebPageScreen internal constructor(
    private val link: ServerLink,
    val server: ServerKey,
    private val target: OpenWeb.Target,
    private val platform: AppPlatform,
    private val ticker: Ticker,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    private data class Local(val url: String? = null, val expiresAt: LocalAt? = null, val note: String? = WordsFiles.webOpening(), val canReopen: Boolean = false, val asks: Boolean = false, val pending: String? = null, val opened: PageInBrowser? = null, val how: PageInBrowser.State? = null)

    private val local = MutableStateFlow(Local())
    private val v = link.viewOrNull(server)
    private val folderYes = FolderYes(link, server, null)

    val picture: StateFlow<WebPicture> = scope.picture(v, local, ticker.now, folderYes.question) { sv, l, now, q -> draw(sv, l, now).copy(asks = l.asks, folderQuestion = q) }

    init { open() }

    private fun draw(sv: ServerView?, l: Local, now: LocalAt): WebPicture {
        val name = sv?.name ?: WordsCommon.theServer
        val expired = l.expiresAt != null && now >= l.expiresAt
        val note = when { l.how == PageInBrowser.State.Opening -> WordsDesktop.pageOpening; l.how == PageInBrowser.State.Closed -> WordsDesktop.pageClosed; l.how == PageInBrowser.State.CantOpen -> WordsDesktop.pageCantOpen; expired -> WordsFiles.webExpired(); else -> l.note }
        val url = if (expired) null else l.url
        val open = l.how == PageInBrowser.State.Open
        // The question and its two answers are the core's, for both viewers.
        val question = l.pending?.let(::shown)?.let { a ->
            val words = WordsFiles.linkAsk(a.site)
            PageQuestion(words, a, nebrio.home.WordsHomeFrame.iconExternal, WordsManageFrame.keepHere, listOfNotNull(words, a.warning, a.whole).joinToString(". "))
        }
        return WebPicture(name, url, note, expired, expired || l.canReopen || l.how == PageInBrowser.State.Closed || l.how == PageInBrowser.State.CantOpen, l.pending?.let(::shown),
            listOfNotNull(WordsFiles.webTitle(name), note, WordsDesktop.pageOpened.takeIf { open }, question?.spoken).joinToString(". "),
            WordsFiles.webTitle(name), nebrio.home.WordsHomeFrame.iconClose, question,
            if (open) PageInBrowserLine(WordsDesktop.pageOpened, WordsDesktop.pageOpenNote, WordsDesktop.closePage) else null)
    }

    /** Asks the server for a fresh link (after it ran out, or a failure). */
    fun open() {
        folderYes.no()
        local.update { Local() }
        scope.launch {
            val sv = link.view(server)?.value
            val name = sv?.name ?: WordsCommon.theServer
            if (sv != null && sv.picture?.facts?.features?.contains(Feature.WebPages) == false) { local.update { it.copy(note = WordsCommon.needsUpdating(name)) }; return@launch }
            when (val a = link.act(server) { id, c -> OpenWeb(id, target, c) }) {
                is Acted.Ok -> {
                    val until = sv?.local(a.value.expiresAt) ?: a.value.expiresAt
                    // A computer has no viewer of its own: the browser shows it, and the address isn't one to load here.
                    val page = platform.outside.openInBrowser(a.value.url)
                    if (page == null) local.update { it.copy(url = a.value.url, expiresAt = until, note = null) }
                    else { local.update { it.copy(note = null, opened = page, how = page.state.value) }; scope.launch { page.state.collect { s -> local.update { l -> if (l.opened === page) l.copy(how = s) else l } } } }
                }
                is Acted.Refused -> if (a.refusal.asksFirst() && target is OpenWeb.Target.Folder) {
                    local.update { it.copy(note = WordsFiles.notLetIn, canReopen = true, asks = true) }
                    folderYes.ask(target.path, says = { n -> local.update { it.copy(note = n.says, canReopen = n.canRetry, asks = false) } }) { open() }
                } else local.update { it.copy(note = WordsCommon.refusal(a.refusal, name), canReopen = a.refusal.offersRetry) }
                is Acted.NotKnown -> local.update { it.copy(note = WordsCommon.notKnownWhy(a.why), canReopen = true) }
                Acted.NotConnected -> local.update { it.copy(note = WordsCommon.notConnected(name), canReopen = true) }
                Acted.Forgotten -> local.update { it.copy(note = WordsCommon.forgotten()) }
                is Acted.NeedsYes -> local.update { it.copy(note = a.confirmation.says) }
            }
        }
    }

    fun yes() { scope.launch { folderYes.yes() } }
    fun no() = folderYes.no()

    /** The person's press: the page in the browser ends. */
    fun closeInBrowser() { local.value.opened?.close() }

    /** The page asks to go to [url]; [byTap] = the person tapped (a page never opens windows by itself). */
    fun navigate(url: String, byTap: Boolean, newWindow: Boolean = false): Navigation {
        val page = local.value.url ?: return Navigation.Refuse(WordsFiles.webExpired())
        if (ticker.read() >= (local.value.expiresAt ?: Long.MAX_VALUE)) return Navigation.Refuse(WordsFiles.webExpired())
        if (newWindow && !byTap) return Navigation.Refuse(WordsFiles.windowRefused())
        val n = judge(page, url)
        if (n !is Navigation.OnceAgreed) return n
        // What the page asks for by itself is refused, and ends a question that stood; it never shows for a moment.
        local.update { it.copy(pending = url.takeIf { byTap }) }
        return if (byTap) n else Navigation.Refuse(WordsFiles.windowRefused())
    }

    /** The person agreed to the link shown whole: it opens outside the app. */
    fun openPendingOutside() { local.value.pending?.let(platform.outside::openFromPage); local.update { it.copy(pending = null) } }
    fun dropPending() = local.update { it.copy(pending = null) }

    /** The person's answer to [WebPicture.question]: [open] it outside the app, or stay on the page. */
    fun answer(open: Boolean) { if (open) openPendingOutside() else dropPending() }

    /** The viewer didn't show the page: it failed to load, or its [certificate] isn't the paired computer's (CS-37). The picture says so, with a way to open it again. */
    fun couldntShow(certificate: Boolean = false) =
        local.update { it.copy(url = null, expiresAt = null, pending = null, note = if (certificate) WordsFiles.pageCertificate else WordsFiles.pageCantShow, canReopen = true) }

    companion object {
        fun scheme(url: String): String = url.substringBefore(':', "").lowercase()

        /** What to do with [url] from a page at [page]. */
        fun judge(page: String, url: String): Navigation {
            val s = scheme(url)
            if (s == "http" || s == "https") {
                val u = runCatching { URI(url) }.getOrNull() ?: return Navigation.Refuse(WordsFiles.linkRefused())
                val p = runCatching { URI(page) }.getOrNull()
                val same = p != null && u.userInfo == null && u.host != null && u.host.equals(p.host, true) && port(u) == port(p) && s == scheme(page)
                if (same) return Navigation.Allow
                if (u.host == null) return Navigation.Refuse(WordsFiles.linkRefused())
                return shown(url).let { Navigation.OnceAgreed(it, WordsFiles.linkAsk(it.site)) }
            }
            // Beside web addresses only the few that open a form in another app; any other scheme does nothing.
            if (s in WebRules.otherApps) return Navigation.OnceAgreed(AddressShown(url, WordsFiles.otherApp(s), null), WordsFiles.otherAppAsk)
            return Navigation.Refuse(WordsFiles.linkRefused())
        }

        private fun port(u: URI): Int = if (u.port != -1) u.port else if (u.scheme.equals("https", true)) 443 else 80

        /** The whole address with its real site: the registrable part of the host, and any name before an `@` called out. */
        fun shown(url: String): AddressShown {
            val u = runCatching { URI(url) }.getOrNull()
            val host = u?.host?.lowercase() ?: return AddressShown(url, url, null)
            val site = nebrio.talk.Links.registrable(host)
            val user = u.rawUserInfo
            return AddressShown(url, site, user?.let { WordsFiles.linkUserInfo(it) })
        }
    }
}
