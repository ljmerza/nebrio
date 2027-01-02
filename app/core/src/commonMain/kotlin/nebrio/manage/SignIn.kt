package nebrio.manage

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.model.accounts.AccountStanding
import nebrio.model.accounts.CodeOutcome
import nebrio.model.accounts.SignIn
import nebrio.model.common.AgentKind
import nebrio.model.common.AttemptId
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.wire.CancelSignIn
import nebrio.model.wire.SendSignInCode
import nebrio.model.wire.SignInOnComputer
import nebrio.model.wire.StartSignIn
import java.time.ZoneId

/** One attempt as it stands, for a screen to draw. Every device and every screen shows the same one, whoever began it. */
data class SignInPicture(
    val serverName: String,
    val stage: Stage,
    /** The page to open, while one is good. Never kept anywhere, never logged (AS-6). */
    val pageUrl: String?,
    val canPaste: Boolean,
    val forPlan: Boolean?,
    val words: String,
    val timeLeft: String?,
    /** Signing in while signed in changes the account: said first, and the old one isn't taken for the new one. */
    val replacing: String?,
    val canOnComputer: Boolean,
    val canCancel: Boolean,
    /** The outcome of the last code pasted here, or of a press. */
    val note: String?,
    val press: Press,
    val question: YesQuestion?,
    val old: Boolean,
    val spoken: String,
    /** Keep the screen out of screenshots and the list of running apps: a sign-in code can be typed here. */
    val secure: Boolean = false,
    /** This server has accounts: signing in begins on [AgentAccountsScreen], for the isolated sessions too, and nothing begins here. */
    val onAccountsPage: Boolean = false,
    /** The key that begins a new one of the same kind ([SignInScreen.again]); null: where that would help nothing, or nothing has ended. */
    val again: String? = null,
) {
    enum class Stage { Choose, Starting, OpenPage, Checking, SignedIn, Failed, Gone, Unknown }
}

class SignInScreen(
    private val link: ServerLink,
    private val server: ServerKey,
    private val ticker: Ticker,
    private val zone: ZoneId,
    private val platform: AppPlatform,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    private val press = MutableStateFlow<Press>(Press.Ready)
    private val note = MutableStateFlow<String?>(null)
    private val yes = YesKeeper()
    /** The attempt seen here and the server's boot it belonged to, to tell "the server restarted". */
    @Volatile private var seen: Pair<AttemptId, String>? = null
    private val gone = MutableStateFlow(false)

    private val view = link.viewOrNull(server)
    val picture: StateFlow<SignInPicture> = scope.picture(view, ticker.now, scope.picture(press, note) { p, n -> p to n }, scope.picture(yes.question, gone) { q, g -> q to g }) { v, now, pn, qg ->
        draw(v, now, pn.first, pn.second, qg.first, qg.second)
    }

    private fun draw(v: ServerView?, now: LocalAt, p: Press, n: String?, q: YesQuestion?, wasGone: Boolean): SignInPicture {
        val name = v?.name ?: ""
        val pic = v?.picture
        val s = pic?.signIn
        if (s != null) seen = s.attemptId to pic.bootId
        val lostWithRestart = s == null && seen?.let { (_, boot) -> pic != null && pic.bootId != boot } == true
        if (lostWithRestart && !gone.value) gone.value = true
        val canComputer = pic?.facts?.let { it.machine.isMac && it.can.signInOnScreen } == true
        val old = v?.live != true
        if (s == null) {
            if (pic?.accounts != null) return SignInPicture(name, SignInPicture.Stage.Choose, null, false, null, WordsAccounts.onAccountsPage, null, null, false, false, n, p, q, old, WordsAccounts.onAccountsPage, onAccountsPage = true)
            val words = if (wasGone || lostWithRestart) WordsAccounts.gone(name) else WordsAccounts.chooseKind
            val replacing = (pic?.agents?.get(AgentKind.ClaudeCode)?.account as? AccountStanding.Fine)?.let { WordsAccounts.replacing() }
            return SignInPicture(name, if (wasGone || lostWithRestart) SignInPicture.Stage.Gone else SignInPicture.Stage.Choose, null, false, null, words, null,
                replacing, false, false, n, p, q, old, listOfNotNull(words, n).joinToString(" "))
        }
        val end = v.local(s.endsAt)
        val (stage, url) = when (val st = s.step) {
            SignIn.Step.Starting -> SignInPicture.Stage.Starting to null
            is SignIn.Step.Page -> SignInPicture.Stage.OpenPage to st.address.takeIf { it.startsWith("https://") }
            SignIn.Step.Checking -> SignInPicture.Stage.Checking to null
            SignIn.Step.Done -> SignInPicture.Stage.SignedIn to null
            is SignIn.Step.Ended -> SignInPicture.Stage.Failed to null
            is SignIn.Step.Unrecognised -> SignInPicture.Stage.Unknown to null
        }
        val running = stage == SignInPicture.Stage.Starting || stage == SignInPicture.Stage.OpenPage || stage == SignInPicture.Stage.Checking
        val words = WordsAccounts.signInStep(s.step, name)
        val left = if (running && end > now) WordsAccounts.timeLeft(end, now) else null
        return SignInPicture(name, stage, url, stage == SignInPicture.Stage.OpenPage && !old, s.forPlan, words, left,
            if (s.replacing) WordsAccounts.replacing() else null, canComputer && (s.step as? SignIn.Step.Page)?.windowPossible == true && !old, running && !old, n, p, q, old,
            listOfNotNull(words, left, n).joinToString(" "),
            // The field a sign-in code is typed or pasted into is up.
            secure = stage == SignInPicture.Stage.OpenPage && !old,
            again = (s.step as? SignIn.Step.Ended)?.takeIf { !old && it.why != SignIn.Step.Ended.Why.NotAllowed }?.let { if (it.why == SignIn.Step.Ended.Why.CodeRefused) WordsAccounts.newPage else WordsAccounts.startAgain })
    }

    val question: StateFlow<YesQuestion?> get() = yes.question

    /** Begins a sign-in for a plan or for API billing. A sign-in already running is shown instead. */
    fun start(forPlan: Boolean) {
        if (view.value?.picture?.accounts != null) { note.value = WordsAccounts.onAccountsPage; return }
        send(if (forPlan) StartSignIn.Kind.Plan else StartSignIn.Kind.ApiBilling, emptyList())
    }

    /** After one that ended: another of its kind. Nothing begins anew unless this is pressed. */
    fun again() { view.value?.picture?.signIn?.takeIf { it.step is SignIn.Step.Ended }?.let { start(it.forPlan) } }

    private fun send(kind: StartSignIn.Kind, confirmed: List<String>): Unit = press.go(scope) {
        gone.value = false; seen = null; note.value = null
        val r = link.act(server, confirmed) { id, c -> StartSignIn(id, kind, c) }
        if (r is Acted.NeedsYes) yes.ask(r.confirmation, WordsAccounts.replaceTitle(picture.value.serverName), WordsAccounts.replaceYes) { c -> send(kind, c) }
        r.quietly()
    }

    /** What went well shows in the sign-in itself, for it moves on; only the rest needs words here. */
    private fun Acted<*>.quietly(): Press = if (this is Acted.Ok) Press.Ready else press(picture.value.serverName, "")

    fun yes() = scope.launch { press.first { !it.busy }; yes.yes() }
    fun no() = yes.no()

    /** Opens the sign-in page in the browser. */
    fun openPage(): Boolean {
        val url = picture.value.pageUrl ?: return false
        platform.outside.openWeb(url)
        return true
    }

    /** Takes the sign-in code from the clipboard, which is read only now that the person pressed Paste. */
    fun pasteFromClipboard() { platform.clipboard.text()?.takeIf { it.isNotBlank() }?.toCharArray()?.let(::paste) }

    /**
     * Sends a pasted code. The array is held only until it is sent and then wiped (AS-5). A code has two parts with a # between them; one
     * without its second part is caught here, before it uses up the attempt.
     */
    fun paste(code: CharArray) {
        val attempt = view.value?.picture?.signIn
        val page = attempt?.step as? SignIn.Step.Page
        val first = code.indexOfFirst { !it.isWhitespace() }
        val clean = if (first < 0) CharArray(0) else code.copyOfRange(first, code.indexOfLast { !it.isWhitespace() } + 1)
        code.fill('\u0000')
        val hash = clean.indexOf('#')
        val stays = when {
            attempt == null -> WordsAccounts.gone(picture.value.serverName)
            page == null -> note.value
            clean.isEmpty() -> WordsAccounts.noCode()
            hash <= 0 || hash == clean.size - 1 -> WordsAccounts.code(CodeOutcome.Incomplete)
            else -> null
        }
        if (attempt == null || page == null || stays != null || press.value.busy) { clean.fill('\u0000'); if (stays != null) note.value = stays; return }
        press.go(scope) {
            try {
                val r = link.act(server) { id, c -> SendSignInCode(id, attempt.attemptId, clean, c) }
                if (r is Acted.Ok) note.value = WordsAccounts.code(r.value)
                r.quietly()
            } finally { clean.fill('\u0000') }
        }
    }

    fun cancel() = press.go(scope) {
        val s = view.value?.picture?.signIn ?: return@go Press.Ready
        link.act(server, untilKnown = true) { id, c -> CancelSignIn(id, s.attemptId, c) }.quietly()
    }

    /** On a Mac, opens the sign-in in a window on the computer itself. Not offered elsewhere. */
    fun onComputer() = press.go(scope) {
        val s = view.value?.picture?.signIn?.takeIf { picture.value.canOnComputer } ?: return@go Press.Ready
        link.act(server) { id, c -> SignInOnComputer(id, s.attemptId, c) }.press(picture.value.serverName, WordsAccounts.onComputerOpened(picture.value.serverName))
    }
}
