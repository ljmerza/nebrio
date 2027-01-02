package nebrio.tools

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.Acted
import nebrio.manage.notRead
import nebrio.manage.Press
import nebrio.manage.ScreenMind
import nebrio.manage.ServerLink
import nebrio.manage.WordsCommon
import nebrio.manage.WordsSetup
import nebrio.manage.act
import nebrio.manage.local
import nebrio.manage.picture
import nebrio.manage.press
import nebrio.manage.viewOrNull
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.connection.ServerView
import nebrio.model.setup.ToolServerDetails
import nebrio.model.setup.ToolServerSignIn
import nebrio.model.wire.CancelToolServerSignIn
import nebrio.model.wire.FinishToolServerSignIn
import nebrio.model.wire.ReadToolServerDetails
import nebrio.model.wire.StartToolServerSignIn
import nebrio.platform.AppPlatform
import nebrio.platform.Ticker
import nebrio.talk.Offer
import nebrio.talk.Visible

/** A tool. [claim] is what the tool server says of it: a claim, never a permission (NS-23). [about] is its own text. */
@Immutable data class ToolLine(val name: String, val about: ShortText?, val takes: String?, val claim: String, val destructive: Boolean, val spoken: String)
@Immutable data class OfferLine(val name: String, val address: String?, val about: ShortText?)
/** [whose] stands over everything the tool server wrote; draw it all in its own style, never as the app's (NS-5). */
@Immutable data class ToolDetailsPicture(val name: String, val state: String?, val known: Boolean, val note: String?, val whose: String?, val tools: List<ToolLine>, val prompts: List<OfferLine>, val resources: List<OfferLine>,
    val instructions: ShortText?, val asOf: String?, val again: Offer, val spoken: String)

/** What one tool server offers, from a session that already runs it; looking never starts one. */
class ToolDetailsScreen internal constructor(private val link: ServerLink, val server: ServerKey, val agent: AgentKind, val name: String, val folder: String?, val session: SessionId?,
    private val ticker: Ticker, parent: CoroutineScope) : ScreenMind(parent) {
    private data class S(val got: ToolServerDetails? = null, val reading: Boolean = false, val problem: String? = null)
    private val st = MutableStateFlow(S())
    private val turns = java.util.concurrent.atomic.AtomicLong()
    private val view = link.viewOrNull(server)
    val picture: StateFlow<ToolDetailsPicture> = scope.picture(st, view, ticker.now) { s, v, now -> draw(s, v, now) }
    init { read() }

    fun read() {
        val mine = turns.incrementAndGet()
        st.update { it.copy(reading = true, problem = null) }
        scope.launch {
            val r = link.act(server) { id, c -> ReadToolServerDetails(id, agent, name, folder, session, c) }
            val n = view.value?.name ?: WordsCommon.theServer
            st.update { cur -> if (turns.get() != mine) cur else when (r) {
                is Acted.Ok -> S(r.value)
                else -> cur.copy(reading = false, problem = r.notRead(n)?.says)
            } }
        }
    }

    private fun draw(s: S, v: ServerView?, now: LocalAt): ToolDetailsPicture {
        val k = s.got as? ToolServerDetails.Known
        val state = k?.let { WordsSetup.toolServerState(it.state) }
        val tools = k?.tools.orEmpty().map { t ->
            // Both claims at once is a contradiction: the graver one is said.
            val claim = if (t.destructive == true) WordsTools.saysDestructive else if (t.readOnly == true) WordsTools.saysReadOnly else WordsTools.saysNothing
            val n = Visible.line(t.name); val takes = t.takes?.takeIf { it.isNotBlank() }?.let { WordsTools.takes(Visible.line(it)) }
            ToolLine(n, t.description, takes, claim, t.destructive == true, listOfNotNull(n, claim, takes, t.description?.text).joinToString(". "))
        }
        val note = when { s.problem != null -> s.problem; s.reading && s.got == null -> WordsTools.reading; s.got is ToolServerDetails.NotKnown -> WordsTools.notKnown(s.got.why); k != null && tools.isEmpty() -> WordsTools.noTools; else -> null }
        val shown = Visible.line(name)
        return ToolDetailsPicture(shown, state, k != null, note, if (k != null) WordsTools.whose else null, tools, k?.prompts.orEmpty().map { OfferLine(Visible.line(it.name), null, it.description) },
            k?.resources.orEmpty().map { OfferLine(Visible.line(it.name), it.uri?.let(Visible::line), it.description) }, k?.instructions, k?.let { d -> v?.let { WordsTools.asOf(WordsCommon.ago(it.local(d.readAt), now)) } },
            if (s.reading) Offer(false, null) else if (v?.live != true) Offer.no(WordsCommon.notConnected(v?.name ?: WordsCommon.theServer)) else Offer.Yes, listOfNotNull(shown, state, note, WordsCommon.plural(tools.size.toLong(), "tool").takeIf { tools.isNotEmpty() }).joinToString(". "))
    }
}

/** [catchPrefix]: the only addresses a viewer that can catch may hand back ([ToolSignInScreen.caught]); null: pasted by hand. [secure]: keep it out of screenshots. */
@Immutable data class ToolSignInPicture(val title: String, val name: String, val stage: Stage, val words: String, val page: Offer, /** Whole, as it opens; shown before it does. */ val pageAddress: String?, val catchPrefix: String?, val canPaste: Boolean,
    val timeLeft: String?, val note: String?, val start: Offer, val canCancel: Boolean, val press: Press, val secure: Boolean, val spoken: String) {
    enum class Stage { Start, Starting, OpenPage, Checking, Done, Failed, Unknown }
}

/**
 * One attempt at a tool server's sign-in, from the page it opens to the address the browser ends on. That address is taken only when it is this attempt's own
 * (NS-25): it begins with the attempt's `catchPrefix`, which itself must be the computer's loopback. It is sent once, kept
 * nowhere and never drawn.
 */
class ToolSignInScreen internal constructor(private val link: ServerLink, val server: ServerKey, val agent: AgentKind, val name: String, val folder: String?, private val platform: AppPlatform,
    private val ticker: Ticker, parent: CoroutineScope) : ScreenMind(parent) {
    private data class S(val press: Press = Press.Ready, val note: String? = null, /** The attempt begun or seen here. */ val mine: String? = null)
    private val st = MutableStateFlow(S())
    private val view = link.viewOrNull(server)
    val picture: StateFlow<ToolSignInPicture> = scope.picture(view, st, ticker.now) { v, s, now -> draw(v, s, now) }

    private fun attempt(v: ServerView?): ToolServerSignIn? = v?.picture?.toolServerSignIn
    private val ToolServerSignIn.running get() = step !is ToolServerSignIn.Step.Done && step !is ToolServerSignIn.Step.Failed
    private fun isMine(a: ToolServerSignIn) = a.agent == agent && a.name == name

    private fun draw(v: ServerView?, s: S, now: LocalAt): ToolSignInPicture {
        val server = v?.name ?: WordsCommon.theServer
        val any = attempt(v); val a = any?.takeIf(::isMine)
        val other = any != null && a == null && any.running
        val live = v?.live == true
        val step = a?.step
        val stage = when (step) {
            null -> ToolSignInPicture.Stage.Start; ToolServerSignIn.Step.Starting -> ToolSignInPicture.Stage.Starting; is ToolServerSignIn.Step.OpenPage -> ToolSignInPicture.Stage.OpenPage
            ToolServerSignIn.Step.Checking -> ToolSignInPicture.Stage.Checking; is ToolServerSignIn.Step.Done -> ToolSignInPicture.Stage.Done; is ToolServerSignIn.Step.Failed -> ToolSignInPicture.Stage.Failed
            is ToolServerSignIn.Step.Unrecognised -> ToolSignInPicture.Stage.Unknown
        }
        val page = step as? ToolServerSignIn.Step.OpenPage
        val address = page?.url?.takeIf(ToolAddresses::opens)
        val prefix = page?.catchPrefix?.takeIf(ToolAddresses::isLoopback)
        val catches = prefix != null && platform.outside.catchesSignIn
        val words = when (step) {
            null -> if (other) WordsTools.otherSignIn else if (s.mine != null) WordsTools.gone else WordsTools.signInTitle
            ToolServerSignIn.Step.Starting -> WordsTools.starting
            is ToolServerSignIn.Step.OpenPage -> if (catches) WordsTools.catches else WordsTools.paste
            ToolServerSignIn.Step.Checking -> WordsTools.checking
            is ToolServerSignIn.Step.Done -> WordsTools.done
            is ToolServerSignIn.Step.Failed -> WordsTools.failed(step.why, step.says)
            is ToolServerSignIn.Step.Unrecognised -> WordsTools.unknownStep
        }
        val running = a?.running == true
        val left = if (running && v != null) v.local(a.endsAt).takeIf { it > now }?.let { WordsTools.timeLeft(WordsCommon.countdown(it, now)) } else null
        val start = when {
            v == null -> Offer.no(WordsCommon.forgotten())
            v.picture == null -> Offer(false, null)
            !live -> Offer.no(WordsCommon.notConnected(server))
            running || other || s.press.busy -> Offer(false, null)
            else -> Offer.Yes
        }
        return ToolSignInPicture(WordsTools.signInTitle, Visible.line(name), stage, words, if (address != null && live) Offer.Yes else Offer(false, null), address?.let { Visible.reveal(it).text }, prefix, page != null && live && !s.press.busy,
            left, s.note, start, (running || other) && live, s.press, page != null, listOfNotNull(words, left, s.note).joinToString(". "))
    }

    fun start() { if (picture.value.start.can) go {
        when (val r = link.act(server) { id, c -> StartToolServerSignIn(id, agent, name, folder, c) }) {
            is Acted.Ok -> { st.update { it.copy(mine = r.value.attemptId, note = null) }; Press.Ready }
            else -> r.press(serverName(), "")
        }
    } }

    /** Opens the page: in the app's viewer where the platform can catch the way back, else in the browser. */
    fun openPage(): Boolean {
        val p = attempt(view.value)?.takeIf(::isMine)?.step as? ToolServerSignIn.Step.OpenPage ?: return false
        if (!ToolAddresses.opens(p.url)) return false
        val prefix = p.catchPrefix?.takeIf(ToolAddresses::isLoopback)
        if (prefix != null && platform.outside.catchesSignIn) platform.outside.showSignInPage(p.url, prefix, ::caught) else platform.outside.openWeb(p.url)
        return true
    }

    /** An address the app's viewer was sent to. Taken (true) only when it is this attempt's; any other is none of ours and goes nowhere. */
    fun caught(address: String): Boolean {
        val a = attempt(view.value)?.takeIf(::isMine) ?: return false
        val p = a.step as? ToolServerSignIn.Step.OpenPage ?: return false
        if (p.catchPrefix == null || !ToolAddresses.caught(address, p.catchPrefix)) return false
        finish(a.attemptId, address)
        return true
    }

    /** Pastes from the clipboard, read only now. */
    fun pasteFromClipboard() { platform.clipboard.text()?.toCharArray()?.let(::paste) }
    /** The address as copied; the array is wiped. Another attempt's or site's is caught here, before anything is sent. */
    fun paste(address: CharArray) {
        val text = String(address).trim(); address.fill('\u0000')
        val a = attempt(view.value)?.takeIf(::isMine)
        val p = a?.step as? ToolServerSignIn.Step.OpenPage
        if (p == null) { st.update { it.copy(note = WordsTools.gone) }; return }
        // Without a prefix the server alone can judge it; it must still be the computer's own.
        if (if (p.catchPrefix != null) !ToolAddresses.caught(text, p.catchPrefix) else !ToolAddresses.isLoopback(text)) { st.update { it.copy(note = WordsTools.wrongAddress) }; return }
        finish(a.attemptId, text)
    }

    private fun finish(attempt: String, address: String) = go {
        when (val r = link.act(server) { id, c -> FinishToolServerSignIn(id, attempt, address, c) }) {
            is Acted.Ok -> { val f = r.value.step as? ToolServerSignIn.Step.Failed; st.update { it.copy(note = f?.let { x -> WordsTools.failed(x.why, x.says) }) }; Press.Ready }
            is Acted.Refused -> if (r.refusal.cause == Refusal.Cause.Gone) { st.update { it.copy(note = WordsTools.gone) }; Press.Ready } else r.press(serverName(), "")
            else -> r.press(serverName(), "")
        }
    }

    /** Calls off the sign-in under way: this one, or another tool server's that stands in its way (one at a time on a server). */
    fun cancel() { val a = attempt(view.value)?.takeIf { it.running } ?: return
        go { link.act(server, untilKnown = true) { id, c -> CancelToolServerSignIn(id, a.attemptId, c) }.let { if (it is Acted.Ok) Press.Ready else it.press(serverName(), "") } } }

    private fun serverName() = view.value?.name ?: WordsCommon.theServer
    private fun go(f: suspend () -> Press) {
        var mine = false
        st.update { if (it.press.busy) { mine = false; it } else { mine = true; it.copy(press = Press.OnItsWay, note = null) } }
        if (mine) scope.launch { var p: Press = Press.Ready; try { p = f() } finally { st.update { it.copy(press = p) } } }
    }
}

/** Which addresses a tool server's sign-in may open and take back. */
object ToolAddresses {
    private class Parts(val scheme: String, val host: String, val rest: String, val user: Boolean, val authority: String)
    private fun parts(a: String): Parts? {
        val i = a.indexOf("://"); if (i <= 0 || a.any { it.isWhitespace() || it.isISOControl() || it == '\\' }) return null
        val r = a.substring(i + 3); val e = r.indexOfFirst { it == '/' || it == '?' || it == '#' }.let { if (it < 0) r.length else it }
        val auth = r.substring(0, e); val hp = auth.substringAfterLast('@')
        val host = if (hp.startsWith("[")) hp.substringBefore("]") + "]" else hp.substringBefore(':')
        return Parts(a.substring(0, i).lowercase(), host.lowercase(), r.substring(e), '@' in auth, auth.lowercase())
    }
    /** The computer's own (`localhost`, `127.0.0.1`, `[::1]`), with nothing before an `@`. */
    fun isLoopback(a: String): Boolean = parts(a)?.let { (it.scheme == "http" || it.scheme == "https") && !it.user && it.host in setOf("localhost", "127.0.0.1", "[::1]") } == true
    /** A page to sign in on: https with a host and nothing posing before it. */
    fun opens(a: String): Boolean = parts(a)?.let { it.scheme == "https" && it.host.isNotEmpty() && !it.user } == true
    /** [a] is this attempt's way back: the same address up to where [prefix] ends, at an edge (never port 80 for 8080, nor /callback for /callback-of-another). */
    fun caught(a: String, prefix: String): Boolean {
        val x = parts(a) ?: return false; val p = parts(prefix) ?: return false
        if (!isLoopback(a) || !isLoopback(prefix) || x.scheme != p.scheme || x.authority != p.authority || !x.rest.startsWith(p.rest)) return false
        val after = x.rest.drop(p.rest.length)
        return after.isEmpty() || after[0] in "/?#" || p.rest.lastOrNull()?.let { it in "/?=&" } == true || p.rest.isEmpty()
    }
}
